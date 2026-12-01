import { loggerFactory } from "../utils/logger.service";
import {
  MemoryV2,
  IMemoryV2,
  CognitiveType,
  StorageTier,
  IEmotionalTag,
} from "../models/memory-v2.model";
import {
  MemoryAssociation,
  IMemoryAssociation,
} from "../models/memory-association.model";
import { mongoVectorDbService } from "./mongo-vector-db.service";
import { CompanionEmotion } from "../models/companion-state.model";
import { getLocalHour } from "../utils/time-context";

const logger = loggerFactory.getLogger("MemoryRetrievalService");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Per-signal breakdown returned with each result. */
export interface SignalBreakdown {
  semantic: number;
  recency: number;
  importance: number;
  associative: number;
  moodCongruence: number;
  contextMatch: number;
}

/** Single retrieval result. */
export interface RetrievalResult {
  memory: IMemoryV2;
  score: number;
  signals: SignalBreakdown;
  /** If this memory was activated via spreading activation, the seed memory ID. */
  activatedVia?: string;
}

/** Context passed in by the caller (context.service.ts). */
export interface RetrievalContext {
  currentEmotion?: {
    emotion: CompanionEmotion | string;
    intensity?: number;
  };
  currentHour?: number; // 0-23, expressed in `timezone` when provided
  timezone?: string; // IANA; aligns memory-hour matching with the user's local time
  activeActivityId?: string;
  activeActivityType?: string;
  activeFolderId?: string;
}

/** Options for retrieval. */
export interface RetrievalOptions {
  limit?: number;
  /** Max spreading activation depth (default 1). */
  activationDepth?: number;
  /** Number of seed memories for spreading activation (default 10). */
  seedCount?: number;
  /** Include soft-deleted memories (default false). */
  includeDeleted?: boolean;
  /** Filter by activity (default false). */
  filterByActivity?: boolean;
  /** Filter by folder — only memories from this folder (default false). */
  filterByFolder?: boolean;
  /** The folder ID to scope to when filterByFolder is true. */
  activeFolderId?: string;
}

/** Configurable signal weights (must sum to 1.0). */
interface SignalWeights {
  semantic: number;
  recency: number;
  importance: number;
  associative: number;
  moodCongruence: number;
  contextMatch: number;
}

// ---------------------------------------------------------------------------
// Emotion valence mapping
// ---------------------------------------------------------------------------

type Valence = "positive" | "negative" | "neutral";

const EMOTION_VALENCE: Record<string, Valence> = {
  // CompanionEmotion values
  happy: "positive",
  excited: "positive",
  amused: "positive",
  curious: "positive",
  determined: "positive",
  empathetic: "neutral",
  thoughtful: "neutral",
  neutral: "neutral",
  confused: "negative",
  concerned: "negative",
  // Common user-facing emotion strings from emotionalTags
  joy: "positive",
  love: "positive",
  pride: "positive",
  gratitude: "positive",
  hope: "positive",
  satisfaction: "positive",
  sadness: "negative",
  anger: "negative",
  fear: "negative",
  anxiety: "negative",
  frustration: "negative",
  disappointment: "negative",
  guilt: "negative",
  loneliness: "negative",
  surprise: "neutral",
  nostalgia: "neutral",
  reflective: "neutral",
  contemplative: "neutral",
};

function getValence(emotion: string): Valence {
  return EMOTION_VALENCE[emotion.toLowerCase()] ?? "neutral";
}

// ---------------------------------------------------------------------------
// Time-of-day mapping
// ---------------------------------------------------------------------------

type TimePeriod = "morning" | "afternoon" | "evening" | "night";

function getTimePeriod(hour: number): TimePeriod {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 21) return "evening";
  return "night";
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

class MemoryRetrievalService {
  private weights: SignalWeights = {
    semantic: 0.35,
    recency: 0.15,
    importance: 0.15,
    associative: 0.15,
    moodCongruence: 0.10,
    contextMatch: 0.10,
  };

  private activationDecayFactor = 0.6;

