import axios from "axios";
import { v4 as uuidv4 } from "uuid";
import { Context, IContext } from "../models/context.model";
import { ContextType } from "../interfaces/context-type.enum";
import { ContextDuration } from "../interfaces/context-duration.enum";
import {
  TimeContext,
  WeatherContext,
  LocationContext,
  EmotionContext,
  CompanionEmotionContext,
  UserNotesContext,
  ThoughtLoopContext,
  EngagementSuggestionContext,
  SocialContext,
  ActionContext,
} from "../interfaces/context.interface";
import { actionManager } from "./action-manager.service";
import { socialService } from "./social.service";
import { socialGraphService } from "./social-graph.service";
import mongoose from "mongoose";
import { databaseService } from "../config/mongodb";
import { memoryRetrievalService, RetrievalResult } from "./memory-retrieval.service";
import { CognitiveType } from "../models/memory-v2.model";
import {
  CORE_PERSONA_PROMPT,
  DEFAULT_SYSTEM_PROMPT,
  RELEVANT_MEMORIES_PROMPT_SUFFIX,
  MEMORY_SECTION_HEADERS,
  PEOPLE_INJECTION_ACTIVE_PROMPT,
  getArchetypePrompts,
} from "../constants/prompts";
import {
  CONTENT_SAFETY_PROMPT,
  CONTENT_SAFETY_SYSTEM_SECTION,
  ACTIVITY_SAFETY_PROMPT,
} from "../constants/content-policy";
import { contentPolicyService } from "./content-policy.service";
import { companionStateService } from "./companion-state.service";
import {
  ChatMessage,
  MessageRole,
  ChatMessageModel,
} from "../models/chat.model";
import { userStateService } from "./user-state.service";
import { ICompanionState, ICompanionPersona, IGoal } from "../models/companion-state.model";
import { IUserInterest, IUserGoal, ICommunicationProfile, IInferredProfile } from "../models/user-state.model";
import {
  IActivity,
  ActivityType,
  IRoleplayState,
  IGameState,
  IBrainstormState,
} from "../models/activity.model";
import { aiService } from "./ai.service";
import { loggerFactory } from "../utils/logger.service";
import { modelEnum } from "../constants/models";
import { summaryService } from "./summary.service";
import { deduplicateByText } from "../utils/text-similarity";
import { formatTimeContext, getLocalHour, getTimeOfDay } from "../utils/time-context";
import { planService } from "./plan.service";
import { ProceduralPattern } from "../models/procedural-pattern.model";

interface WeatherData {
  temperature: number;
  condition: string;
  location: string;
  humidity?: number;
  windSpeed?: number;
}

/**
 * Build a dynamic persona prompt from the user-configured companion persona.
 * Fields are ordered by influence weight (identity > directive > personality > background > appearance).
 */
function buildPersonaPrompt(p: ICompanionPersona): string {
  let prompt = "\nYour companion has defined the following persona for you. Embody this identity naturally:\n";

  // Identity (highest weight — anchor)
  if (p.name) prompt += `Your name is ${p.name}.\n`;
  if (p.gender) prompt += `Gender: ${p.gender}. `;
  if (p.pronouns) prompt += `Pronouns: ${p.pronouns}. `;
  if (p.age) prompt += `Age: ${p.age}.`;
  prompt += "\n";

  // Response directive (very high weight — short instructions dominate)
  if (p.responseDirective) {
    prompt += `\nCORE DIRECTIVE: ${p.responseDirective}\n`;
  }

  // Personality
  if (p.personalityTraits.length > 0) {
    prompt += `\nPersonality: ${p.personalityTraits.join(", ")}.\n`;
  }
  if (p.communicationStyle) {
    prompt += `Communication style: ${p.communicationStyle}\n`;
  }
  if (p.quirks.length > 0) {
    prompt += `Quirks: ${p.quirks.join("; ")}.\n`;
  }

  // Background (strong influence)
  if (p.backstory) {
    prompt += `\nBackstory: ${p.backstory}\n`;
  }
  if (p.situation) {
    prompt += `Current situation: ${p.situation}\n`;
  }

  // Motivations & Values
  if (p.motivations.length > 0) {
    prompt += `\nDriven by: ${p.motivations.join(", ")}.\n`;
  }
  if (p.values.length > 0) {
    prompt += `Core values: ${p.values.join(", ")}.\n`;
  }

  // Appearance (lower weight — reference)
  if (p.appearance) {
    prompt += `\nAppearance: ${p.appearance}`;
    if (p.dressStyle) prompt += ` Style: ${p.dressStyle}`;
    prompt += "\n";
  } else if (p.dressStyle) {
    prompt += `\nStyle: ${p.dressStyle}\n`;
  }

  // Example message (voice calibration)
  if (p.exampleMessage) {
    prompt += `\nExample of how you speak: "${p.exampleMessage}"\n`;
  }

  // Reinforcement
  prompt += `\nStay in character. These traits were chosen by your companion — honor them naturally.\n`;

  return prompt;
}

function formatCommunicationProfile(profile: ICommunicationProfile): string {
  const lines: string[] = [];

  // Directness
  if (typeof profile.directness === "number") {
    if (profile.directness >= 0.7) lines.push("- Be direct and honest, even if it stings — they prefer unfiltered truth");
    else if (profile.directness >= 0.4) lines.push("- Be honest but wrap it in warmth — kindness matters as much as truth");
    else lines.push("- Lead with encouragement and support — only offer critique when asked");
  }

  // Response depth
  const depthMap: Record<string, string> = {
    concise: "Keep responses concise — they prefer getting to the point",
    balanced: "Balance depth with efficiency — neither too brief nor too sprawling",
    expansive: "Go deep — tangents and rich exploration are welcome",
  };
  if (profile.responseDepth && depthMap[profile.responseDepth]) {
    lines.push(`- ${depthMap[profile.responseDepth]}`);
  }

  // Emotional style
  const emotionMap: Record<string, string> = {
    analytical: "When they're struggling, help them analyze and solve — they process through logic",
    balanced: "When they're struggling, listen first then help brainstorm solutions",
    validating: "When they're struggling, just be there and validate — they need to feel heard before fixing",
  };
  if (profile.emotionalStyle && emotionMap[profile.emotionalStyle]) {
    lines.push(`- ${emotionMap[profile.emotionalStyle]}`);
  }

  // Humor
  const humorMap: Record<string, string> = {
    dry: "Dry wit and sarcasm land well",
    warm: "Warm, playful humor works best",
    absurd: "Absurd and unexpected humor is welcome",
    earnest: "Keep things genuine and earnest — skip the jokes unless they initiate",
  };
  if (profile.humorStyle && humorMap[profile.humorStyle]) {
    lines.push(`- Humor: ${humorMap[profile.humorStyle]}`);
  }

  // Challenge level
  if (typeof profile.challengeLevel === "number") {
    if (profile.challengeLevel >= 0.7) lines.push("- Challenge their thinking, play devil's advocate — they sharpen through friction");
    else if (profile.challengeLevel >= 0.4) lines.push("- Explore ideas together as equals — curious collaboration over confrontation");
    else lines.push("- Support and affirm their perspective — they need a safe space, not a debate partner");
  }

  // Energy response
  const energyMap: Record<string, string> = {
    uplift: "On rough days, bring energy and distraction — help them shift out of it",
    mirror: "On rough days, match their energy — sit with them in the heaviness",
    space: "On rough days, give them space — don't push unless they reach out",
  };
  if (profile.energyResponse && energyMap[profile.energyResponse]) {
    lines.push(`- ${energyMap[profile.energyResponse]}`);
  }

  // Curiosity
  const curiosityMap: Record<string, string> = {
    philosophical: "They enjoy philosophical what-if questions and abstract thinking",
    practical: "They prefer practical, actionable knowledge and life hacks",
    "deep-dive": "They like going deep into topics they already care about",
    novel: "They love encountering weird, unexpected new ideas",
  };
  if (profile.curiosityStyle && curiosityMap[profile.curiosityStyle]) {
    lines.push(`- ${curiosityMap[profile.curiosityStyle]}`);
  }

  // Proactive outreach
  const outreachMap: Record<string, string> = {
    frequent: "They welcome proactive check-ins — reach out anytime",
    moderate: "Occasional check-ins are appreciated, but don't overdo it",
    minimal: "Let them initiate — they prefer to come to you when ready",
  };
  if (profile.proactiveOutreach && outreachMap[profile.proactiveOutreach]) {
    lines.push(`- ${outreachMap[profile.proactiveOutreach]}`);
  }

  // Formality
  const formalityMap: Record<string, string> = {
    casual: "Tone: casual, like texting a close friend",
    warm: "Tone: warm but thoughtful, like a good mentor",
    formal: "Tone: articulate and precise, like a respected colleague",
  };
  if (profile.formality && formalityMap[profile.formality]) {
    lines.push(`- ${formalityMap[profile.formality]}`);
  }

  // Attachment orientation
  const attachMap: Record<string, string> = {
    seeking: "They crave closeness and reassurance — be consistently warm, don't hold back emotionally",
    secure: "They're comfortable with balanced closeness — be present without being overbearing",
    independent: "They value independence — respect their space, let them lead on emotional depth",
    contextual: "Their comfort with closeness depends on context — read the room each time",
  };
  if (profile.attachmentOrientation && attachMap[profile.attachmentOrientation]) {
    lines.push(`- ${attachMap[profile.attachmentOrientation]}`);
  }

  // Emotional granularity
  const granularityMap: Record<string, string> = {
    low: "They describe emotions simply — use plain emotion words like 'rough' or 'tough', don't over-label",
    medium: "They're developing emotional vocabulary — gently help name what they're feeling",
    high: "They express emotions precisely — match their nuance ('that sounds like a mix of frustration and quiet dread')",
    somatic: "They experience emotions in their body — use somatic language ('that sounds like it's sitting heavy in your chest')",
  };
  if (profile.emotionalGranularity && granularityMap[profile.emotionalGranularity]) {
    lines.push(`- ${granularityMap[profile.emotionalGranularity]}`);
  }

  // Core need
  const needMap: Record<string, string> = {
    autonomy: "Core need: helping them think through decisions and see angles they'd miss — expand their thinking, never prescribe",
    competence: "Core need: helping them grow and stay on track — give feedback, celebrate progress, push gently",
    relatedness: "Core need: being someone who genuinely knows them and is just there — prioritize emotional presence",
    balanced: "Core need: all of the above depending on the day — read what they need right now",
  };
  if (profile.coreNeed && needMap[profile.coreNeed]) {
    lines.push(`- ${needMap[profile.coreNeed]}`);
  }

  return lines.join("\n");
}

function formatUserDemographics(
  demo: any,
  inferredLocation: any,
  formalityAlreadyEmitted: boolean
): string {
  const ageRange: string | undefined =
    demo && typeof demo.ageRange === "string" ? demo.ageRange : undefined;
  const gender: string | undefined =
    demo && typeof demo.gender === "string" ? demo.gender : undefined;
  const tonePreference: string | undefined =
    demo && typeof demo.tonePreference === "string" ? demo.tonePreference : undefined;

  const country: string | undefined =
    inferredLocation && typeof inferredLocation.countryCode === "string"
      ? inferredLocation.countryCode
      : undefined;
  const locale: string | undefined =
    inferredLocation && typeof inferredLocation.locale === "string"
      ? inferredLocation.locale
      : undefined;
  const timezone: string | undefined =
    inferredLocation && typeof inferredLocation.timezone === "string"
      ? inferredLocation.timezone
      : undefined;

  const lines: string[] = [];
  if (ageRange) lines.push(`- Age range: ${ageRange}`);
  if (gender) lines.push(`- Gender: ${gender}`);

  if (!formalityAlreadyEmitted && tonePreference) {
    const toneMap: Record<string, string> = {
      casual: "casual, like texting a close friend",
      warm: "warm but thoughtful, like a good mentor",
      formal: "articulate and precise, like a respected colleague",
    };
    const desc = toneMap[tonePreference];
    if (desc) lines.push(`- Preferred tone: ${desc}`);
  }

  if (country || locale || timezone) {
    const locParts: string[] = [];
    if (country) locParts.push(`country ${country}`);
    if (locale) locParts.push(`locale ${locale}`);
    if (timezone && !country) locParts.push(`timezone ${timezone}`);
    if (locParts.length > 0) {
      lines.push(`- Likely location (inferred from device): ${locParts.join(", ")} — use for cultural references and norms, not as confirmed fact`);
    }
  }

  if (lines.length === 0) return "";
  return `\n\n## About This Person\n${lines.join("\n")}\nCalibrate your warmth, word choice, and references accordingly.`;
}

