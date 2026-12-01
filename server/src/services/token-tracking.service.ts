import {
  TokenUsage,
  ITokenUsage,
  TokenUsageFamily,
  TokenUsageSource,
} from "../models/token-usage.model";
import { TokenUsageDaily } from "../models/token-usage-daily.model";
import { PlanConfig } from "../models/plan-config.model";
import User from "../models/user.model";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("TokenTrackingService");

export interface RecordUsageParams {
  userId: string;
  sessionId?: string;
  messageId?: string;
  activityId?: string;
  model: string;
  provider: string;
  promptTokens: number;
  completionTokens: number;
  family: TokenUsageFamily;
  feature: string;
  usageSource: TokenUsageSource;
  sourceService?: string;
  metadata?: Record<string, unknown>;
}

export interface DailyUsage {
  messagesCount: number;
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  byFamily: Record<string, number>;
  byFeature: Record<string, number>;
}

export interface UsagePercentage {
  messagesUsed: number;
  messagesLimit: number;
  messagesPercent: number;
  tokensUsed: number;
  tokensLimit: number;
  tokensPercent: number;
  plan: string;
  breakdown: {
    byFamily: Array<{ family: string; totalTokens: number }>;
    byFeature: Array<{ feature: string; totalTokens: number }>;
  };
}

interface DailyCacheEntry {
  usage: DailyUsage;
  cachedAt: number;
  isHydrated: boolean;
}

class TokenTrackingService {
  private dailyUsageCache = new Map<string, DailyCacheEntry>();
  private readonly DAILY_USAGE_CACHE_TTL = 60 * 1000;

  async recordUsage(params: RecordUsageParams): Promise<ITokenUsage | null> {
    const timestamp = new Date();
    const totalTokens = params.promptTokens + params.completionTokens;
    this.applyDailyIncrementToCache(params, totalTokens, timestamp);

    try {
      const usage = new TokenUsage({
        ...params,
        totalTokens,
        timestamp,
      });
      await usage.save();
      await this.persistDailyIncrement(params, totalTokens, timestamp);
      logger.debug(
        `Recorded ${totalTokens} tokens for user ${params.userId} (${params.family}/${params.feature})`
      );
      return usage;
    } catch (error) {
      this.invalidateDailyCache(params.userId, timestamp);
      logger.error("Failed to record token usage:", error);
      return null;
    }
  }

  recordUsageNonBlocking(params: RecordUsageParams): void {
    const timestamp = new Date();
    const totalTokens = params.promptTokens + params.completionTokens;
    this.applyDailyIncrementToCache(params, totalTokens, timestamp);

    this.persistUsageAndDailyIncrement(params, totalTokens, timestamp).catch(
      (error) => {
        this.invalidateDailyCache(params.userId, timestamp);
        logger.error("Failed to persist token usage asynchronously:", error);
      }
    );
  }

  private async persistUsageAndDailyIncrement(
    params: RecordUsageParams,
    totalTokens: number,
    timestamp: Date
  ): Promise<void> {
    const usage = new TokenUsage({
      ...params,
      totalTokens,
      timestamp,
    });
    await usage.save();
    await this.persistDailyIncrement(params, totalTokens, timestamp);
    logger.debug(
      `Recorded ${totalTokens} tokens for user ${params.userId} (${params.family}/${params.feature})`
    );
  }

