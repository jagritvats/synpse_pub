import Artifact, { IArtifact } from "../models/artifact.model";
import Message from "../models/message.model";
import { mongoVectorDbService } from "./mongo-vector-db.service";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("HierarchicalMemoryService");

type PeriodLevel = "year" | "month" | "week" | "day";
const LEVEL_ORDER: PeriodLevel[] = ["year", "month", "week", "day"];

export interface DrillDownLeafMessage {
  role: string;
  content: string;
  timestamp: Date;
}

export interface DrillDownResult {
  /** Digests from generic (top) to specific (day), the path taken. */
  path: IArtifact[];
  /** The most specific evidence reached at the bottom of the path. */
  leaves: {
    messages: DrillDownLeafMessage[];
    artifacts: IArtifact[];
  };
  /** All digests that matched the query, with scores (for transparency). */
  matchedDigests: Array<{ artifactId: string; level: string; score: number }>;
}

/**
 * Walks the hierarchical digest tree (year → month → week → day) to answer a
 * query by starting broad and narrowing to the specific messages/artifacts
 * behind the best-matching generic summary. Built on the existing vector
 * search over digest artifacts.
 */
class HierarchicalMemoryService {
  async drillDown(
    userId: string,
    query: string,
    opts: { startLevel?: PeriodLevel; maxDepth?: number } = {}
  ): Promise<DrillDownResult> {
    const empty: DrillDownResult = {
      path: [],
      leaves: { messages: [], artifacts: [] },
      matchedDigests: [],
    };
    if (!query?.trim()) return empty;

    // One semantic search over all digest-bearing artifacts; reused to rank at
    // every level via a sourceId→score map.
    const results = await mongoVectorDbService.searchSimilar(
      userId,
      query,
      "artifact",
      50
    );

    const scoreById = new Map<string, number>();
    const matchedDigests: DrillDownResult["matchedDigests"] = [];
    for (const r of results) {
      const id = r.document.sourceId;
      const level = (r.document.metadata as any)?.periodLevel;
      if (!id || !level) continue;
      if (!scoreById.has(id)) scoreById.set(id, r.score);
      matchedDigests.push({ artifactId: id, level, score: r.score });
    }

    // Pick the highest-scoring digest at the requested start level, descending
    // the level ladder if that level has no match yet.
    const startIdx = LEVEL_ORDER.indexOf(opts.startLevel || "year");
    let top: IArtifact | null = null;
    for (let i = Math.max(0, startIdx); i < LEVEL_ORDER.length && !top; i++) {
      top = await this._bestDigestAtLevel(userId, LEVEL_ORDER[i], scoreById);
    }

    if (!top) return { ...empty, matchedDigests };

    // Descend childArtifactIds, choosing the best-scoring child each step.
    const path: IArtifact[] = [top];
    const maxDepth = opts.maxDepth ?? LEVEL_ORDER.length;
    let current = top;

    while (
      path.length < maxDepth &&
      (current.metadata as any)?.periodLevel !== "day"
    ) {
      const childIds: string[] = (current.metadata as any)?.childArtifactIds || [];
      const childDigests = childIds.length
        ? await Artifact.find({
            _id: { $in: childIds },
            userId,
            isDeleted: false,
            "metadata.periodLevel": { $exists: true },
          }).lean()
        : [];

      if (childDigests.length === 0) break;

      const next = this._pickBestChild(childDigests as any, scoreById);
      if (!next) break;
      path.push(next);
      current = next;
    }

    const leaves = await this._gatherLeaves(userId, current, query);
    return { path, leaves, matchedDigests };
  }

  private async _bestDigestAtLevel(
    userId: string,
    level: PeriodLevel,
    scoreById: Map<string, number>
  ): Promise<IArtifact | null> {
    const digests = await Artifact.find({
      userId,
      isDeleted: false,
      "metadata.periodLevel": level,
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    if (digests.length === 0) return null;
    return this._pickBestChild(digests as any, scoreById, /* allowUnscored */ false);
  }

  /**
   * Choose the child with the highest query score; if none of the children
   * were scored by the search, fall back to the most recent (unless disallowed).
   */
  private _pickBestChild(
    candidates: IArtifact[],
    scoreById: Map<string, number>,
    allowUnscored = true
  ): IArtifact | null {
    let best: IArtifact | null = null;
    let bestScore = -1;
    for (const c of candidates) {
      const score = scoreById.get((c as any)._id.toString()) ?? -1;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (bestScore >= 0) return best;
    if (!allowUnscored) return null;
    // No semantic signal — most recent wins.
    return candidates.reduce((a, b) =>
      new Date((b as any).createdAt) > new Date((a as any).createdAt) ? b : a
    );
  }

  /** Reach the specific evidence behind a day (or lowest) digest. */
  private async _gatherLeaves(
    userId: string,
    digest: IArtifact,
    query: string
  ): Promise<DrillDownResult["leaves"]> {
    const meta = (digest.metadata as any) || {};
    const messages: DrillDownLeafMessage[] = [];
    const artifacts: IArtifact[] = [];

    // Source artifacts referenced by the day digest.
    const childIds: string[] = meta.childArtifactIds || meta.journalEntryIds || [];
    if (childIds.length) {
      const childArtifacts = await Artifact.find({
        _id: { $in: childIds },
        userId,
        isDeleted: false,
      })
        .limit(20)
        .lean();
      artifacts.push(...(childArtifacts as any));
    }

    // Raw messages from the digest's time window.
    if (meta.periodStart && meta.periodEnd) {
      const raw = await Message.find({
        userId,
        timestamp: { $gte: new Date(meta.periodStart), $lte: new Date(meta.periodEnd) },
        isDeleted: { $ne: true },
        role: { $in: ["user", "assistant"] },
      })
        .sort({ timestamp: 1 })
        .limit(50)
        .select("role content timestamp")
        .lean();
      messages.push(
        ...raw.map((m: any) => ({
          role: m.role,
          content: m.content,
          timestamp: m.timestamp,
        }))
      );
    }

    logger.debug(
      `Drill-down leaves for user ${userId}: ${messages.length} messages, ${artifacts.length} artifacts`
    );
    return { messages, artifacts };
  }
}

export const hierarchicalMemoryService = new HierarchicalMemoryService();
export default hierarchicalMemoryService;
