import { PlanConfig, IPlanConfig } from "../models/plan-config.model";
import { tokenTrackingService } from "./token-tracking.service";
import User from "../models/user.model";
import { LimitBlockDaily, LimitBlockType } from "../models/limit-block-daily.model";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("RateLimitService");

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetAt: Date;
  reason?: string;
  // Set only when the request was blocked by an actual usage cap (vs. a
  // config/lookup error), so callers know it is worth recording as a real block.
  blockType?: LimitBlockType;
}

interface CachedPlan {
  config: IPlanConfig;
  cachedAt: number;
}

class RateLimitService {
  private planCache: Map<string, CachedPlan> = new Map();
  private readonly PLAN_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

  async checkRateLimit(userId: string): Promise<RateLimitResult> {
    const resetAt = new Date();
    resetAt.setUTCHours(24, 0, 0, 0); // Next UTC midnight

    try {
      const user = await User.findById(userId);
      if (!user) {
        return { allowed: false, remaining: 0, limit: 0, resetAt, reason: "User not found" };
      }

      // Admins bypass rate limits
      if (user.role === "admin") {
        return { allowed: true, remaining: 999, limit: 999, resetAt };
      }

      const planConfig = await this.getCachedPlan(user.plan);
      if (!planConfig) {
        return { allowed: false, remaining: 0, limit: 0, resetAt, reason: "Plan not configured" };
      }

      const daily = await tokenTrackingService.getUserDailyUsage(userId);

      // Check message limit
      if (daily.messagesCount >= planConfig.messagesPerDay) {
        return {
          allowed: false,
          remaining: 0,
          limit: planConfig.messagesPerDay,
          resetAt,
          reason: "Daily message limit reached",
          blockType: "message",
        };
      }

      // Check token limit
      if (daily.totalTokens >= planConfig.tokensPerDay) {
        return {
          allowed: false,
          remaining: 0,
          limit: planConfig.tokensPerDay,
          resetAt,
          reason: "Daily token limit reached",
          blockType: "token",
        };
      }

      return {
        allowed: true,
        remaining: planConfig.messagesPerDay - daily.messagesCount,
        limit: planConfig.messagesPerDay,
        resetAt,
      };
    } catch (error) {
      logger.error("Rate limit check failed, denying request:", error);
      return { allowed: false, remaining: 0, limit: 0, resetAt, reason: "Rate limit service unavailable" };
    }
  }

  /**
   * Records a rate-limit denial into the per-user-per-day block aggregate.
   * Fire-and-forget — never throws into the request path.
   */
  async recordBlockedAttempt(
    userId: string,
    blockType: LimitBlockType
  ): Promise<void> {
    try {
      const dayStart = new Date();
      dayStart.setUTCHours(0, 0, 0, 0);
      const day = dayStart.toISOString().slice(0, 10);
      const user = await User.findById(userId).select("plan").lean();

      await LimitBlockDaily.findOneAndUpdate(
        { userId, day },
        {
          $setOnInsert: {
            userId,
            day,
            dayStart,
            plan: user?.plan || "free",
          },
          $inc: {
            messageBlocks: blockType === "message" ? 1 : 0,
            tokenBlocks: blockType === "token" ? 1 : 0,
          },
          $set: { lastBlockedAt: new Date(), updatedAt: new Date() },
        },
        { upsert: true }
      );
    } catch (error) {
      logger.error("Failed to record rate-limit block:", error);
    }
  }

  private async getCachedPlan(plan: string): Promise<IPlanConfig | null> {
    const cached = this.planCache.get(plan);
    if (cached && Date.now() - cached.cachedAt < this.PLAN_CACHE_TTL) {
      return cached.config;
    }

    const config = await PlanConfig.findOne({ plan });
    if (config) {
      this.planCache.set(plan, { config, cachedAt: Date.now() });
    }
    return config;
  }

  clearCache(): void {
    this.planCache.clear();
  }
}

export const rateLimitService = new RateLimitService();