  private async getUsageSummary(
    match: Record<string, unknown>
  ): Promise<DailyUsage> {
    try {
      const [totals, familyBreakdown, featureBreakdown] = await Promise.all([
        TokenUsage.aggregate([
          { $match: match },
          {
            $group: {
              _id: null,
              messagesCount: {
                $sum: { $cond: [{ $eq: ["$family", "chat"] }, 1, 0] },
              },
              totalTokens: { $sum: "$totalTokens" },
              promptTokens: { $sum: "$promptTokens" },
              completionTokens: { $sum: "$completionTokens" },
            },
          },
        ]),
        TokenUsage.aggregate([
          { $match: match },
          {
            $group: {
              _id: "$family",
              totalTokens: { $sum: "$totalTokens" },
            },
          },
        ]),
        TokenUsage.aggregate([
          { $match: match },
          {
            $group: {
              _id: "$feature",
              totalTokens: { $sum: "$totalTokens" },
            },
          },
        ]),
      ]);

      const totalRow = totals[0];
      const byFamily = Object.fromEntries(
        familyBreakdown.map((row: { _id: string; totalTokens: number }) => [
          row._id || "unknown",
          row.totalTokens,
        ])
      );
      const byFeature = Object.fromEntries(
        featureBreakdown.map((row: { _id: string; totalTokens: number }) => [
          row._id || "unknown",
          row.totalTokens,
        ])
      );

      return {
        messagesCount: totalRow?.messagesCount || 0,
        totalTokens: totalRow?.totalTokens || 0,
        promptTokens: totalRow?.promptTokens || 0,
        completionTokens: totalRow?.completionTokens || 0,
        byFamily,
        byFeature,
      };
    } catch (error) {
      logger.error("Failed to summarize token usage:", error);
      return {
        messagesCount: 0,
        totalTokens: 0,
        promptTokens: 0,
        completionTokens: 0,
        byFamily: {},
        byFeature: {},
      };
    }
  }

  async getUserDailyUsage(userId: string): Promise<DailyUsage> {
    const { day, dayStart } = this.getUtcDayInfo();
    const cacheKey = this.getDailyCacheKey(userId, day);
    const cached = this.dailyUsageCache.get(cacheKey);
    if (
      cached?.isHydrated &&
      Date.now() - cached.cachedAt < this.DAILY_USAGE_CACHE_TTL
    ) {
      return this.cloneDailyUsage(cached.usage);
    }

    const dailyDoc = await TokenUsageDaily.findOne({ userId, day }).lean();
    if (dailyDoc && dailyDoc.isHydrated !== false) {
      const usage = this.normalizeDailyUsage(dailyDoc);
      this.dailyUsageCache.set(cacheKey, {
        usage,
        cachedAt: Date.now(),
        isHydrated: true,
      });
      return this.cloneDailyUsage(usage);
    }

    const nextDay = new Date(dayStart);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const usage = await this.getUsageSummary({
      userId,
      timestamp: { $gte: dayStart, $lt: nextDay },
    });
    await TokenUsageDaily.findOneAndUpdate(
      { userId, day },
      {
        $set: {
          userId,
          day,
          dayStart,
          ...usage,
          isHydrated: true,
          updatedAt: new Date(),
        },
      },
      { upsert: true, new: true }
    );
    this.dailyUsageCache.set(cacheKey, {
      usage,
      cachedAt: Date.now(),
      isHydrated: true,
    });
    return this.cloneDailyUsage(usage);
  }

  async getUserUsagePercentage(userId: string): Promise<UsagePercentage> {
    const user = await User.findById(userId);
    const plan = user?.plan || "free";

    const planConfig = await PlanConfig.findOne({ plan });
    if (!planConfig) {
      return {
        messagesUsed: 0,
        messagesLimit: 10,
        messagesPercent: 0,
        tokensUsed: 0,
        tokensLimit: 20000,
        tokensPercent: 0,
        plan,
        breakdown: {
          byFamily: [],
          byFeature: [],
        },
      };
    }

    const daily = await this.getUserDailyUsage(userId);

    return {
      messagesUsed: daily.messagesCount,
      messagesLimit: planConfig.messagesPerDay,
      messagesPercent: Math.min(
        100,
        Math.round((daily.messagesCount / planConfig.messagesPerDay) * 100)
      ),
      tokensUsed: daily.totalTokens,
      tokensLimit: planConfig.tokensPerDay,
      tokensPercent: Math.min(
        100,
        Math.round((daily.totalTokens / planConfig.tokensPerDay) * 100)
      ),
      plan,
      breakdown: {
        byFamily: Object.entries(daily.byFamily)
          .map(([family, totalTokens]) => ({ family, totalTokens }))
          .sort((a, b) => b.totalTokens - a.totalTokens),
        byFeature: Object.entries(daily.byFeature)
          .map(([feature, totalTokens]) => ({ feature, totalTokens }))
          .sort((a, b) => b.totalTokens - a.totalTokens),
      },
    };
  }

