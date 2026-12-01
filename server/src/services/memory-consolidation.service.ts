import {
  MemoryV2,
  IMemoryV2,
  CognitiveType,
  StorageTier,
  AssociationRelationType,
  IEmotionalTag,
} from "../models/memory-v2.model";
import { MemoryAssociation } from "../models/memory-association.model";
import { Memory } from "../models/memory.model";
import { mongoVectorDbService } from "./mongo-vector-db.service";
import { embeddingService } from "./embedding.service";
import { memoryEncoderService } from "./memory-encoder.service";
import { aiService } from "./ai.service";
import { databaseService } from "../config/mongodb";
import {
  MEMORY_CONSOLIDATION_SYNTHESIS_PROMPT,
  MEMORY_DISTILLATION_PROMPT,
  MEMORY_DISTILLATION_SYSTEM_PROMPT,
} from "../constants/prompts";
import { memoryReflectionService } from "./memory-reflection.service";
import { planService } from "./plan.service";
import {
  InteractionSignal,
  ProceduralPattern,
  PatternType,
  IInteractionSignal,
} from "../models/procedural-pattern.model";
import {
  PROCEDURAL_PATTERN_PHRASING_PROMPT,
  PROCEDURAL_PATTERN_PHRASING_SYSTEM_PROMPT,
} from "../constants/prompts";
import { formatTimeContext, formatMemoriesWithAge } from "../utils/time-context";
import { artifactService } from "./artifact.service";
import { userStateService } from "./user-state.service";
import { userActivityService } from "./user-activity.service";
import { adminService } from "./admin.service";
import { DEFAULT_INACTIVITY_PAUSE } from "../models/app-settings.model";

interface ConsolidationResult {
  userId: string;
  buffersReviewed: number;
  promoted: number;
  merged: number;
  reconsolidated: number;
  factsDistilled: number;
  associationsBuilt: number;
  decayed: number;
  forgotten: number;
  crystallized: number;
  cleanedUp: number;
  proceduralPatternsExtracted: number;
  durationMs: number;
}

/** Read-only plan returned by `previewForUser` for the admin dry-run tool. */
export interface ConsolidationPlan {
  userId: string;
  thresholds: {
    promotionScore: number;
    reconsolidationCount: number;
    activationDecayRate: number;
    autoCrystallizeStrength: number;
    autoCrystallizeAccessCount: number;
  };
  summary: {
    buffersReviewed: number;
    wouldPromote: number;
    wouldCleanupBuffer: number;
    consolidatedTotal: number;
    reconsolidationWouldRun: boolean;
    wouldCrystallize: number;
    decaySamplePreview: number;
    forgetCandidates: number;
    episodicReadyToDistill: number;
  };
  scoredBuffers: Array<{
    memoryId: string;
    text: string;
    importance: number;
    accessCount: number;
    createdAt: Date;
    score: number;
    willPromote: boolean;
  }>;
  crystallizeCandidates: Array<{
    memoryId: string;
    text: string;
    baseStrength: number;
    accessCount: number;
  }>;
  decaySample: Array<{
    memoryId: string;
    text: string;
    activationFrom: number;
    activationTo: number;
  }>;
  forgetCandidates: Array<{
    memoryId: string;
    text: string;
    activationLevel: number;
    importance: number;
    reason: string;
  }>;
  note: string;
}

/**
 * MemoryConsolidationService — background "sleep-like" processing that
 * promotes, merges, distills, decays, and forgets memories.
 *
 * Runs on a configurable interval (default 4 hours).
 */
class MemoryConsolidationService {
  private consolidationInterval: NodeJS.Timeout | null = null;
  private isRunning = false;
  private cycleCount = 0;

  // All configurable via configure() for testing
  private CONSOLIDATION_INTERVAL_MS = 4 * 60 * 60 * 1000;
  private BUFFER_AGE_THRESHOLD_MS = 30 * 60 * 1000;
  private PROMOTION_SCORE_THRESHOLD = 0.3;
  private MERGE_SIMILARITY_THRESHOLD = 0.85;
  private RECONSOLIDATION_THRESHOLD = 50;
  private RECONSOLIDATION_SIMILARITY = 0.80;
  private RECONSOLIDATION_MIN_CLUSTER = 4;
  private ACTIVATION_DECAY_RATE = 0.05;
  private AUTO_CRYSTALLIZE_STRENGTH = 0.8;
  private AUTO_CRYSTALLIZE_ACCESS_COUNT = 5;

  /**
   * Override any threshold for testing/tuning.
   */
  configure(overrides: Partial<{
    consolidationIntervalMs: number;
    bufferAgeThresholdMs: number;
    promotionScoreThreshold: number;
    mergeSimilarityThreshold: number;
    reconsolidationThreshold: number;
    reconsolidationSimilarity: number;
    reconsolidationMinCluster: number;
    activationDecayRate: number;
    autoCrystallizeStrength: number;
    autoCrystallizeAccessCount: number;
  }>): void {
    if (overrides.consolidationIntervalMs !== undefined) this.CONSOLIDATION_INTERVAL_MS = overrides.consolidationIntervalMs;
    if (overrides.bufferAgeThresholdMs !== undefined) this.BUFFER_AGE_THRESHOLD_MS = overrides.bufferAgeThresholdMs;
    if (overrides.promotionScoreThreshold !== undefined) this.PROMOTION_SCORE_THRESHOLD = overrides.promotionScoreThreshold;
    if (overrides.mergeSimilarityThreshold !== undefined) this.MERGE_SIMILARITY_THRESHOLD = overrides.mergeSimilarityThreshold;
    if (overrides.reconsolidationThreshold !== undefined) this.RECONSOLIDATION_THRESHOLD = overrides.reconsolidationThreshold;
    if (overrides.reconsolidationSimilarity !== undefined) this.RECONSOLIDATION_SIMILARITY = overrides.reconsolidationSimilarity;
    if (overrides.reconsolidationMinCluster !== undefined) this.RECONSOLIDATION_MIN_CLUSTER = overrides.reconsolidationMinCluster;
    if (overrides.activationDecayRate !== undefined) this.ACTIVATION_DECAY_RATE = overrides.activationDecayRate;
    if (overrides.autoCrystallizeStrength !== undefined) this.AUTO_CRYSTALLIZE_STRENGTH = overrides.autoCrystallizeStrength;
    if (overrides.autoCrystallizeAccessCount !== undefined) this.AUTO_CRYSTALLIZE_ACCESS_COUNT = overrides.autoCrystallizeAccessCount;
    console.log("[ConsolidationService] Configuration updated:", overrides);
  }

  start(): void {
    if (this.consolidationInterval) return;
    console.log(
      `[ConsolidationService] Started (interval: ${this.CONSOLIDATION_INTERVAL_MS / 1000 / 60}min)`
    );
    this.consolidationInterval = setInterval(
      () => this._tick(),
      this.CONSOLIDATION_INTERVAL_MS
    );
  }

  stop(): void {
    if (this.consolidationInterval) {
      clearInterval(this.consolidationInterval);
      this.consolidationInterval = null;
      console.log("[ConsolidationService] Stopped");
    }
  }

  /**
   * Manually trigger consolidation for a specific user (useful for testing).
   */
  async triggerForUser(userId: string): Promise<ConsolidationResult> {
    return this.runConsolidationCycle(userId);
  }

