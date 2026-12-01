import { EventEmitter } from "events";
import { aiService } from "./ai.service";
import { contextService } from "./context.service";
import { companionStateService } from "./companion-state.service";
import { memoryService } from "./memory.service";
import { socialGraphService } from "./social-graph.service";
import { knowledgeGraphService } from "./knowledge-graph.service";
import { loggerFactory } from "../utils/logger.service";
import { ContextType } from "../interfaces/context-type.enum";
import { ContextDuration } from "../interfaces/context-duration.enum";
import { modelEnum } from "../constants/models";
import {
  DESIRE_CONTEXT_FALLBACK,
  PSYCHOLOGY_ANALYSIS_SYSTEM_PROMPT,
  PSYCHOLOGY_ANALYSIS_RULES,
  GOAL_UPDATE_SYSTEM_PROMPT,
  GOAL_UPDATE_RULES,
  INTEREST_RULES,
  GOAL_UPDATE_JSON_FORMAT,
  STRATEGY_SYSTEM_PROMPT,
  STRATEGY_INSTRUCTIONS,
  PROACTIVE_IMPULSE_RULES,
  COMPANION_THOUGHT_GENERATION_PROMPT,
  COMPANION_THOUGHT_GENERATION_SYSTEM_PROMPT,
  PREFERENCE_INFERENCE_SYSTEM_PROMPT,
  PREFERENCE_INFERENCE_RULES,
} from "../constants/prompts";
import { v4 as uuidv4 } from "uuid";
import ThinkingRecord, {
  IThinkingRecord,
} from "../models/thinking-record.model";
import { databaseService } from "../config/mongodb";
import { summaryService } from "./summary.service";
import { userStateService } from "./user-state.service";
import mongoose from "mongoose";
import { formatTimeContext, formatMessagesWithTime, formatMemoriesWithAge } from "../utils/time-context";
import { parseLooseJson } from "../utils/json-repair";

// Thought categories - imported from companion-state.service
export type ThoughtCategory =
  | "observation"
  | "reflection"
  | "plan"
  | "question"
  | "insight";

// Psychological insights structure
export interface PsychologicalInsight {
  id: string;
  userId: string;
  analysis: string;
  subconscious: string; // Deeper level psychological understanding
  topics: string[];
  sentiment: "positive" | "negative" | "neutral";
  /** Optional unresolved question the AI wants to investigate via introspection. */
  openQuestion?: string;
  timestamp: Date;
}

// AI meta-thinking output
export interface AIMetaThinking {
  insights: PsychologicalInsight;
  goalUpdates: {
    newGoals: Array<{ goal: string; priority: number; reason: string }>;
    updatedGoals: Array<{
      goal: string;
      newPriority: number;
      reason: string;
    }>;
    removedGoals: Array<{ goal: string; reason: string }>;
  };
  strategy: string; // How AI plans to guide the conversation
}

// Session analysis cache entry
interface SessionAnalysisCache {
  sessionId: string;
  userId: string;
  lastAnalysisTime: Date;
  insight: PsychologicalInsight | null;
  goals: Array<{ goal: string; priority: number; progress: number }>;
  strategy: string;
  processingInProgress: boolean;
}

/**
 * CompanionThinkingService handles the AI's meta-cognitive processes
 * including psychological analysis, goal management, and strategic planning.
 *
 * Extends EventEmitter purely additively so external consumers (e.g. the
 * companion bridge) can subscribe to proactivity without changing any existing
 * behavior — emit-with-no-listeners is a no-op. Emitted events:
 *   - "proactiveImpulse" { userId, impulses } — the contemplative loop decided
 *     the companion wants to bring something up unprompted.
 */
class CompanionThinkingService extends EventEmitter {
  private logger = loggerFactory.getLogger("CompanionThinkingService");
  private enabled: boolean = true; // Flag to enable/disable thinking service

  // Cache for recent session analyses to prevent duplicate processing
  private sessionAnalysisCache: Map<string, SessionAnalysisCache> = new Map();

  // Minimum time between analyses for the same session (in milliseconds)
  private minTimeBetweenAnalyses: number = 60000; // 1 minute

  // Track currently processing sessions to prevent duplicate analysis requests
  private sessionsBeingProcessed: Set<string> = new Set();
  /** turnId of the in-flight thinking pass per session — used so internal LLM
   * calls can stamp their traces with the same correlation id. */
  private sessionTurnIds: Map<string, string> = new Map();

  // Counter for people extraction (run every 3rd thinking cycle per session)
  private peopleExtractionCounters: Map<string, number> = new Map();
  private preferenceInferenceCounters: Map<string, number> = new Map();
  // Counter for throttling thinking-loop-triggered introspection per session
  private introspectionCounters: Map<string, number> = new Map();

  constructor() {
    super();
    // Start periodic cleanup of cache
    setInterval(() => this.cleanupSessionCache(), 30 * 60 * 1000); // Run every 30 minutes
    this.logger.info(
      "CompanionThinkingService initialized with caching and async processing"
    );
  }

  /**
   * Clean up old entries from the session analysis cache
   */
  private cleanupSessionCache(): void {
    const now = new Date();
    const maxAge = 2 * 60 * 60 * 1000; // 2 hours

    let removedCount = 0;

    for (const [sessionId, cacheEntry] of this.sessionAnalysisCache.entries()) {
      const age = now.getTime() - cacheEntry.lastAnalysisTime.getTime();

      if (age > maxAge) {
        this.sessionAnalysisCache.delete(sessionId);
        removedCount++;
      }
    }

    if (removedCount > 0) {
      this.logger.info(
        `Cleaned up ${removedCount} expired entries from session analysis cache`
      );
    }
  }

  /**
   * Store a thinking record in the database
   */
  private async storeThinkingRecord(
    userId: string,
    sessionId: string,
    insight: PsychologicalInsight,
    goals: Array<{ goal: string; priority: number; progress: number }>,
    strategy: string,
    messageId?: string,
    metadata?: Record<string, any>
  ): Promise<IThinkingRecord | null> {
    const startTime = Date.now();
    try {
      if (!databaseService.isConnected()) {
        this.logger.warn(
          `Database not connected, skipping thinking record storage for user ${userId}, session ${sessionId}`
        );
        return null;
      }

      this.logger.debug(
        `Creating thinking record for database storage: userId=${userId}, sessionId=${sessionId}`
      );
      this.logger.debug(
        `Insight analysis length: ${insight.analysis.length} chars, subconscious length: ${insight.subconscious.length} chars`
      );

      const thinkingRecord = new ThinkingRecord({
        userId,
        sessionId,
        timestamp: new Date(),
        analysis: insight.analysis,
        subconscious: insight.subconscious,
        topics: insight.topics,
        sentiment: insight.sentiment,
        strategy,
        goals,
        messageId,
        metadata: {
          ...metadata,
          storageTimestamp: new Date().toISOString(),
          analysisLength: insight.analysis.length,
          strategyLength: strategy.length,
          goalsCount: goals.length,
        },
      });

      this.logger.debug(`Saving thinking record to database...`);
      await thinkingRecord.save();

      const elapsedTime = Date.now() - startTime;
      this.logger.info(
        `Successfully stored thinking record in database for user ${userId}, session ${sessionId} in ${elapsedTime}ms, record ID: ${thinkingRecord._id}`
      );
      return thinkingRecord;
    } catch (error) {
      const elapsedTime = Date.now() - startTime;
      this.logger.error(
        `Failed to store thinking record in database after ${elapsedTime}ms: ${error}`
      );

      if (error instanceof Error) {
        this.logger.error(`Error details: ${error.stack}`);
      }

      return null;
    }
  }

  /**
   * Get the most recent thinking record for a session
   */
  async getRecentThinkingRecord(
    sessionId: string,
    maxAgeMinutes: number = 10
  ): Promise<IThinkingRecord | null> {
    try {
      if (!databaseService.isConnected()) {
        this.logger.warn(
          `Database not connected, cannot retrieve thinking record for session ${sessionId}`
        );
        return null;
      }

      const cutoffTime = new Date();
      cutoffTime.setMinutes(cutoffTime.getMinutes() - maxAgeMinutes);

      const record = await ThinkingRecord.findOne({
        sessionId,
        timestamp: { $gte: cutoffTime },
      }).sort({ timestamp: -1 });

      if (record) {
        this.logger.debug(
          `Found recent thinking record for session ${sessionId} from ${record.timestamp}`
        );
      } else {
        this.logger.debug(
          `No recent thinking record found for session ${sessionId} within last ${maxAgeMinutes} minutes`
        );
      }

      return record;
    } catch (error) {
      this.logger.error(
        `Error retrieving thinking record for session ${sessionId}: ${error}`
      );
      return null;
    }
  }

