import { Message } from "../models/message.model";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("UserActivityService");

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * UserActivityService — single source of truth for "when did the user last message?".
 *
 * Used by token-saving gates (consolidation, reflection, auto-journals) and the
 * win-back scheduler. The underlying query leans on the existing
 * { userId: 1, timestamp: -1 } index on Message.
 */
class UserActivityService {
  /**
   * Last user-authored message timestamp for one user, or null if none exist.
   */
  async getLastMessageAt(userId: string): Promise<Date | null> {
    const rows: Array<{ _id: string; max: Date }> = await Message.aggregate([
      {
        $match: {
          userId,
          role: "user",
          isDeleted: { $ne: true },
        },
      },
      { $group: { _id: "$userId", max: { $max: "$timestamp" } } },
    ]);
    return rows[0]?.max ?? null;
  }

  /**
   * Batched version — one aggregation for many users. Returns a Map keyed by
   * userId; users with no messages are absent (treat as "never messaged").
   */
  async getLastMessageAtMap(userIds: string[]): Promise<Map<string, Date>> {
    if (userIds.length === 0) return new Map();
    const rows: Array<{ _id: string; max: Date }> = await Message.aggregate([
      {
        $match: {
          userId: { $in: userIds },
          role: "user",
          isDeleted: { $ne: true },
        },
      },
      { $group: { _id: "$userId", max: { $max: "$timestamp" } } },
    ]);
    return new Map(rows.map((r) => [r._id, r.max]));
  }

  /**
   * True iff the user's last message is older than `days` days.
   * `lastMessageAtCache` lets batch callers skip the per-user query.
   * Users who have never messaged are considered inactive.
   */
  async isInactiveBeyond(
    userId: string,
    days: number,
    lastMessageAtCache?: Map<string, Date>
  ): Promise<boolean> {
    let last: Date | null | undefined;
    if (lastMessageAtCache) {
      last = lastMessageAtCache.get(userId) ?? null;
    } else {
      last = await this.getLastMessageAt(userId);
    }
    if (!last) return true;
    return Date.now() - new Date(last).getTime() > days * DAY_MS;
  }

  /**
   * Days since last user message; Number.POSITIVE_INFINITY if never messaged.
   */
  daysSinceLast(lastMessageAt: Date | null | undefined): number {
    if (!lastMessageAt) return Number.POSITIVE_INFINITY;
    return Math.floor(
      (Date.now() - new Date(lastMessageAt).getTime()) / DAY_MS
    );
  }
}

export const userActivityService = new UserActivityService();
export default userActivityService;