  /**
   * Dry-run preview of the next consolidation cycle for one user. Reads only.
   * Returns scores + planned promote/merge/decay/forget/crystallize lists so
   * an admin can verify before applying. The companion live-apply
   * (`applyPlan`) is deferred — this preview alone is highly informative.
   */
  async previewForUser(userId: string): Promise<ConsolidationPlan> {
    // Buffer scoring (read-only).
    const buffers = await this._fetchBufferMemories(userId);
    const scoredBuffers = await Promise.all(
      buffers.map(async (m) => {
        const score = await this._scoreForConsolidation(m);
        return {
          memoryId: String((m as any)._id),
          text: String(m.text || "").slice(0, 200),
          importance: m.importance || 5,
          accessCount: m.accessCount || 0,
          createdAt: m.createdAt,
          score,
          willPromote: score >= this.PROMOTION_SCORE_THRESHOLD,
        };
      })
    );
    const promoteCount = scoredBuffers.filter((s) => s.willPromote).length;
    const cleanupCount = scoredBuffers.length - promoteCount;

    // Reconsolidation: only triggers if CONSOLIDATED tier exceeds threshold.
    const consolidatedCount = await MemoryV2.countDocuments({
      userId,
      storageTier: StorageTier.CONSOLIDATED,
      isDeleted: { $ne: true },
    });
    const reconsolidationNeeded =
      consolidatedCount >= this.RECONSOLIDATION_THRESHOLD;

    // Crystallize candidates: CONSOLIDATED with strong baseStrength + access.
    const crystallizeCandidatesRaw = await MemoryV2.find({
      userId,
      storageTier: StorageTier.CONSOLIDATED,
      isDeleted: { $ne: true },
      baseStrength: { $gte: this.AUTO_CRYSTALLIZE_STRENGTH },
      accessCount: { $gte: this.AUTO_CRYSTALLIZE_ACCESS_COUNT },
    })
      .limit(20)
      .select("_id text baseStrength accessCount")
      .lean();
    const crystallizeCandidates = crystallizeCandidatesRaw.map((m: any) => ({
      memoryId: String(m._id),
      text: String(m.text || "").slice(0, 200),
      baseStrength: m.baseStrength,
      accessCount: m.accessCount,
    }));

    // Decay preview: sample a slice of memories that would decay.
    const decaySampleRaw = await MemoryV2.find({
      userId,
      storageTier: { $ne: StorageTier.CRYSTALLIZED },
      isDeleted: { $ne: true },
      activationLevel: { $gt: 0 },
    })
      .sort({ activationLevel: -1 })
      .limit(20)
      .select("_id text activationLevel")
      .lean();
    const decaySample = decaySampleRaw.map((m: any) => ({
      memoryId: String(m._id),
      text: String(m.text || "").slice(0, 200),
      activationFrom: m.activationLevel,
      activationTo: Math.max(0, m.activationLevel * (1 - this.ACTIVATION_DECAY_RATE)),
    }));

    // Forget candidates: low-activation, low-importance memories at risk.
    const forgetCandidatesRaw = await MemoryV2.find({
      userId,
      storageTier: { $ne: StorageTier.CRYSTALLIZED },
      isDeleted: { $ne: true },
      activationLevel: { $lt: 0.1 },
      importance: { $lt: 3 },
    })
      .limit(20)
      .select("_id text activationLevel importance")
      .lean();
    const forgetCandidates = forgetCandidatesRaw.map((m: any) => ({
      memoryId: String(m._id),
      text: String(m.text || "").slice(0, 200),
      activationLevel: m.activationLevel,
      importance: m.importance,
      reason: "low_activation_low_importance",
    }));

    // Distill candidates: episodic memories ready to be turned into semantic facts.
    const distillCandidateCount = await MemoryV2.countDocuments({
      userId,
      isDeleted: { $ne: true },
      cognitiveType: CognitiveType.EPISODIC,
      storageTier: StorageTier.CONSOLIDATED,
      accessCount: { $gte: 2 },
    });

    return {
      userId,
      thresholds: {
        promotionScore: this.PROMOTION_SCORE_THRESHOLD,
        reconsolidationCount: this.RECONSOLIDATION_THRESHOLD,
        activationDecayRate: this.ACTIVATION_DECAY_RATE,
        autoCrystallizeStrength: this.AUTO_CRYSTALLIZE_STRENGTH,
        autoCrystallizeAccessCount: this.AUTO_CRYSTALLIZE_ACCESS_COUNT,
      },
      summary: {
        buffersReviewed: buffers.length,
        wouldPromote: promoteCount,
        wouldCleanupBuffer: cleanupCount,
        consolidatedTotal: consolidatedCount,
        reconsolidationWouldRun: reconsolidationNeeded,
        wouldCrystallize: crystallizeCandidates.length,
        decaySamplePreview: decaySample.length,
        forgetCandidates: forgetCandidates.length,
        episodicReadyToDistill: distillCandidateCount,
      },
      scoredBuffers,
      crystallizeCandidates,
      decaySample,
      forgetCandidates,
      note: "Merge/distillation full plans require running the clustering algorithm; counts only.",
    };
  }

  // ---------------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------------

  private async _tick(): Promise<void> {
    if (this.isRunning) {
      console.log("[ConsolidationService] Skipping — previous cycle still running");
      return;
    }
    if (!databaseService.isConnected()) {
      console.log("[ConsolidationService] Skipping — MongoDB not connected");
      return;
    }

    this.isRunning = true;
    this.cycleCount++;
    console.log(`[ConsolidationService] Cycle #${this.cycleCount} starting...`);

    try {
      await this.runConsolidationForAllUsers();
    } catch (error: any) {
      console.error(`[ConsolidationService] Cycle failed: ${error.message}`);
    } finally {
      this.isRunning = false;
    }
  }