  /**
   * Override default signal weights (for testing / tuning).
   */
  configure(overrides: Partial<SignalWeights & { activationDecayFactor: number }>): void {
    if (overrides.activationDecayFactor !== undefined) {
      this.activationDecayFactor = overrides.activationDecayFactor;
    }
    const { activationDecayFactor: _, ...weightOverrides } = overrides as any;
    Object.assign(this.weights, weightOverrides);
  }

  // -----------------------------------------------------------------------
  // Main entry point
  // -----------------------------------------------------------------------

  async retrieve(
    userId: string,
    query: string,
    context: RetrievalContext = {},
    options: RetrievalOptions = {}
  ): Promise<RetrievalResult[]> {
    const limit = options.limit ?? 20;
    const seedCount = options.seedCount ?? 10;
    const includeDeleted = options.includeDeleted ?? false;
    const filterByActivity = options.filterByActivity ?? false;
    const filterByFolder = options.filterByFolder ?? false;
    const activeFolderId = options.activeFolderId ?? context.activeFolderId;

    try {
      // Phase 1 — Candidate gathering via embedding search
      const candidates = await this._gatherCandidates(
        userId,
        query,
        limit * 3,
        includeDeleted,
        filterByActivity,
        context.activeActivityId,
        filterByFolder,
        activeFolderId
      );

      if (candidates.length === 0) return [];

      // Phase 2 — Multi-signal scoring
      const scored = this._scoreAllSignals(candidates, query, context);

      // Phase 3 — Spreading activation from top seeds
      const withActivation = await this._spreadActivation(
        userId,
        scored,
        seedCount,
        includeDeleted
      );

      // Phase 4 — Re-rank, deduplicate, slice
      const ranked = withActivation
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);

      const deduped = this._deduplicate(ranked);

      // Phase 5 — Record access (async, non-blocking)
      this._recordAccess(deduped).catch((err) =>
        logger.warn("Failed to record memory access", err)
      );

      return deduped;
    } catch (error) {
      logger.error("Retrieval failed", error);
      return [];
    }
  }

  // -----------------------------------------------------------------------
  // Phase 1: Candidate gathering
  // -----------------------------------------------------------------------

  private async _gatherCandidates(
    userId: string,
    query: string,
    candidateLimit: number,
    includeDeleted: boolean,
    filterByActivity: boolean,
    activeActivityId?: string,
    filterByFolder?: boolean,
    activeFolderId?: string
  ): Promise<{ memory: IMemoryV2; embeddingScore: number }[]> {
    // Get embedding-scored candidates from vector DB
    const embeddingScoreMap = new Map<string, number>();

    try {
      const vectorResults = await mongoVectorDbService.searchSimilar(
        userId,
        query,
        "memory",
        candidateLimit
      );
      for (const vr of vectorResults) {
        if (vr.document.sourceId) {
          embeddingScoreMap.set(vr.document.sourceId.toString(), vr.score);
        }
      }
    } catch (error) {
      logger.debug("Embedding search failed, falling back to DB query", error);
    }

    // Build V2 memory query
    const dbQuery: any = {
      userId,
      storageTier: { $ne: StorageTier.BUFFER }, // Skip raw buffer memories
    };
    if (!includeDeleted) {
      dbQuery.isDeleted = { $ne: true };
    }
    if (filterByFolder && activeFolderId) {
      dbQuery.folderId = activeFolderId;
    } else if (filterByActivity && activeActivityId) {
      dbQuery["$or"] = [
        { "metadata.activityId": activeActivityId },
        { source: "activity-summary-service" },
      ];
    }

    const memories = await MemoryV2.find(dbQuery)
      .sort({ importance: -1, createdAt: -1 })
      .limit(candidateLimit)
      .lean()
      .exec();

    const candidates = (memories as IMemoryV2[]).map((memory) => ({
      memory,
      embeddingScore: embeddingScoreMap.get((memory as any)._id?.toString()) ?? 0,
    }));

    // --- Also search artifact vectors for journal/notes retrieval ---
    try {
      const artifactScoreMap = new Map<string, number>();
      const artifactVectors = await mongoVectorDbService.searchSimilar(
        userId,
        query,
        "artifact",
        10
      );
      for (const vr of artifactVectors) {
        if (vr.document.sourceId) {
          artifactScoreMap.set(vr.document.sourceId.toString(), vr.score);
        }
      }

      if (artifactScoreMap.size > 0) {
        const { default: Artifact } = await import("../models/artifact.model");
        const matchedArtifacts = await Artifact.find({
          _id: { $in: [...artifactScoreMap.keys()] },
          userId,
          isDeleted: false,
        }).lean();

        for (const artifact of matchedArtifacts) {
          // Wrap as pseudo-MemoryV2 so it flows through the scoring pipeline
          const pseudoMemory = {
            _id: artifact._id,
            userId: artifact.userId,
            text: `[Journal: ${(artifact as any).title}] ${(artifact as any).content}`.slice(0, 500),
            cognitiveType: CognitiveType.EPISODIC,
            storageTier: StorageTier.CRYSTALLIZED,
            importance: 7,
            createdAt: (artifact as any).createdAt,
            tags: (artifact as any).tags || [],
            metadata: {
              isArtifact: true,
              artifactType: (artifact as any).type,
              artifactTitle: (artifact as any).title,
            },
            isDeleted: false,
          } as unknown as IMemoryV2;

          candidates.push({
            memory: pseudoMemory,
            embeddingScore: artifactScoreMap.get(artifact._id?.toString()) ?? 0,
          });
        }
      }
    } catch (error) {
      logger.debug("Artifact vector search failed, skipping", error);
    }

    return candidates;
  }

  // -----------------------------------------------------------------------
  // Phase 2: Multi-signal scoring
  // -----------------------------------------------------------------------

  private _scoreAllSignals(
    candidates: { memory: IMemoryV2; embeddingScore: number }[],
    query: string,
    context: RetrievalContext
  ): RetrievalResult[] {
    const now = Date.now();
    const currentValence = context.currentEmotion
      ? getValence(context.currentEmotion.emotion as string)
      : "neutral";
    const currentPeriod = context.currentHour !== undefined
      ? getTimePeriod(context.currentHour)
      : undefined;

    return candidates.map(({ memory, embeddingScore }) => {
      const signals: SignalBreakdown = {
        semantic: this._semanticScore(memory, query, embeddingScore),
        recency: this._recencyScore(memory, now),
        importance: this._importanceScore(memory),
        associative: 0, // Filled in Phase 3
        moodCongruence: this._moodCongruenceScore(memory, currentValence),
        contextMatch: this._contextMatchScore(memory, currentPeriod, context),
      };

      const score =
        signals.semantic * this.weights.semantic +
        signals.recency * this.weights.recency +
        signals.importance * this.weights.importance +
        signals.moodCongruence * this.weights.moodCongruence +
        signals.contextMatch * this.weights.contextMatch;
        // associative is added in Phase 3

      return { memory, score, signals };
    });
  }

  /** Semantic relevance: embedding similarity + keyword fallback. */
  private _semanticScore(
    memory: IMemoryV2,
    query: string,
    embeddingScore: number
  ): number {
    if (embeddingScore > 0) return embeddingScore;

    // Keyword fallback
    const text = memory.text.toLowerCase();
    const keywords = query.toLowerCase().split(/\s+/);
    let keywordScore = 0;
    for (const kw of keywords) {
      if (kw.length > 3 && text.includes(kw)) {
        keywordScore += 0.2;
      }
    }
    return Math.min(keywordScore, 1);
  }

  /** Recency: exponential decay from creation time. */
  private _recencyScore(memory: IMemoryV2, now: number): number {
    const daysSinceCreation =
      (now - new Date(memory.createdAt).getTime()) / (24 * 60 * 60 * 1000);
    return Math.exp(-daysSinceCreation * 0.1);
  }

  /** Importance: normalized 0-1. Boosts fresh user corrections. */
  private _importanceScore(memory: IMemoryV2): number {
    let score = (memory.importance || 5) / 10;
    // Boost user corrections for 24h so the companion uses them immediately
    if (memory.tags?.includes("user-correction") && memory.createdAt) {
      const ageHours = (Date.now() - new Date(memory.createdAt).getTime()) / (1000 * 60 * 60);
      if (ageHours < 24) {
        score *= 1.5;
      }
    }
    return Math.min(score, 1);
  }

  /**
   * Mood congruence: match companion's current emotional valence
   * against memory's emotionalTags. A close friend's mood colors
   * what they naturally recall about you.
   */
  private _moodCongruenceScore(
    memory: IMemoryV2,
    currentValence: Valence
  ): number {
    if (!memory.emotionalTags || memory.emotionalTags.length === 0) return 0;
    if (currentValence === "neutral") return 0;

    let bestMatch = 0;
    for (const tag of memory.emotionalTags) {
      const tagValence = getValence(tag.emotion);
      if (tagValence === currentValence) {
        // Same valence — boost proportional to intensity
        const match = tag.intensity / 10;
        if (match > bestMatch) bestMatch = match;
      }
    }
    return bestMatch;
  }

  /**
   * Context match: time-of-day similarity + activity type match.
   * Memories from similar situations surface more naturally.
   */
  private _contextMatchScore(
    memory: IMemoryV2,
    currentPeriod: TimePeriod | undefined,
    context: RetrievalContext
  ): number {
    let score = 0;

    // Time-of-day match — use the same timezone basis as currentPeriod so the
    // comparison reflects the user's local time, not the server's.
    if (currentPeriod && memory.createdAt) {
      const memoryHour = getLocalHour(new Date(memory.createdAt), context.timezone);
      const memoryPeriod = getTimePeriod(memoryHour);
      if (memoryPeriod === currentPeriod) score += 0.5;
    }

    // Activity type match
    if (
      context.activeActivityId &&
      memory.metadata?.activityId === context.activeActivityId
    ) {
      score += 0.5;
    }

    // Folder match — soft boost for same-folder memories
    if (
      context.activeFolderId &&
      (memory as any).folderId === context.activeFolderId
    ) {
      score += 0.3;
    }

    return Math.min(score, 1);
  }

  // -----------------------------------------------------------------------
  // Phase 3: Spreading activation
  // -----------------------------------------------------------------------

  private async _spreadActivation(
    userId: string,
    scored: RetrievalResult[],
    seedCount: number,
    includeDeleted: boolean
  ): Promise<RetrievalResult[]> {
    // Sort to find seeds
    const sorted = [...scored].sort((a, b) => b.score - a.score);
    const seeds = sorted.slice(0, seedCount);

    const existingIds = new Set(
      scored.map((r) => (r.memory as any)._id?.toString())
    );

    const activatedResults: RetrievalResult[] = [];
    const associationUpdates: { id: string }[] = [];

    try {
      for (const seed of seeds) {
        const seedId = (seed.memory as any)._id?.toString();
        if (!seedId) continue;

        // Query all associations for this seed (both directions)
        const associations: IMemoryAssociation[] =
          await (MemoryAssociation as any).findAssociationsFor(userId, seedId);

        for (const assoc of associations) {
          // Get the "other" memory ID
          const linkedId =
            assoc.sourceMemoryId === seedId
              ? assoc.targetMemoryId
              : assoc.sourceMemoryId;

          if (existingIds.has(linkedId)) {
            // Already in results — boost its associative signal
            const existing = scored.find(
              (r) => (r.memory as any)._id?.toString() === linkedId
            );
            if (existing) {
              const activation =
                seed.score * assoc.strength * this.activationDecayFactor;
              existing.signals.associative = Math.max(
                existing.signals.associative,
                activation
              );
              existing.score += activation * this.weights.associative;
            }
            continue;
          }

          // New memory activated via association
          const activationScore =
            seed.score * assoc.strength * this.activationDecayFactor;

          // Only activate if meaningful
          if (activationScore < 0.05) continue;

          existingIds.add(linkedId);
          associationUpdates.push({ id: assoc._id?.toString() ?? "" });

          // We'll batch-fetch these memories after collecting all IDs
          activatedResults.push({
            memory: { _id: linkedId } as any, // Placeholder — resolved below
            score: activationScore,
            signals: {
              semantic: 0,
              recency: 0,
              importance: 0,
              associative: activationScore,
              moodCongruence: 0,
              contextMatch: 0,
            },
            activatedVia: seedId,
          });
        }
      }

      // Batch-fetch activated memories
      if (activatedResults.length > 0) {
        const activatedIds = activatedResults.map(
          (r) => (r.memory as any)._id?.toString()
        );
        const fetchQuery: any = {
          _id: { $in: activatedIds },
        };
        if (!includeDeleted) {
          fetchQuery.isDeleted = { $ne: true };
        }

        const fetchedMemories = await MemoryV2.find(fetchQuery).lean().exec();
        const memoryMap = new Map<string, IMemoryV2>();
        for (const m of fetchedMemories) {
          memoryMap.set((m as any)._id?.toString(), m as IMemoryV2);
        }

        // Replace placeholders with real memories, drop unfound
        const resolved = activatedResults.filter((r) => {
          const id = (r.memory as any)._id?.toString();
          const real = memoryMap.get(id);
          if (real) {
            r.memory = real;
            return true;
          }
          return false;
        });

        scored.push(...resolved);
      }

      // Async: update association activation counts
      if (associationUpdates.length > 0) {
        MemoryAssociation.updateMany(
          { _id: { $in: associationUpdates.map((u) => u.id) } },
          {
            $set: { lastActivated: new Date() },
            $inc: { activationCount: 1 },
          }
        )
          .exec()
          .catch((err) =>
            logger.debug("Failed to update association activation counts", err)
          );
      }
    } catch (error) {
      logger.warn("Spreading activation failed, using base results", error);
    }

    return scored;
  }

  // -----------------------------------------------------------------------
  // Deduplication
  // -----------------------------------------------------------------------

  private _deduplicate(results: RetrievalResult[]): RetrievalResult[] {
    const kept: RetrievalResult[] = [];
    const keptTexts: string[] = [];

    for (const result of results) {
      const text = result.memory?.text || "";
      if (!text.trim()) continue;

      const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();
      const isDuplicate = keptTexts.some(
        (existing) => this._jaccardSimilarity(normalized, existing) >= 0.7
      );

      if (!isDuplicate) {
        kept.push(result);
        keptTexts.push(normalized);
      }
    }

    return kept;
  }

  private _jaccardSimilarity(a: string, b: string): number {
    const setA = new Set(a.split(/\s+/));
    const setB = new Set(b.split(/\s+/));
    let intersection = 0;
    for (const word of setA) {
      if (setB.has(word)) intersection++;
    }
    const union = setA.size + setB.size - intersection;
    return union === 0 ? 0 : intersection / union;
  }

  // -----------------------------------------------------------------------
  // Phase 5: Access recording (spaced repetition)
  // -----------------------------------------------------------------------

  private async _recordAccess(results: RetrievalResult[]): Promise<void> {
    const now = new Date();
    const bulkOps = [];

    for (const result of results) {
      const memId = (result.memory as any)._id;
      if (!memId) continue;

      // Spaced repetition: longer gaps since last access → bigger strength boost
      const lastAccessed = result.memory.lastAccessed
        ? new Date(result.memory.lastAccessed).getTime()
        : new Date(result.memory.createdAt).getTime();
      const daysSinceAccess =
        (now.getTime() - lastAccessed) / (24 * 60 * 60 * 1000);
      const spacingBonus = Math.min(1, daysSinceAccess);
      const strengthBoost = 0.05 * spacingBonus;

      const newStrength = Math.min(
        1,
        (result.memory.baseStrength || 0.5) + strengthBoost
      );

      bulkOps.push({
        updateOne: {
          filter: { _id: memId },
          update: {
            $set: {
              activationLevel: 1.0,
              lastAccessed: now,
              baseStrength: newStrength,
            },
            $inc: { accessCount: 1 },
          },
        },
      });
    }

    if (bulkOps.length > 0) {
      await MemoryV2.bulkWrite(bulkOps);
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

export const memoryRetrievalService = new MemoryRetrievalService();
export default memoryRetrievalService;