  /**
   * Determine if analysis should be processed synchronously or asynchronously
   * based on session history
   */
  async shouldProcessSynchronously(sessionId: string): Promise<boolean> {
    // Check if this session is a known global session - those always exist and should be async
    if (sessionId.startsWith("global-")) {
      // Check if we have any thinking records for this global session
      try {
        if (databaseService.isConnected()) {
          const existingRecords = await ThinkingRecord.countDocuments({
            sessionId,
          });

          // For global sessions, if no records exist, process first one synchronously
          this.logger.info(
            `Global session ${sessionId} has ${existingRecords} previous records, processing ${existingRecords === 0 ? "synchronously" : "asynchronously"}`
          );
          return existingRecords === 0;
        }
      } catch (error) {
        this.logger.error(
          `Error checking existence of thinking records: ${error}`
        );
      }

      // Default to async for global sessions if we can't determine or DB is down
      return false;
    }

    // For non-global sessions, check cache first
    const cacheEntry = this.sessionAnalysisCache.get(sessionId);

    // If no cache entry exists, this might be a new session
    if (!cacheEntry) {
      // Double-check by looking for any stored thinking records
      try {
        if (databaseService.isConnected()) {
          const existingRecords = await ThinkingRecord.countDocuments({
            sessionId,
          });
          const isNewSession = existingRecords === 0;

          this.logger.info(
            `Session ${sessionId} is ${isNewSession ? "new" : "existing"} (${existingRecords} previous records), processing ${isNewSession ? "synchronously" : "asynchronously"}`
          );
          return isNewSession; // Process synchronously if this is a new session
        }
      } catch (error) {
        this.logger.error(
          `Error checking existence of thinking records: ${error}`
        );
      }

      // Default to synchronous if we can't determine
      return true;
    }

    // If we have a cache entry, this isn't the first analysis for this session
    return false;
  }

  /**
   * Process thinking for a user message - main entry point used by AI service.
   * This method determines whether to process synchronously or asynchronously.
   */
  async processThinking(
    userId: string,
    sessionId: string,
    userInput: string,
    messageId: string | undefined,
    recentMessages: Array<{ role: string; content: string }> = [],
    activeActivity?: any,
    turnId?: string
  ): Promise<boolean> {
    if (!this.enabled) return false;

    // Check if this session is already being processed to prevent duplicate processing
    if (this.sessionsBeingProcessed.has(sessionId)) {
      this.logger.warn(
        `Thinking for session ${sessionId} is already in progress, skipping duplicate processing.`
      );
      return false;
    }

    try {
      // Mark session as being processed
      this.sessionsBeingProcessed.add(sessionId);
      if (turnId) this.sessionTurnIds.set(sessionId, turnId);

      // Determine if we should process synchronously
      const shouldProcessSync =
        await this.shouldProcessSynchronously(sessionId);

      if (shouldProcessSync) {
        this.logger.info(
          `Processing thinking synchronously for session ${sessionId}`
        );
        // Direct processing - not ideal for frontend responsiveness, but needed in some cases
        const result = await this.processAndInjectThinking(
          userId,
          sessionId,
          userInput,
          messageId,
          recentMessages,
          activeActivity
        );
        return result;
      } else {
        // Check if we should process a new analysis at all
        if (!this.shouldProcessNewAnalysis(sessionId)) {
          this.logger.debug(
            `Skipping analysis for session ${sessionId} (recent analysis exists)`
          );
          return false;
        }

        // Process asynchronously
        this.logger.info(
          `Processing thinking asynchronously for session ${sessionId}`
        );

        // Set processing flag in cache
        this._markSessionAsProcessing(sessionId, userId);

        // Start analysis in the background without awaiting
        this.processAnalysisAsync(
          userId,
          sessionId,
          userInput,
          messageId,
          recentMessages,
          activeActivity
        ).catch((err) => {
          this.logger.error(
            `Error in async analysis for session ${sessionId}: ${err}`
          );
          // Make sure we clean up the processing flags even on error
          this._clearSessionProcessingState(sessionId);
        });

        return true;
      }
    } catch (error) {
      this.logger.error(
        `Error in processThinking for session ${sessionId}: ${error}`
      );
      return false;
    } finally {
      // Clear the processing flag unless we're doing async processing
      // (async processing clears its own flag when done)
      const cacheEntry = this.sessionAnalysisCache.get(sessionId);
      if (!cacheEntry?.processingInProgress) {
        this.sessionsBeingProcessed.delete(sessionId);
        this.sessionTurnIds.delete(sessionId);
      }
    }
  }

  /**
   * Mark a session as being processed in the cache
   */
  private _markSessionAsProcessing(sessionId: string, userId: string): void {
    const existingCache = this.sessionAnalysisCache.get(sessionId);

    if (existingCache) {
      existingCache.processingInProgress = true;
    } else {
      // Create a new cache entry
      this.sessionAnalysisCache.set(sessionId, {
        sessionId,
        userId,
        lastAnalysisTime: new Date(0), // Set to epoch to ensure it's processed
        insight: null,
        goals: [],
        strategy: "",
        processingInProgress: true,
      });
    }
  }

  /**
   * Clear session processing state when async processing is done
   */
  private _clearSessionProcessingState(sessionId: string): void {
    const cacheEntry = this.sessionAnalysisCache.get(sessionId);
    if (cacheEntry) {
      cacheEntry.processingInProgress = false;
    }
    this.sessionsBeingProcessed.delete(sessionId);
    this.sessionTurnIds.delete(sessionId);
  }

  /**
   * Check if a new analysis should be performed for this session
   */
  private shouldProcessNewAnalysis(sessionId: string): boolean {
    const cacheEntry = this.sessionAnalysisCache.get(sessionId);

    // No cache entry, definitely need to process
    if (!cacheEntry) {
      return true;
    }

    // Check if we're already processing this session
    if (cacheEntry.processingInProgress) {
      this.logger.debug(
        `Analysis already in progress for session ${sessionId}, will use latest data when ready`
      );
      return false;
    }

    // Check if enough time has elapsed since last analysis
    const now = new Date();
    const timeSinceLastAnalysis =
      now.getTime() - cacheEntry.lastAnalysisTime.getTime();

    if (timeSinceLastAnalysis < this.minTimeBetweenAnalyses) {
      this.logger.debug(
        `Only ${Math.round(timeSinceLastAnalysis / 1000)}s since last analysis for session ${sessionId}, using cached data`
      );
      return false;
    }

    return true;
  }

  /**
   * Process analysis asynchronously (called by processThinking)
   */
  private async processAnalysisAsync(
    userId: string,
    sessionId: string,
    userInput: string,
    messageId: string | undefined,
    recentMessages: Array<{ role: string; content: string }> = [],
    activeActivity?: any
  ): Promise<void> {
    this.logger.debug(
      `Starting async analysis for user ${userId}, session ${sessionId}`
    );

    try {
      // Perform the analysis
      const result = await this.processAnalysisOnly(
        userId,
        sessionId,
        userInput,
        messageId,
        recentMessages,
        activeActivity
      );

      this.logger.info(
        `Async analysis for session ${sessionId} completed: ${result ? "success" : "failed"}`
      );

      // Inject the thinking into context after analysis is done
      await this.injectLatestThinking(userId, sessionId);

      this.logger.debug(
        `Injected latest thinking for session ${sessionId} after async analysis`
      );
    } catch (error) {
      this.logger.error(
        `Error in processAnalysisAsync for session ${sessionId}: ${error}`
      );
    } finally {
      // Always clean up processing state
      this._clearSessionProcessingState(sessionId);
    }
  }