  async runConsolidationForAllUsers(): Promise<void> {
    // Get all distinct userIds from V2 collection
    const allUserIds: string[] = await MemoryV2.distinct("userId", {
      isDeleted: { $ne: true },
    });

    // Consolidation, reflection and the consolidation journal all spend paid
    // LLM/embedding calls — only plans with background `thinking` get them.
    const entitled = await planService.filterUsersWithFeature(allUserIds, "thinking");
    const userIds = allUserIds.filter((id) => entitled.has(String(id)));

    // Resolve inactivity-pause config once per cycle. Failure to read settings
    // is non-fatal — we just fall back to the defaults (which keep the gate on).
    let pause = { ...DEFAULT_INACTIVITY_PAUSE };
    try {
      const settings = await adminService.getAppSettings();
      pause = settings.inactivityPause ?? pause;
    } catch (err: any) {
      console.warn(
        `[ConsolidationService] Failed to read AppSettings, using defaults: ${err.message}`
      );
    }

    // Batch lookup last user message per user (one aggregation for the whole cycle).
    let lastMessageAtMap = new Map<string, Date>();
    if (pause.enabled && userIds.length > 0) {
      try {
        lastMessageAtMap = await userActivityService.getLastMessageAtMap(userIds);
      } catch (err: any) {
        console.warn(
          `[ConsolidationService] Activity lookup failed, treating all users as active: ${err.message}`
        );
      }
    }

    const consolidationCutoffMs = pause.consolidationDays * 24 * 60 * 60 * 1000;
    const reflectionCutoffMs = pause.reflectionDays * 24 * 60 * 60 * 1000;
    const now = Date.now();
    let processed = 0;
    let skippedInactive = 0;

    console.log(
      `[ConsolidationService] Processing ${userIds.length} users (pause=${pause.enabled}, consolidationDays=${pause.consolidationDays})`
    );

    for (const userId of userIds) {
      try {
        if (pause.enabled) {
          const last = lastMessageAtMap.get(userId);
          const ageMs = last ? now - new Date(last).getTime() : Infinity;
          if (ageMs > consolidationCutoffMs) {
            skippedInactive++;
            continue;
          }
        }

        processed++;
        const result = await this.runConsolidationCycle(userId);
        if (result.promoted > 0 || result.merged > 0 || result.forgotten > 0) {
          console.log(
            `[ConsolidationService] User ${userId}: +${result.promoted} promoted, ${result.merged} merged, ${result.reconsolidated} reconsolidated, ${result.factsDistilled} facts, ${result.forgotten} forgotten, ${result.crystallized} crystallized (${result.durationMs}ms)`
          );
        }

        // Trigger reflection every 5 consolidation cycles, with its own
        // inactivity gate (typically more aggressive than consolidation).
        if (this.cycleCount % 5 === 0) {
          if (pause.enabled) {
            const last = lastMessageAtMap.get(userId);
            const ageMs = last ? now - new Date(last).getTime() : Infinity;
            if (ageMs > reflectionCutoffMs) {
              continue;
            }
          }
          memoryReflectionService.runReflection(userId)
            .then(async (reflectionResult) => {
              try {
                await artifactService.generateConsolidationJournal(userId, reflectionResult);
              } catch (err: any) {
                console.warn(`[ConsolidationService] Consolidation journal failed for ${userId}: ${err.message}`);
              }
            })
            .catch((err) =>
              console.warn(`[ConsolidationService] Reflection failed for ${userId}: ${err.message}`)
            );
        }
      } catch (error: any) {
        console.error(
          `[ConsolidationService] Error for user ${userId}: ${error.message}`
        );
      }
    }

    console.log(
      `[ConsolidationService] Cycle #${this.cycleCount} complete: processed=${processed} skipped_inactive=${skippedInactive} total=${userIds.length}`
    );
  }

  async runConsolidationCycle(userId: string): Promise<ConsolidationResult> {
    const start = Date.now();
    const result: ConsolidationResult = {
      userId,
      buffersReviewed: 0,
      promoted: 0,
      merged: 0,
      reconsolidated: 0,
      factsDistilled: 0,
      associationsBuilt: 0,
      decayed: 0,
      forgotten: 0,
      crystallized: 0,
      cleanedUp: 0,
      proceduralPatternsExtracted: 0,
      durationMs: 0,
    };

    // 1. Fetch and score buffer memories
    const buffers = await this._fetchBufferMemories(userId);
    result.buffersReviewed = buffers.length;

    if (buffers.length > 0) {
      // 2. Score and promote
      const scores = new Map<string, number>();
      for (const mem of buffers) {
        scores.set((mem._id as any).toString(), await this._scoreForConsolidation(mem));
      }
      result.promoted = await this._promoteMemories(userId, buffers, scores);

      // 3. Merge similar buffer memories
      result.merged = await this._mergeRelatedMemories(userId, buffers);

      // 4. Cleanup un-promoted buffers
      const promotedIds = new Set(
        buffers
          .filter((m) => scores.get((m._id as any).toString())! >= this.PROMOTION_SCORE_THRESHOLD)
          .map((m) => (m._id as any).toString())
      );
      result.cleanedUp = await this._cleanupBuffer(userId, promotedIds);
    }

    // 4b. Re-consolidate old CONSOLIDATED memories if threshold exceeded
    const consolidatedCount = await MemoryV2.countDocuments({
      userId,
      storageTier: StorageTier.CONSOLIDATED,
      isDeleted: { $ne: true },
    });
    if (consolidatedCount >= this.RECONSOLIDATION_THRESHOLD) {
      result.reconsolidated = await this._reConsolidateOldMemories(userId);
    }

    // 5. Semantic distillation from episodic memories
    result.factsDistilled = await this._distillSemanticFacts(userId);

    // 6. Activation decay
    result.decayed = await this._runActivationDecay(userId);

    // 7. Interference-based forgetting
    result.forgotten = await this._runInterferenceForgetting(userId);

    // 8. Auto-crystallization
    result.crystallized = await this._autoPromoteToCrystallized(userId);

    // 9. Procedural pattern extraction (Phase 6)
    result.proceduralPatternsExtracted = await this._extractProceduralPatterns(userId);

    result.durationMs = Date.now() - start;
    return result;
  }

  // ---------------------------------------------------------------------------
  // 3.2 Buffer fetch
  // ---------------------------------------------------------------------------

  private async _fetchBufferMemories(userId: string): Promise<IMemoryV2[]> {
    return MemoryV2.find({
      userId,
      storageTier: StorageTier.BUFFER,
      isDeleted: { $ne: true },
      createdAt: {
        $lt: new Date(Date.now() - this.BUFFER_AGE_THRESHOLD_MS),
      },
    })
      .sort({ createdAt: -1 })
      .lean()
      .exec() as Promise<IMemoryV2[]>;
  }

  // ---------------------------------------------------------------------------
  // 3.2 Scoring
  // ---------------------------------------------------------------------------

  private async _scoreForConsolidation(memory: IMemoryV2): Promise<number> {
    const importanceNorm = (memory.importance || 5) / 10;

    // Emotional intensity: max intensity from tags, normalized
    const emotionalIntensity =
      memory.emotionalTags && memory.emotionalTags.length > 0
        ? Math.max(...memory.emotionalTags.map((t) => t.intensity)) / 10
        : 0;

    const accessNorm = Math.min((memory.accessCount || 0) / 5, 1);

    // Association count
    const assocCount = await MemoryAssociation.countDocuments({
      userId: memory.userId,
      $or: [
        { sourceMemoryId: (memory._id as any).toString() },
        { targetMemoryId: (memory._id as any).toString() },
      ],
    });
    const assocNorm = Math.min(assocCount / 5, 1);

    // Recency: 1 = just created, 0 = 24h+ old
    const hoursSinceCreation =
      (Date.now() - new Date(memory.createdAt).getTime()) / (60 * 60 * 1000);
    const recency = Math.max(0, 1 - hoursSinceCreation / 24);

    return (
      importanceNorm * 0.3 +
      emotionalIntensity * 0.25 +
      accessNorm * 0.2 +
      assocNorm * 0.15 +
      recency * 0.1
    );
  }

  // ---------------------------------------------------------------------------
  // 3.3 Promotion
  // ---------------------------------------------------------------------------