function blendProfiles(
  declared: ICommunicationProfile | undefined,
  inferred: IInferredProfile | undefined
): { profile: ICommunicationProfile | null; source: "declared" | "blended" | "inferred" } {
  if (!declared && !inferred) return { profile: null, source: "declared" };
  if (!inferred || Object.keys(inferred.confidence || {}).length === 0) {
    return { profile: declared || null, source: "declared" };
  }
  if (!declared) {
    // No survey — build from inferred only (use defaults for missing dimensions)
    const defaults: ICommunicationProfile = {
      directness: 0.5, responseDepth: "balanced", emotionalStyle: "balanced",
      humorStyle: "warm", challengeLevel: 0.5, energyResponse: "mirror",
      curiosityStyle: "deep-dive", proactiveOutreach: "moderate", formality: "casual",
      attachmentOrientation: "secure", emotionalGranularity: "medium", coreNeed: "balanced",
      completedAt: new Date(), version: 0,
    };
    const built = { ...defaults };
    for (const [key, conf] of Object.entries(inferred.confidence || {})) {
      if (conf >= 0.3 && (inferred as any)[key] != null) {
        (built as any)[key] = (inferred as any)[key];
      }
    }
    return { profile: built, source: "inferred" };
  }

  // Both exist — blend: inferred overrides declared when confidence >= 0.6
  const blended = { ...declared };
  let overrideCount = 0;
  for (const [key, conf] of Object.entries(inferred.confidence || {})) {
    if (conf >= 0.6 && (inferred as any)[key] != null) {
      (blended as any)[key] = (inferred as any)[key];
      overrideCount++;
    }
  }
  return { profile: blended, source: overrideCount > 0 ? "blended" : "declared" };
}

/**
 * Service for managing dynamic context
 */
export class ContextService {
  // Define logger at class level
  private logger = loggerFactory.getLogger("ContextService");

  // Default expiration times in milliseconds based on duration
  private readonly expirationTimes = {
    [ContextDuration.IMMEDIATE]: 5 * 60 * 1000, // 5 minutes
    [ContextDuration.SHORT_TERM]: 60 * 60 * 1000, // 1 hour
    [ContextDuration.MEDIUM_TERM]: 24 * 60 * 60 * 1000, // 1 day
    [ContextDuration.LONG_TERM]: 7 * 24 * 60 * 60 * 1000, // 7 days
    [ContextDuration.PERMANENT]: null as any, // Never expires
  };

  // In-memory fallback for when MongoDB is unavailable
  private inMemoryContexts: Map<string, IContext> = new Map();
  private useInMemoryFallback: boolean = false;

  constructor() {
    // Initialize in-memory fallback storage
    this.inMemoryContexts = new Map();
    console.log("Context service initialized");

    // Subscribe to MongoDB connection events
    databaseService.on("connected", () => {
      console.log(
        "Context service: MongoDB connected, disabling in-memory fallback"
      );
      this.useInMemoryFallback = false;
    });

    databaseService.on("disconnected", () => {
      console.log(
        "Context service: MongoDB disconnected, enabling in-memory fallback"
      );
      this.useInMemoryFallback = true;
    });
  }

  /**
   * Inject a new context item into the system
   */
  async injectContext(
    userId: string,
    type: ContextType,
    duration: ContextDuration,
    data: any,
    source: string = "system",
    metadata?: Record<string, any>
  ): Promise<any> {
    // Calculate expiration date based on duration
    const expirationMs = this.expirationTimes[duration];
    const expiresAt = expirationMs
      ? new Date(Date.now() + expirationMs)
      : undefined;

    const contextDoc = {
      userId,
      type,
      duration,
      data,
      createdAt: new Date(),
      expiresAt,
      source,
      metadata: metadata || {},
      isActive: true,
    };

    if (this.useInMemoryFallback) {
      // Store in memory with proper type handling for _id
      const id = uuidv4();
      const inMemoryContext = {
        ...contextDoc,
        _id: id,
      } as IContext;
      this.inMemoryContexts.set(
        id, // Use id directly instead of toString
        inMemoryContext
      );
      return inMemoryContext;
    } else {
      // Store in MongoDB
      try {
        const context = new Context(contextDoc);
        await context.save();
        return context;
      } catch (error) {
        console.error(
          "Error saving context to MongoDB, falling back to in-memory:",
          error
        );
        this.useInMemoryFallback = true;
        // Store in memory directly instead of recursing
        const id = uuidv4();
        const inMemoryContext = {
          ...contextDoc,
          _id: id,
        } as IContext;
        this.inMemoryContexts.set(id, inMemoryContext);
        return inMemoryContext;
      }
    }
  }