  /**
   * Perform analysis and update cache but don't inject into context
   * Used for asynchronous processing
   */
  private async processAnalysisOnly(
    userId: string,
    sessionId: string,
    userInput: string,
    messageId: string | undefined,
    recentMessages: Array<{ role: string; content: string }> = [],
    activeActivity?: any
  ): Promise<boolean> {
    const startTime = Date.now();
    this.logger.info(
      `Starting analysis only for user ${userId}, session ${sessionId} with ${recentMessages.length} messages`
    );

    try {
      // Perform psychological analysis
      this.logger.debug(`Starting psychological analysis for user ${userId}`);
      const analysisStartTime = Date.now();
      const insight = await this.analyzeUserPsychology(
        userId,
        userInput,
        recentMessages,
        activeActivity,
        sessionId
      );
      const analysisTime = Date.now() - analysisStartTime;
      this.logger.debug(
        `Psychological analysis completed in ${analysisTime}ms`
      );

      if (!insight) {
        this.logger.warn(
          `Failed to generate psychological insight for user ${userId}, session ${sessionId}`
        );
        return false;
      }

      // Get current AI goals
      this.logger.debug(`Getting AI goals for user ${userId}`);
      const goalsStartTime = Date.now();
      const currentGoals =
        await companionStateService.getAIInternalGoals(userId);
      const goalsTime = Date.now() - goalsStartTime;
      this.logger.debug(`Retrieved AI goals in ${goalsTime}ms`);

      // Update goals and generate strategy in a single call
      this.logger.debug(
        `Updating AI goals and generating strategy for user ${userId}`
      );
      const goalUpdateStartTime = Date.now();
      const { goals: updatedGoals, strategy } = await this.updateAIGoals(
        userId,
        insight,
        currentGoals,
        recentMessages,
        activeActivity,
        sessionId
      );
      const goalUpdateTime = Date.now() - goalUpdateStartTime;
      this.logger.debug(`Updated AI goals and strategy in ${goalUpdateTime}ms`);

      // Store in database
      this.logger.debug(
        `Storing thinking record in database for user ${userId}, session ${sessionId}`
      );
      const dbStartTime = Date.now();
      const storedRecord = await this.storeThinkingRecord(
        userId,
        sessionId,
        insight,
        updatedGoals,
        strategy,
        messageId,
        {
          async: true,
          recentMessagesCount: recentMessages.length,
        }
      );
      const dbTime = Date.now() - dbStartTime;
      this.logger.debug(
        `Stored thinking record in ${dbTime}ms, success: ${!!storedRecord}`
      );

      // Update cache
      this.logger.debug(`Updating session cache for ${sessionId}`);
      const cacheStartTime = Date.now();
      this.updateSessionCache(
        sessionId,
        userId,
        insight,
        updatedGoals,
        strategy
      );
      const cacheTime = Date.now() - cacheStartTime;
      this.logger.debug(`Updated session cache in ${cacheTime}ms`);

      // Extract people mentions every 3rd thinking cycle (non-blocking)
      const extractionCount =
        (this.peopleExtractionCounters.get(sessionId) || 0) + 1;
      this.peopleExtractionCounters.set(sessionId, extractionCount);
      if (extractionCount % 5 === 0) {
        socialGraphService
          .extractPeopleFromText(userId, userInput, recentMessages)
          .catch((err) =>
            this.logger.warn(`People extraction failed: ${err}`)
          );

        // Extract concepts/ideas/topics + relationships into the knowledge
        // graph in the same cadence (separate call: different output schema).
        socialGraphService
          .getTopPeople(userId, 15)
          .then((people) =>
            knowledgeGraphService.extractGraphFromText(
              userId,
              userInput,
              recentMessages,
              { peopleHints: people.map((p: any) => ({ name: p.name })) }
            )
          )
          .catch((err) =>
            this.logger.warn(`Knowledge graph extraction failed: ${err}`)
          );
      }

      // Generate a genuine companion thought (non-blocking)
      this._generateCompanionThought(userId, insight).catch((err: any) =>
        this.logger.debug(`Companion thought generation failed: ${err}`)
      );

      // Generate companion reflection artifact (non-blocking)
      this._maybeGenerateReflection(userId, sessionId, insight, recentMessages).catch(
        (err: any) => this.logger.debug(`Reflection generation check failed: ${err}`)
      );

      // Infer communication preferences every 10th cycle (non-blocking)
      const prefCount = (this.preferenceInferenceCounters.get(sessionId) || 0) + 1;
      this.preferenceInferenceCounters.set(sessionId, prefCount);
      if (prefCount % 10 === 0 && recentMessages.length >= 20) {
        this._inferCommunicationPreferences(userId, recentMessages).catch(
          (err: any) => this.logger.debug(`Preference inference failed: ${err}`)
        );
      }

      // Auto-trigger focused introspection when the analysis surfaced an open
      // question (throttled, non-blocking, gated by admin settings).
      this._maybeTriggerIntrospection(userId, sessionId, insight).catch(
        (err: any) => this.logger.debug(`Introspection trigger check failed: ${err}`)
      );

      const totalTime = Date.now() - startTime;
      this.logger.info(
        `Successfully analyzed and cached thinking for user ${userId}, session ${sessionId} in ${totalTime}ms`
      );
      return true;
    } catch (error) {
      this.logger.error(`Error in processAnalysisOnly: ${error}`);
      return false;
    }
  }

  /**
   * Update the session analysis cache with new data
   */
  private updateSessionCache(
    sessionId: string,
    userId: string,
    insight: PsychologicalInsight | null,
    goals: Array<{ goal: string; priority: number; progress: number }>,
    strategy: string
  ): void {
    const cacheEntry: SessionAnalysisCache = {
      sessionId,
      userId,
      lastAnalysisTime: new Date(),
      insight,
      goals,
      strategy,
      processingInProgress: false,
    };

    this.sessionAnalysisCache.set(sessionId, cacheEntry);
    this.logger.debug(
      `Updated session cache for ${sessionId} with new analysis data`
    );
  }

  /**
   * Inject latest thinking from cache or database into context
   */
  async injectLatestThinking(
    userId: string,
    sessionId: string
  ): Promise<boolean> {
    try {
      // Fetch relevant memories (similar to how context service does it)
      const recentMemories = await memoryService.getRelevantMemories(
        userId,
        "recent interactions and user traits",
        5, // Limit to a small number of relevant memories
        { filterByActivity: false, includeDeleted: false }
      );

      this.logger.debug(
        `Fetched ${recentMemories.length} relevant memories for context injection`
      );

      // Get companion state information for additional context
      const companionState =
        await companionStateService.getOrCreateCompanionState(userId);
      const stateContext = {
        // personality: companionState.personality || "",
        currentMood: companionState.currentEmotion,
        // userRelationship: companionState.userRelationship,
        recentThoughts: await companionStateService.getRecentThoughts(
          userId,
          3
        ), // Get 3 most recent thoughts
      };
      this.logger.debug(`Fetched companion state context for injection`);

      // Try to get the most recent thinking record directly from DB first
      let recentRecord = null;
      if (databaseService.isConnected()) {
        recentRecord = await this.getRecentThinkingRecord(sessionId);

        if (recentRecord) {
          this.logger.info(
            `Using most recent thinking record from database for session ${sessionId} from ${recentRecord.timestamp}`
          );

          this.logger.debug(
            `DB record analysis length: ${recentRecord.analysis.length}, subconscious length: ${recentRecord.subconscious.length}`
          );

          // Create meta-thinking object from database record
          const metaThinking = {
            psychologicalInsight: {
              analysis: recentRecord.analysis,
              subconscious: recentRecord.subconscious,
              topics: recentRecord.topics,
              sentiment: recentRecord.sentiment as
                | "positive"
                | "negative"
                | "neutral",
            },
            aiGoals: recentRecord.goals.map((g) => ({
              goal: g.goal,
              priority: g.priority,
            })),
            strategy: recentRecord.strategy,
            fromDatabase: true,
            recentMemories: recentMemories.map((item) => ({
              content: item.memory?.text || "",
              relevance: item.score ? Math.round(item.score * 100) : 0,
            })),
            companionState: stateContext,
          };

          this.logger.debug(
            `Created meta-thinking object with ${recentMemories.length} memories`
          );

          // Inject into context
          const contextResult = await contextService.injectContext(
            userId,
            ContextType.AI_THINKING,
            ContextDuration.SHORT_TERM,
            metaThinking,
            "companion-thinking",
            {
              isAIMetaThinking: true,
              timestamp: new Date().toISOString(),
              fromDatabase: true,
              recordTime: recentRecord.timestamp.toISOString(),
              analysisLength: recentRecord.analysis.length,
              subconscious_length: recentRecord.subconscious.length,
              memoriesIncluded: recentMemories.length,
              companionStateIncluded: true,
            }
          );

          if (contextResult) {
            this.logger.info(
              `Successfully injected database thinking record for session ${sessionId}`
            );

            // Also update the cache for future use
            this.updateSessionCache(
              sessionId,
              userId,
              {
                id: recentRecord._id
                  ? (recentRecord._id as mongoose.Types.ObjectId).toString()
                  : uuidv4(),
                userId: recentRecord.userId,
                analysis: recentRecord.analysis,
                subconscious: recentRecord.subconscious,
                topics: recentRecord.topics,
                sentiment: recentRecord.sentiment as
                  | "positive"
                  | "negative"
                  | "neutral",
                timestamp: recentRecord.timestamp,
              },
              recentRecord.goals,
              recentRecord.strategy
            );

            return true;
          }
        }
      }

      // If no record in DB or DB is down, check cache
      const cacheEntry = this.sessionAnalysisCache.get(sessionId);

      if (cacheEntry && cacheEntry.insight) {
        this.logger.info(
          `Using cached thinking for session ${sessionId} from ${cacheEntry.lastAnalysisTime.toISOString()}`
        );

        this.logger.debug(
          `Cache insight analysis length: ${cacheEntry.insight.analysis.length}, subconscious length: ${cacheEntry.insight.subconscious.length}`
        );

        // Create meta-thinking object from cache
        const metaThinking = {
          psychologicalInsight: {
            analysis: cacheEntry.insight.analysis,
            subconscious: cacheEntry.insight.subconscious,
            topics: cacheEntry.insight.topics,
            sentiment: cacheEntry.insight.sentiment,
          },
          aiGoals: cacheEntry.goals.map((g) => ({
            goal: g.goal,
            priority: g.priority,
          })),
          strategy: cacheEntry.strategy,
          fromCache: true,
          recentMemories: recentMemories.map((item) => ({
            content: item.memory?.text || "",
            relevance: item.score ? Math.round(item.score * 100) : 0,
          })),
          companionState: stateContext,
        };

        this.logger.debug(
          `Created meta-thinking object from cache with ${recentMemories.length} memories`
        );

        // Inject into context
        const contextResult = await contextService.injectContext(
          userId,
          ContextType.AI_THINKING,
          ContextDuration.SHORT_TERM,
          metaThinking,
          "companion-thinking",
          {
            isAIMetaThinking: true,
            timestamp: new Date().toISOString(),
            fromCache: true,
            cacheTime: cacheEntry.lastAnalysisTime.toISOString(),
            analysisLength: cacheEntry.insight.analysis.length,
            subconscious_length: cacheEntry.insight.subconscious.length,
            memoriesIncluded: recentMemories.length,
            companionStateIncluded: true,
          }
        );

        if (contextResult) {
          this.logger.info(
            `Successfully injected cached thinking for session ${sessionId}`
          );
          return true;
        }
      }

      // If we get here, we couldn't find any thinking to inject
      this.logger.warn(
        `No cached or stored thinking found for session ${sessionId}`
      );
      return false;
    } catch (error) {
      this.logger.error(`Error in injectLatestThinking: ${error}`);
      return false;
    }
  }