  private async _promoteMemories(
    userId: string,
    memories: IMemoryV2[],
    scores: Map<string, number>
  ): Promise<number> {
    const toPromote = memories.filter(
      (m) =>
        (scores.get((m._id as any).toString()) || 0) >=
        this.PROMOTION_SCORE_THRESHOLD
    );
    if (toPromote.length === 0) return 0;

    const ids = toPromote.map((m) => m._id);

    // Promote in V2
    await MemoryV2.updateMany(
      { _id: { $in: ids } },
      {
        $set: {
          storageTier: StorageTier.CONSOLIDATED,
          lastConsolidated: new Date(),
        },
        $inc: { consolidationCount: 1 },
      }
    );

    // Update baseStrength to at least the consolidation score
    for (const m of toPromote) {
      const score = scores.get((m._id as any).toString()) || 0;
      if (score > (m.baseStrength || 0)) {
        await MemoryV2.updateOne(
          { _id: m._id },
          { $set: { baseStrength: score } }
        );
      }
    }

    // Remove TTL on V1 so they don't auto-expire
    await Memory.updateMany(
      { _id: { $in: ids } },
      { $unset: { expiresAt: "" } }
    );

    return toPromote.length;
  }

  // ---------------------------------------------------------------------------
  // 3.4 Memory Merging
  // ---------------------------------------------------------------------------

  private async _mergeRelatedMemories(
    userId: string,
    buffers: IMemoryV2[]
  ): Promise<number> {
    if (buffers.length < 2) return 0;

    const bufferIds = new Set(buffers.map((m) => (m._id as any).toString()));
    const bufferMap = new Map(
      buffers.map((m) => [(m._id as any).toString(), m])
    );

    // Union-find for clustering
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      if (!parent.has(x)) parent.set(x, x);
      if (parent.get(x) !== x) parent.set(x, find(parent.get(x)!));
      return parent.get(x)!;
    };
    const union = (a: string, b: string) => {
      parent.set(find(a), find(b));
    };

    // Find pairwise similarities within the buffer batch
    for (const mem of buffers) {
      if (!mem.embedding || mem.embedding.length === 0) continue;

      try {
        const similar = await mongoVectorDbService.searchSimilar(
          userId,
          mem.text,
          "memory",
          5
        );

        for (const result of similar) {
          const targetId = result.document.sourceId?.toString();
          if (
            targetId &&
            bufferIds.has(targetId) &&
            targetId !== (mem._id as any).toString() &&
            result.score >= this.MERGE_SIMILARITY_THRESHOLD
          ) {
            union((mem._id as any).toString(), targetId);
          }
        }
      } catch {
        // Skip on error
      }
    }

    // Build clusters
    const clusters = new Map<string, string[]>();
    for (const id of bufferIds) {
      const root = find(id);
      if (!clusters.has(root)) clusters.set(root, []);
      clusters.get(root)!.push(id);
    }

    let mergedCount = 0;

    for (const [, members] of clusters) {
      if (members.length < 2) continue;

      // Find the highest-importance memory as survivor
      const mems = members.map((id) => bufferMap.get(id)!).filter(Boolean);
      mems.sort((a, b) => (b.importance || 5) - (a.importance || 5));

      const survivor = mems[0];
      const others = mems.slice(1);
      const survivorId = (survivor._id as any).toString();

      // Combine tags and emotional tags
      const allTags = new Set(survivor.tags || []);
      const allEmotionalTags = [...(survivor.emotionalTags || [])];
      const sourceIds = [survivorId];

      for (const other of others) {
        (other.tags || []).forEach((t) => allTags.add(t));
        allEmotionalTags.push(...(other.emotionalTags || []));
        sourceIds.push((other._id as any).toString());
      }

      // Update survivor
      await MemoryV2.updateOne(
        { _id: survivor._id },
        {
          $set: {
            storageTier: StorageTier.CONSOLIDATED,
            tags: [...allTags],
            emotionalTags: this._deduplicateEmotionalTags(allEmotionalTags),
            sourceMemoryIds: sourceIds,
            lastConsolidated: new Date(),
          },
          $inc: { consolidationCount: 1 },
        }
      );

      // Soft-delete others
      const otherIds = others.map((m) => m._id);
      await MemoryV2.updateMany(
        { _id: { $in: otherIds } },
        { $set: { isDeleted: true } }
      );

      mergedCount += others.length;
    }