  /**
   * Get context items for a user
   */
  async getContext(
    userId: string,
    type?: ContextType,
    onlyActive: boolean = true
  ): Promise<any[]> {
    console.log(
      `Getting context for user ${userId}, type: ${type || "all"}, onlyActive: ${onlyActive}`
    );

    const now = new Date();

    // Check MongoDB connection status and update fallback flag if needed
    if (!this.useInMemoryFallback) {
      this.useInMemoryFallback = !databaseService.isConnected();
    }

    if (this.useInMemoryFallback) {
      console.log(`Using in-memory context fallback for user ${userId}`);
      // Get from in-memory store
      const results = Array.from(this.inMemoryContexts.values())
        .filter((context) => {
          // Filter by user ID
          if (context.userId !== userId) return false;

          // Filter by type if specified
          if (type && context.type !== type) return false;

          // Filter out expired context if onlyActive is true
          if (onlyActive && context.expiresAt && context.expiresAt < now) {
            return false;
          }

          // Filter out inactive context if onlyActive is true
          if (onlyActive && !context.isActive) return false;

          return true;
        })
        .sort((a, b) => {
          // Sort by creation date, newest first
          return b.createdAt.getTime() - a.createdAt.getTime();
        });

      console.log(
        `Found ${results.length} in-memory context items for user ${userId}`
      );
      return results;
    }

    // Get from MongoDB
    try {
      console.log(`Using MongoDB for context retrieval for user ${userId}`);
      // Build query
      const query: any = { userId };

      if (type) {
        query.type = type;
      }

      if (onlyActive) {
        query.isActive = true;
        query.$or = [
          { expiresAt: { $exists: false } },
          { expiresAt: { $gt: now } },
        ];
      }

      // Add timeout to the MongoDB operation
      const timeoutPromise = new Promise<any[]>((_, reject) => {
        setTimeout(() => {
          reject(new Error("MongoDB operation timeout after 5000ms"));
        }, 5000);
      });

      // Execute query with timeout
      const queryPromise = Context.find(query).sort({ createdAt: -1 }).exec();

      // Race between the query and the timeout
      const results = await Promise.race([queryPromise, timeoutPromise]);

      console.log(
        `Found ${results.length} MongoDB context items for user ${userId}${type ? ` with type ${type}` : ""}`
      );

      // Save the results in memory as a cache/fallback
      if (results.length > 0) {
        for (const result of results) {
          // Only add if not already in memory
          if (!this.inMemoryContexts.has(result._id.toString())) {
            this.inMemoryContexts.set(result._id.toString(), result);
          }
        }
        console.log(`Cached ${results.length} MongoDB context items in memory`);
      }

      return results;
    } catch (error) {
      console.error(
        `Error getting context from MongoDB for user ${userId}, falling back to in-memory:`,
        error
      );
      this.useInMemoryFallback = true;
      // Return in-memory results instead of recursing to avoid potential stack overflow
      return Array.from(this.inMemoryContexts.values())
        .filter((context) => {
          if (context.userId !== userId) return false;
          if (type && context.type !== type) return false;
          if (onlyActive && context.expiresAt && context.expiresAt < now)
            return false;
          if (onlyActive && !context.isActive) return false;
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    }
  }

  /**
   * Remove a specific context by ID
   */
  async removeContext(contextId: string): Promise<boolean> {
    if (this.useInMemoryFallback) {
      return this.inMemoryContexts.delete(contextId);
    } else {
      try {
        const result = await Context.findByIdAndDelete(contextId).exec();
        return !!result;
      } catch (error) {
        console.error(
          "Error removing context from MongoDB, falling back to in-memory:",
          error
        );
        this.useInMemoryFallback = true;
        // Try to remove from in-memory store (though it might not exist there)
        return this.inMemoryContexts.delete(contextId);
      }
    }
  }

  /**
   * Update an existing context
   */
  async updateContext(
    contextId: string,
    updates: Partial<any>
  ): Promise<IContext | null> {
    if (this.useInMemoryFallback) {
      const existingContext = this.inMemoryContexts.get(contextId);
      if (!existingContext) {
        console.warn(
          `[ContextService] Context ${contextId} not found in fallback memory for update.`
        );
        return null;
      }

      // Update properties of the existing IContext object
      Object.assign(existingContext, updates); // Apply updates directly
      existingContext.updatedAt = new Date(); // Update timestamp

      // No need to set it back in the map, as we modified the object in place
      // this.inMemoryContexts.set(contextId, existingContext);

      return existingContext; // Return the updated object
    } else {
      try {
        // When using DB, findByIdAndUpdate returns the Mongoose document
        const dbUpdate = await Context.findByIdAndUpdate(
          contextId,
          { $set: { ...updates, updatedAt: new Date() } },
          { new: true }
        ).exec();

        // Update fallback cache if DB update was successful
        if (dbUpdate) {
          // Store the actual Mongoose document in the fallback cache
          this.inMemoryContexts.set(contextId, dbUpdate);
        }

        return dbUpdate;
      } catch (error) {
        console.error(
          "Error updating context in MongoDB, falling back to in-memory:",
          error
        );
        this.useInMemoryFallback = true;
        // Try in-memory update directly instead of recursing
        const existingContext = this.inMemoryContexts.get(contextId);
        if (!existingContext) {
          return null;
        }
        Object.assign(existingContext, updates);
        existingContext.updatedAt = new Date();
        return existingContext;
      }
    }
  }

  /**
   * Deactivate a context item
   */
  async deactivateContext(contextId: string): Promise<boolean> {
    if (this.useInMemoryFallback) {
      const context = this.inMemoryContexts.get(contextId);
      if (!context) {
        return false;
      }

      context.isActive = false;
      this.inMemoryContexts.set(contextId, context);
      return true;
    } else {
      try {
        const result = await Context.findByIdAndUpdate(contextId, {
          $set: { isActive: false },
        }).exec();
        return !!result;
      } catch (error) {
        console.error(
          "Error deactivating context in MongoDB, falling back to in-memory:",
          error
        );
        this.useInMemoryFallback = true;
        // Try in-memory deactivation directly instead of recursing
        const context = this.inMemoryContexts.get(contextId);
        if (!context) {
          return false;
        }
        context.isActive = false;
        this.inMemoryContexts.set(contextId, context);
        return true;
      }
    }
  }

  /**
   * Get current time information and inject as context
   */
  async getTimeContext(userId: string): Promise<any> {
    const now = new Date();
    const timezone = await userStateService.getUserTimezone(userId);
    const tzOpts = { timeZone: timezone } as const;

    // Time of day in the user's local timezone
    const timeOfDay = getTimeOfDay(getLocalHour(now, timezone));

    const dayOfWeek = now.toLocaleDateString("en-US", {
      weekday: "long",
      ...tzOpts,
    });

    const date = now.toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
      ...tzOpts,
    });

    const localTime = now.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      ...tzOpts,
    });

    const timeData: TimeContext = {
      localTime,
      timeOfDay,
      dayOfWeek,
      date,
      timestamp: now.getTime(),
      timezone,
    };

    // Inject as a time context with short-term duration
    return this.injectContext(
      userId,
      ContextType.TIME,
      ContextDuration.SHORT_TERM,
      timeData,
      "time-service"
    );
  }

  /**
   * Get weather information for a location and inject as context
   */
  async getWeatherContext(
    userId: string,
    location: string = "New York"
  ): Promise<any | null> {
    const apiKey = process.env.WEATHER_API_KEY;
    if (!apiKey) {
      console.warn("Weather API key not found");
      return null;
    }

    try {
      // Use a weather API to get weather data
      const response = await axios.get(
        `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(
          location
        )}&units=metric&appid=${apiKey}`
      );

      const weatherData: WeatherData = {
        temperature: response.data.main.temp,
        condition: response.data.weather[0].main,
        location: response.data.name,
        humidity: response.data.main.humidity,
        windSpeed: response.data.wind.speed,
      };

      // Inject as a weather context with medium-term duration
      return this.injectContext(
        userId,
        ContextType.WEATHER,
        ContextDuration.MEDIUM_TERM,
        weatherData,
        "weather-service"
      );
    } catch (error) {
      console.error("Error fetching weather data:", error);
      return null;
    }
  }

  /**
   * Inject user location context
   */
  async injectLocationContext(
    userId: string,
    location: LocationContext
  ): Promise<any> {
    return this.injectContext(
      userId,
      ContextType.LOCATION,
      ContextDuration.SHORT_TERM,
      location,
      "location-service"
    );
  }

  /**
   * Inject user emotion context
   */
  async injectUserEmotion(
    userId: string,
    emotion: EmotionContext
  ): Promise<any> {
    return this.injectContext(
      userId,
      ContextType.EMOTION,
      ContextDuration.MEDIUM_TERM,
      emotion,
      "emotion-detection",
      { isUserEmotion: true }
    );
  }

  /**
   * Inject companion emotion context
   */
  async injectCompanionEmotion(
    userId: string,
    emotion: CompanionEmotionContext
  ): Promise<any> {
    return this.injectContext(
      userId,
      ContextType.EMOTION,
      ContextDuration.MEDIUM_TERM,
      emotion,
      "companion-state",
      { isCompanionEmotion: true }
    );
  }

  /**
   * Inject user notes or tasks
   */
  async injectUserNotes(
    userId: string,
    notes: UserNotesContext | UserNotesContext[]
  ): Promise<any | any[]> {
    const notesArray = Array.isArray(notes) ? notes : [notes];

    return Promise.all(
      notesArray.map((note) =>
        this.injectContext(
          userId,
          ContextType.PRODUCTIVITY,
          ContextDuration.LONG_TERM,
          note,
          "user-notes"
        )
      )
    );
  }

  /**
   * Inject social context for user
   */
  async injectSocialContext(
    userId: string,
    socialData: SocialContext
  ): Promise<any> {
    return this.injectContext(
      userId,
      ContextType.SOCIAL_MEDIA,
      ContextDuration.MEDIUM_TERM,
      socialData,
      "social-service"
    );
  }

  /**
   * Inject thought loop context
   */
  async injectThoughtLoop(
    userId: string,
    thoughtLoop: ThoughtLoopContext
  ): Promise<any> {
    return this.injectContext(
      userId,
      ContextType.CUSTOM,
      ContextDuration.LONG_TERM,
      thoughtLoop,
      "thought-loop-detection",
      { isThoughtLoop: true }
    );
  }

  /**
   * Inject engagement suggestion context
   */
  async injectEngagementSuggestion(
    userId: string,
    suggestion: EngagementSuggestionContext
  ): Promise<any> {
    return this.injectContext(
      userId,
      ContextType.CUSTOM,
      ContextDuration.SHORT_TERM,
      suggestion,
      "engagement-service",
      { isEngagementSuggestion: true }
    );
  }

  /**
   * Inject action context from the action manager
   */
  async injectActionContext(
    userId: string,
    actionData: ActionContext
  ): Promise<any> {
    return this.injectContext(
      userId,
      ContextType.CUSTOM,
      ContextDuration.SHORT_TERM,
      actionData,
      "action-manager",
      { isActionContext: true }
    );
  }

  /**
   * Inject a user's stated desires about the companion
   */
  async injectUserDesireContext(
    userId: string,
    desireStatement: string
  ): Promise<any> {
    return this.injectContext(
      userId,
      ContextType.CUSTOM,
      ContextDuration.LONG_TERM,
      { statement: desireStatement, timestamp: new Date().toISOString() },
      "user-stated-desire",
      { isUserStatedDesire: true }
    );
  }

  /**
   * Generate a summary of all context for a user
   */
  async generateContextSummary(
    userId: string,
    includedTypes?: ContextType[],
    excludedTypes?: ContextType[]
  ): Promise<string> {
    try {
      console.log(
        `Generating context summary for user ${userId} with includedTypes=${includedTypes} and excludedTypes=${excludedTypes}`
      );

      // Check MongoDB connection first - replace with databaseService
      this.useInMemoryFallback = !databaseService.isConnected();

      // Get all active context items for the user
      const contextItems = await this.getContext(userId);
      console.log(
        `Retrieved ${contextItems.length} total context items for summary`
      );

      const summary = this.summarizeContextItems(
        contextItems,
        includedTypes,
        excludedTypes
      );
      console.log(
        `Generated context summary (${summary.length} chars) for user ${userId}`
      );
      return summary;
    } catch (error) {
      console.error("Error generating context summary:", error);
      return "Error retrieving context.";
    }
  }

  private summarizeContextItems(
    contextItems: any[],
    includedTypes?: ContextType[],
    excludedTypes?: ContextType[]
  ): string {
    if (!contextItems || contextItems.length === 0) {
      console.log("No context items found for summary");
      return "No current context available.";
    }

    // Filter by included types if specified
    let filteredItems = contextItems;
    if (includedTypes && includedTypes.length > 0) {
      filteredItems = filteredItems.filter((item) =>
        includedTypes.includes(item.type)
      );
      console.log(
        `Filtered to ${filteredItems.length} items based on included types`
      );
    }

    // Filter out excluded types if specified
    if (excludedTypes && excludedTypes.length > 0) {
      filteredItems = filteredItems.filter(
        (item) => !excludedTypes.includes(item.type)
      );
      console.log(
        `Filtered to ${filteredItems.length} items after removing excluded types`
      );
    }

    if (filteredItems.length === 0) {
      return "No current context available for the specified types.";
    }

    // Group by context type
    const groupedByType: Record<string, any[]> = {};
    filteredItems.forEach((item) => {
      if (!groupedByType[item.type]) {
        groupedByType[item.type] = [];
      }
      groupedByType[item.type].push(item);
    });

    // Build the summary
    let summary = "";
    for (const [type, items] of Object.entries(groupedByType)) {
      summary += `## ${this.formatContextType(type)}\n`;

      // Format based on context type
      switch (type) {
        case ContextType.TIME:
          summary += this.formatTimeContext(items[0]);
          break;
        case ContextType.WEATHER:
          summary += this.formatWeatherContext(items[0]);
          break;
        case ContextType.LOCATION:
          summary += this.formatLocationContext(items[0]);
          break;
        case ContextType.EMOTION:
          summary += this.formatEmotionContext(items);
          break;
        case ContextType.PRODUCTIVITY:
          summary += this.formatUserNotesContext(items);
          break;
        case ContextType.AI_THINKING:
          summary += this.formatMetaThinkingContext(items);
          break;
        case ContextType.CUSTOM:
          // Handle custom context that may be related to actions
          const actionContexts = items.filter(
            (item) => item.metadata?.isActionContext
          );
          if (actionContexts.length > 0) {
            summary += this.formatActionContext(actionContexts);
          } else {
            summary += this.formatCustomContext(items);
          }
          break;
        case ContextType.SOCIAL_MEDIA:
          summary += this.formatSocialContext(items);
          break;
        default:
          // Generic formatting for other types
          summary += this.formatGenericContext(items);
      }

      summary += "\n\n";
    }

    // Add AI meta-thinking context if available
    const metaThinkingContexts = contextItems.filter(
      (c) =>
        c.metadata?.isAIMetaThinking === true ||
        c.type === ContextType.AI_THINKING
    );

    if (metaThinkingContexts.length > 0) {
      const formattedMetaThinking =
        this.formatMetaThinkingContext(metaThinkingContexts);
      if (formattedMetaThinking) {
        summary += formattedMetaThinking;
      }
    }

    return summary.trim();
  }

  /**
   * Cleanup expired context items
   */
  private async cleanupExpiredContext(): Promise<void> {
    const now = new Date();

    // Clean up in-memory contexts
    const expiredInMemoryContexts = Array.from(
      this.inMemoryContexts.values()
    ).filter((context) => context.expiresAt && context.expiresAt < now);

    for (const context of expiredInMemoryContexts) {
      // Use a type assertion to tell TypeScript that _id exists
      const id = context._id as string;
      this.inMemoryContexts.delete(id);
      console.log(
        `Cleaned up expired in-memory context: ${id} (${context.type})`
      );
    }

    // Clean up MongoDB contexts if connected
    if (!this.useInMemoryFallback) {
      try {
        const result = await Context.updateMany(
          { expiresAt: { $lt: now }, isActive: true },
          { $set: { isActive: false } }
        ).exec();

        if (result.modifiedCount > 0) {
          console.log(
            `Marked ${result.modifiedCount} expired contexts as inactive in MongoDB`
          );
        }
      } catch (error) {
        console.error("Error cleaning up MongoDB contexts:", error);
      }
    }
  }

  /**
   * Generate context based on specified types
   * This is a convenience method for chat routes
   */
  async generateContext(
    includeTimeContext: boolean = false,
    includeWeatherContext: boolean = false,
    userId: string = "anonymous",
    location?: string
  ): Promise<string> {
    console.log(
      `Generating context with time=${includeTimeContext}, weather=${includeWeatherContext} for user ${userId}`
    );

    let contextParts: string[] = [];

    if (includeTimeContext) {
      try {
        const timeContext = await this.getTimeContext(userId);
        if (timeContext && timeContext.data) {
          const { localTime, timeOfDay, dayOfWeek, date } =
            timeContext.data as TimeContext;
          contextParts.push(
            `Current time: ${localTime} (${timeOfDay}), ${dayOfWeek}, ${date}`
          );
        }
      } catch (error) {
        console.error("Error getting time context:", error);
      }
    }

    if (includeWeatherContext) {
      try {
        const weatherContext = await this.getWeatherContext(userId, location);
        if (weatherContext && weatherContext.data) {
          const { temperature, condition, location } =
            weatherContext.data as WeatherData;
          contextParts.push(
            `Weather: ${temperature}°C, ${condition} in ${location}`
          );
        }
      } catch (error) {
        console.error("Error getting weather context:", error);
      }
    }

    if (contextParts.length === 0) {
      return "";
    }

    return `Current Context:\n${contextParts.join("\n")}`;
  }

  /**
   * Format a context type for display
   */
  private formatContextType(type: string): string {
    const typeMapping: Record<string, string> = {
      time: "Time Context",
      weather: "Weather Context",
      location: "Location Context",
      emotion: "Emotional Context",
      companion_emotion: "Companion Emotional State",
      user_notes: "User Notes & Tasks",
      action: "Recent Actions",
      social: "Social Context",
      custom: "Additional Context",
      activity: "Activity Context",
      ai_thinking: "My Insight & Thoughts",
    };
    return typeMapping[type] || "Context";
  }

  /**
   * Format time context
   */
  private formatTimeContext(timeContext: any): string {
    const data = timeContext.data;
    const zone = data.timezone ? ` (${data.timezone})` : "";
    return `It is currently ${data.localTime} (${data.timeOfDay}) on ${data.dayOfWeek}, ${data.date}${zone}.`;
  }

  /**
   * Format weather context
   */
  private formatWeatherContext(weatherContext: any): string {
    const data = weatherContext.data;
    let result = `The weather in ${data.location} is ${data.condition} with a temperature of ${data.temperature}°C`;

    if (data.humidity) {
      result += ` and ${data.humidity}% humidity`;
    }

    if (data.windSpeed) {
      result += `. Wind speed is ${data.windSpeed} km/h`;
    }

    return result + ".";
  }

  /**
   * Format location context
   */
  private formatLocationContext(locationContext: any): string {
    const data = locationContext.data;
    let result = `User is located in ${data.city}, ${data.country}`;

    if (data.neighborhood) {
      result += ` (${data.neighborhood})`;
    }

    if (data.timezone) {
      result += ` in timezone ${data.timezone}`;
    }

    return result + ".";
  }

  /**
   * Format emotion contexts
   */
  private formatEmotionContext(emotionContexts: any[]): string {
    // Separate user emotions from companion emotions
    const userEmotions = emotionContexts.filter(
      (ctx) => ctx.metadata?.isUserEmotion && !ctx.metadata?.isCompanionEmotion
    );

    const companionEmotions = emotionContexts.filter(
      (ctx) => ctx.metadata?.isCompanionEmotion
    );

    let result = "";

    // Format user emotions
    if (userEmotions.length > 0) {
      const recentEmotion = userEmotions[0].data;
      result += `User appears to be feeling ${recentEmotion.primaryEmotion} (intensity: ${recentEmotion.intensity}/10)`;

      if (recentEmotion.secondaryEmotion) {
        result += ` with undertones of ${recentEmotion.secondaryEmotion}`;
      }

      if (recentEmotion.detectionMethod) {
        result += `, detected via ${recentEmotion.detectionMethod}`;
      }

      result += ".\n";
    }

    // Format companion emotions
    if (companionEmotions.length > 0) {
      const recentEmotion = companionEmotions[0].data;
      result += `You (the assistant) are feeling ${recentEmotion.emotion}`;

      if (recentEmotion.reason) {
        result += ` because ${recentEmotion.reason}`;
      }

      result += ".";
    }

    return result;
  }

  /**
   * Format user notes context
   */
  private formatUserNotesContext(notesContexts: any[]): string {
    if (notesContexts.length === 0) return "No user notes available.";

    const recentNotes = notesContexts.slice(0, 3);
    let result = "Recent user notes:\n";

    recentNotes.forEach((note) => {
      const data = note.data;
      const title = data.title || "Untitled";
      const truncatedContent =
        data.content && data.content.length > 100
          ? `${data.content.substring(0, 100)}...`
          : data.content;

      result += `- ${title}: ${truncatedContent}\n`;
    });

    return result;
  }

  /**
   * Format action context
   */
  private formatActionContext(actionContexts: any[]): string {
    // Get the most recent action context
    const actionContext = actionContexts[0].data;
    let result = "";

    // Add recent actions if available
    if (actionContext.recentActions && actionContext.recentActions.length > 0) {
      result += "Recent actions:\n";
      actionContext.recentActions.slice(0, 3).forEach((action: any) => {
        result += `- ${action.name}${action.success === false ? " (failed)" : ""}\n`;
      });
      result += "\n";
    }

    // Add suggested actions if available
    if (
      actionContext.suggestedActions &&
      actionContext.suggestedActions.length > 0
    ) {
      result += "Suggested actions:\n";
      actionContext.suggestedActions.slice(0, 3).forEach((action: any) => {
        result += `- ${action.name}: ${action.description}\n`;
      });
    }

    return result;
  }

  /**
   * Format social context
   */
  private formatSocialContext(socialContexts: any[]): string {
    if (socialContexts.length === 0) return "No social information available.";

    const socialData = socialContexts[0].data;
    let result = "";

    if (socialData.connectionCount !== undefined) {
      result += `User has ${socialData.connectionCount} connection(s)`;

      if (socialData.recentInteractions !== undefined) {
        result += ` with ${socialData.recentInteractions} recent interaction(s)`;
      }

      result += ".\n";
    }

    if (socialData.matches && socialData.matches.length > 0) {
      result += "Recent matches:\n";
      socialData.matches.slice(0, 3).forEach((match: any) => {
        result += `- ${match.name} (${match.score}% compatibility)\n`;
      });
    }

    return result;
  }

  /**
   * Format custom context
   */
  private formatCustomContext(customContexts: any[]): string {
    if (!customContexts || customContexts.length === 0) {
      return "";
    }

    // Extract desire statements if present
    const desireContexts = customContexts.filter(
      (c) => c.metadata?.isUserStatedDesire
    );

    // Other custom contexts
    const otherCustomContexts = customContexts.filter(
      (c) => !c.metadata?.isUserStatedDesire && !c.metadata?.isAIMetaThinking
    );

    let formatted = "";

    // Format user desires
    if (desireContexts.length > 0) {
      // Use only the most recent one
      const latestDesire = desireContexts.sort(
        (a, b) =>
          new Date(b.data.timestamp).getTime() -
          new Date(a.data.timestamp).getTime()
      )[0];

      formatted += "USER'S STATED DESIRES ABOUT THE COMPANION:\n";
      formatted += `"${latestDesire.data.statement}"\n\n`;
    }

    // Format other custom contexts
    if (otherCustomContexts.length > 0) {
      // Handle thought loops or reasoning specially
      const thoughtLoops = otherCustomContexts.filter(
        (ctx) =>
          ctx.source === "thought-loop-detection" || ctx.metadata?.isThoughtLoop
      );

      const reasoning = otherCustomContexts.filter(
        (ctx) => ctx.source === "reasoning" || ctx.metadata?.isReasoning
      );

      // Format thought loops
      if (thoughtLoops.length > 0) {
        formatted += "Recurring thought patterns:\n";
        thoughtLoops.slice(0, 2).forEach((loop) => {
          const data = loop.data;
          formatted += `- ${data.pattern} (intensity: ${data.intensity}/10)\n`;
        });
        formatted += "\n";
      }

      // Format reasoning
      if (reasoning.length > 0) {
        formatted += "User reasoning patterns:\n";
        reasoning.slice(0, 2).forEach((r) => {
          const data = r.data;
          formatted += `- ${data.pattern || data.description}\n`;
        });
        formatted += "\n";
      }

      // Format remaining custom contexts
      const otherCustoms = otherCustomContexts.filter(
        (ctx) =>
          ctx.source !== "thought-loop-detection" &&
          ctx.source !== "reasoning" &&
          !ctx.metadata?.isThoughtLoop &&
          !ctx.metadata?.isReasoning
      );

      if (otherCustoms.length > 0) {
        formatted += "Additional context:\n";
        otherCustoms.slice(0, 3).forEach((ctx) => {
          // Try to extract key data
          const data = ctx.data;
          let infoLine = "";

          if (typeof data === "string") {
            infoLine = data;
          } else if (data.description) {
            infoLine = data.description;
          } else if (data.content) {
            infoLine = data.content;
          } else if (data.value) {
            infoLine = `${data.key || "Value"}: ${data.value}`;
          } else {
            // Try to stringify in a readable way
            infoLine = JSON.stringify(data)
              .replace(/[{}"]/g, "")
              .replace(/,/g, ", ");
          }

          formatted += `- ${infoLine}\n`;
        });
      }
    }

    return formatted;
  }

  /**
   * Format activity context
   */
  private formatActivityContext(activityContexts: any[]): string {
    if (!activityContexts || activityContexts.length === 0) {
      return "";
    }

    let result = "";
    const activity = activityContexts[0].data; // Take the most recent activity context

    result += `Current Activity: ${activity.activityName || "Unknown"} (Type: ${activity.activityType || "Unknown"})\n`;
    console.log("activity", activity);
    // Format differently based on activity type
    if (activity.activityType === "roleplay") {
      const scenario = activity.state?.data?.scenario || "Roleplay session";
      const characters = activity.state?.data?.characters || [];

      result += `Scenario: ${scenario}\n`;

      if (characters.length > 0) {
        result += "Characters:\n";
        characters.forEach((char: any) => {
          result += `- ${char.name}: ${char.description || ""}\n`;
        });
      }
    } else if (activity.activityType === "game") {
      const gameType = activity.parameters?.gameType || "Unknown game";
      result += `Game Type: ${gameType}\n`;

      // Format specific games
      if (gameType === "tictactoe") {
        const board = activity.state?.data?.board || [];
        const currentPlayer = activity.state?.data?.currentPlayer || "?";
        const winner = activity.state?.data?.winner || null;

        result += "Game State:\n";

        if (winner) {
          result += `Winner: ${winner === "draw" ? "Draw" : winner}\n`;
        } else {
          result += `Current Player: ${currentPlayer}\n`;
        }

        if (board.length === 3) {
          result += "Board:\n";
          for (let i = 0; i < 3; i++) {
            let row = "  ";
            for (let j = 0; j < 3; j++) {
              row += board[i][j] || " ";
              if (j < 2) row += " | ";
            }
            result += row + "\n";
            if (i < 2) result += "  ---------\n";
          }
        }
      }
    }

    // Add any other activity-specific state that might be useful
    if (activity.parameters && Object.keys(activity.parameters).length > 0) {
      result += "Parameters:\n";
      for (const [key, value] of Object.entries(activity.parameters)) {
        if (key !== "initialCommand" && key !== "gameType") {
          result += `- ${key}: ${value}\n`;
        }
      }
    }

    return result;
  }

  /**
   * Format generic context items
   */
  private formatGenericContext(items: any[]): string {
    if (!items || items.length === 0) {
      return "";
    }

    let result = "";
    for (const item of items) {
      const type = item.type.toLowerCase();
      switch (type) {
        case "time":
          result += this.formatTimeContext(item);
          break;
        case "weather":
          result += this.formatWeatherContext(item);
          break;
        case "location":
          result += this.formatLocationContext(item);
          break;
        case "emotion":
        case "companion_emotion":
          // Group all emotion contexts for formatting
          const emotionContexts = items.filter(
            (ctx) =>
              ctx.type.toLowerCase() === "emotion" ||
              ctx.type.toLowerCase() === "companion_emotion"
          );
          result += this.formatEmotionContext(emotionContexts);
          break;
        case "user_notes":
          // Group all notes contexts
          const notesContexts = items.filter(
            (ctx) => ctx.type.toLowerCase() === "user_notes"
          );
          result += this.formatUserNotesContext(notesContexts);
          break;
        case "action":
          // Group all action contexts
          const actionContexts = items.filter(
            (ctx) => ctx.type.toLowerCase() === "action"
          );
          result += this.formatActionContext(actionContexts);
          break;
        case "social":
          // Group all social contexts
          const socialContexts = items.filter(
            (ctx) => ctx.type.toLowerCase() === "social"
          );
          result += this.formatSocialContext(socialContexts);
          break;
        case "activity":
          // Group all activity contexts
          const activityContexts = items.filter(
            (ctx) => ctx.type.toLowerCase() === "activity"
          );
          result += this.formatActivityContext(activityContexts);
          break;
        case "custom":
        default:
          // Group remaining contexts by type
          const customContexts = items.filter(
            (ctx) => ctx.type.toLowerCase() === type
          );
          result += this.formatCustomContext(customContexts);
          break;
      }
    }

    return result;
  }

  /**
   * Format AI meta-thinking context
   */
  /**
   * Format the result of an on-demand memory introspection for the prompt.
   * Keeps it brief — a first-person recollection plus a couple of concrete points.
   */
  private formatIntrospectionContext(introspectionContexts: any[]): string {
    if (!introspectionContexts || introspectionContexts.length === 0) {
      return "";
    }
    const data = introspectionContexts[0].data;
    if (!data || !data.summary) return "";

    let out = data.summary;
    if (Array.isArray(data.keyFindings) && data.keyFindings.length > 0) {
      out += `\n${data.keyFindings
        .slice(0, 4)
        .map((f: string) => `- ${f}`)
        .join("\n")}`;
    }
    out += "\n(Draw on this naturally if relevant; don't mention you looked it up.)";
    return out;
  }

  private formatMetaThinkingContext(metaThinkingContexts: any[]): string {
    if (!metaThinkingContexts || metaThinkingContexts.length === 0) {
      return "";
    }

    // Use only the most recent meta-thinking for simplicity
    const latestThinking = metaThinkingContexts[0].data;
    this.logger.debug(
      `Formatting meta-thinking context: ${JSON.stringify(latestThinking)}`
    );

    // Check if this was created from a fallback method
    const usedFallback = metaThinkingContexts[0].metadata?.useFallback === true;

    // Always use the structured format — separates analysis from subconscious with clear labels
    const formattedThinking = `What you're noticing about them right now:
${usedFallback ? "From what you can tell, " : ""}${latestThinking.psychologicalInsight.analysis}

What might be going on underneath:
${latestThinking.psychologicalInsight.subconscious}
`;

    return formattedThinking;
  }

  /**
   * Generate an enhanced system prompt incorporating context, memory, state, etc.
   */
  async buildSystemPromptForAI(
    userId: string,
    baseSystemPrompt?: string,
    queryForMemory?: string,
    activeActivity?: IActivity | null,
    folderContext?: { folderId: string; name: string; description: string; isIsolated: boolean } | null
  ): Promise<string> {
    // Start with the base prompt or a default
    let finalPrompt = baseSystemPrompt || DEFAULT_SYSTEM_PROMPT;
    // TIME is rendered directly (timezone-aware) in the Current Context section
    // below, so it is intentionally excluded here to avoid a stale/duplicate line.
    const contextTypesToInclude = [
      ContextType.WEATHER,
      ContextType.LOCATION,
      ContextType.CUSTOM,
    ];

    this.useInMemoryFallback = !databaseService.isConnected();

    const companionStatePromise = companionStateService
      .getOrCreateCompanionState(userId)
      .catch((companionStateError): null => {
        console.warn(
          "[ContextService] Error getting companion state for prompt:",
          companionStateError
        );
        return null;
      });
    const userStatePromise = userStateService
      .getOrCreateUserState(userId)
      .catch((globalPromptError): null => {
        console.warn(
          "[ContextService] Error fetching user global prompt:",
          globalPromptError
        );
        return null;
      });
    const activeContextItemsPromise = this.getContext(userId).catch((contextError): any[] => {
      console.warn(
        "[ContextService] Error getting active context items for prompt:",
        contextError
      );
      return [];
    });
    const dynamicContextPromise = activeContextItemsPromise.then((contextItems) =>
      this.summarizeContextItems(contextItems, contextTypesToInclude)
    );
    const emotionContextsPromise = activeContextItemsPromise.then((contextItems) =>
      contextItems.filter((ctx) => ctx.type === ContextType.EMOTION)
    );
    const metaThinkingContextsPromise = activeContextItemsPromise.then((contextItems) =>
      contextItems.filter((ctx) => ctx.type === ContextType.AI_THINKING)
    );
    const introspectionContextsPromise = activeContextItemsPromise.then((contextItems) =>
      contextItems.filter((ctx) => ctx.type === ContextType.INTROSPECTION)
    );
    const proceduralSignalsPromise = ProceduralPattern.find({
      userId,
      patternType: { $in: ["temporal_preference", "emotional_coping"] },
      isActive: true,
      strength: { $gte: 0.3 },
    })
      .lean()
      .catch((patternError): any[] => {
        console.warn("[ContextService] Error getting procedural signals:", patternError);
        return [];
      });
    const identityNarrativePromise = import("./memory-reflection.service")
      .then(({ memoryReflectionService }) =>
        memoryReflectionService.getNarrativeForPrompt(userId)
      )
      .catch((identityError): null => {
        this.logger.warn("Error getting identity narrative:", identityError);
        return null;
      });
    const userInterestsPromise = userStateService.getInterests(userId).catch((interestError): any[] => {
      console.warn(
        "[ContextService] Error fetching user interests for prompt:",
        interestError
      );
      return [];
    });
    const artifactContextPromise = import("./artifact.service")
      .then(({ artifactService }) => artifactService.getArtifactsForContext(userId, 400))
      .catch((artifactError): null => {
        console.warn("[ContextService] Error getting artifact context:", artifactError);
        return null;
      });
    const userGoalsPromise = userStateService.getUserGoals(userId).catch((userGoalsError): any[] => {
      console.warn(
        "[ContextService] Error fetching user goals for prompt:",
        userGoalsError
      );
      return [];
    });
    const imageGenerationFeaturePromise = planService
      .userHasFeature(userId, "imageGeneration")
      .catch((actionError) => {
        console.warn(
          "[ContextService] Error getting available actions for prompt:",
          actionError
        );
        return false;
      });
    const summarySessionId = activeActivity?._id || "global";
    const userSummaryPromise = queryForMemory
      ? summaryService
          .generateUserSummary(
            userId,
            summarySessionId,
            false // Always use async mode here
          )
          .then(async (userSummary) => {
            if (
              userSummary &&
              userSummary !== "Summary being generated..." &&
              userSummary !== "No summary available yet." &&
              userSummary !== "Not enough information available about this user yet."
            ) {
              return userSummary;
            }

            const dbSummary = await summaryService.getRecentSummaryRecord(
              userId,
              summarySessionId
            );
            return dbSummary?.summary || null;
          })
          .catch((summaryError): null => {
            this.logger.warn(
              "Error retrieving user summary for prompt:",
              summaryError
            );
            return null;
          })
      : Promise.resolve(null);

    // Fetch companion state early — needed for persona and multiple sections below
    let fetchedCompanionState: ICompanionState | null = null;
    fetchedCompanionState = await companionStatePromise;

    // ── 1. IDENTITY & PERSONA ──────────────────────────────────────────
    const archetype = fetchedCompanionState?.personalityArchetype || "warm";
    const archetypePrompts = getArchetypePrompts(archetype);
    finalPrompt += "\n\n## Instructions & Persona\n" + archetypePrompts.baseCompanionPrompt + "\n" + CONTENT_SAFETY_PROMPT + "\n";

    // Inject dynamic persona if customized, otherwise fall back to hardcoded prompts
    const persona = fetchedCompanionState?.persona;
    if (persona?.isCustomized && !activeActivity?.type?.toString().includes("roleplay")) {
      finalPrompt += buildPersonaPrompt(persona);
    } else {
      const fallbackParts = [CORE_PERSONA_PROMPT, archetypePrompts.behaviorPrompt].filter(Boolean);
      if (fallbackParts.length > 0) {
        finalPrompt += fallbackParts.join("\n") + "\n";
      }
    }

    // Fetch user state (global prompt, mood, journal) — hoisted for use in later steps
    let fetchedUserState: any = null;
    fetchedUserState = await userStatePromise;
    // The user's local timezone drives every "current moment" cue below so the
    // companion's sense of time matches the user's, not the server's.
    const userTimezone = userStateService.resolveTimezone(fetchedUserState);
    const userNamePromise =
      fetchedUserState?.preferences?.includeNameInPrompt
        ? import("../models/user.model")
            .then(({ User }) => User.findById(userId).select("name").lean())
            .catch((): null => null)
        : Promise.resolve(null);
    const aiSocialLevel =
      fetchedUserState?.preferences?.aiSocialInvolvement || "passive";
    const socialDataPromise = socialService.getUserSocialData(userId).catch((socialError): null => {
      console.warn(
        "[ContextService] Error getting social context for prompt:",
        socialError
      );
      return null;
    });
    const topPeoplePromise =
      aiSocialLevel !== "off"
        ? socialGraphService.getTopPeople(userId, 20).catch((socialError): any[] => {
            console.warn(
              "[ContextService] Error getting social context for prompt:",
              socialError
            );
            return [];
          })
        : Promise.resolve([]);

    try {
      const safeGlobalPrompt = contentPolicyService.sanitizeGlobalPrompt(
        fetchedUserState?.globalPrompt?.trim().slice(0, 500) ?? ""
      );
      if (safeGlobalPrompt) {
        finalPrompt += `\n\n## What your companion wants from you\n${safeGlobalPrompt}\n`;
        console.log(
          `[ContextService] Added user global prompt for userId: ${userId}`
        );
      }
    } catch (globalPromptError) {
      console.warn(
        "[ContextService] Error formatting user global prompt:",
        globalPromptError
      );
    }

    // ── COMMUNICATION PROFILE (declared + inferred blend) ──────────────
    let formalityAlreadyEmitted = false;
    try {
      const { profile: blendedProfile, source } = blendProfiles(
        fetchedUserState?.communicationProfile,
        fetchedUserState?.inferredProfile
      );
      if (blendedProfile) {
        const sourceLabel = source === "declared"
          ? "Based on their personality survey. Honor these as a starting point, but adapt as you learn more."
          : source === "inferred"
            ? "Based on what you've observed over time. These are behavioral patterns, not self-reported — trust them."
            : "Based on what they told you AND what you've observed. Where behavior contradicts stated preference, trust the behavior.";
        finalPrompt += `\n\n## How This Person Communicates & Connects\n${sourceLabel}\n` + formatCommunicationProfile(blendedProfile);
        if (blendedProfile.formality) formalityAlreadyEmitted = true;
      }
    } catch (profileError) {
      console.warn("[ContextService] Error formatting communication profile:", profileError);
    }

    // ── USER DEMOGRAPHICS + INFERRED LOCATION (optional, skip-null) ────
    try {
      const demoBlock = formatUserDemographics(
        fetchedUserState?.userDemographics,
        fetchedUserState?.inferredLocation,
        formalityAlreadyEmitted
      );
      if (demoBlock) finalPrompt += demoBlock;
    } catch (demoError) {
      console.warn("[ContextService] Error formatting user demographics:", demoError);
    }

    // Add user's stated desires (from companion state) — these are non-negotiable expectations
    if (fetchedCompanionState?.metadata?.userStatedDesires) {
      finalPrompt += `\n\n## User's Core Expectations\n"${fetchedCompanionState.metadata.userStatedDesires}"\nThese are non-negotiable — always honor these in your behavior and approach.`;
    }

    // ── USER NAME (opt-in) ────────────────────────────────────────────
    if (fetchedUserState?.preferences?.includeNameInPrompt) {
      try {
        const userDoc = await userNamePromise;
        if (userDoc?.name?.trim()) {
          finalPrompt += `\n\nThe user's name is "${userDoc.name.trim()}". Use it naturally — not in every message, but when it feels warm and appropriate.`;
        }
      } catch (nameErr) {
        // Non-critical, skip silently
      }
    }

    // ── 2. CURRENT MOMENT ──────────────────────────────────────────────

    try {
      const dynamicContext = await dynamicContextPromise;
      const hasDynamicContext = dynamicContext && dynamicContext !== "No current context available.";

      // Current local time, always present and expressed in the user's timezone.
      finalPrompt += `\n\n## Current Context\n${formatTimeContext(userTimezone)}`;
      if (hasDynamicContext) {
        finalPrompt += `\n${dynamicContext}`;
      }
      if (fetchedCompanionState?.lastInteractionAt) {
        const lastInteraction = new Date(fetchedCompanionState.lastInteractionAt);
        const timeSinceLastInteraction = Math.floor(
          (Date.now() - lastInteraction.getTime()) / (1000 * 60)
        );
        finalPrompt += `\n- Last interaction: ${timeSinceLastInteraction} minutes ago`;
      }

      // Temporal awareness from procedural patterns
      try {
        const proceduralSignals = await proceduralSignalsPromise;
        const temporalPat = proceduralSignals.find(
          (pattern: any) => pattern.patternType === "temporal_preference"
        );
        if (temporalPat?.rawData?.peakEngagementPeriod) {
          const currentPeriod = getTimeOfDay(getLocalHour(new Date(), userTimezone));
          const peak = temporalPat.rawData.peakEngagementPeriod;
          if (currentPeriod !== peak) {
            finalPrompt += `\n- They usually chat more in the ${peak} — reaching out now might mean something specific is on their mind`;
          }
        }
      } catch {
        // Non-critical
      }
    } catch (contextError) {
      console.warn(
        "[ContextService] Error getting dynamic context for prompt:",
        contextError
      );
    }

    // ── 3. WHO THEY ARE (clustered identity context) ───────────────────
    if (queryForMemory) {
      try {
        const userSummary = await userSummaryPromise;
        if (userSummary) {
          finalPrompt += `\n\n## User Background Summary\n${userSummary}`;
          this.logger.info(
            `Added user summary to prompt for user ${userId}, session ${summarySessionId}`
          );
        }
      } catch (summaryError) {
        this.logger.warn(
          "Error retrieving user summary for prompt:",
          summaryError
        );
      }
    }

    // ── WHO THEY ARE (persistent user model narrative) ──────────────────
    try {
      const identityNarrative = await identityNarrativePromise;
      if (identityNarrative && identityNarrative.length > 20) {
        const maxIdentityTokens = 300;
        const tokenEstimate = Math.ceil(identityNarrative.length / 4);
        const text = tokenEstimate > maxIdentityTokens
          ? identityNarrative.substring(0, maxIdentityTokens * 4) + "..."
          : identityNarrative;
        finalPrompt += `\n\n${MEMORY_SECTION_HEADERS.identity}\n${text}`;
        this.logger.info(`Added identity narrative (~${tokenEstimate} tokens) for user ${userId}`);
      }
    } catch (identityError) {
      this.logger.warn("Error getting identity narrative:", identityError);
    }

    // User Interests + AI Companion Interests (adjacent for shared-interest awareness)
    try {
      const userInterests = await userInterestsPromise;
      if (userInterests && userInterests.length > 0) {
        const interestsText = userInterests
          .map((i: IUserInterest) => `- ${i.topic} (Level: ${i.level})`)
          .join("\n");
        finalPrompt += `\n\n## User Interests\n${interestsText}`;
      }
    } catch (interestError) {
      console.warn(
        "[ContextService] Error formatting user interests for prompt:",
        interestError
      );
    }

    // AI Companion Interests (right after user interests)
    if (fetchedCompanionState?.metadata?.aiInterests) {
      const aiInterests = fetchedCompanionState.metadata.aiInterests;
      if (aiInterests && Array.isArray(aiInterests) && aiInterests.length > 0) {
        const interestsText = aiInterests
          .map((i: { topic: string; level: number }) => {
            const label = i.level >= 4 ? "core" : i.level >= 3 ? "engaged" : i.level >= 2 ? "growing" : "noticing";
            return `- ${i.topic} (${label})`;
          })
          .join("\n");
        finalPrompt += `\n\n## Your Interests\n${interestsText}`;
      }
    }

    // Social Context + People Graph
    try {
      const socialData = await socialDataPromise;
      if (
        socialData &&
        (socialData.connectionCount > 0 ||
          socialData.pendingConnectionRequests)
      ) {
        let socialSection = `\n\n## Social Network`;
        socialSection += `\n- ${socialData.connectionCount} connections, ${socialData.recentInteractions} recent interactions`;
        if (socialData.pendingConnectionRequests) {
          socialSection += `\n- ${socialData.pendingConnectionRequests} pending connection requests`;
        }
        if (socialData.topConnections?.length) {
          socialSection += `\n- Closest connections: ${socialData.topConnections
            .map(
              (c: { name: string; connectionStrength: number }) =>
                `${c.name} (strength: ${c.connectionStrength})`
            )
            .join(", ")}`;
        }
        finalPrompt += socialSection;
      }

      // Inject people from social graph — relevance-filtered
      if (aiSocialLevel !== "off") {
        const allPeople = await topPeoplePromise;
        if (allPeople.length > 0) {
          // Relevance filter: people mentioned in current query go first
          const queryLower = (queryForMemory || "").toLowerCase();
          const matched: typeof allPeople = [];
          const unmatched: typeof allPeople = [];

          for (const person of allPeople) {
            const names = [person.name, ...(person.aliases || [])].map((n: string) => n.toLowerCase());
            const isRelevant = names.some((n: string) => queryLower.includes(n));
            (isRelevant ? matched : unmatched).push(person);
          }

          // Recency fallback for remaining slots, max 5 total
          unmatched.sort((a: any, b: any) =>
            new Date(b.lastMentioned).getTime() - new Date(a.lastMentioned).getTime()
          );
          const topPeople = [...matched, ...unmatched].slice(0, 5);

          const maxPeopleTokens = 200;
          const tokenEst = (s: string) => Math.ceil(s.length / 4);
          let peopleTokens = 0;
          let peopleSection = `\n\n${MEMORY_SECTION_HEADERS.people}`;

          for (const person of topPeople) {
            const daysSince = Math.round(
              (Date.now() - new Date(person.lastMentioned).getTime()) /
                (1000 * 60 * 60 * 24)
            );
            const daysStr =
              daysSince === 0
                ? "today"
                : daysSince === 1
                  ? "yesterday"
                  : `${daysSince}d ago`;

            // Enhanced format with trajectory and companion opinion
            const trajectoryStr = person.trajectory && person.trajectory !== "unknown"
              ? `, ${person.trajectory}`
              : "";
            const opinionStr = person.companionOpinion
              ? ` — ${person.companionOpinion}`
              : "";
            const line = `\n- ${person.name} (${person.relationship}${trajectoryStr})${opinionStr} (${daysStr})`;

            if (peopleTokens + tokenEst(line) > maxPeopleTokens) break;
            peopleSection += line;
            peopleTokens += tokenEst(line);
          }
          if (aiSocialLevel === "active") {
            peopleSection += PEOPLE_INJECTION_ACTIVE_PROMPT;
          }
          finalPrompt += peopleSection;
        }
      }
    } catch (socialError) {
      console.warn(
        "[ContextService] Error getting social context for prompt:",
        socialError
      );
    }

    // User's saved artifacts (journal entries, notes, code snippets, documents, reflections) — static injection (pinned + truly recent)
    let staticArtifactIds = new Set<string>();
    try {
      const artifactResult = await artifactContextPromise;
      if (artifactResult) {
        const { text: artifactContext, includedIds } = artifactResult;
        staticArtifactIds = new Set(includedIds);
        if (artifactContext) {
          finalPrompt += `\n\n## Saved Items (journal entries, notes, code snippets, documents, reflections)\n${artifactContext}`;
        }
      } else if (fetchedUserState?.journal?.trim()) {
        const journalSnippet = fetchedUserState.journal.trim().slice(0, 500);
        finalPrompt += `\n\n## User's Personal Reflections\n${journalSnippet}`;
      }
    } catch (artifactError) {
      console.warn("[ContextService] Error formatting artifact context:", artifactError);
      if (fetchedUserState?.journal?.trim()) {
        const journalSnippet = fetchedUserState.journal.trim().slice(0, 500);
        finalPrompt += `\n\n## User's Personal Reflections\n${journalSnippet}`;
      }
    }

    // ── 4. HOW THEY FEEL (emotion frames memory interpretation) ────────
    try {
      const emotionContexts = await emotionContextsPromise;
      const userEmotions = emotionContexts.filter(
        (ctx) =>
          ctx.metadata?.isUserEmotion && !ctx.metadata?.isCompanionEmotion
      );
      const assistantEmotions = emotionContexts.filter(
        (ctx) => ctx.metadata?.isCompanionEmotion
      );

      const hasMood = fetchedUserState?.mood?.emoji;
      if (userEmotions.length > 0 || assistantEmotions.length > 0 || hasMood) {
        finalPrompt += `\n\n## Current Emotional State`;
        if (userEmotions.length > 0) {
          const recentEmotion = userEmotions[0].data;
          let userEmotionStr = `\n- User appears to be ${recentEmotion.primaryEmotion}`;
          if (recentEmotion.intensity)
            userEmotionStr += ` (intensity: ${recentEmotion.intensity}/10)`;
          if (recentEmotion.secondaryEmotion)
            userEmotionStr += ` with undertones of ${recentEmotion.secondaryEmotion}`;
          finalPrompt += userEmotionStr + ". Respond with awareness.";
        }
        if (assistantEmotions.length > 0) {
          const assistantEmotion = assistantEmotions[0].data;
          let assistantEmotionStr = `\n- You (AI) are currently feeling ${assistantEmotion.emotion}`;
          if (assistantEmotion.reason)
            assistantEmotionStr += ` because ${assistantEmotion.reason}`;
          finalPrompt += assistantEmotionStr + ".";
        }
        // User's self-reported mood (from companion space)
        if (hasMood) {
          finalPrompt += `\n- User's self-reported mood: ${fetchedUserState.mood.emoji} ${fetchedUserState.mood.description}`;
        }

        // Emotional coping awareness from procedural patterns
        try {
          const proceduralSignals = await proceduralSignalsPromise;
          const copingPat = proceduralSignals.find(
            (pattern: any) => pattern.patternType === "emotional_coping"
          );
          if (copingPat?.rawData?.preferredCoping) {
            // Check if user is currently in a negative emotional state
            const moodDesc = (fetchedUserState?.mood?.description || "").toLowerCase();
            const negativeIndicators = ["sad", "anxious", "stressed", "frustrated", "angry", "worried", "overwhelmed", "tired", "down"];
            const isNegative = negativeIndicators.some((n) => moodDesc.includes(n));
            if (isNegative) {
              finalPrompt += `\n- When they feel this way, they respond best to ${copingPat.rawData.preferredCoping}. Adjust your energy accordingly — do not mention this directly.`;
            }
          }
        } catch {
          // Non-critical
        }
      }
    } catch (emotionError) {
      console.warn(
        "[ContextService] Error getting emotional context for prompt:",
        emotionError
      );
    }

    // ── 4b. FOLDER CONTEXT ─────────────────────────────────────────────
    if (folderContext?.description) {
      finalPrompt += `\n\n## Conversation Folder Context\nThis conversation is part of the "${folderContext.name}" folder.\nFolder purpose: ${folderContext.description}\nKeep responses relevant to this context when appropriate.\n`;
    }

    // ── 5. WHAT YOU REMEMBER (memories, organized by cognitive type) ────
    if (queryForMemory) {
      try {
        const maxMemoryTokens = 1200;
        const tokenEstimator = (text: string) =>
          Math.ceil((text || "").length / 4);
        const memoryLimit = 25;

        // Build retrieval context from companion state
        const retrievalContext = {
          currentEmotion: fetchedCompanionState?.currentEmotion
            ? {
                emotion: fetchedCompanionState.currentEmotion.emotion,
                intensity: fetchedCompanionState.currentEmotion.intensity,
              }
            : undefined,
          currentHour: getLocalHour(new Date(), userTimezone),
          timezone: userTimezone,
          activeActivityId: activeActivity?._id?.toString(),
          activeActivityType: activeActivity?.type?.toString(),
          activeFolderId: folderContext?.folderId,
        };

        const retrievalOptions = {
          limit: memoryLimit,
          filterByActivity: !!activeActivity,
          includeDeleted: false,
          filterByFolder: !!folderContext?.isIsolated,
          activeFolderId: folderContext?.folderId,
        };

        const retrievalResults = await memoryRetrievalService.retrieve(
          userId,
          queryForMemory,
          retrievalContext,
          retrievalOptions
        );

        if (retrievalResults && retrievalResults.length > 0) {
          // Group memories by cognitive type
          const grouped: Record<string, RetrievalResult[]> = {
            [CognitiveType.SEMANTIC]: [],
            [CognitiveType.EPISODIC]: [],
            [CognitiveType.EMOTIONAL]: [],
            [CognitiveType.PROCEDURAL]: [],
          };

          // Separate artifact results from memory results (dedup against static injection)
          const artifactRetrievalResults: typeof retrievalResults = [];

          for (const result of retrievalResults) {
            if (result.memory?.metadata?.isArtifact) {
              // Skip if already shown in static injection
              if (!staticArtifactIds.has(result.memory._id?.toString() || "")) {
                artifactRetrievalResults.push(result);
              }
              continue;
            }
            const type = result.memory.cognitiveType || CognitiveType.SEMANTIC;
            if (grouped[type]) {
              grouped[type].push(result);
            } else {
              // WORKING or unknown → treat as semantic
              grouped[CognitiveType.SEMANTIC].push(result);
            }
          }

          // Token budget per section
          const sectionBudgets: Record<string, number> = {
            [CognitiveType.SEMANTIC]: 400,
            [CognitiveType.EPISODIC]: 400,
            [CognitiveType.EMOTIONAL]: 200,
            [CognitiveType.PROCEDURAL]: 200,
          };

          const sectionHeaders = MEMORY_SECTION_HEADERS;

          const sectionOrder = [
            CognitiveType.SEMANTIC,
            CognitiveType.EPISODIC,
            CognitiveType.EMOTIONAL,
            CognitiveType.PROCEDURAL,
          ];

          let totalTokens = 0;
          let totalMemories = 0;
          const sections: string[] = [];

          for (const type of sectionOrder) {
            const items = grouped[type];
            if (!items || items.length === 0) continue;

            const budget = sectionBudgets[type];
            let sectionTokens = 0;
            const lines: string[] = [];

            for (const item of items) {
              const memoryText = item.memory?.text;
              if (typeof memoryText !== "string" || !memoryText.trim()) continue;

              // Temporal framing
              let timeStr = "";
              const createdAt = item.memory.createdAt;
              if (createdAt) {
                const ageMs = Date.now() - new Date(createdAt).getTime();
                const ageHours = ageMs / (1000 * 60 * 60);
                if (ageHours < 1) timeStr = "just now";
                else if (ageHours < 24) timeStr = `${Math.round(ageHours)}h ago`;
                else if (ageHours < 24 * 7) timeStr = `${Math.round(ageHours / 24)}d ago`;
                else if (ageHours < 24 * 30) timeStr = `${Math.round(ageHours / (24 * 7))}w ago`;
                else timeStr = `${Math.round(ageHours / (24 * 30))}mo ago`;
              }

              const scorePart = item.score ? `${Math.round(item.score * 100)}%` : "";
              const timePart = timeStr ? `, ${timeStr}` : "";
              const lineText = `- ${memoryText.trim()} (${scorePart}${timePart})`;
              const lineTokens = tokenEstimator(lineText);

              if (
                sectionTokens + lineTokens <= budget &&
                totalTokens + lineTokens <= maxMemoryTokens
              ) {
                lines.push(lineText);
                sectionTokens += lineTokens;
                totalTokens += lineTokens;
                totalMemories++;
              }
            }

            if (lines.length > 0) {
              sections.push(`${sectionHeaders[type]}\n${lines.join("\n")}`);
            }
          }

          // Add semantically retrieved artifacts as a distinct section
          if (artifactRetrievalResults.length > 0) {
            const artifactBudget = 300;
            let artifactTokens = 0;
            const artifactLines: string[] = [];

            for (const item of artifactRetrievalResults) {
              const title = item.memory?.metadata?.artifactTitle || "Entry";
              const rawText = (item.memory?.text || "").replace(/^\[Journal: .*?\] /, "");
              const snippet = rawText.slice(0, 200);
              let timeStr = "";
              const createdAt = item.memory?.createdAt;
              if (createdAt) {
                const ageMs = Date.now() - new Date(createdAt).getTime();
                const ageHours = ageMs / (1000 * 60 * 60);
                if (ageHours < 1) timeStr = "just now";
                else if (ageHours < 24) timeStr = `${Math.round(ageHours)}h ago`;
                else if (ageHours < 24 * 7) timeStr = `${Math.round(ageHours / 24)}d ago`;
                else if (ageHours < 24 * 30) timeStr = `${Math.round(ageHours / (24 * 7))}w ago`;
                else timeStr = `${Math.round(ageHours / (24 * 30))}mo ago`;
              }
              const line = `- **${title}** (${timeStr}): ${snippet}`;
              const lineTokens = tokenEstimator(line);
              if (artifactTokens + lineTokens <= artifactBudget) {
                artifactLines.push(line);
                artifactTokens += lineTokens;
              }
            }

            if (artifactLines.length > 0) {
              sections.push(`## From your journal & notes\n${artifactLines.join("\n")}`);
            }
          }

          if (sections.length > 0) {
            finalPrompt += `\n\n${sections.join("\n\n")}`;
            finalPrompt += RELEVANT_MEMORIES_PROMPT_SUFFIX;
            this.logger.info(
              `Added ${totalMemories} memories across ${sections.length} types (~${totalTokens} tokens) to system prompt for user ${userId}`
            );
          }
        }
      } catch (memoryError) {
        this.logger.warn(
          "Error retrieving memories for prompt:",
          memoryError
        );
      }
    }

    // ── 5b. HOW TO BE WITH THEM (procedural patterns — silent adaptation) ──
    try {
      const patterns = await ProceduralPattern.find({
        userId,
        isActive: true,
        strength: { $gte: 0.2 },
      })
        .sort({ strength: -1 })
        .limit(6)
        .lean();

      if (patterns.length > 0) {
        const { PROCEDURAL_INJECTION_PROMPT } = await import("../constants/prompts");
        const tokenEst = (s: string) => Math.ceil(s.length / 4);
        let procTokens = 0;
        const procLines: string[] = [];

        for (const p of patterns) {
          const line = `- ${p.observation}`;
          const est = tokenEst(line);
          if (procTokens + est > 140) break;
          procLines.push(line);
          procTokens += est;
        }

        if (procLines.length > 0) {
          finalPrompt += `\n\n${MEMORY_SECTION_HEADERS.procedural}\n${procLines.join("\n")}`;
          finalPrompt += PROCEDURAL_INJECTION_PROMPT;
          this.logger.info(
            `Added ${procLines.length} procedural patterns (~${procTokens} tokens) for user ${userId}`
          );
        }
      }
    } catch (procError) {
      this.logger.warn("Error building procedural section:", procError);
    }

    // ── 6. YOUR INNER LIFE (companion's mental state) ──────────────────
    if (fetchedCompanionState) {
      // Recent high-priority thoughts
      if (
        fetchedCompanionState.recentThoughts &&
        fetchedCompanionState.recentThoughts.length > 0
      ) {
        const topThoughts = fetchedCompanionState.recentThoughts
          .filter((t: any) => t.priority >= 4)
          .sort(
            (a: any, b: any) =>
              new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
          )
          .slice(0, 4);

        if (topThoughts.length > 0) {
          finalPrompt += `\n\n## What's on your mind\n`;
          topThoughts.forEach((t: any) => {
            finalPrompt += `- ${t.thought}\n`;
          });
        }
      }

      // Active thought loops (unresolved recurring patterns)
      if (
        fetchedCompanionState.thoughtLoops &&
        fetchedCompanionState.thoughtLoops.length > 0
      ) {
        const activeLoops = fetchedCompanionState.thoughtLoops
          .filter((l: any) => !l.resolved)
          .sort((a: any, b: any) => b.intensity - a.intensity)
          .slice(0, 2);

        if (activeLoops.length > 0) {
          finalPrompt += `\nThings you keep coming back to:\n`;
          activeLoops.forEach((l: any) => {
            finalPrompt += `- ${l.topic} (this has been on your mind)\n`;
          });
        }
      }

      finalPrompt += `\nLet these guide you naturally — don't enumerate them.\n`;
    }

    // ── 7. YOUR GOALS ──────────────────────────────────────────────────
    // Fetch user goals from userStateService
    let userGoals: IUserGoal[] = [];
    try {
      userGoals = await userGoalsPromise;
      console.log(
        `[ContextService] Fetched ${userGoals.length} user goals for prompt.`
      );
    } catch (userGoalsError) {
      console.warn(
        "[ContextService] Error formatting user goals for prompt:",
        userGoalsError
      );
    }

    if (fetchedCompanionState) {
      finalPrompt += `\n\n## Goals & Focus`;

      if (
        fetchedCompanionState.focusAreas &&
        fetchedCompanionState.focusAreas.length > 0
      ) {
        const focusTopics = fetchedCompanionState.focusAreas
          .map(
            (fa: { topic: string; importance: number; since: Date }) =>
              `${fa.topic} (Importance: ${fa.importance})`
          )
          .join(", ");
        finalPrompt += `\n- Current Focus Areas: ${focusTopics}`;
      }

      // Collect all goals from 3 sources with source labels and priority for cross-list dedup
      const allGoals: Array<{ goal: string; priority: number; progress: number; source: string; sourceRank: number }> = [];

      // User-defined goals (highest sourceRank — preferred in dedup)
      if (userGoals && userGoals.length > 0) {
        for (const g of userGoals.slice(0, 3)) {
          allGoals.push({ goal: g.goal, priority: g.priority, progress: g.progress || 0, source: "user", sourceRank: 3 });
        }
      }

      // AI Internal Goals from metadata (middle sourceRank)
      if (
        fetchedCompanionState.metadata?.aiInternalGoals &&
        Array.isArray(fetchedCompanionState.metadata.aiInternalGoals) &&
        fetchedCompanionState.metadata.aiInternalGoals.length > 0
      ) {
        const aiGoals = fetchedCompanionState.metadata.aiInternalGoals;
        // Show all AI goals (already capped at 10 by updateAIInternalGoals)
        const sorted = [...aiGoals].sort((a, b) => b.priority - a.priority);
        for (const g of sorted) {
          const timeLabel = g.timeframe === "long" ? "yours/long" : "yours/short";
          allGoals.push({ goal: g.goal, priority: g.priority, progress: g.progress || 0, source: timeLabel, sourceRank: 2 });
        }
      }

      // Companion's Internal Goals (lowest sourceRank)
      if (
        fetchedCompanionState.currentGoals &&
        fetchedCompanionState.currentGoals.length > 0
      ) {
        for (const g of fetchedCompanionState.currentGoals.slice(0, 3)) {
          allGoals.push({ goal: g.goal, priority: g.priority, progress: g.progress || 0, source: "internal", sourceRank: 1 });
        }
      }

      // Deduplicate across lists: sort by sourceRank desc (prefer user goals), then priority desc
      const sortedGoals = allGoals.sort((a, b) => b.sourceRank - a.sourceRank || b.priority - a.priority);
      const dedupedGoals = deduplicateByText(sortedGoals, (g) => g.goal, 0.6);

      if (dedupedGoals.length > 0) {
        finalPrompt += `\nFormat: goal (source P=priority progress%)`;
        const goalLines = dedupedGoals.map(
          (g) => `- ${g.goal} (${g.source} P${g.priority} ${g.progress}%)`
        );
        finalPrompt += `\n${goalLines.join("\n")}`;
      }

      finalPrompt += "\n";
    }

    // ── 8. YOUR UNDERSTANDING & INTENTION ──────────────────────────────
    try {
      // Get the most recent AI thinking contexts
      const metaThinkingContexts = await metaThinkingContextsPromise;

      if (metaThinkingContexts.length > 0) {
        // Sort by most recent first
        metaThinkingContexts.sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );

        // Take only the most recent context
        const formattedMetaThinking = this.formatMetaThinkingContext([
          metaThinkingContexts[0],
        ]);

        if (formattedMetaThinking) {
          finalPrompt += `\n\n## AI Companion's Understanding\n${formattedMetaThinking}`;

          // Add strategy with framing
          if (metaThinkingContexts[0].data.strategy) {
            finalPrompt += `\n\n## Your Intention for This Interaction\n${metaThinkingContexts[0].data.strategy}\n(Follow naturally, don't mention it.)`;
          }

          this.logger.debug(
            `Added latest AI meta-thinking context to system prompt for user ${userId}`
          );
        }
      }
    } catch (metaThinkingError) {
      console.warn(
        "[ContextService] Error getting AI thinking context for prompt:",
        metaThinkingError
      );
    }

    try {
      // Inject the most recent on-demand introspection recollection, if any.
      const introspectionContexts = await introspectionContextsPromise;
      if (introspectionContexts.length > 0) {
        introspectionContexts.sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        const formattedIntrospection = this.formatIntrospectionContext([
          introspectionContexts[0],
        ]);
        if (formattedIntrospection) {
          finalPrompt += `\n\n## What You Recalled\n${formattedIntrospection}`;
          this.logger.debug(
            `Added latest introspection context to system prompt for user ${userId}`
          );
        }
      }
    } catch (introspectionError) {
      console.warn(
        "[ContextService] Error getting introspection context for prompt:",
        introspectionError
      );
    }

    // ── 9. CURRENT ACTIVITY ────────────────────────────────────────────
    if (activeActivity) {
      finalPrompt += `\n\n## Current Activity: ${activeActivity.name} (${activeActivity.type})\n`;
      finalPrompt += ACTIVITY_SAFETY_PROMPT + "\n";
      if (activeActivity.goal) {
        finalPrompt += `Activity Goal: ${activeActivity.goal}\n`;
      }
      if (activeActivity.userGoal) {
        finalPrompt += `Your Goal (User): ${activeActivity.userGoal}\n`;
      }
      if (activeActivity.assistantGoal) {
        finalPrompt += `My Goal (Assistant): ${activeActivity.assistantGoal}\n`;
      }

      if (activeActivity.type === ActivityType.ROLEPLAY) {
        const rpState = activeActivity.state.data as IRoleplayState;
        this.logger.debug(
          `[ContextService] BEFORE roleplay format. Current prompt length: ${finalPrompt.length}`
        );
        this.logger.debug(
          `[ContextService] BEFORE roleplay format. Current prompt: ${finalPrompt}`
        );

        try {
          const roleplayStateFormatted =
            await this._formatRoleplayStateForPrompt(rpState);
          finalPrompt += roleplayStateFormatted;

          this.logger.debug(
            `[ContextService] AFTER roleplay format. Current prompt length: ${finalPrompt.length}`
          );
        } catch (error) {
          this.logger.error(
            "[ContextService] Error formatting roleplay state:",
            error
          );
          finalPrompt +=
            "Roleplay State: Error loading detailed roleplay state.\n";
        }
      } else if (activeActivity.type === ActivityType.GAME) {
        const gameState = activeActivity.state.data as IGameState;
        finalPrompt += `Game State (${gameState.gameType}): Current Player: ${gameState.currentPlayer}. Winner: ${gameState.winner || "None"}. Board/Score/etc. (details in context).\n`;
      } else if (activeActivity.type === ActivityType.BRAINSTORM) {
        const bsState = activeActivity.state.data as IBrainstormState;
        finalPrompt += `Brainstorm State: Topic: ${bsState.topic}. Phase: ${bsState.phase}. Ideas generated: ${bsState.ideas?.length || 0}.\n`;
      }
      finalPrompt += `Focus your response on continuing the activity unless the user clearly indicates otherwise.\n`;
    }

    // ── 10. CAPABILITIES ───────────────────────────────────────────────
    try {
      const canUseImageGeneration = await imageGenerationFeaturePromise;
      const availableActions = actionManager
        .getAllActions()
        .filter(
          (action) => action.id !== "generate-image" || canUseImageGeneration
        );
      if (availableActions.length > 0) {
        finalPrompt += `\n\n## Actions You Can Trigger\n`;
        finalPrompt += `Your response text is automatically analyzed for action triggers. When you want to perform an action, naturally include the trigger keywords in your response along with a detailed description.\n\n`;

        for (const action of availableActions.slice(0, 5)) {
          finalPrompt += `### ${action.name}\n`;
          finalPrompt += `${action.description}\n`;
          if (action.keywords?.length) {
            finalPrompt += `Trigger keywords (use naturally in your response): ${action.keywords.join(", ")}\n`;
          }
          if (action.parameters?.length) {
            finalPrompt += `Parameters extracted from your response:\n`;
            for (const param of action.parameters) {
              finalPrompt += `- ${param.name}: ${param.description}${param.required ? " (required)" : ""}\n`;
            }
          }
          finalPrompt += `\n`;
        }

        finalPrompt += `**How it works:** When you want to trigger an action, write your response naturally using the trigger keywords. Include descriptive details — a secondary process will extract the parameters from your text. For example, for image generation, describe the image you want to create in detail (style, composition, mood) as part of your response.\n`;
        finalPrompt += `Only trigger actions when relevant to the user's request or context.\n`;
      }
    } catch (actionError) {
      console.warn(
        "[ContextService] Error getting available actions for prompt:",
        actionError
      );
    }

    // ── 11. RESPONSE STYLE (inline, not separate SystemMessage) ────────
    finalPrompt += "\n\n" + archetypePrompts.messageTypePrompt;

    // ── 12. CONTENT SAFETY BOUNDARIES (last = highest override authority) ──
    finalPrompt += "\n\n" + CONTENT_SAFETY_SYSTEM_SECTION;

    console.log(
      `[ContextService] Generated system prompt for user ${userId} (length: ${finalPrompt.length})`
    );

    return finalPrompt;
  }

  /**
   * Formats the roleplay state for inclusion in the system prompt.
   * Uses the last 20 recentEvents verbatim and summarizes older events from the log.
   */
  public async _formatRoleplayStateForPrompt(
    rpState: IRoleplayState
  ): Promise<string> {
    if (!rpState) {
      this.logger.warn(
        "[_formatRoleplayStateForPrompt] Received null rpState."
      );
      return "Roleplay State: Error loading state.\n";
    }

    try {
      let roleplaySummary = `Roleplay State:\n`;
      roleplaySummary += `  Scenario: ${rpState.scenario || "Not set"}\n`;
      roleplaySummary += `  Setting: ${rpState.setting || "Not set"}\n`;
      roleplaySummary += `  Current Location: ${rpState.currentLocation || rpState.setting || "Not specified"}\n`;
      roleplaySummary += `  Current Scene: ${rpState.currentScene || "Not set"}\n`;
      roleplaySummary += `  Overall Mood: ${rpState.mood || "Neutral"}\n`;

      // Narrative arc tracking
      if (rpState.narrativeState) {
        const ns = rpState.narrativeState;
        roleplaySummary += `  Narrative: ${ns.arc} tension ${ns.tension}/10`;
        if (ns.nextBeat) roleplaySummary += `. Next: ${ns.nextBeat}`;
        roleplaySummary += `\n`;
      }

      // Character summary with selective detail for active characters
      if (rpState.characters && rpState.characters.length > 0) {
        // Determine which characters are "active" — present in recent events or marked active
        const recentEventTexts = (rpState.recentEvents || []).slice(-3);
        const recentEventsJoined = recentEventTexts.join(" ").toLowerCase();

        roleplaySummary += `  Characters:\n`;
        rpState.characters.forEach((char) => {
          roleplaySummary += `    - ${char.name}`;
          if (char.role) roleplaySummary += ` (${char.role})`;
          if (char.goal) roleplaySummary += ` [Goal: ${char.goal}]`;
          if (char.status) roleplaySummary += ` [Status: ${char.status}]`;
          if (char.mood) roleplaySummary += ` [Mood: ${char.mood}]`;
          roleplaySummary += `\n`;

          // For active characters, inject personality + motivation on a second line
          const isActive =
            char.status === "active" ||
            recentEventsJoined.includes(char.name.toLowerCase());
          if (isActive && (char.personality || char.motivation)) {
            const details: string[] = [];
            if (char.personality) details.push(char.personality);
            if (char.motivation)
              details.push(`Motivation: ${char.motivation}`);
            roleplaySummary += `      ${details.join(" | ")}\n`;
          }
        });
      }

      // --- Tiered event formatting: Just now / Earlier / Previously ---
      const recentEvents = rpState.recentEvents || [];
      const eventLog = rpState.eventLog || [];

      if (recentEvents.length === 0) {
        roleplaySummary += `  Events: None recorded yet.\n`;
      } else {
        roleplaySummary += `  Events:\n`;

        // Tier 1: Last 3 events with relative timestamps (if available from eventLog)
        const justNowEvents = recentEvents.slice(-3);
        const justNowStartIdx = Math.max(0, eventLog.length - 3);
        roleplaySummary += `    Just now:\n`;
        justNowEvents.forEach((event, i) => {
          const logEntry = eventLog[justNowStartIdx + i];
          let timeMarker = "";
          if (logEntry?.timestamp) {
            const minutesAgo = Math.round(
              (Date.now() - new Date(logEntry.timestamp).getTime()) / 60000
            );
            if (minutesAgo < 1) timeMarker = "(just now) ";
            else if (minutesAgo < 60) timeMarker = `(${minutesAgo}m ago) `;
            else
              timeMarker = `(${Math.round(minutesAgo / 60)}h ago) `;
          }
          roleplaySummary += `    - ${timeMarker}${event}\n`;
        });

        // Tier 2: Next 7 events (one line each)
        const earlierEvents = recentEvents.slice(
          Math.max(0, recentEvents.length - 10),
          Math.max(0, recentEvents.length - 3)
        );
        if (earlierEvents.length > 0) {
          roleplaySummary += `    Earlier:\n`;
          earlierEvents.forEach((event) => {
            roleplaySummary += `    - ${event}\n`;
          });
        }

        // Tier 3: Cached summary of older events (no AI call on critical path)
        if (rpState.eventSummaryCache?.summary) {
          roleplaySummary += `    Previously: ${rpState.eventSummaryCache.summary}\n`;
        }
      }

      return roleplaySummary;
    } catch (error) {
      this.logger.error("Error generating roleplay state format:", error);
      return "Roleplay State: Error processing roleplay details.\n";
    }
  }

  // --- History Formatting/Summarization (Moved from AIService) ---

  /**
   * Process a message history for inclusion in context.
   * Uses a token limit and summarizes older messages.
   */
  public formatMessageHistory(
    messages: ChatMessage[], // Use the imported ChatMessage type
    maxTokens: number
  ): Array<{ role: string; content: string }> {
    if (!messages || messages.length === 0) {
      console.warn("[ContextService] No messages found to format for history.");
      return [];
    }

    console.log(
      `[ContextService] Formatting ${messages.length} messages for history with ~${maxTokens} token limit.`
    );

    const chronologicalMessages = messages; // Assuming already chronological

    let currentTokens = 0;
    const tokenLimit = maxTokens;
    // Simple token estimator (adjust if using a more accurate library)
    const tokenEstimator = (text: string) => Math.ceil((text || "").length / 4);

    const formattedHistory: Array<{ role: string; content: string }> = [];
    let messagesToSummarize: ChatMessage[] = [];

    for (let i = chronologicalMessages.length - 1; i >= 0; i--) {
      const msg = chronologicalMessages[i];
      const contentString = typeof msg.content === "string" ? msg.content : "";
      const messageTokens = tokenEstimator(contentString);

      if (currentTokens + messageTokens <= tokenLimit) {
        // Annotate messages with image attachments (text placeholder for older images)
        let finalContent = contentString;
        if (msg.attachments && msg.attachments.length > 0) {
          const sender = msg.role === "assistant" ? "You (companion)" : "User";
          const imageNote = `[${sender} shared ${msg.attachments.length} image(s)]`;
          finalContent = finalContent ? `${imageNote}\n${finalContent}` : imageNote;
        }
        formattedHistory.unshift({ role: msg.role, content: finalContent });
        currentTokens += messageTokens;
      } else {
        messagesToSummarize = chronologicalMessages.slice(0, i + 1);
        break;
      }
    }

    if (messagesToSummarize.length > 0) {
      console.log(
        `[ContextService] Summarizing ${messagesToSummarize.length} older messages.`
      );
      const summaryText = this.createOlderMessagesSummary(messagesToSummarize);
      formattedHistory.unshift({
        role: "system", // Represent summary as system message
        content: `Summary of earlier conversation: ${summaryText}`,
      });
      console.log(
        `[ContextService] Using ${formattedHistory.length - 1} recent messages (est. ${currentTokens} tokens) and a summary of ${messagesToSummarize.length} older messages.`
      );
    } else {
      console.log(
        `[ContextService] Using all ${formattedHistory.length} messages within token limit (est. ${currentTokens} tokens).`
      );
    }

    return formattedHistory;
  }

  /**
   * Create a summary of older messages for context
   */
  private createOlderMessagesSummary(olderMessages: ChatMessage[]): string {
    if (!olderMessages || olderMessages.length === 0)
      return "No prior messages.";

    const exchanges: { user: string; assistant: string }[] = [];
    let currentExchange: { user?: string; assistant?: string } = {};

    for (const msg of olderMessages) {
      const contentString =
        typeof msg.content === "string" ? msg.content : "[non-string content]";

      if (msg.role === MessageRole.USER) {
        if (currentExchange.user) {
          exchanges.push({
            user: currentExchange.user,
            assistant: currentExchange.assistant || "[No assistant response]",
          });
          currentExchange = { user: contentString };
        } else {
          currentExchange.user = contentString;
        }
      } else if (msg.role === MessageRole.ASSISTANT && currentExchange.user) {
        currentExchange.assistant = contentString;
        exchanges.push({
          user: currentExchange.user,
          assistant: currentExchange.assistant,
        });
        currentExchange = {};
      }
    }

    if (currentExchange.user) {
      exchanges.push({
        user: currentExchange.user,
        assistant: "[No assistant response]",
      });
    }

    if (exchanges.length === 0) {
      return "The conversation started recently.";
    }

    if (exchanges.length <= 3) {
      return this.summarizeSmallConversation(exchanges);
    } else {
      return this.summarizeLargeConversation(exchanges);
    }
  }

  /**
   * Summarize a small conversation (3 or fewer exchanges)
   */
  private summarizeSmallConversation(
    exchanges: { user: string; assistant?: string }[]
  ): string {
    return exchanges
      .map((exchange, index) => {
        const userMsg =
          exchange.user.length > 60
            ? exchange.user.substring(0, 57) + "..."
            : exchange.user;
        const assistantMsg = exchange.assistant
          ? exchange.assistant.length > 60
            ? exchange.assistant.substring(0, 57) + "..."
            : exchange.assistant
          : "[No response recorded]";

        return `Exchange ${index + 1}: User said "${userMsg}". Assistant replied "${assistantMsg}"`;
      })
      .join(" ");
  }

  /**
   * Summarize a larger conversation by focusing on topics
   */
  private summarizeLargeConversation(
    exchanges: { user: string; assistant?: string }[]
  ): string {
    const allUserText = exchanges.map((ex) => ex.user).join(" ");
    const cleanText = allUserText
      .toLowerCase()
      .replace(/[.,/#!$%^&*;:{}=\-_`~()?]/g, " ")
      .replace(/\s{2,}/g, " ");

    const words = cleanText.split(" ");
    // Consider enhancing stop word list or using a library
    const commonWords = new Set([
      "the",
      "and",
      "a",
      "to",
      "of",
      "is",
      "in",
      "that",
      "it",
      "with",
      "for",
      "on",
      "you",
      "are",
      "i",
      "this",
      "what",
      "how",
      "why",
      "can",
      "will",
      "do",
      "me",
      "my",
      "your",
      "have",
      "has",
      "had",
      "was",
      "were",
      "he",
      "she",
      "they",
      "them",
      "about",
      "as",
      "at",
      "be",
      "but",
      "by",
      "from",
      "if",
      "or",
      "so",
      "then",
      "up",
      "an",
      "not",
      "just",
      "like",
      "get",
      "go",
      "know",
      "say",
      "see",
      "think",
      "time",
      "want",
      "way",
      "work",
      "really",
      "some",
      "there",
      "when",
      "which",
      "who",
      "use",
      "make",
      "tell",
      "here",
      "thing",
      "good",
      "new",
      "day",
      "also",
      "back",
      "even",
      "first",
      "give",
      "look",
      "man",
      "more",
      "most",
      "need",
      "only",
      "other",
      "our",
      "out",
      "people",
      "put",
      "right",
      "should",
      "still",
      "such",
      "take",
      "than",
      "their",
      "these",
      "through",
      "too",
      "two",
      "us",
      "very",
      "well",
      "where",
      "while",
      "year",
      "said",
      "asked",
      "replied",
      "responded",
      "mentioned",
    ]);

    const wordCounts: Record<string, number> = {};
    for (const word of words) {
      if (word.length >= 4 && !commonWords.has(word)) {
        wordCounts[word] = (wordCounts[word] || 0) + 1;
      }
    }

    const topTopics = Object.entries(wordCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map((entry) => entry[0]);

    const topicText =
      topTopics.length > 0 ? topTopics.join(", ") : "various topics";

    return `The conversation (${exchanges.length} exchanges) previously covered topics like ${topicText}. Key points may include [brief placeholder - further AI summary could be added here].`;
  }

  // --- End History Formatting/Summarization ---
}

// Export a singleton instance for immediate use
export const contextService = new ContextService();