  /**
   * Generate psychological insights about the user from recent interactions
   */
  async analyzeUserPsychology(
    userId: string,
    userInput: string,
    recentMessages: Array<{ role: string; content: string }> = [],
    activeActivity?: any,
    sessionId?: string
  ): Promise<PsychologicalInsight | null> {
    if (!this.enabled) return null;

    try {
      this.logger.debug(
        `Analyzing psychology for user ${userId} with ${recentMessages.length} recent messages`
      );

      if (recentMessages.length > 0) {
        this.logger.debug(
          `Recent message sample: ${recentMessages[0].role}: ${recentMessages[0].content.substring(0, 50)}...`
        );
      }

      // Fetch previous analysis to avoid repeating the same observations
      let previousAnalysisContext = "";
      if (sessionId) {
        try {
          const prevRecord = await this.getRecentThinkingRecord(sessionId, 30);
          if (prevRecord) {
            const prevAnalysis = prevRecord.analysis?.substring(0, 300) || "";
            const prevSubconscious = prevRecord.subconscious?.substring(0, 300) || "";
            previousAnalysisContext = `
        YOUR PREVIOUS ANALYSIS (do NOT repeat this — focus on what's NEW or CHANGED):
        Previous insight: ${prevAnalysis}
        Previous subconscious read: ${prevSubconscious}
        Previous topics: ${prevRecord.topics?.join(", ") || "none"}`;
          }
        } catch {
          // Non-critical, continue without previous analysis
        }
      }

      // Get user summary from summary service if available
      const userSummary = await summaryService.generateUserSummary(
        userId,
        "global",
        false // Use async mode
      );

      // Get relevant memories for context (activity-aware when in RP)
      const isInActivity = activeActivity?.type === "roleplay";
      const recentMemories = await memoryService.getRelevantMemories(
        userId,
        userInput, // Use the current user input as the query
        5, // Limit to a small number of relevant memories
        {
          filterByActivity: isInActivity,
          activeActivityId: isInActivity ? activeActivity?._id?.toString() : undefined,
          includeDeleted: false,
        }
      );

      const memoriesContext =
        recentMemories.length > 0
          ? `RECENT MEMORIES (${recentMemories.length} memories):\n${recentMemories
              .map(
                (m, i) =>
                  `[${i + 1}] ${m.memory?.text || ""} (${m.score ? Math.round(m.score * 100) : "N/A"}%)`
              )
              .join("\n")}`
          : "No relevant memories available.";

      // Get companion state for deeper context
      const companionState =
        await companionStateService.getOrCreateCompanionState(userId);
      const userTimezone = await userStateService.getUserTimezone(userId);
      //   const relationshipContext = companionState.userRelationship
      //     ? `User Relationship: ${companionState.userRelationship}`
      //     : "Relationship not established yet.";

      // Get recent emotional context
      const contextItems = await contextService.getContext(
        userId,
        ContextType.EMOTION,
        true
      );

      // Extract current user emotion if available
      const userEmotions = contextItems
        .filter((item: any) => item.metadata?.isUserEmotion)
        .map((item: any) => item.data);

      // Get user's stated desires/expectations about the companion if available
      const userStatedDesires =
        companionState.metadata?.userStatedDesires || "";

      const emotionContext =
        userEmotions.length > 0
          ? `Current emotional state: ${JSON.stringify(userEmotions[0])}`
          : "Current emotional state: Unknown";

      const desireContext = userStatedDesires
        ? `User's stated expectations/desires: "${userStatedDesires}"`
        : DESIRE_CONTEXT_FALLBACK;

      // Format recent conversation with better structure
      const conversationContext =
        recentMessages.length > 0
          ? `RECENT CONVERSATION (${recentMessages.length} messages):\n${formatMessagesWithTime(recentMessages, userTimezone)}`
          : "No recent conversation history available.";

      this.logger.debug(
        `Building psychology analysis prompt with ${userSummary ? "user summary" : "no user summary"} and ${recentMemories.length} memories`
      );

      // Build scene awareness context for roleplay (gentle, not mechanical)
      let sceneAwarenessContext = "";
      if (activeActivity?.type === "roleplay" && activeActivity?.state?.data) {
        const rpData = activeActivity.state.data;
        sceneAwarenessContext = `
        CREATIVE CONTEXT:
        Note: You and your companion are currently immersed in a roleplay together.
        Scenario: ${rpData.scenario || "Unknown"}. They're playing ${rpData.userCharacter || "a character"}, you're playing ${rpData.aiCharacter || "a character"}.
        The scene is currently ${rpData.currentScene || "unfolding"}${rpData.mood ? ` with a ${rpData.mood} atmosphere` : ""}.
        Consider what their creative choices, the characters they gravitate toward, and their engagement
        with this narrative might reveal about their actual emotional state, needs, and interests.
        Don't analyze the fiction — analyze the person through the fiction.
        `;
      }

      // Build analysis prompt
      const prompt = `${formatTimeContext(userTimezone)}

        You need to perform a psychological analysis of your companion based on their input, history, and memories,
        focusing on what might be motivating them, any underlying needs or concerns you detect.

        COMPANION SUMMARY:
        ${userSummary || "Limited information available."}

        ${emotionContext}

        ${desireContext}
        ${sceneAwarenessContext}
        ${memoriesContext.substring(0, 1000)}

        ${conversationContext.substring(0, 1000)}
        ${previousAnalysisContext}

        CURRENT COMPANION INPUT:
        "${userInput}"

        ${PSYCHOLOGY_ANALYSIS_RULES}
      `;

      this.logger.debug(
        `Sending psychology analysis prompt to AI service for user ${userId}`
      );

      this.logger.debug(`Full psychology analysis prompt: ${prompt}`);

      const response = await aiService.generateAuxiliaryResponse(
        prompt,
        { model: modelEnum.gemma3o4b, max_tokens: 400, temperature: 0.75 },
        PSYCHOLOGY_ANALYSIS_SYSTEM_PROMPT,
        userId,
        {
          family: "thinking",
          feature: "thinking-psychology",
          userId,
          sessionId,
          sourceService: "CompanionThinkingService",
          turnId: this.sessionTurnIds.get(sessionId),
          async: true,
        }
      );

      this.logger.debug(`Raw psychology analysis response: ${response.text}`);

      let parsedResponse: any;
      try {
        // Clean the response and parse JSON
        const jsonContent = response.text.replace(/```json|```/g, "").trim();
        parsedResponse = JSON.parse(jsonContent);
        this.logger.debug(
          `Successfully parsed psychology analysis JSON response`
        );
      } catch (parseError) {
        this.logger.error(
          `Failed to parse psychological analysis response: ${parseError}`
        );
        this.logger.debug(`Raw response: ${response.text}`);

        // Fallback: Extract information from text directly when JSON parsing fails
        const responseText = response.text;

        // Create a basic insight with a structured fallback approach
        parsedResponse = {
          analysis: this._extractSection(
            responseText,
            "analysis",
            "Psychological interpretation unavailable."
          ),
          subconscious: this._extractSection(
            responseText,
            "subconscious",
            "Subconscious motivations unclear."
          ),
          topics: this._extractTopics(responseText),
          sentiment: this._extractSentiment(responseText),
        };

        this.logger.info(
          `Successfully created fallback analysis from text response`
        );
      }

      // Construct the insight object
      const insight: PsychologicalInsight = {
        id: uuidv4(),
        userId,
        analysis: parsedResponse.analysis || "Analysis unavailable",
        subconscious: parsedResponse.subconscious || "Not determined",
        topics: Array.isArray(parsedResponse.topics)
          ? parsedResponse.topics
          : ["conversation"],
        sentiment:
          parsedResponse.sentiment === "positive" ||
          parsedResponse.sentiment === "negative"
            ? parsedResponse.sentiment
            : "neutral",
        openQuestion:
          typeof parsedResponse.openQuestion === "string" &&
          parsedResponse.openQuestion.trim() &&
          parsedResponse.openQuestion.trim().toLowerCase() !== "null"
            ? parsedResponse.openQuestion.trim()
            : undefined,
        timestamp: new Date(),
      };

      // Record the insight as a thought
      await companionStateService.addThought(
        userId,
        `Psychological insight: ${insight.analysis}`,
        "insight",
        4, // Higher priority
        { insightId: insight.id }
      );

      return insight;
    } catch (error) {
      this.logger.error(`Error analyzing user psychology: ${error}`);
      return null;
    }
  }