  async getUserUsageForPeriod(
    userId: string,
    startDate: Date,
    endDate: Date
  ): Promise<DailyUsage> {
    return this.getUsageSummary({
      userId,
      timestamp: { $gte: startDate, $lte: endDate },
    });
  }

  async getUsageForPeriod(
    startDate: Date,
    endDate: Date,
    extraMatch: Record<string, unknown> = {}
  ): Promise<DailyUsage> {
    return this.getUsageSummary({
      ...extraMatch,
      timestamp: { $gte: startDate, $lte: endDate },
    });
  }

  estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
  }

  private async persistDailyIncrement(
    params: RecordUsageParams,
    totalTokens: number,
    timestamp: Date
  ): Promise<void> {
    const { day, dayStart } = this.getUtcDayInfo(timestamp);
    await TokenUsageDaily.findOneAndUpdate(
      { userId: params.userId, day },
      {
        $setOnInsert: {
          userId: params.userId,
          day,
          dayStart,
          isHydrated: false,
        },
        $inc: {
          messagesCount: params.family === "chat" ? 1 : 0,
          totalTokens,
          promptTokens: params.promptTokens,
          completionTokens: params.completionTokens,
          [`byFamily.${params.family}`]: totalTokens,
          [`byFeature.${params.feature}`]: totalTokens,
        },
        $set: {
          updatedAt: new Date(),
        },
      },
      { upsert: true, new: true }
    );
  }

  private applyDailyIncrementToCache(
    params: RecordUsageParams,
    totalTokens: number,
    timestamp: Date
  ): void {
    const { day } = this.getUtcDayInfo(timestamp);
    const cacheKey = this.getDailyCacheKey(params.userId, day);
    const cached = this.dailyUsageCache.get(cacheKey);
    const usage = cached
      ? this.cloneDailyUsage(cached.usage)
      : this.createEmptyDailyUsage();

    usage.messagesCount += params.family === "chat" ? 1 : 0;
    usage.totalTokens += totalTokens;
    usage.promptTokens += params.promptTokens;
    usage.completionTokens += params.completionTokens;
    usage.byFamily[params.family] =
      (usage.byFamily[params.family] || 0) + totalTokens;
    usage.byFeature[params.feature] =
      (usage.byFeature[params.feature] || 0) + totalTokens;

    this.dailyUsageCache.set(cacheKey, {
      usage,
      cachedAt: Date.now(),
      isHydrated: cached?.isHydrated ?? false,
    });
  }

  private invalidateDailyCache(userId: string, timestamp: Date): void {
    const { day } = this.getUtcDayInfo(timestamp);
    this.dailyUsageCache.delete(this.getDailyCacheKey(userId, day));
  }

  private normalizeDailyUsage(doc: any): DailyUsage {
    return {
      messagesCount: doc.messagesCount || 0,
      totalTokens: doc.totalTokens || 0,
      promptTokens: doc.promptTokens || 0,
      completionTokens: doc.completionTokens || 0,
      byFamily: { ...(doc.byFamily || {}) },
      byFeature: { ...(doc.byFeature || {}) },
    };
  }

  private createEmptyDailyUsage(): DailyUsage {
    return {
      messagesCount: 0,
      totalTokens: 0,
      promptTokens: 0,
      completionTokens: 0,
      byFamily: {},
      byFeature: {},
    };
  }

  private cloneDailyUsage(usage: DailyUsage): DailyUsage {
    return {
      messagesCount: usage.messagesCount,
      totalTokens: usage.totalTokens,
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
      byFamily: { ...usage.byFamily },
      byFeature: { ...usage.byFeature },
    };
  }

  private getUtcDayInfo(date: Date = new Date()): { day: string; dayStart: Date } {
    const dayStart = new Date(date);
    dayStart.setUTCHours(0, 0, 0, 0);
    return {
      day: dayStart.toISOString().slice(0, 10),
      dayStart,
    };
  }

  private getDailyCacheKey(userId: string, day: string): string {
    return `${userId}:${day}`;
  }
}

export const tokenTrackingService = new TokenTrackingService();
