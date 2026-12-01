import {
  FailureLog,
  IFailureLog,
  FailureType,
  FailureSeverity,
} from "../models/failure-log.model";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("FailureLogService");

/**
 * Persists "breaking" failures for admin review — failures that actually break
 * a user flow: a message that can't be sent/received, a journal/artifact save
 * that errors, or an unhandled 5xx on an API route.
 *
 * What this deliberately does NOT log (noise, not breakage):
 *   - SSE disconnects / ping write errors / `res.on("error")` from sse.wrapper.ts
 *     (clients drop connections constantly; the message flow is unaffected).
 *   - 4xx responses (validation / auth / not-found are expected client errors).
 *
 * logFailure() is fire-and-forget safe: it never throws, so a logging failure
 * can never break the request it is describing.
 */

export interface LogFailureParams {
  failureType: FailureType;
  context: string;
  errorMessage: string;
  userId?: string;
  sessionId?: string;
  route?: string;
  method?: string;
  statusCode?: number;
  errorStack?: string;
  severity?: FailureSeverity;
  metadata?: Record<string, any>;
}

export interface FailureFilters {
  failureType?: string;
  severity?: string;
  resolved?: boolean;
  userId?: string;
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  skip?: number;
}

interface DedupEntry {
  id: string;
  lastAt: number;
}

class FailureLogService {
  // Collapses a burst of identical failures (e.g. a DB outage spamming 5xx)
  // into a single row with an incrementing `occurrences` count.
  private dedup = new Map<string, DedupEntry>();
  private readonly DEDUP_WINDOW_MS = 60 * 1000;

  constructor() {
    // Evict stale dedup keys so the map can't grow unbounded.
    setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.dedup) {
        if (now - entry.lastAt > this.DEDUP_WINDOW_MS) {
          this.dedup.delete(key);
        }
      }
    }, 5 * 60 * 1000).unref?.();
  }

  async logFailure(params: LogFailureParams): Promise<void> {
    try {
      const signature = `${params.failureType}|${params.route || ""}|${params.errorMessage}`;
      const now = Date.now();
      const existing = this.dedup.get(signature);

      if (existing && now - existing.lastAt < this.DEDUP_WINDOW_MS) {
        existing.lastAt = now;
        await FailureLog.updateOne(
          { _id: existing.id },
          { $inc: { occurrences: 1 }, $set: { occurredAt: new Date() } }
        );
        return;
      }

      const doc = await FailureLog.create({
        failureType: params.failureType,
        context: params.context,
        errorMessage: params.errorMessage,
        userId: params.userId,
        sessionId: params.sessionId,
        route: params.route,
        method: params.method,
        statusCode: params.statusCode,
        errorStack: params.errorStack,
        severity: params.severity || "medium",
        metadata: params.metadata || {},
        occurredAt: new Date(),
      });
      this.dedup.set(signature, { id: doc._id, lastAt: now });
    } catch (error) {
      // Never let failure-logging break the caller.
      logger.error("Failed to write failure log:", error);
    }
  }

  async getFailures(
    filters: FailureFilters = {}
  ): Promise<{ failures: IFailureLog[]; total: number }> {
    const query: Record<string, any> = {};
    if (filters.failureType) query.failureType = filters.failureType;
    if (filters.severity) query.severity = filters.severity;
    if (typeof filters.resolved === "boolean") query.resolved = filters.resolved;
    if (filters.userId) query.userId = filters.userId;
    if (filters.startDate || filters.endDate) {
      query.occurredAt = {};
      if (filters.startDate) query.occurredAt.$gte = filters.startDate;
      if (filters.endDate) query.occurredAt.$lte = filters.endDate;
    }

    const limit = Math.min(filters.limit || 50, 200);
    const skip = filters.skip || 0;

    const [failures, total] = await Promise.all([
      FailureLog.find(query)
        .sort({ occurredAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      FailureLog.countDocuments(query),
    ]);

    return { failures: failures as unknown as IFailureLog[], total };
  }

  async getSummary(days = 7): Promise<{
    totalFailures: number;
    unresolved: number;
    last24h: number;
    byType: Array<{ type: string; count: number }>;
    bySeverity: Array<{ severity: string; count: number }>;
    trend: Array<{ day: string; count: number }>;
  }> {
    const since = new Date();
    since.setUTCDate(since.getUTCDate() - days);
    since.setUTCHours(0, 0, 0, 0);
    const last24hStart = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [totalFailures, unresolved, last24h, byType, bySeverity, trendAgg] =
      await Promise.all([
        FailureLog.countDocuments({ occurredAt: { $gte: since } }),
        FailureLog.countDocuments({ resolved: false }),
        FailureLog.countDocuments({ occurredAt: { $gte: last24hStart } }),
        FailureLog.aggregate([
          { $match: { occurredAt: { $gte: since } } },
          { $group: { _id: "$failureType", count: { $sum: "$occurrences" } } },
        ]),
        FailureLog.aggregate([
          { $match: { occurredAt: { $gte: since } } },
          { $group: { _id: "$severity", count: { $sum: "$occurrences" } } },
        ]),
        FailureLog.aggregate([
          { $match: { occurredAt: { $gte: since } } },
          {
            $group: {
              _id: {
                $dateToString: { format: "%Y-%m-%d", date: "$occurredAt" },
              },
              count: { $sum: "$occurrences" },
            },
          },
          { $sort: { _id: 1 } },
        ]),
      ]);

    return {
      totalFailures,
      unresolved,
      last24h,
      byType: byType.map((r: { _id: string; count: number }) => ({
        type: r._id || "other",
        count: r.count,
      })),
      bySeverity: bySeverity.map((r: { _id: string; count: number }) => ({
        severity: r._id || "medium",
        count: r.count,
      })),
      trend: trendAgg.map((r: { _id: string; count: number }) => ({
        day: r._id,
        count: r.count,
      })),
    };
  }

  async markResolved(
    id: string,
    adminId: string,
    notes?: string
  ): Promise<IFailureLog | null> {
    return FailureLog.findByIdAndUpdate(
      id,
      {
        $set: {
          resolved: true,
          resolvedBy: adminId,
          resolvedAt: new Date(),
          ...(notes ? { notes } : {}),
        },
      },
      { new: true }
    ).lean() as unknown as Promise<IFailureLog | null>;
  }
}

export const failureLogService = new FailureLogService();