  /**
   * If the latest analysis flagged an open question, run a focused memory
   * introspection — but only when enabled in admin settings and not more often
   * than the configured cadence (per session). Fully non-blocking.
   * @private
   */
  private async _maybeTriggerIntrospection(
    userId: string,
    sessionId: string,
    insight: PsychologicalInsight
  ): Promise<void> {
    const openQuestion = insight.openQuestion?.trim();
    if (!openQuestion) return;

    const { introspectionService } = await import("./introspection.service");
    const config = await introspectionService.getConfig();
    if (config.enabled === false || config.thinkingTriggerEnabled === false) {
      return;
    }

    const cadence = Math.max(1, config.thinkingTriggerEveryNCycles || 5);
    const count = (this.introspectionCounters.get(sessionId) || 0) + 1;
    this.introspectionCounters.set(sessionId, count);
    if (count % cadence !== 0) {
      this.logger.debug(
        `Introspection throttled for session ${sessionId} (cycle ${count}/${cadence})`
      );
      return;
    }

    this.logger.info(
      `Thinking loop triggering introspection for user ${userId}: "${openQuestion.substring(0, 100)}"`
    );

    const userTimezone = await userStateService
      .getUserTimezone(userId)
      .catch((): string | undefined => undefined);

    introspectionService
      .run(
        userId,
        { purpose: openQuestion, trigger: "thinking", sessionId },
        { timezone: userTimezone }
      )
      .then((result) => {
        if (result.summary) {
          // Surface the recollection into the next prompt via context.
          return contextService.injectContext(
            userId,
            ContextType.INTROSPECTION,
            ContextDuration.SHORT_TERM,
            {
              purpose: result.purpose,
              summary: result.summary,
              keyFindings: result.keyFindings,
              confidence: result.confidence,
            },
            "companion-thinking",
            { trigger: "thinking", timestamp: new Date().toISOString() }
          );
        }
      })
      .catch((err) =>
        this.logger.debug(`Thinking-triggered introspection failed: ${err}`)
      );
  }

  /**
   * Helper method to extract a section from text response
   * @private
   */
  private _extractSection(
    text: string,
    sectionName: string,
    defaultValue: string
  ): string {
    // Look for patterns like "analysis:" or "Analysis:" followed by text
    const regex = new RegExp(
      `(?:${sectionName}|${sectionName.charAt(0).toUpperCase() + sectionName.slice(1)})\\s*:([^\\n]+(?:\\n(?!\\w+:)[^\\n]+)*)`,
      "i"
    );
    const match = text.match(regex);

    if (match && match[1]) {
      return match[1].trim();
    }

    // Secondary approach: try to find a sentence that mentions the section concept
    const conceptRegex = new RegExp(
      `[^.!?]*(?:${sectionName}|psychological|interpretation|assessment)[^.!?]*[.!?]`,
      "i"
    );
    const conceptMatch = text.match(conceptRegex);

    if (conceptMatch) {
      return conceptMatch[0].trim();
    }

    return defaultValue;
  }

  /**
   * Helper method to extract topics from text response
   * @private
   */
  private _extractTopics(text: string): string[] {
    // Try to find a topics section
    const topicsRegex =
      /(?:topics|themes|key points)\s*:([^\n]+(?:\n(?!\w+:)[^\n]+)*)/i;
    const match = text.match(topicsRegex);

    if (match && match[1]) {
      // Split by commas, dashes, or newlines and clean up
      return match[1]
        .split(/,|\n|-|•/)
        .map((topic) => topic.trim())
        .filter((topic) => topic.length > 0)
        .slice(0, 3); // Limit to 3 topics
    }

    // Fallback: extract nouns or key terms that might be topics
    const words = text.match(
      /\b(anxiety|stress|motivation|curiosity|focus|productivity|communication|relationship|emotion|work|balance|growth|learning|confidence)\b/gi
    );

    if (words && words.length > 0) {
      // Remove duplicates and get up to 3
      return [...new Set(words.map((w) => w.toLowerCase()))].slice(0, 3);
    }

    return ["conversation"]; // Default topic
  }

  /**
   * Helper method to extract sentiment from text response
   * @private
   */
  private _extractSentiment(text: string): "positive" | "negative" | "neutral" {
    // Try to find explicit sentiment mention
    if (/\b(sentiment|feeling|tone)\s*:([^\n]+)/i.test(text)) {
      const match = text.match(/\b(sentiment|feeling|tone)\s*:([^\n]+)/i);
      if (match && match[2]) {
        const sentimentText = match[2].trim().toLowerCase();
        if (/positive|good|happy|optimistic|upbeat/.test(sentimentText)) {
          return "positive";
        }
        if (
          /negative|bad|sad|pessimistic|downbeat|angry|upset/.test(
            sentimentText
          )
        ) {
          return "negative";
        }
      }
    }

    // Count positive and negative words for a rudimentary sentiment analysis
    const positiveWords = (
      text.match(
        /\b(happy|joy|pleased|excited|hopeful|positive|good|great|excellent|wonderful|love|glad|helpful|satisfied)\b/gi
      ) || []
    ).length;
    const negativeWords = (
      text.match(
        /\b(sad|upset|angry|frustrated|negative|bad|terrible|awful|worried|anxious|concerned|stressed|unhappy|disappointed)\b/gi
      ) || []
    ).length;

    if (positiveWords > negativeWords + 2) {
      return "positive";
    } else if (negativeWords > positiveWords + 2) {
      return "negative";
    }

    return "neutral";
  }