    return mergedCount;
  }

  // ---------------------------------------------------------------------------
  // 3.4b Re-consolidation of old CONSOLIDATED memories
  // ---------------------------------------------------------------------------

  private async _reConsolidateOldMemories(userId: string): Promise<number> {
    const userTimezone = await userStateService.getUserTimezone(userId);
    const consolidated = await MemoryV2.find({
      userId,
      storageTier: StorageTier.CONSOLIDATED,
      isDeleted: { $ne: true },
    })
      .sort({ createdAt: -1 })
      .limit(200) // Cap to avoid processing too many at once
      .lean()
      .exec();

    if (consolidated.length < this.RECONSOLIDATION_MIN_CLUSTER) return 0;

    // Find clusters via pairwise similarity
    const idSet = new Set(consolidated.map((m) => (m._id as any).toString()));
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      if (!parent.has(x)) parent.set(x, x);
      if (parent.get(x) !== x) parent.set(x, find(parent.get(x)!));
      return parent.get(x)!;
    };
    const union = (a: string, b: string) => {
      parent.set(find(a), find(b));
    };

    for (const mem of consolidated) {
      try {
        const similar = await mongoVectorDbService.searchSimilar(
          userId,
          (mem as any).text,
          "memory",
          5
        );
        for (const result of similar) {
          const targetId = result.document.sourceId?.toString();
          if (
            targetId &&
            idSet.has(targetId) &&
            targetId !== (mem._id as any).toString() &&
            result.score >= this.RECONSOLIDATION_SIMILARITY
          ) {
            union((mem._id as any).toString(), targetId);
          }
        }
      } catch {
        // Skip
      }
    }

    // Build clusters
    const clusters = new Map<string, IMemoryV2[]>();
    const memMap = new Map(
      consolidated.map((m) => [(m._id as any).toString(), m as IMemoryV2])
    );
    for (const id of idSet) {
      const root = find(id);
      if (!clusters.has(root)) clusters.set(root, []);
      clusters.get(root)!.push(memMap.get(id)!);
    }

    let reconsolidated = 0;

    for (const [, members] of clusters) {
      if (members.length < this.RECONSOLIDATION_MIN_CLUSTER) continue;

      // Use LLM to synthesize
      const textsForLLM = formatMemoriesWithAge(members as any[]);

      try {
        const { text: synthesized } = await aiService.generateAuxiliaryResponse(
          `${formatTimeContext(userTimezone)}\n${MEMORY_CONSOLIDATION_SYNTHESIS_PROMPT}\n\n${textsForLLM}\n\nWrite a single consolidated memory (1-3 sentences):`,
          { temperature: 0.45, max_tokens: 300 },
          undefined,
          userId,
          {
            family: "auxiliary",
            feature: "memory-consolidation",
            userId,
            sourceService: "MemoryConsolidationService",
          }
        );

        if (!synthesized || synthesized.length < 10) continue;

        // Create synthesized memory
        const maxStrength = Math.max(...members.map((m) => m.baseStrength || 0.5));
        const maxImportance = Math.max(...members.map((m) => m.importance || 5));
        const allTags = new Set<string>();
        const allEmotionalTags: IEmotionalTag[] = [];
        const sourceIds: string[] = [];

        for (const m of members) {
          (m.tags || []).forEach((t) => allTags.add(t));
          allEmotionalTags.push(...(m.emotionalTags || []));
          sourceIds.push((m._id as any).toString());
        }

        const newMem = new MemoryV2({
          userId,
          text: synthesized,
          cognitiveType: CognitiveType.SEMANTIC,
          storageTier: StorageTier.CONSOLIDATED,
          source: "consolidation-synthesis",
          importance: maxImportance,
          baseStrength: maxStrength,
          activationLevel: 1.0,
          tags: [...allTags],
          emotionalTags: this._deduplicateEmotionalTags(allEmotionalTags),
          sourceMemoryIds: sourceIds,
          consolidationCount: 1,
          lastConsolidated: new Date(),
        });

        await newMem.save();

        // Generate embedding and add to vector DB for retrieval
        try {
          const embedding = await embeddingService.embedText(synthesized);
          if (embedding) {
            await MemoryV2.updateOne(
              { _id: newMem._id },
              { $set: { embedding } }
            );
            // Add to vector document collection so searchSimilar() can find it
            await mongoVectorDbService.addDocumentWithEmbedding(
              userId,
              synthesized,
              "memory",
              embedding,
              (newMem._id as any).toString()
            );
          }
        } catch (embeddingError: any) {
          console.error(
            `[ConsolidationService] CRITICAL: Embedding failed for synthesized memory ${(newMem._id as any).toString()} — memory will be invisible to retrieval. Error: ${embeddingError?.message || embeddingError}`
          );
        }

        // Soft-delete originals
        await MemoryV2.updateMany(
          { _id: { $in: members.map((m) => m._id) } },
          { $set: { isDeleted: true } }
        );

        reconsolidated += members.length;
      } catch (error: any) {
        console.warn(
          `[ConsolidationService] Re-consolidation LLM failed: ${error.message}`
        );
      }
    }

    return reconsolidated;
  }

  // ---------------------------------------------------------------------------
  // 3.5 Semantic distillation
  // ---------------------------------------------------------------------------

  private async _distillSemanticFacts(userId: string): Promise<number> {
    const userTimezone = await userStateService.getUserTimezone(userId);
    // Find recent episodic memories not yet distilled
    const episodes = await MemoryV2.find({
      userId,
      cognitiveType: CognitiveType.EPISODIC,
      isDeleted: { $ne: true },
      storageTier: { $in: [StorageTier.CONSOLIDATED, StorageTier.BUFFER] },
      // Only those not recently consolidated
      $or: [
        { lastConsolidated: { $exists: false } },
        {
          lastConsolidated: {
            $lt: new Date(Date.now() - this.CONSOLIDATION_INTERVAL_MS),
          },
        },
      ],
    })
      .sort({ createdAt: -1 })
      .limit(15)
      .lean()
      .exec();

    if (episodes.length < 3) return 0;

    const episodeTexts = formatMemoriesWithAge(episodes as any[]);

    try {
      const { text: factsRaw } = await aiService.generateAuxiliaryResponse(
        `${formatTimeContext(userTimezone)}\n${MEMORY_DISTILLATION_PROMPT}\n\nExperiences:\n${episodeTexts}`,
        {
          temperature: 0.3,
          max_tokens: 500,
          model: undefined, // Uses default auxiliary model
        },
        MEMORY_DISTILLATION_SYSTEM_PROMPT,
        userId,
        {
          family: "auxiliary",
          feature: "memory-consolidation",
          userId,
          sourceService: "MemoryConsolidationService",
        }
      );

      if (!factsRaw) return 0;

      let facts: Array<{ text: string; importance: number }> = [];
      try {
        const cleaned = factsRaw
          .replace(/```json?\s*/g, "")
          .replace(/```/g, "")
          .trim();
        const parsed = JSON.parse(cleaned);
        if (Array.isArray(parsed)) {
          facts = parsed.filter(
            (f: any) => f.text && typeof f.text === "string" && f.text.length >= 10
          );
        }
      } catch {
        return 0;
      }

      let created = 0;

      for (const fact of facts) {
        // Dedup against existing SEMANTIC memories
        try {
          const similar = await mongoVectorDbService.searchSimilar(
            userId,
            fact.text,
            "memory",
            1
          );
          if (similar.length > 0 && similar[0].score > 0.85) {
            // Strengthen existing memory instead
            const existingId = similar[0].document.sourceId;
            if (existingId) {
              await MemoryV2.updateOne(
                { _id: existingId },
                {
                  $inc: { baseStrength: 0.1 },
                  $set: { lastConsolidated: new Date() },
                }
              );
            }
            continue;
          }
        } catch {
          // Dedup check failed, store anyway
        }

        await memoryEncoderService.encodeInsight(userId, {
          text: fact.text,
          type: "FACT",
          importance: Math.max(3, Math.min(10, fact.importance || 7)),
          duration: "LONG_TERM",
        });
        created++;
      }

      // Mark episodes as consolidated
      await MemoryV2.updateMany(
        { _id: { $in: episodes.map((e) => e._id) } },
        { $set: { lastConsolidated: new Date() } }
      );

      return created;
    } catch (error: any) {
      console.warn(
        `[ConsolidationService] Semantic distillation failed: ${error.message}`
      );
      return 0;
    }
  }

  // ---------------------------------------------------------------------------
  // 3.7 Activation decay
  // ---------------------------------------------------------------------------

  private async _runActivationDecay(userId: string): Promise<number> {
    const memories = await MemoryV2.find({
      userId,
      storageTier: { $ne: StorageTier.BUFFER },
      isDeleted: { $ne: true },
      activationLevel: { $gt: 0.001 },
    })
      .select("_id activationLevel lastAccessed createdAt storageTier")
      .lean()
      .exec();

    const bulkOps: any[] = [];

    for (const m of memories) {
      const lastActive = (m as any).lastAccessed || (m as any).createdAt;
      const daysSinceAccess =
        (Date.now() - new Date(lastActive).getTime()) / (24 * 60 * 60 * 1000);

      if (daysSinceAccess < 1) continue;

      const newActivation =
        ((m as any).activationLevel || 1) *
        Math.pow(1 - this.ACTIVATION_DECAY_RATE, daysSinceAccess);

      bulkOps.push({
        updateOne: {
          filter: { _id: m._id },
          update: {
            $set: { activationLevel: Math.max(0.001, newActivation) },
          },
        },
      });
    }

    if (bulkOps.length > 0) {
      await MemoryV2.bulkWrite(bulkOps);
    }

    return bulkOps.length;
  }

  // ---------------------------------------------------------------------------
  // 3.8-3.9 Interference-based forgetting
  // ---------------------------------------------------------------------------

  private async _runInterferenceForgetting(userId: string): Promise<number> {
    let forgotten = 0;

    // Retroactive interference: find CONTRADICTS associations
    const contradictions = await MemoryAssociation.find({
      userId,
      relationType: AssociationRelationType.CONTRADICTS,
    })
      .lean()
      .exec();

    for (const assoc of contradictions) {
      // Determine which is older
      const source = await MemoryV2.findById(assoc.sourceMemoryId)
        .select("createdAt baseStrength storageTier isDeleted")
        .lean();
      const target = await MemoryV2.findById(assoc.targetMemoryId)
        .select("createdAt baseStrength storageTier isDeleted")
        .lean();

      if (!source || !target) continue;
      if ((source as any).isDeleted || (target as any).isDeleted) continue;

      const older =
        new Date((source as any).createdAt) < new Date((target as any).createdAt)
          ? source
          : target;

      if ((older as any).storageTier === StorageTier.CRYSTALLIZED) continue;

      const newStrength = Math.max(0, ((older as any).baseStrength || 0.5) - 0.2);

      if (newStrength < 0.1) {
        await MemoryV2.updateOne(
          { _id: older._id },
          { $set: { isDeleted: true, baseStrength: newStrength } }
        );
        forgotten++;
      } else {
        await MemoryV2.updateOne(
          { _id: older._id },
          { $set: { baseStrength: newStrength } }
        );
      }
    }

    // Soft-delete memories with very low activation AND strength
    const toForget = await MemoryV2.find({
      userId,
      activationLevel: { $lt: 0.01 },
      baseStrength: { $lt: 0.1 },
      storageTier: { $ne: StorageTier.CRYSTALLIZED },
      isDeleted: { $ne: true },
    })
      .select("_id")
      .lean();

    if (toForget.length > 0) {
      await MemoryV2.updateMany(
        { _id: { $in: toForget.map((m) => m._id) } },
        { $set: { isDeleted: true } }
      );
      forgotten += toForget.length;
    }

    return forgotten;
  }

  // ---------------------------------------------------------------------------
  // 3.9b Auto-crystallization
  // ---------------------------------------------------------------------------

  private async _autoPromoteToCrystallized(userId: string): Promise<number> {
    const result = await MemoryV2.updateMany(
      {
        userId,
        storageTier: StorageTier.CONSOLIDATED,
        isDeleted: { $ne: true },
        $or: [
          {
            baseStrength: { $gte: this.AUTO_CRYSTALLIZE_STRENGTH },
            accessCount: { $gte: this.AUTO_CRYSTALLIZE_ACCESS_COUNT },
          },
          { importance: { $gte: 9 } },
        ],
      },
      { $set: { storageTier: StorageTier.CRYSTALLIZED } }
    );

    if (result.modifiedCount > 0) {
      console.log(
        `[ConsolidationService] Auto-crystallized ${result.modifiedCount} memories for user ${userId}`
      );
    }

    return result.modifiedCount;
  }

  // ---------------------------------------------------------------------------
  // Cleanup
  // ---------------------------------------------------------------------------

  private async _cleanupBuffer(
    userId: string,
    promotedIds: Set<string>
  ): Promise<number> {
    // Soft-delete BUFFER memories that were NOT promoted
    const unpromotedBuffers = await MemoryV2.find({
      userId,
      storageTier: StorageTier.BUFFER,
      isDeleted: { $ne: true },
      createdAt: {
        $lt: new Date(Date.now() - this.BUFFER_AGE_THRESHOLD_MS),
      },
    })
      .select("_id")
      .lean();

    const toDelete = unpromotedBuffers
      .filter((m) => !promotedIds.has((m._id as any).toString()))
      .map((m) => m._id);

    if (toDelete.length > 0) {
      await MemoryV2.updateMany(
        { _id: { $in: toDelete } },
        { $set: { isDeleted: true } }
      );
    }

    return toDelete.length;
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private _deduplicateEmotionalTags(tags: IEmotionalTag[]): IEmotionalTag[] {
    const seen = new Set<string>();
    return tags.filter((t) => {
      const key = `${t.emotion}-${t.source}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  // ---------------------------------------------------------------------------
  // 3.10 Procedural pattern extraction (Phase 6)
  // ---------------------------------------------------------------------------

  private async _extractProceduralPatterns(userId: string): Promise<number> {
    try {
      const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const signals = await InteractionSignal.find({
        userId,
        timestamp: { $gte: cutoff },
      })
        .sort({ timestamp: -1 })
        .limit(200)
        .lean()
        .exec();

      if (signals.length < 10) return 0;

      let patternsUpdated = 0;

      // --- Communication Style ---
      const userLengths = signals.map((s) => s.userMessageLength).sort((a, b) => a - b);
      const medianUserLength = userLengths[Math.floor(userLengths.length / 2)];
      const style = medianUserLength < 50 ? "brief" : medianUserLength > 200 ? "extended" : "moderate";
      const assistantLengths = signals.map((s) => s.assistantMessageLength).sort((a, b) => a - b);
      const medianAssistant = assistantLengths[Math.floor(assistantLengths.length / 2)];
      patternsUpdated += await this._upsertPattern(userId, "communication_style", {
        medianUserLength,
        medianAssistantLength: medianAssistant,
        style,
        mismatchRatio: medianAssistant / Math.max(medianUserLength, 1),
      });

      // --- Temporal Preference ---
      const periodBuckets: Record<string, { count: number; totalDepth: number }> = {
        morning: { count: 0, totalDepth: 0 },
        afternoon: { count: 0, totalDepth: 0 },
        evening: { count: 0, totalDepth: 0 },
        night: { count: 0, totalDepth: 0 },
      };
      for (const s of signals) {
        const h = s.hourOfDay;
        const period = h >= 5 && h < 12 ? "morning" : h >= 12 && h < 17 ? "afternoon" : h >= 17 && h < 21 ? "evening" : "night";
        const depthScore = s.encodingDepth === "deep" ? 3 : s.encodingDepth === "moderate" ? 2 : 1;
        periodBuckets[period].count++;
        periodBuckets[period].totalDepth += depthScore;
      }
      const peakPeriod = Object.entries(periodBuckets)
        .filter(([, d]) => d.count >= 3)
        .sort((a, b) => (b[1].totalDepth / b[1].count) - (a[1].totalDepth / a[1].count))[0]?.[0] || "evening";
      patternsUpdated += await this._upsertPattern(userId, "temporal_preference", {
        peakEngagementPeriod: peakPeriod,
        periodStats: Object.fromEntries(
          Object.entries(periodBuckets).map(([p, d]) => [
            p,
            { count: d.count, avgDepth: d.count > 0 ? d.totalDepth / d.count : 0 },
          ])
        ),
      });

      // --- Conversation Rhythm ---
      const latencies = signals.map((s) => s.userResponseLatencyMs).filter((l): l is number => l !== null);
      if (latencies.length >= 5) {
        latencies.sort((a, b) => a - b);
        const medianLatency = latencies[Math.floor(latencies.length / 2)];
        const rhythmClass =
          medianLatency < 30000 ? "rapid" : medianLatency < 120000 ? "normal" : medianLatency < 300000 ? "relaxed" : "contemplative";
        patternsUpdated += await this._upsertPattern(userId, "conversation_rhythm", {
          medianLatencyMs: medianLatency,
          rhythmClass,
        });
      }

      // --- Topic Engagement ---
      const topicDepth: Record<string, { totalDepth: number; count: number }> = {};
      for (const s of signals) {
        const depthScore = s.encodingDepth === "deep" ? 3 : s.encodingDepth === "moderate" ? 2 : 1;
        for (const topic of s.topicsDiscussed || []) {
          if (!topicDepth[topic]) topicDepth[topic] = { totalDepth: 0, count: 0 };
          topicDepth[topic].totalDepth += depthScore;
          topicDepth[topic].count++;
        }
      }
      const engagingTopics = Object.entries(topicDepth)
        .filter(([, v]) => v.count >= 3)
        .map(([topic, v]) => ({ topic, avgDepth: v.totalDepth / v.count, count: v.count }))
        .sort((a, b) => b.avgDepth - a.avgDepth)
        .slice(0, 10);
      if (engagingTopics.length >= 2) {
        patternsUpdated += await this._upsertPattern(userId, "topic_engagement", {
          topicDepthMap: engagingTopics,
        });
      }

      // --- Emotional Coping ---
      const negativeEmotions = ["sad", "anxious", "frustrated", "angry", "stressed", "worried"];
      const negativeIndices: number[] = [];
      for (let i = 0; i < signals.length; i++) {
        if (signals[i].emotionalTags?.some((t) => negativeEmotions.includes(t.emotion))) {
          negativeIndices.push(i);
        }
      }
      if (negativeIndices.length >= 3) {
        let followUpLengths: number[] = [];
        let followUpLatencies: number[] = [];
        for (const idx of negativeIndices) {
          for (let j = idx + 1; j <= Math.min(idx + 3, signals.length - 1); j++) {
            followUpLengths.push(signals[j].userMessageLength);
            if (signals[j].userResponseLatencyMs) followUpLatencies.push(signals[j].userResponseLatencyMs!);
          }
        }
        const avgFollowUpLength = followUpLengths.length > 0 ? followUpLengths.reduce((a, b) => a + b, 0) / followUpLengths.length : 0;
        const avgFollowUpLatency = followUpLatencies.length > 0 ? followUpLatencies.reduce((a, b) => a + b, 0) / followUpLatencies.length : 60000;
        const preferredCoping =
          avgFollowUpLatency > 300000 ? "space" :
          avgFollowUpLength > 100 ? "talk-through" : "brief-comfort";
        patternsUpdated += await this._upsertPattern(userId, "emotional_coping", {
          preferredCoping,
          avgFollowUpLength,
          avgFollowUpLatency,
          sampleSize: negativeIndices.length,
        });
      }

      // --- Humor Receptiveness ---
      let humorAttempts = 0;
      let positiveFollowUps = 0;
      for (let i = 0; i < signals.length - 1; i++) {
        const assistLen = signals[i].assistantMessageLength;
        // Heuristic: humor proxy = short assistant messages or high engagement follow-up
        if (assistLen < 100 && assistLen > 10) {
          humorAttempts++;
          if (signals[i + 1]?.engagementScore > 0.6) positiveFollowUps++;
        }
      }
      if (humorAttempts >= 5) {
        patternsUpdated += await this._upsertPattern(userId, "humor_receptiveness", {
          receptivenessScore: positiveFollowUps / humorAttempts,
          sampleSize: humorAttempts,
        });
      }

      // --- Formality Preference ---
      // Analyze informal markers: short msgs, emoji proxy (non-alpha chars), lowercase starts
      let informalCount = 0;
      let formalCount = 0;
      const totalMsgs = signals.length;
      for (const s of signals) {
        const len = s.userMessageLength;
        // Short fragments suggest casual; long structured messages suggest formal
        if (len < 40) informalCount++;
        else if (len > 150) formalCount++;
      }
      const informalRatio = informalCount / Math.max(totalMsgs, 1);
      const formalRatio = formalCount / Math.max(totalMsgs, 1);
      const formalityClass = informalRatio > 0.5 ? "casual" : formalRatio > 0.3 ? "formal" : "warm";
      patternsUpdated += await this._upsertPattern(userId, "formality_preference", {
        informalRatio,
        formalRatio,
        formalityClass,
        avgUserLength: medianUserLength,
      });

      // --- Proactive Response ---
      const firstMsgSignals = signals.filter((s) => s.isFirstMessageOfDay);
      if (firstMsgSignals.length >= 3) {
        const avgEngagement = firstMsgSignals.reduce((sum, s) => sum + s.engagementScore, 0) / firstMsgSignals.length;
        const firstLatencies = firstMsgSignals.map((s) => s.userResponseLatencyMs).filter((l): l is number => l !== null);
        const avgLatency = firstLatencies.length > 0 ? firstLatencies.reduce((a, b) => a + b, 0) / firstLatencies.length : 60000;
        const proactivePref = avgEngagement > 0.6 && avgLatency < 120000 ? "frequent" :
                              avgEngagement < 0.4 || avgLatency > 300000 ? "minimal" : "moderate";
        patternsUpdated += await this._upsertPattern(userId, "proactive_response", {
          avgEngagementOnFirstMsg: avgEngagement,
          avgLatencyOnFirstMsg: avgLatency,
          sampleSize: firstMsgSignals.length,
          preference: proactivePref,
        });
      }

      // --- Emotional Vocabulary ---
      const allEmotionWords = new Set<string>();
      const somaticWords = ["tired", "exhausted", "drained", "heavy", "tight", "numb", "restless", "tense", "sick", "shaky"];
      let somaticCount = 0;
      for (const s of signals) {
        for (const tag of s.emotionalTags || []) {
          allEmotionWords.add(tag.emotion.toLowerCase());
          if (somaticWords.includes(tag.emotion.toLowerCase())) somaticCount++;
        }
      }
      if (allEmotionWords.size > 0) {
        const uniqueCount = allEmotionWords.size;
        const granularity = somaticCount > uniqueCount * 0.4 ? "somatic" :
                           uniqueCount >= 10 ? "high" :
                           uniqueCount >= 5 ? "medium" : "low";
        patternsUpdated += await this._upsertPattern(userId, "emotional_vocabulary", {
          uniqueEmotionWords: uniqueCount,
          somaticWordCount: somaticCount,
          granularity,
        });
      }

      // --- Sync patterns to inferred profile ---
      await this._syncPatternsToInferredProfile(userId);

      return patternsUpdated;
    } catch (error: any) {
      console.warn(`[ConsolidationService] Procedural pattern extraction failed: ${error.message}`);
      return 0;
    }
  }

  private async _upsertPattern(
    userId: string,
    patternType: PatternType,
    newRawData: Record<string, any>
  ): Promise<number> {
    const existing = await ProceduralPattern.findOne({
      userId,
      patternType,
      isActive: true,
    }).exec();

    if (existing) {
      // Check consistency: if core metric shifted significantly, it's contradictory
      const isConsistent = this._isPatternConsistent(existing.rawData, newRawData, patternType);

      if (isConsistent) {
        existing.strength = Math.min(1.0, existing.strength + 0.1);
      } else {
        existing.strength = Math.max(0, existing.strength - 0.15);
        if (existing.strength < 0.1) {
          existing.isActive = false;
        }
      }

      existing.rawData = newRawData;
      existing.sampleCount += 1;
      existing.lastUpdated = new Date();

      // Re-phrase if metrics shifted >30%
      if (isConsistent && this._shouldRephrase(existing.rawData, newRawData, patternType)) {
        const newObs = await this._phrasePattern(patternType, newRawData);
        if (newObs) existing.observation = newObs;
      }

      await existing.save();
      return 1;
    }

    // Create new pattern
    const observation = await this._phrasePattern(patternType, newRawData);
    if (!observation) return 0;

    await new ProceduralPattern({
      userId,
      patternType,
      observation,
      rawData: newRawData,
      strength: 0.3,
      sampleCount: 1,
      firstDetected: new Date(),
      lastUpdated: new Date(),
      isActive: true,
    }).save();

    return 1;
  }

  private _isPatternConsistent(
    oldData: Record<string, any>,
    newData: Record<string, any>,
    patternType: PatternType
  ): boolean {
    switch (patternType) {
      case "communication_style":
        return oldData.style === newData.style;
      case "temporal_preference":
        return oldData.peakEngagementPeriod === newData.peakEngagementPeriod;
      case "conversation_rhythm":
        return oldData.rhythmClass === newData.rhythmClass;
      case "emotional_coping":
        return oldData.preferredCoping === newData.preferredCoping;
      case "formality_preference":
        return oldData.formalityClass === newData.formalityClass;
      case "proactive_response":
        return oldData.preference === newData.preference;
      case "emotional_vocabulary":
        return oldData.granularity === newData.granularity;
      default:
        return true; // Topic engagement and humor don't have binary states
    }
  }

  private _shouldRephrase(
    _oldData: Record<string, any>,
    _newData: Record<string, any>,
    _patternType: PatternType
  ): boolean {
    // Rephrase on every 5th upsert to keep observations fresh
    return Math.random() < 0.2;
  }

  private async _phrasePattern(
    patternType: PatternType,
    rawData: Record<string, any>
  ): Promise<string | null> {
    const dataDescription = this._describeRawData(patternType, rawData);
    if (!dataDescription) return null;

    try {
      const { text } = await aiService.generateAuxiliaryResponse(
        `${PROCEDURAL_PATTERN_PHRASING_PROMPT}\n\nRaw observation: ${dataDescription}`,
        { temperature: 0.65, max_tokens: 60 },
        PROCEDURAL_PATTERN_PHRASING_SYSTEM_PROMPT,
        undefined,
        {
          family: "auxiliary",
          feature: "memory-consolidation-pattern-phrasing",
          sourceService: "MemoryConsolidationService",
        }
      );
      return text?.trim() || null;
    } catch {
      return null;
    }
  }

  private _describeRawData(patternType: PatternType, rawData: Record<string, any>): string {
    switch (patternType) {
      case "communication_style":
        return `User sends ${rawData.style} messages (median ${rawData.medianUserLength} chars). AI responds with median ${rawData.medianAssistantLength} chars.`;
      case "temporal_preference":
        return `User is most engaged during the ${rawData.peakEngagementPeriod}. Activity distribution: ${JSON.stringify(rawData.periodStats)}`;
      case "conversation_rhythm":
        return `User responds at a ${rawData.rhythmClass} pace (median ${Math.round((rawData.medianLatencyMs || 0) / 1000)}s between messages).`;
      case "topic_engagement":
        const tops = (rawData.topicDepthMap || []).slice(0, 3).map((t: any) => t.topic);
        return `User engages most deeply with: ${tops.join(", ")}`;
      case "emotional_coping":
        return `When upset, user prefers ${rawData.preferredCoping} (avg follow-up ${Math.round(rawData.avgFollowUpLength)} chars, ${Math.round((rawData.avgFollowUpLatency || 0) / 1000)}s delay)`;
      case "humor_receptiveness":
        const pct = Math.round((rawData.receptivenessScore || 0) * 100);
        return `User responds positively to humor ${pct}% of the time (${rawData.sampleSize} samples)`;
      case "formality_preference":
        return `User's communication formality is ${rawData.formalityClass} (${Math.round(rawData.informalRatio * 100)}% short casual messages, ${Math.round(rawData.formalRatio * 100)}% longer formal messages)`;
      case "proactive_response":
        return `User ${rawData.preference === "frequent" ? "welcomes" : rawData.preference === "minimal" ? "doesn't engage much with" : "sometimes appreciates"} proactive check-ins (avg engagement ${Math.round(rawData.avgEngagementOnFirstMsg * 100)}%)`;
      case "emotional_vocabulary":
        return `User uses ${rawData.uniqueEmotionWords} unique emotion words (granularity: ${rawData.granularity}${rawData.somaticWordCount > 0 ? `, ${rawData.somaticWordCount} body-based words` : ""})`;
      default:
        return "";
    }
  }

  /**
   * Map existing ProceduralPatterns to the user's inferredProfile dimensions.
   * Called after pattern extraction to keep the inferred profile in sync.
   */
  private async _syncPatternsToInferredProfile(userId: string): Promise<void> {
    try {
      const patterns = await ProceduralPattern.find({
        userId,
        isActive: true,
        strength: { $gte: 0.3 },
      }).lean().exec();

      if (patterns.length === 0) return;

      const updates: Record<string, any> = {};
      const confidence: Record<string, number> = {};

      for (const p of patterns) {
        const str = p.strength;

        switch (p.patternType) {
          case "communication_style": {
            const style = p.rawData?.style;
            if (style) {
              updates.responseDepth = style === "brief" ? "concise" : style === "extended" ? "expansive" : "balanced";
              confidence.responseDepth = str;
            }
            break;
          }
          case "emotional_coping": {
            const coping = p.rawData?.preferredCoping;
            if (coping === "talk-through") {
              updates.emotionalStyle = "balanced";
              updates.energyResponse = "mirror";
            } else if (coping === "space") {
              updates.emotionalStyle = "analytical";
              updates.energyResponse = "space";
            } else if (coping === "brief-comfort") {
              updates.emotionalStyle = "validating";
              updates.energyResponse = "mirror";
            }
            if (coping) {
              confidence.emotionalStyle = str;
              confidence.energyResponse = str;
            }
            break;
          }
          case "humor_receptiveness": {
            const score = p.rawData?.receptivenessScore ?? 0.5;
            if (score < 0.3) updates.humorStyle = "earnest";
            // Don't override high receptiveness — it tells us they like humor, not which kind
            if (score < 0.3) confidence.humorStyle = str;
            break;
          }
          case "formality_preference": {
            const fc = p.rawData?.formalityClass;
            if (fc) {
              updates.formality = fc;
              confidence.formality = str;
            }
            break;
          }
          case "proactive_response": {
            const pref = p.rawData?.preference;
            if (pref) {
              updates.proactiveOutreach = pref;
              confidence.proactiveOutreach = str;
            }
            break;
          }
          case "emotional_vocabulary": {
            const gran = p.rawData?.granularity;
            if (gran) {
              updates.emotionalGranularity = gran;
              confidence.emotionalGranularity = str;
            }
            break;
          }
          case "topic_engagement": {
            // Map top topics to curiosity style inference
            const topics = p.rawData?.topicDepthMap || [];
            if (topics.length > 0) {
              // If user keeps going deep on existing topics → "deep-dive"
              // This is a weak signal, keep low confidence
              updates.curiosityStyle = "deep-dive";
              confidence.curiosityStyle = Math.min(str, 0.4);
            }
            break;
          }
        }
      }

      if (Object.keys(confidence).length > 0) {
        const signalCount = await InteractionSignal.countDocuments({ userId }).exec();
        await userStateService.updateInferredProfile(userId, {
          ...updates,
          confidence,
          signalCount,
        });
      }
    } catch (error: any) {
      console.warn(`[ConsolidationService] Pattern sync to inferred profile failed: ${error.message}`);
    }
  }
}

export const memoryConsolidationService = new MemoryConsolidationService();
export default memoryConsolidationService;
