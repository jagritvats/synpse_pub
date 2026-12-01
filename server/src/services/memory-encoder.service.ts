import { memoryService, MemoryType, MemoryCategory } from "./memory.service";
import {
  CognitiveType,
  StorageTier,
  IEmotionalTag,
  IEpisodicContext,
  IMemoryV2,
  MemoryV2,
  mapCategoryToCognitive,
  mapTypeToTier,
} from "../models/memory-v2.model";
import { embeddingService } from "./embedding.service";
import { IMemory } from "../models/memory.model";

/**
 * MemoryEncoderService — centralized memory creation with depth-of-processing.
 *
 * Three encoding levels:
 *   Shallow  — every message → BUFFER/WORKING, importance 1-2
 *   Moderate — questions, emotional content, facts, events → proper type, importance 3-6
 *   Deep     — insight extraction, reflections → SEMANTIC/CONSOLIDATED, importance 7-10
 *
 * Replaces scattered addMemory() calls across AIService, CompanionStateService,
 * and ActivityService.
 */
class MemoryEncoderService {
  /**
   * Encode a chat message into memory.
   * Applies depth-of-processing: detects episodes, classifies cognitive type,
   * attaches emotional tags, and generates tags.
   */
  async encodeMessage(
    userId: string,
    message: { role: string; content: string; id?: string },
    sessionId: string,
    context: {
      companionEmotion?: { emotion: string; intensity: number };
      userEmotion?: { emotion: string; intensity: number };
      activeActivity?: { id: string; type?: string; name?: string };
      recentTopics?: string[];
      dialogueContext?: string; // What the other party said (truncated, for conversation pairing)
      folderId?: string | null;
    } = {}
  ): Promise<IMemory> {
    const emotionalTags = this._buildEmotionalTags(context);
    const tags = this._generateTags(message.content);
    const isCompanion = message.role === "assistant";

    // Detect encoding depth — use assistant classifier for companion messages
    const depth = isCompanion
      ? MemoryEncoderService.classifyAssistantDepth(message.content)
      : this._classifyDepth(message.content, message.role);

    // Detect if this is an episode
    const episodeDetection = this._detectEpisodeHeuristic(message.content);

    let importance: number;
    let category: MemoryCategory;
    let type: MemoryType;

    if (isCompanion) {
      // Companion self-memory — lower importance than user messages
      importance = depth === "deep" ? 5 : 3;
      category = MemoryCategory.CONVERSATION;
      type = MemoryType.SHORT_TERM; // Consolidation will promote if accessed
    } else if (depth === "deep") {
      // Deep encoding — significant content
      importance = 6;
      category = episodeDetection.isEpisode
        ? MemoryCategory.CUSTOM
        : MemoryCategory.FACT;
      type = MemoryType.MEDIUM_TERM;
    } else if (depth === "moderate") {
      // Moderate encoding — questions, emotions, facts
      importance = 3;
      category = this._inferCategory(message.content, episodeDetection.isEpisode);
      type = MemoryType.SHORT_TERM;
    } else {
      // Shallow encoding — every message
      importance = message.content.includes("?") ? 2 : 1;
      category = MemoryCategory.CONVERSATION;
      type = MemoryType.SHORT_TERM;
    }

    // Boost importance and durability for explicit "remember" requests
    const isRememberRequest =
      /\bremember (that|this)\b/i.test(message.content) ||
      /\bdon('t| not) forget\b/i.test(message.content);
    if (isRememberRequest) {
      importance = Math.max(importance, 8);
      type = MemoryType.LONG_TERM;
    }

    const memoryText = `${message.role}: ${message.content}`;

    const metadata: Record<string, any> = {
      messageId: message.id,
      role: message.role,
      originRole: isCompanion ? "companion" : "user",
      encodingDepth: depth,
      timestamp: new Date().toISOString(),
      ...(context.activeActivity?.id && {
        activityId: context.activeActivity.id,
      }),
      ...(context.folderId && { folderId: context.folderId }),
      ...(tags.length > 0 && { autoTags: tags }),
      ...(context.dialogueContext && { dialogueContext: context.dialogueContext }),
    };

    // If episode detected, store episodic context in metadata
    // (V2 dual-write will pick up the proper episodicContext field)
    if (episodeDetection.isEpisode && episodeDetection.context) {
      metadata.episodicContext = episodeDetection.context;
    }

    const source = isCompanion ? "companion-self" : `chat:${sessionId}`;

    const memory = await memoryService.addMemory(
      userId,
      memoryText,
      type,
      source,
      metadata,
      importance,
      category,
      emotionalTags
    );

    // If episode, update V2 doc with structured episodic context
    if (episodeDetection.isEpisode && episodeDetection.context) {
      this._updateV2EpisodicContext(
        (memory._id as any).toString(),
        episodeDetection.context,
        tags
      ).catch(() => {}); // fire-and-forget
    }

    return memory;
  }

  /**
   * Encode an insight extracted by AI into memory.
   * Always SEMANTIC, CONSOLIDATED tier, high importance.
   */
  async encodeInsight(
    userId: string,
    insight: {
      text: string;
      type: string;
      importance: number;
      duration: string;
    },
    sourceContext: {
      sessionId?: string;
      messageId?: string;
      activityId?: string;
      companionEmotion?: { emotion: string; intensity: number };
    } = {}
  ): Promise<IMemory> {
    const emotionalTags = sourceContext.companionEmotion
      ? [
          {
            emotion: sourceContext.companionEmotion.emotion,
            intensity: sourceContext.companionEmotion.intensity,
            source: "companion" as const,
            encodedAt: new Date(),
          },
        ]
      : [];

    const tags = this._generateTags(insight.text);

    const category = this._mapInsightCategory(insight.type);
    const duration = this._mapInsightDuration(insight.duration);
    const importance = Math.max(1, Math.min(10, insight.importance || 7));

    const metadata: Record<string, any> = {
      source: "insight-extraction",
      insightType: insight.type,
      encodingDepth: "deep",
      ...(sourceContext.sessionId && { sessionId: sourceContext.sessionId }),
      ...(sourceContext.messageId && { messageId: sourceContext.messageId }),
      ...(sourceContext.activityId && { activityId: sourceContext.activityId }),
      ...(tags.length > 0 && { autoTags: tags }),
    };

    const memory = await memoryService.addMemory(
      userId,
      insight.text,
      duration,
      "ai-generated",
      metadata,
      importance,
      category,
      emotionalTags
    );

    // Update V2 doc with tags
    if (tags.length > 0) {
      this._updateV2Tags((memory._id as any).toString(), tags).catch(() => {});
    }

    return memory;
  }

  /**
   * Encode a life episode into memory.
   * Always EPISODIC with full structured context.
   */
  async encodeEpisode(
    userId: string,
    episode: IEpisodicContext,
    narrativeText: string,
    importance: number = 7,
    sourceContext: {
      sessionId?: string;
      activityId?: string;
      companionEmotion?: { emotion: string; intensity: number };
    } = {}
  ): Promise<IMemory> {
    const emotionalTags: IEmotionalTag[] = [];

    if (sourceContext.companionEmotion) {
      emotionalTags.push({
        emotion: sourceContext.companionEmotion.emotion,
        intensity: sourceContext.companionEmotion.intensity,
        source: "companion",
        encodedAt: new Date(),
      });
    }

    // Infer emotional tag from episode valence
    if (
      episode.emotionalValence !== undefined &&
      episode.emotionalIntensity !== undefined
    ) {
      const inferredEmotion = this._valenceToEmotion(
        episode.emotionalValence,
        episode.emotionalIntensity
      );
      emotionalTags.push({
        emotion: inferredEmotion,
        intensity: Math.round(episode.emotionalIntensity * 10),
        source: "inferred",
        encodedAt: new Date(),
      });
    }

    const tags = this._generateTags(narrativeText);
    // Add people as tags
    if (episode.who) {
      tags.push(...episode.who.map((p) => `person:${p}`));
    }

    const metadata: Record<string, any> = {
      episodicContext: episode,
      encodingDepth: "deep",
      ...(sourceContext.sessionId && { sessionId: sourceContext.sessionId }),
      ...(sourceContext.activityId && { activityId: sourceContext.activityId }),
      ...(tags.length > 0 && { autoTags: tags }),
    };

    const memory = await memoryService.addMemory(
      userId,
      narrativeText,
      MemoryType.LONG_TERM, // Episodes are durable
      sourceContext.activityId
        ? "activity-summary-service"
        : "episode-encoder",
      metadata,
      Math.max(1, Math.min(10, importance)),
      MemoryCategory.CUSTOM,
      emotionalTags
    );

    // Update V2 with proper episodic context and tags
    this._updateV2EpisodicContext(
      (memory._id as any).toString(),
      episode,
      tags
    ).catch(() => {});

    return memory;
  }

  // ---------------------------------------------------------------------------
  // Depth classification
  // ---------------------------------------------------------------------------

  /**
   * Public static depth classification for use by other services (e.g., signal collection).
   * No side effects — pure heuristic on text.
   */
  static classifyMessageDepth(
    text: string,
    role: string = "user"
  ): "shallow" | "moderate" | "deep" {
    if (role !== "user") return "shallow";

    const wordCount = text.split(/\s+/).length;

    const deepSignals = [
      /\bi (work|live|moved|started|quit|graduated|married|divorced|lost|got fired|retired)\b/i,
      /\bmy (job|career|wife|husband|partner|daughter|son|mom|dad|family|home)\b/i,
      /\bi('m| am) (a |an )(developer|engineer|doctor|teacher|student|designer|manager)/i,
      /\bmy goal is\b/i,
      /\bi believe\b/i,
      /\bi always\b/i,
      /\bi never\b/i,
      /\b(my name is|i('m| am) called|call me)\b/i,
      /\bi('m| am) \d{1,2}\b/i,
      /\bi('m| am) (male|female|non-binary|a guy|a girl|a man|a woman)\b/i,
      /\b(i live|i('m| am) (from|based|living)) (in|at)\b/i,
      /\b(my birthday|born on|born in)\b/i,
      /\bremember (that|this)\b/i,
      /\bdon('t| not) forget\b/i,
    ];
    if (deepSignals.some((re) => re.test(text))) return "deep";

    const moderateSignals = [
      text.includes("?"),
      /\bi (like|love|hate|prefer|enjoy|dislike|want|need|wish)\b/i.test(text),
      /\bi feel\b/i.test(text),
      /\bi('m| am) (happy|sad|angry|anxious|excited|worried|stressed|tired|frustrated)\b/i.test(text),
      /\byesterday|last week|last month|today|this morning|tonight|recently\b/i.test(text),
      wordCount >= 20,
    ];
    if (moderateSignals.filter(Boolean).length >= 2) return "moderate";
    if (moderateSignals.filter(Boolean).length >= 1 && wordCount >= 15) return "moderate";

    return "shallow";
  }

  /**
   * Classify depth for companion/assistant messages.
   * Only encodes messages that matter — commitments, emotions, opinions, advice.
   */
  static classifyAssistantDepth(text: string): "shallow" | "moderate" | "deep" {
    const deepSignals = [
      // Commitments/promises
      /\bi('ll| will) (check|look into|remind|ask|follow up|make sure|think about)\b/i,
      /\bremind me to\b/i,
      /\bi promise\b/i,
      // Emotional vulnerability
      /\bi('m| am) (worried|concerned|happy|proud|sad|excited) (about|for|that)\b/i,
      /\bthat (makes me|breaks my heart|warms my heart)\b/i,
      /\bi (care|believe in you|genuinely think)\b/i,
      // Strong opinions
      /\bi (think|honestly think|truly believe|feel like)\b.*\b(you should|they|it's)\b/i,
      /\bhonestly[,.]?\s/i,
      // Advice
      /\b(maybe try|have you considered|what if you|you could|i'd suggest)\b/i,
    ];
    if (deepSignals.some((re) => re.test(text))) return "deep";

    const moderateSignals = [
      // Questions asked (showing curiosity)
      text.includes("?"),
      // Callbacks to past
      /\bremember when\b/i.test(text),
      /\byou (mentioned|told me|said)\b/i.test(text),
      // Topic pivots
      /\b(speaking of|that reminds me|by the way)\b/i.test(text),
      // Longer responses (100+ chars suggest substance)
      text.length > 100,
    ];
    if (moderateSignals.filter(Boolean).length >= 2) return "moderate";

    return "shallow";
  }

  private _classifyDepth(
    text: string,
    role: string
  ): "shallow" | "moderate" | "deep" {
    if (role !== "user") return "shallow";

    const lower = text.toLowerCase();
    const wordCount = text.split(/\s+/).length;

    // Deep: explicit life facts, identity, goals, strong emotional content
    const deepSignals = [
      /\bi (work|live|moved|started|quit|graduated|married|divorced|lost|got fired|retired)\b/i,
      /\bmy (job|career|wife|husband|partner|daughter|son|mom|dad|family|home)\b/i,
      /\bi('m| am) (a |an )(developer|engineer|doctor|teacher|student|designer|manager)/i,
      /\bmy goal is\b/i,
      /\bi believe\b/i,
      /\bi always\b/i,
      /\bi never\b/i,
      // Identity patterns — name, age, gender, location, birthday
      /\b(my name is|i('m| am) called|call me)\b/i,
      /\bi('m| am) \d{1,2}\b/i, // age: "I'm 25"
      /\bi('m| am) (male|female|non-binary|a guy|a girl|a man|a woman)\b/i,
      /\b(i live|i('m| am) (from|based|living)) (in|at)\b/i,
      /\b(my birthday|born on|born in)\b/i,
      // Explicit "remember" requests
      /\bremember (that|this)\b/i,
      /\bdon('t| not) forget\b/i,
    ];
    if (deepSignals.some((re) => re.test(text))) return "deep";

    // Moderate: questions, emotional content, preferences, medium-length messages
    const moderateSignals = [
      text.includes("?"),
      /\bi (like|love|hate|prefer|enjoy|dislike|want|need|wish)\b/i.test(text),
      /\bi feel\b/i.test(text),
      /\bi('m| am) (happy|sad|angry|anxious|excited|worried|stressed|tired|frustrated)\b/i.test(text),
      /\byesterday|last week|last month|today|this morning|tonight|recently\b/i.test(text),
      wordCount >= 20,
    ];
    if (moderateSignals.filter(Boolean).length >= 2) return "moderate";
    if (moderateSignals.filter(Boolean).length >= 1 && wordCount >= 15) return "moderate";

    return "shallow";
  }

  // ---------------------------------------------------------------------------
  // Episode detection (heuristic)
  // ---------------------------------------------------------------------------

  private _detectEpisodeHeuristic(text: string): {
    isEpisode: boolean;
    context?: IEpisodicContext;
  } {
    const lower = text.toLowerCase();

    // Check for episodic signals
    const pastTenseSignals =
      /\b(went|got|saw|had|made|came|met|found|told|gave|took|started|finished|visited|attended|celebrated|experienced)\b/i;
    const timeSignals =
      /\b(yesterday|last week|last month|last year|today|this morning|tonight|recently|ago|on monday|on tuesday|on wednesday|on thursday|on friday|on saturday|on sunday)\b/i;
    const eventSignals =
      /\b(happened|occurred|event|party|wedding|birthday|meeting|interview|trip|vacation|concert|dinner|lunch|appointment|graduation|promotion)\b/i;
    const narrativeSignals =
      /\b(we went|i went|we had|i had|we saw|i saw|i met|we met|i got|i was)\b/i;

    const signals = [
      pastTenseSignals.test(text),
      timeSignals.test(text),
      eventSignals.test(text),
      narrativeSignals.test(text),
    ];

    const signalCount = signals.filter(Boolean).length;

    // Need at least 2 signals for episode detection
    if (signalCount < 2) {
      return { isEpisode: false };
    }

    // Extract basic context from text
    const context: IEpisodicContext = {
      what: text.length > 200 ? text.slice(0, 200) + "..." : text,
    };

    // Extract people (simple heuristic: capitalized names after "with" or pronoun patterns)
    const withPeople = text.match(
      /\bwith\s+([A-Z][a-z]+(?:\s+(?:and|,)\s+[A-Z][a-z]+)*)/
    );
    if (withPeople) {
      context.who = withPeople[1]
        .split(/\s+(?:and|,)\s+/)
        .map((n) => n.trim())
        .filter((n) => n.length > 1);
    }

    // Extract time references
    const timeMatch = text.match(
      /\b(yesterday|today|last\s+(?:week|month|year)|this\s+(?:morning|evening|afternoon))\b/i
    );
    if (timeMatch) {
      context.when = this._resolveTimeReference(timeMatch[1]);
    }

    // Extract location
    const locationMatch = text.match(
      /\b(?:at|in|to)\s+(?:the\s+)?([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)/
    );
    if (locationMatch) {
      context.where = locationMatch[1];
    }

    return { isEpisode: true, context };
  }

  private _resolveTimeReference(ref: string): Date {
    const now = new Date();
    const lower = ref.toLowerCase();

    if (lower === "yesterday") {
      now.setDate(now.getDate() - 1);
    } else if (lower === "today" || lower === "this morning" || lower === "this evening" || lower === "this afternoon") {
      // Today, keep current date
    } else if (lower === "last week") {
      now.setDate(now.getDate() - 7);
    } else if (lower === "last month") {
      now.setMonth(now.getMonth() - 1);
    } else if (lower === "last year") {
      now.setFullYear(now.getFullYear() - 1);
    }

    return now;
  }

  // ---------------------------------------------------------------------------
  // Tag generation
  // ---------------------------------------------------------------------------

  _generateTags(text: string): string[] {
    if (!text || text.length < 10) return [];

    const lower = text.toLowerCase();
    const tags: string[] = [];

    // Topic detection via keyword categories
    const topicPatterns: Record<string, RegExp> = {
      work: /\b(work|job|office|career|meeting|project|deadline|boss|colleague|salary|hire|fired|promotion|interview)\b/,
      health: /\b(health|exercise|gym|diet|doctor|sick|medicine|sleep|tired|headache|workout|run|yoga)\b/,
      family: /\b(family|mom|dad|mother|father|sister|brother|parent|child|kid|baby|son|daughter|wife|husband)\b/,
      relationship: /\b(relationship|partner|boyfriend|girlfriend|date|dating|love|breakup|marriage|wedding|divorce)\b/,
      technology: /\b(code|programming|software|app|website|computer|phone|tech|developer|engineer|api|database|bug)\b/,
      travel: /\b(travel|trip|vacation|flight|hotel|country|city|visit|tourist|airport|passport)\b/,
      food: /\b(food|cook|recipe|restaurant|dinner|lunch|breakfast|eat|meal|kitchen|taste|delicious)\b/,
      finance: /\b(money|finance|budget|savings|invest|stock|bank|debt|salary|income|expense|tax|crypto)\b/,
      education: /\b(school|university|college|study|learn|course|class|exam|teacher|student|degree|homework)\b/,
      entertainment: /\b(movie|film|show|series|music|song|game|play|concert|book|read|watch|listen)\b/,
      emotions: /\b(happy|sad|angry|anxious|excited|worried|stressed|frustrated|grateful|lonely|depressed|overwhelmed)\b/,
      goals: /\b(goal|plan|want to|going to|will|aim|target|dream|ambition|aspire|hope to|intend)\b/,
    };

    for (const [topic, pattern] of Object.entries(topicPatterns)) {
      if (pattern.test(lower)) {
        tags.push(topic);
      }
    }

    // Cap at 5 tags
    return tags.slice(0, 5);
  }

  // ---------------------------------------------------------------------------
  // Category inference
  // ---------------------------------------------------------------------------

  private _inferCategory(
    text: string,
    isEpisode: boolean
  ): MemoryCategory {
    if (isEpisode) return MemoryCategory.CUSTOM;

    const lower = text.toLowerCase();

    if (/\bi (like|love|prefer|enjoy|hate|dislike)\b/.test(lower))
      return MemoryCategory.PREFERENCE;
    if (/\bi (want|need|plan|goal|hope|wish|aim)\b/.test(lower))
      return MemoryCategory.GOAL;
    if (/\bi (always|usually|tend to|often|never)\b/.test(lower))
      return MemoryCategory.BEHAVIOR;
    if (
      /\b(interested in|into|hobby|hobbies|passion|fascinated)\b/.test(lower)
    )
      return MemoryCategory.INTEREST;
    if (/\bi (am|work as|live in|born|from)\b/.test(lower))
      return MemoryCategory.FACT;

    return MemoryCategory.CONVERSATION;
  }

  // ---------------------------------------------------------------------------
  // Insight mapping (mirrors AIService helpers)
  // ---------------------------------------------------------------------------

  private _mapInsightCategory(type: string): MemoryCategory {
    const map: Record<string, MemoryCategory> = {
      FACT: MemoryCategory.FACT,
      PREFERENCE: MemoryCategory.PREFERENCE,
      INTEREST: MemoryCategory.INTEREST,
      BEHAVIOR: MemoryCategory.BEHAVIOR,
      GOAL: MemoryCategory.GOAL,
    };
    return map[type?.toUpperCase()] || MemoryCategory.FACT;
  }

  private _mapInsightDuration(duration: string): MemoryType {
    const map: Record<string, MemoryType> = {
      SHORT_TERM: MemoryType.SHORT_TERM,
      MEDIUM_TERM: MemoryType.MEDIUM_TERM,
      LONG_TERM: MemoryType.LONG_TERM,
      PERMANENT: MemoryType.PERMANENT,
    };
    return map[duration?.toUpperCase()] || MemoryType.LONG_TERM;
  }

  // ---------------------------------------------------------------------------
  // Emotional tag helpers
  // ---------------------------------------------------------------------------

  private _buildEmotionalTags(context: {
    companionEmotion?: { emotion: string; intensity: number };
    userEmotion?: { emotion: string; intensity: number };
  }): IEmotionalTag[] {
    const tags: IEmotionalTag[] = [];
    const now = new Date();

    if (context.companionEmotion?.emotion) {
      tags.push({
        emotion: context.companionEmotion.emotion,
        intensity: context.companionEmotion.intensity || 5,
        source: "companion",
        encodedAt: now,
      });
    }

    if (context.userEmotion?.emotion) {
      tags.push({
        emotion: context.userEmotion.emotion,
        intensity: context.userEmotion.intensity || 5,
        source: "user",
        encodedAt: now,
      });
    }

    return tags;
  }

  private _valenceToEmotion(valence: number, intensity: number): string {
    if (valence > 0.3 && intensity > 0.5) return "excited";
    if (valence > 0.3) return "happy";
    if (valence < -0.3 && intensity > 0.5) return "distressed";
    if (valence < -0.3) return "sad";
    if (intensity > 0.7) return "intense";
    return "neutral";
  }

  // ---------------------------------------------------------------------------
  // V2 update helpers (fire-and-forget)
  // ---------------------------------------------------------------------------

  private async _updateV2EpisodicContext(
    memoryId: string,
    episodicContext: IEpisodicContext,
    tags: string[]
  ): Promise<void> {
    try {
      await MemoryV2.findByIdAndUpdate(memoryId, {
        $set: {
          cognitiveType: CognitiveType.EPISODIC,
          episodicContext,
          ...(tags.length > 0 && { tags }),
        },
      }).exec();
    } catch (error) {
      // Silent — V2 doc may not exist yet (dual-write race)
    }
  }

  private async _updateV2Tags(
    memoryId: string,
    tags: string[]
  ): Promise<void> {
    try {
      await MemoryV2.findByIdAndUpdate(memoryId, {
        $addToSet: { tags: { $each: tags } },
      }).exec();
    } catch (error) {
      // Silent
    }
  }
}

export { MemoryEncoderService };
export const memoryEncoderService = new MemoryEncoderService();
export default memoryEncoderService;