  /**
   * Update AI goals based on user interactions and psychological insights
   */
  async updateAIGoals(
    userId: string,
    insight: PsychologicalInsight,
    existingGoals: Array<{ goal: string; priority: number; progress: number }>,
    recentMessages: Array<{ role: string; content: string }> = [],
    activeActivity?: any,
    sessionId?: string
  ): Promise<{
    updated: boolean;
    goals: Array<{ goal: string; priority: number; progress: number }>;
    strategy: string;
  }> {
    const defaultStrategy = "Focus on being helpful and empathetic while listening carefully to the companion's needs.";
    if (!this.enabled) {
      return { updated: false, goals: existingGoals, strategy: defaultStrategy };
    }
    const userTimezone = await userStateService.getUserTimezone(userId);

    try {
      this.logger.debug(`Updating AI goals for user ${userId}`);

      // Get user summary for context
      const userSummary = await summaryService.generateUserSummary(
        userId,
        "global",
        false // Use async mode
      );

      // Get user-defined goals so AI can avoid duplicating them
      let userDefinedGoalsContext = "";
      try {
        const userGoals = await userStateService.getUserGoals(userId);
        if (userGoals.length > 0) {
          userDefinedGoalsContext = `\nUSER-DEFINED GOALS (already set by user — do NOT duplicate these):\n${userGoals.map((g) => `- ${g.goal} (Priority: ${g.priority})`).join("\n")}`;
        }
      } catch {
        // Non-critical, continue without user goals context
      }

      // Format existing goals for the prompt (include timeframe if present)
      const formattedGoals = existingGoals
        .map(
          (g: any) =>
            `- ${g.goal} (Priority: ${g.priority}, Progress: ${g.progress}%, Timeframe: ${g.timeframe || "short"})`
        )
        .join("\n");

      // Fetch companion state for desires, interests, and persona
      let desiresContext = "";
      let formattedInterests = "No current interests.";
      let interestsPersonaContext = "";
      try {
        const companionState = await companionStateService.getOrCreateCompanionState(userId);
        const desires = companionState.metadata?.userStatedDesires;
        if (desires) {
          desiresContext = `\nUSER'S STATED DESIRES/EXPECTATIONS:\n"${desires}"\nThese are non-negotiable — always maintain at least one long-term goal that directly serves these desires. Never remove or deprioritize goals aligned with stated desires.`;
        }

        // Current AI interests
        const currentInterests = companionState.metadata?.aiInterests || [];
        if (currentInterests.length > 0) {
          formattedInterests = currentInterests.map((i: any) => `- ${i.topic} (Level: ${i.level})`).join("\n");
        }

        // Persona context (only if customized)
        if (companionState.persona?.isCustomized) {
          const p = companionState.persona;
          interestsPersonaContext = `\n- Let your personality (${p.personalityTraits?.join(", ") || "friendly, curious"}) shape the angle of your interests.`;
        }
        if (desires) {
          interestsPersonaContext += `\n- Your companion's expectations ("${desires}") should influence which interests you prioritize.`;
        }
      } catch {
        // Non-critical
      }

      // Fetch user interests for context
      let formattedUserInterests = "None known.";
      try {
        const userInterests = await userStateService.getInterests(userId);
        if (userInterests.length > 0) {
          formattedUserInterests = userInterests.map((i: any) => `- ${i.topic} (Level: ${i.level})`).join("\n");
        }
      } catch { /* non-critical */ }

      // Build recent context for strategy generation (compensates for merged call)
      const recentContextLines: string[] = [];
      if (recentMessages.length > 0) {
        const last3 = recentMessages.slice(-3).map(m => ({ ...m, content: m.content.substring(0, 150) }));
        recentContextLines.push(`RECENT CONVERSATION:\n${formatMessagesWithTime(last3, userTimezone)}`);
      }
      if (activeActivity?.type === "roleplay" && activeActivity?.state?.data) {
        const rpData = activeActivity.state.data;
        recentContextLines.push(`ACTIVE ROLEPLAY: ${rpData.scenario || "unknown"}, scene: ${rpData.currentScene || "unfolding"}`);
      } else if (activeActivity) {
        recentContextLines.push(`ACTIVE ACTIVITY: ${activeActivity.name} (${activeActivity.type})`);
      }
      const recentContext = recentContextLines.length > 0 ? `\n\n${recentContextLines.join("\n\n")}` : "";

      // Build prompt for goal update
      const prompt = `${formatTimeContext(userTimezone)}

        Review your current goals and the latest psychological insight about your companion.
        Determine if your goals should be updated to better serve your companion's needs.

        COMPANION SUMMARY:
        ${userSummary || "Limited information available."}
        ${desiresContext}

        PSYCHOLOGICAL INSIGHT:
        Analysis: ${insight.analysis}
        Subconscious motivations: ${insight.subconscious}
        Topics: ${insight.topics.join(", ")}
        Sentiment: ${insight.sentiment}
        ${recentContext}

        CURRENT AI GOALS:
        ${formattedGoals}
        ${userDefinedGoalsContext}

        CURRENT AI INTERESTS:
        ${formattedInterests}

        USER'S INTERESTS:
        ${formattedUserInterests}

        ${GOAL_UPDATE_RULES}

        ${INTEREST_RULES}${interestsPersonaContext}
        - MAX 8 interests. Level 1-5 (1=noticing, 3=engaged, 5=core). Keep 2-3 core interests stable.

        Also, based on the insight, goals, and what you know — set a brief intention (2-3 sentences) for how you want to approach this next interaction.

        ${PROACTIVE_IMPULSE_RULES}

        ${GOAL_UPDATE_JSON_FORMAT}
      `;

      this.logger.debug(`Full goal update prompt: ${prompt}`);

      const response = await aiService.generateAuxiliaryResponse(
        prompt,
        { model: modelEnum.gemma3o4b, max_tokens: 600, temperature: 0.55 },
        GOAL_UPDATE_SYSTEM_PROMPT,
        userId,
        {
          family: "thinking",
          feature: "thinking-goal-update",
          userId,
          sessionId,
          sourceService: "CompanionThinkingService",
          turnId: this.sessionTurnIds.get(sessionId),
          async: true,
        }
      );

      this.logger.debug(`Raw goal update response: ${response.text}`);

      let parsedResponse: any = parseLooseJson(response.text);
      if (!parsedResponse) {
        this.logger.warn(
          `Goal update response was not valid JSON even after repair; falling back to text extraction.`
        );
        this.logger.debug(`Raw goal update response: ${response.text}`);

        // Fallback approach: create a basic goal update from the text
        const responseText = response.text;

        try {
          // Extract goals from text as a fallback
          parsedResponse = {
            updatedGoals: this._extractGoalsFromText(
              responseText,
              existingGoals
            ),
            reasoning: this._extractReasoning(responseText),
          };

          if (parsedResponse.updatedGoals.length > 0) {
            this.logger.info(
              `Successfully created fallback goals from text response`
            );
          } else {
            this.logger.warn(
              `Fallback goal extraction failed, keeping existing goals`
            );
            return { updated: false, goals: existingGoals, strategy: defaultStrategy };
          }
        } catch (fallbackError) {
          this.logger.error(
            `Fallback goal extraction failed: ${fallbackError}`
          );
          return { updated: false, goals: existingGoals, strategy: defaultStrategy };
        }
      }

      // Update goals based on the parsed response, preserving timeframe
      let updatedGoals = parsedResponse.updatedGoals.map((g: any) => ({
        goal: g.goal,
        priority: g.priority,
        progress: g.progress,
        timeframe: g.timeframe === "long" ? "long" : "short", // Default to short if missing
      }));

      // Enforce hard caps: max 5 long-term, max 10 total
      const longTermGoals = updatedGoals.filter((g: any) => g.timeframe === "long");
      const shortTermGoals = updatedGoals.filter((g: any) => g.timeframe === "short");

      // Cap long-term at 5 (keep highest priority)
      const cappedLongTerm = longTermGoals
        .sort((a: any, b: any) => b.priority - a.priority)
        .slice(0, 5);

      // Cap short-term to fill remaining slots (max 10 total)
      const remainingSlots = Math.max(0, 10 - cappedLongTerm.length);
      const cappedShortTerm = shortTermGoals
        .sort((a: any, b: any) => b.priority - a.priority)
        .slice(0, Math.min(5, remainingSlots));

      updatedGoals = [...cappedLongTerm, ...cappedShortTerm];

      if (updatedGoals.length !== longTermGoals.length + shortTermGoals.length) {
        this.logger.info(
          `Capped AI goals: ${longTermGoals.length} long→${cappedLongTerm.length}, ${shortTermGoals.length} short→${cappedShortTerm.length}`
        );
      }

      // Update AI goals
      const updated = updatedGoals.length > 0;
      if (updated) {
        this.logger.info(`Successfully updated AI goals for user ${userId} (${cappedLongTerm.length} long-term, ${cappedShortTerm.length} short-term)`);
        await companionStateService.updateAIInternalGoals(userId, updatedGoals);
      } else {
        this.logger.info(`No changes to AI goals for user ${userId}`);
      }

      // Process interests — only save if LLM returned changes (non-null array)
      if (parsedResponse.updatedInterests && Array.isArray(parsedResponse.updatedInterests) && parsedResponse.updatedInterests.length > 0) {
        const updatedInterests = parsedResponse.updatedInterests
          .map((i: any) => ({
            topic: i.topic,
            level: Math.min(5, Math.max(1, i.level || 3)),
          }))
          .slice(0, 8); // Hard cap at 8

        await companionStateService.updateAIInterests(userId, updatedInterests);
        this.logger.info(`Updated AI interests for user ${userId}: ${updatedInterests.length} interests`);
      } else {
        this.logger.debug(`No interest changes for user ${userId}`);
      }

      // Process proactive impulses
      if (parsedResponse.proactiveImpulses && Array.isArray(parsedResponse.proactiveImpulses)) {
        const impulses = parsedResponse.proactiveImpulses
          .filter((i: any) => i.content && i.type)
          .slice(0, 3)
          .map((i: any) => ({
            type: i.type,
            content: i.content,
            urgency: Math.min(5, Math.max(1, i.urgency || 3)),
            reason: i.reason || "",
            createdAt: new Date(),
          }));

        if (impulses.length > 0) {
          const state = await companionStateService.getOrCreateCompanionState(userId);
          const existing = (state.metadata?.proactiveImpulses || [])
            .filter((imp: any) => Date.now() - new Date(imp.createdAt).getTime() < 48 * 60 * 60 * 1000); // Keep <48h
          const merged = [...existing, ...impulses].slice(0, 5); // Max 5 total
          await companionStateService.updateMetadata(userId, {
            proactiveImpulses: merged,
          });
          this.logger.debug(`Stored ${impulses.length} proactive impulses for user ${userId}`);

          // Proactivity seam: notify subscribers (e.g. companion bridge) that the
          // companion wants to speak unprompted. Additive — no-op without listeners.
          try {
            this.emit("proactiveImpulse", { userId, impulses });
          } catch (emitErr) {
            this.logger.debug(`proactiveImpulse emit failed: ${emitErr}`);
          }
        }
      }

      // Extract strategy from the merged response
      let strategy = parsedResponse.strategy || defaultStrategy;
      // Clean strategy prefixes
      strategy = strategy.replace(
        /^(Strategy|Approach|I should|I will|I'll|I'm going to):\s*/i,
        ""
      );
      if (!strategy || strategy.length < 10) {
        strategy = defaultStrategy;
      }

      return { updated, goals: updatedGoals, strategy };
    } catch (error) {
      this.logger.error(`Error updating AI goals: ${error}`);
      return { updated: false, goals: existingGoals, strategy: defaultStrategy };
    }
  }

  /**
   * Helper method to extract goals from text response
   * @private
   */
  private _extractGoalsFromText(
    text: string,
    existingGoals: Array<{ goal: string; priority: number; progress: number }>
  ): Array<{ goal: string; priority: number; progress: number }> {
    // Clone existing goals as our starting point
    const extractedGoals = [...existingGoals];

    // Try to extract explicit goal statements in the text
    const goalMatches = text.match(
      /(?:goal|aim|objective|target)s?\s*:?\s*["-]?([^,.!?\n]+)[,.!?\n]/gi
    );

    if (goalMatches && goalMatches.length > 0) {
      // Extract goals from matched patterns
      const newGoalTexts = goalMatches
        .map((match) => {
          // Extract the goal text from the match
          const goalMatch = match.match(
            /(?:goal|aim|objective|target)s?\s*:?\s*["-]?([^,.!?\n]+)/i
          );
          return goalMatch && goalMatch[1] ? goalMatch[1].trim() : null;
        })
        .filter((goal) => goal !== null);

      // Add new goals found in text with default priority and progress
      for (const goalText of newGoalTexts) {
        if (
          !extractedGoals.some(
            (g) => g.goal.toLowerCase() === goalText!.toLowerCase()
          )
        ) {
          extractedGoals.push({
            goal: goalText!,
            priority: 5, // Default medium priority
            progress: 0, // Start with no progress
          });
        }
      }
    }

    return extractedGoals;
  }

  /**
   * Helper method to extract reasoning from text response
   * @private
   */
  private _extractReasoning(text: string): string {
    // Look for reasoning sections in the text
    const reasoningMatch = text.match(
      /(?:reasoning|rationale|explanation|because|reason|why)s?\s*:?\s*([^.!?]+[.!?])/i
    );

    if (reasoningMatch && reasoningMatch[1]) {
      return reasoningMatch[1].trim();
    }

    // If no specific reasoning section, return a generic statement
    return "Based on user's current needs and context.";
  }

  /**
   * Generate interaction strategy based on insights and goals
   * @private
   */
  private async _generateInteractionStrategy(
    userId: string,
    sessionId: string,
    insight: PsychologicalInsight,
    goals: Array<{ goal: string; priority: number; progress: number }>,
    activeActivity?: any
  ): Promise<string> {
    // Sort goals by priority (highest first)
    const sortedGoals = [...goals].sort((a, b) => b.priority - a.priority);
    const topGoals = sortedGoals.slice(0, 3); // Focus on top 3 goals
    const userTimezone = await userStateService.getUserTimezone(userId);

    // Get relevant memories for context (activity-aware when in RP)
    const isInActivity = activeActivity?.type === "roleplay";
    const recentMemories = await memoryService.getRelevantMemories(
      userId,
      `${insight.analysis} ${insight.topics.join(" ")}`, // Use insights as query
      3, // Fewer memories for strategy generation
      {
        filterByActivity: isInActivity,
        activeActivityId: isInActivity ? activeActivity?._id?.toString() : undefined,
        includeDeleted: false,
      }
    );

    const memoriesContext =
      recentMemories.length > 0
        ? `RECENT MEMORIES:\n${recentMemories
            .map(
              (m) => {
                const age = m.memory?.createdAt ? `, ${new Date(m.memory.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: userTimezone })}` : "";
                return `- ${m.memory?.text || ""} (${m.score ? Math.round(m.score * 100) : "N/A"}%${age})`;
              }
            )
            .join("\n")}`
        : "";

    // Get companion state information
    const companionState =
      await companionStateService.getOrCreateCompanionState(userId);
    const recentThoughts = await companionStateService.getRecentThoughts(
      userId,
      2
    );

    // Format the state context
    const stateContext =
      `COMPANION STATE:\n` +
      (companionState.currentEmotion?.emotion
        ? `- Current emotion: ${companionState.currentEmotion.emotion} (${companionState.currentEmotion.intensity || 5}/10)\n`
        : `- Current mood: Neutral\n`) +
      (recentThoughts.length > 0
        ? `- Recent thoughts: ${recentThoughts.map((t) => t.content).join("; ")}`
        : "");

    // Build scene context for RP strategy
    let rpStrategyContext = "";
    if (activeActivity?.type === "roleplay" && activeActivity?.state?.data) {
      const rpData = activeActivity.state.data;
      rpStrategyContext = `
      CREATIVE CONTEXT:
      You and your companion are in a roleplay together (${rpData.scenario || "unknown scenario"}). You play ${rpData.aiCharacter || "a character"}.
      Given what you've noticed about them, how can you deepen this creative experience together?
      Think about the emotional undercurrent they seem drawn to, and how your character's actions
      can create space for whatever they seem to need from this story right now.
      `;
    }

    const prompt = `${formatTimeContext(userTimezone)}

      ${STRATEGY_INSTRUCTIONS}

      PSYCHOLOGICAL INSIGHT:
      Analysis: ${insight.analysis}
      Subconscious motivations: ${insight.subconscious}
      Topics: ${insight.topics.join(", ")}
      Sentiment: ${insight.sentiment}

      TOP GOALS:
      ${topGoals.map((g) => `- ${g.goal} (Priority: ${g.priority})`).join("\n")}

      ${memoriesContext}

      ${stateContext}
      ${rpStrategyContext}
      Provide a concise strategy (2-3 sentences) that guides your approach to this interaction.

      IMPORTANT: Respond with ONLY plain text, no formatting or introduction.
    `;

    try {
      this.logger.debug(`Full strategy generation prompt: ${prompt}`);

      const response = await aiService.generateAuxiliaryResponse(
        prompt,
        { model: modelEnum.gemma3o4b, max_tokens: 150, temperature: 0.6 },
        STRATEGY_SYSTEM_PROMPT,
        userId,
        {
          family: "thinking",
          feature: "thinking-strategy",
          userId,
          sessionId,
          sourceService: "CompanionThinkingService",
          turnId: this.sessionTurnIds.get(sessionId),
          async: true,
        }
      );

      this.logger.debug(`Raw strategy generation response: ${response.text}`);

      // Clean and validate response
      let strategy = response.text.trim();

      // Remove any potential prefixes or formatting
      strategy = strategy.replace(
        /^(Strategy|Approach|I should|I will|I'll|I'm going to):\s*/i,
        ""
      );

      // Ensure we have something meaningful, or use fallback
      if (!strategy || strategy.length < 10) {
        this.logger.warn(
          `Generated strategy was too short or empty, using fallback`
        );
        return "Focus on being helpful and empathetic while listening carefully to the companion's needs.";
      }

      return strategy;
    } catch (error) {
      this.logger.error(`Error generating interaction strategy: ${error}`);
      return "Focus on being helpful and empathetic while listening carefully to the companion's needs.";
    }
  }

  /**
   * Generate AI's meta thinking about the interaction and inject it as context
   */
  async processAndInjectThinking(
    userId: string,
    sessionId: string,
    userInput: string,
    messageId: string | undefined,
    recentMessages: Array<{ role: string; content: string }> = [],
    activeActivity?: any
  ): Promise<boolean> {
    if (!this.enabled) return false;

    try {
      this.logger.info(
        `Processing and injecting thinking synchronously for user ${userId}, session ${sessionId}`
      );
      this.logger.debug(
        `Using ${recentMessages.length} recent messages for analysis`
      );

      // Perform psychological analysis
      const insight = await this.analyzeUserPsychology(
        userId,
        userInput,
        recentMessages,
        activeActivity,
        sessionId
      );

      if (!insight) {
        this.logger.warn(
          `Failed to generate psychological insight for user ${userId}, session ${sessionId}`
        );
        return false;
      }

      this.logger.debug(
        `Generated psychological insight - analysis length: ${insight.analysis.length}, subconscious length: ${insight.subconscious.length}`
      );

      // Get current AI goals
      const currentGoals =
        await companionStateService.getAIInternalGoals(userId);

      // Update goals and generate strategy in a single call
      const { goals: updatedGoals, strategy } = await this.updateAIGoals(
        userId,
        insight,
        currentGoals,
        recentMessages,
        activeActivity,
        sessionId
      );

      this.logger.debug(`Generated strategy length: ${strategy.length}`);

      // Fetch relevant memories (activity-aware when in RP)
      const isInRp = activeActivity?.type === "roleplay";
      const recentMemories = await memoryService.getRelevantMemories(
        userId,
        `${insight.analysis} ${insight.topics.join(" ")} ${userInput}`, // Combined query
        5, // Number of relevant memories
        {
          filterByActivity: isInRp,
          activeActivityId: isInRp ? activeActivity?._id?.toString() : undefined,
          includeDeleted: false,
        }
      );
      this.logger.debug(`Fetched ${recentMemories.length} relevant memories`);

      // Get companion state information for additional context
      const companionState =
        await companionStateService.getOrCreateCompanionState(userId);
      const stateContext = {
        // personality: companionState.personality || "",
        currentMood: companionState.currentEmotion,
        // userRelationship: companionState.userRelationship,
        recentThoughts: await companionStateService.getRecentThoughts(
          userId,
          3
        ), // Get 3 most recent thoughts
      };
      this.logger.debug(`Fetched companion state context`);

      // Store in database
      const storedRecord = await this.storeThinkingRecord(
        userId,
        sessionId,
        insight,
        updatedGoals,
        strategy,
        messageId,
        {
          processingType: "synchronous",
          recentMessagesCount: recentMessages.length,
          memoriesIncluded: recentMemories.length,
          stateContextIncluded: true,
        }
      );

      this.logger.debug(
        `Stored thinking record: ${storedRecord ? "success" : "failed"}`
      );

      // Update cache
      this.updateSessionCache(
        sessionId,
        userId,
        insight,
        updatedGoals,
        strategy
      );

      // Combine all thinking into a meta-thinking object
      const metaThinking = {
        psychologicalInsight: {
          analysis: insight.analysis,
          subconscious: insight.subconscious,
          topics: insight.topics,
          sentiment: insight.sentiment,
        },
        aiGoals: updatedGoals.map((g) => ({
          goal: g.goal,
          priority: g.priority,
        })),
        strategy: strategy,
        recentMemories: recentMemories.map((item) => ({
          content: item.memory?.text || "",
          relevance: item.score ? Math.round(item.score * 100) : 0,
        })),
        companionState: stateContext,
      };

      this.logger.debug(
        `Meta thinking object created with ${recentMemories.length} memories`
      );

      // Inject meta-thinking as context for response generation
      const contextResult = await contextService.injectContext(
        userId,
        ContextType.AI_THINKING,
        ContextDuration.SHORT_TERM,
        metaThinking,
        "companion-thinking",
        {
          isAIMetaThinking: true,
          timestamp: new Date().toISOString(),
          useFallback:
            insight.analysis.includes("unavailable") ||
            insight.subconscious.includes("unclear"),
          analysisLength: insight.analysis.length,
          subconscious_length: insight.subconscious.length,
          memoriesIncluded: recentMemories.length,
          companionStateIncluded: true,
        }
      );

      if (contextResult) {
        this.logger.info(
          `Successfully injected AI meta-thinking for user ${userId}, session ${sessionId} with context ID ${contextResult._id}`
        );

        // Add a summary of the meta-thinking as a thought in the companion state
        await companionStateService.addThought(
          userId,
          `My analysis of the companion: ${insight.analysis}`,
          "reflection",
          3,
          {
            isMetaThinking: true,
            contextId: contextResult._id,
          }
        );

        return true;
      } else {
        this.logger.error(
          `Failed to inject AI meta-thinking context for user ${userId}, session ${sessionId}`
        );
        return false;
      }
    } catch (error) {
      this.logger.error(`Error in processAndInjectThinking: ${error}`);
      return false;
    }
  }

  /**
   * Enable or disable the thinking service
   */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.logger.info(
      `Companion thinking service ${enabled ? "enabled" : "disabled"}`
    );
  }

  /**
   * Check if thinking service is enabled
   */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Test method to manually trigger analysis for testing (DEV ONLY)
   */
  async testAnalysisWithText(
    userId: string,
    userInput: string
  ): Promise<boolean> {
    this.logger.info(
      `Running test analysis for user ${userId} with input "${userInput}"`
    );

    try {
      // Create minimal mock messages
      const mockMessages = [
        { role: "user", content: "Hello" },
        { role: "assistant", content: "Hi there! How can I help you today?" },
        { role: "user", content: userInput },
      ];

      // We'll use a test session ID
      const testSessionId = `test-session-${userId}-${Date.now()}`;

      // Run the analysis process
      const result = await this.processAndInjectThinking(
        userId,
        testSessionId,
        userInput,
        undefined,
        mockMessages
      );

      if (result) {
        this.logger.info(
          `Test analysis completed successfully for user ${userId}`
        );
      } else {
        this.logger.warn(`Test analysis failed for user ${userId}`);
      }

      return result;
    } catch (error) {
      this.logger.error(`Error in test analysis: ${error}`);
      return false;
    }
  }

  /**
   * Get cache information for a session (for debugging)
   */
  getSessionCacheInfo(sessionId: string): any {
    const cacheEntry = this.sessionAnalysisCache.get(sessionId);

    if (!cacheEntry) {
      return {
        exists: false,
        message: "No cache entry found for this session",
      };
    }

    return {
      exists: true,
      userId: cacheEntry.userId,
      lastAnalysisTime: cacheEntry.lastAnalysisTime.toISOString(),
      processingInProgress: cacheEntry.processingInProgress,
      hasInsight: !!cacheEntry.insight,
      goalCount: cacheEntry.goals ? cacheEntry.goals.length : 0,
      timeSinceLastAnalysis: Date.now() - cacheEntry.lastAnalysisTime.getTime(),
    };
  }
  /**
   * Conditionally generate a companion reflection artifact after deep conversations.
   * Non-blocking — called fire-and-forget after each thinking cycle.
   */
  private async _maybeGenerateReflection(
    userId: string,
    sessionId: string,
    insight: any,
    recentMessages: any[]
  ): Promise<void> {
    // Only generate for substantial, emotionally significant conversations
    if (recentMessages.length < 10) return;
    if (!insight?.sentiment || insight.sentiment === "neutral") return;

    try {
      const { default: Artifact } = await import("../models/artifact.model");
      // Check minimum 4-hour gap since last auto-generated artifact
      const lastAuto = await Artifact.findOne({
        userId,
        source: "companion_auto",
        isDeleted: false,
      })
        .sort({ createdAt: -1 })
        .lean();

      if (lastAuto) {
        const hoursSinceLast =
          (Date.now() - new Date(lastAuto.createdAt).getTime()) / (1000 * 60 * 60);
        if (hoursSinceLast < 4) return;
      }

      const { artifactService } = await import("./artifact.service");
      await artifactService.generateReflection(
        userId,
        sessionId,
        insight,
        recentMessages
      );
      this.logger.info(`Generated companion reflection artifact for user ${userId}`);
    } catch (error) {
      this.logger.debug(`Reflection artifact generation failed: ${error}`);
    }
  }

  /**
   * Generate a genuine companion thought from the current psychological insight.
   * Non-blocking — called fire-and-forget after each thinking cycle.
   */
  private async _generateCompanionThought(
    userId: string,
    insight: any
  ): Promise<void> {
    if (!insight?.analysis) return;

    const userTimezone = await userStateService.getUserTimezone(userId);
    const { text: thought } = await aiService.generateAuxiliaryResponse(
      `${formatTimeContext(userTimezone)}\n${COMPANION_THOUGHT_GENERATION_PROMPT}\n\nContext: ${insight.analysis}`,
      { temperature: 0.9, max_tokens: 60 },
      COMPANION_THOUGHT_GENERATION_SYSTEM_PROMPT,
      userId,
      {
        family: "thinking",
        feature: "thinking-companion-thought",
        userId,
        sourceService: "CompanionThinkingService",
      }
    );

    if (thought && thought.trim().length > 10) {
      const priority =
        insight.sentiment === "negative"
          ? 7
          : insight.sentiment === "positive"
            ? 5
            : 4;

      await companionStateService.addThought(userId, thought.trim(), "reflection", priority);
    }
  }

  /**
   * LLM-based inference of communication preferences from conversation patterns.
   * Detects directness, challengeLevel, attachmentOrientation, coreNeed.
   */
  private async _inferCommunicationPreferences(
    userId: string,
    recentMessages: Array<{ role: string; content: string }>
  ): Promise<void> {
    this.logger.debug(`Running preference inference for user ${userId}`);

    // Format last 20 turns for analysis
    const messagesToAnalyze = recentMessages.slice(-40); // 20 turns = 40 messages
    const conversationText = messagesToAnalyze
      .map((m) => `${m.role === "user" ? "User" : "Companion"}: ${m.content}`)
      .join("\n");

    const prompt = `Here is a recent conversation to analyze:\n\n${conversationText}\n\n${PREFERENCE_INFERENCE_RULES}`;

    try {
      const { text } = await aiService.generateAuxiliaryResponse(
        prompt,
        { temperature: 0.3, max_tokens: 300 },
        PREFERENCE_INFERENCE_SYSTEM_PROMPT,
        undefined,
        {
          family: "auxiliary",
          feature: "preference-inference",
          sourceService: "CompanionThinkingService",
        }
      );

      if (!text) return;

      // Parse JSON response
      const cleaned = text.trim().replace(/```json\n?/g, "").replace(/```/g, "");
      const parsed = JSON.parse(cleaned);

      const overallConfidence = parsed.confidence || 0.3;
      const updates: Record<string, any> = {};
      const confidence: Record<string, number> = {};

      if (parsed.directness != null && typeof parsed.directness === "number") {
        updates.directness = Math.max(0, Math.min(1, parsed.directness));
        confidence.directness = overallConfidence;
      }
      if (parsed.challengeLevel != null && typeof parsed.challengeLevel === "number") {
        updates.challengeLevel = Math.max(0, Math.min(1, parsed.challengeLevel));
        confidence.challengeLevel = overallConfidence;
      }
      if (parsed.attachmentOrientation && ["seeking", "secure", "independent", "contextual"].includes(parsed.attachmentOrientation)) {
        updates.attachmentOrientation = parsed.attachmentOrientation;
        confidence.attachmentOrientation = overallConfidence;
      }
      if (parsed.coreNeed && ["autonomy", "competence", "relatedness", "balanced"].includes(parsed.coreNeed)) {
        updates.coreNeed = parsed.coreNeed;
        confidence.coreNeed = overallConfidence;
      }

      if (Object.keys(confidence).length > 0) {
        await userStateService.updateInferredProfile(userId, {
          ...updates,
          confidence,
        });
        this.logger.info(`Preference inference updated ${Object.keys(confidence).length} dimensions for user ${userId}`);
      }
    } catch (error: any) {
      this.logger.warn(`Preference inference parse failed: ${error.message}`);
    }
  }
}

// Create singleton instance
export const companionThinkingService = new CompanionThinkingService();
