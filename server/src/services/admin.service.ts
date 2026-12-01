import User, { IUser, UserPlan, UserRole } from "../models/user.model";
import { Message } from "../models/message.model";
import {
  TokenUsage,
  TokenUsageFamily,
} from "../models/token-usage.model";
import { TokenUsageDaily } from "../models/token-usage-daily.model";
import { LimitBlockDaily } from "../models/limit-block-daily.model";
import { PlanConfig } from "../models/plan-config.model";
import { UserState } from "../models/user-state.model";
import {
  AppSettings,
  IAppSettings,
  DEFAULT_INACTIVITY_PAUSE,
  DEFAULT_WINBACK,
  DEFAULT_WINBACK_LONG_TERM,
  DEFAULT_INTROSPECTION,
  WinbackChannel,
} from "../models/app-settings.model";
import {
  Feedback,
  IFeedback,
  FeedbackType,
  FeedbackStatus,
} from "../models/feedback.model";
import {
  SubscriptionRecord,
  ISubscriptionRecord,
} from "../models/subscription-record.model";
import { AppAnnouncementInteraction } from "../models/app-announcement-interaction.model";
import { loggerFactory } from "../utils/logger.service";
import { v4 as uuidv4 } from "uuid";

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function clampInt(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampDays(
  value: number | undefined,
  fallback: number,
  max: number = 365
): number {
  return clampInt(value, fallback, 1, max);
}

const logger = loggerFactory.getLogger("AdminService");

export interface UserFilters {
  status?: string;
  role?: string;
  plan?: string;
  search?: string;
}

export interface FeedbackFilters {
  status?: string;
  type?: string;
  search?: string;
}

export interface AppAnnouncementInput {
  id?: string;
  title: string;
  message: string;
  enabled?: boolean;
}

export interface AppSettingsUpdateInput {
  requireApproval?: boolean;
  paymentsWaitlistMode?: boolean;
  journalImageUploadEnabled?: boolean;
  maintenance?: {
    enabled?: boolean;
    title?: string;
    message?: string;
  };
  announcements?: AppAnnouncementInput[];
  inactivityPause?: {
    enabled?: boolean;
    consolidationDays?: number;
    reflectionDays?: number;
    consolidationJournalDays?: number;
    autoJournalDigestDays?: number;
  };
  winback?: {
    enabled?: boolean;
    minInactiveDays?: number;
    maxInactiveDays?: number;
    intervalDays?: number;
    maxAttempts?: number;
    sendHourLocal?: number;
    channels?: WinbackChannel[];
    saveAsArtifact?: boolean;
  };
  winbackLongTerm?: {
    enabled?: boolean;
    startInactiveDays?: number;
    intervalDays?: number;
    durationDays?: number;
    sendHourLocal?: number;
    channels?: WinbackChannel[];
    saveAsArtifact?: boolean;
  };
  introspection?: {
    enabled?: boolean;
    thinkingTriggerEnabled?: boolean;
    thinkingTriggerEveryNCycles?: number;
    maxSubQueries?: number;
    perDimensionLimit?: number;
  };
}

export interface SubscriptionFilters {
  status?: string;
  plan?: string;
  provider?: string;
  currency?: string;
  search?: string;
}

export interface PaginationParams {
  page: number;
  limit: number;
}

export interface StaleUserFilters {
  /** Users whose last message is older than this many days (default 30). */
  inactiveDays: number;
  /** Users with fewer lifetime user-messages than this (default 5). */
  maxMessages: number;
  /** Which User.status values to include (default: ["approved", "pending"]). */
  statuses?: string[];
  /** Optional plan filter. */
  plan?: string;
}

export interface StaleUserResult {
  _id: string;
  username: string;
  email: string;
  plan: string;
  status: string;
  createdAt: Date;
  lastLoginAt?: Date | null;
  lifetimeMessages: number;
  lastMessageAt: Date | null;
  daysSinceActive: number;
}

export interface UserStats {
  total: number;
  byStatus: Record<string, number>;
  byPlan: Record<string, number>;
  activeToday: number;
  pendingApproval: number;
}

export interface UsageHealthBucket {
  range: string;
  count: number;
}

export interface NearLimitUser {
  userId: string;
  email: string;
  plan: string;
  messagesUsed: number;
  messagesLimit: number;
  messagesPercent: number;
  tokensUsed: number;
  tokensLimit: number;
  tokensPercent: number;
  effectivePercent: number;
}

export interface UsageHealth {
  activeUsersToday: number;
  nearLimitCount: number;
  atLimitCount: number;
  buckets: UsageHealthBucket[];
  nearLimit: NearLimitUser[];
  byPlan: Array<{
    plan: string;
    activeUsers: number;
    avgPercent: number;
  }>;
  blocks: {
    today: {
      usersBlocked: number;
      totalBlocks: number;
      messageBlocks: number;
      tokenBlocks: number;
    };
    trend: Array<{ day: string; usersBlocked: number; totalBlocks: number }>;
  };
}

export interface OnboardingFunnel {
  totalUsers: number;
  completed: number;
  skipped: number;
  droppedOff: number;
  notStartedFresh: number;
  notStartedAbandoned: number;
  completionRate: number;
  skipRate: number;
  medianTimeToCompleteMinutes: number | null;
}

export interface UsageExplorerFilters {
  days?: number;
  startDate?: string;
  endDate?: string;
  family?: TokenUsageFamily;
  feature?: string;
  provider?: string;
  model?: string;
  userId?: string;
  email?: string;
  search?: string;
  page?: number;
  limit?: number;
}

interface NormalizedUsageFilters {
  match: Record<string, unknown>;
  startDate: Date;
  endDate: Date;
  page: number;
  limit: number;
  filtersApplied: Record<string, unknown>;
}

class AdminService {
  async listUsers(
    filters: UserFilters,
    pagination: PaginationParams
  ): Promise<{ users: IUser[]; total: number; page: number; pages: number }> {
    const query: Record<string, unknown> = {};

    if (filters.status) query.status = filters.status;
    if (filters.role) query.role = filters.role;
    if (filters.plan) query.plan = filters.plan;
    if (filters.search) {
      const normalizedSearch = filters.search.trim().replace(/\s+/g, " ").slice(0, 64);
      if (normalizedSearch) {
        const safeSearch = escapeRegex(normalizedSearch);
        query.$or = [
          { username: { $regex: safeSearch, $options: "i" } },
          { email: { $regex: safeSearch, $options: "i" } },
          { name: { $regex: safeSearch, $options: "i" } },
        ];
      }
    }

    const total = await User.countDocuments(query);
    const pages = Math.ceil(total / pagination.limit);
    const skip = (pagination.page - 1) * pagination.limit;

    const users = await User.find(query)
      .select("-password")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(pagination.limit);

    return { users, total, page: pagination.page, pages };
  }

  async approveUser(userId: string, adminId: string): Promise<IUser | null> {
    const user = await User.findByIdAndUpdate(
      userId,
      {
        $set: {
          status: "approved",
          approvedAt: new Date(),
          approvedBy: adminId,
        },
      },
      { new: true }
    ).select("-password");

    if (user) {
      logger.info(`User ${userId} approved by admin ${adminId}`);
    }
    return user;
  }

  async rejectUser(userId: string, adminId: string): Promise<IUser | null> {
    const user = await User.findByIdAndUpdate(
      userId,
      { $set: { status: "rejected" } },
      { new: true }
    ).select("-password");

    if (user) {
      logger.info(`User ${userId} rejected by admin ${adminId}`);
    }
    return user;
  }

  async suspendUser(userId: string, adminId: string): Promise<IUser | null> {
    const user = await User.findByIdAndUpdate(
      userId,
      { $set: { status: "suspended" } },
      { new: true }
    ).select("-password");

    if (user) {
      logger.info(`User ${userId} suspended by admin ${adminId}`);
    }
    return user;
  }

  async changeUserPlan(
    userId: string,
    plan: UserPlan,
    adminId: string
  ): Promise<IUser | null> {
    const user = await User.findByIdAndUpdate(
      userId,
      { $set: { plan } },
      { new: true }
    ).select("-password");

    if (user) {
      logger.info(`User ${userId} plan changed to ${plan} by admin ${adminId}`);
    }
    return user;
  }

  async changeUserRole(
    userId: string,
    role: UserRole,
    adminId: string
  ): Promise<IUser | null> {
    const user = await User.findByIdAndUpdate(
      userId,
      { $set: { role } },
      { new: true }
    ).select("-password");

    if (user) {
      logger.info(`User ${userId} role changed to ${role} by admin ${adminId}`);
    }
    return user;
  }

  async getUserStats(): Promise<UserStats> {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);

    const [total, statusAgg, planAgg, activeToday, pendingApproval] =
      await Promise.all([
        User.countDocuments(),
        User.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
        User.aggregate([{ $group: { _id: "$plan", count: { $sum: 1 } } }]),
        TokenUsage.distinct("userId", {
          timestamp: { $gte: startOfDay },
        }).then((ids) => ids.length),
        User.countDocuments({ status: "pending" }),
      ]);

    const byStatus: Record<string, number> = {};
    statusAgg.forEach((row: { _id: string; count: number }) => {
      byStatus[row._id || "unknown"] = row.count;
    });

    const byPlan: Record<string, number> = {};
    planAgg.forEach((row: { _id: string; count: number }) => {
      byPlan[row._id || "unknown"] = row.count;
    });

    return { total, byStatus, byPlan, activeToday, pendingApproval };
  }

  /**
   * Fleet-wide view of how close active users are to their daily plan limits
   * today, plus a record of actual rate-limit blocks. Answers "are limits
   * choking real usage?". Computed JS-side because TokenUsageDaily.userId is a
   * string while User._id is an ObjectId ($lookup would not match).
   */
  async getUsageHealth(days = 7): Promise<UsageHealth> {
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const today = dayStart.toISOString().slice(0, 10);

    // 1. Today's per-user usage — only active users have a daily doc.
    const dailyDocs = await TokenUsageDaily.find({ day: today })
      .select("userId messagesCount totalTokens")
      .lean();

    // 2. Resolve users (non-admin) + plan limits.
    const userIds = dailyDocs.map((d) => d.userId);
    const users = await User.find({ _id: { $in: userIds }, role: "user" })
      .select("email plan")
      .lean();
    const userMap = new Map(users.map((u: any) => [u._id.toString(), u]));

    const planConfigs = await PlanConfig.find().lean();
    const planMap = new Map(planConfigs.map((p: any) => [p.plan, p]));
    const fallback = { messagesPerDay: 10, tokensPerDay: 20000 };

    // 3. Per-user percentages + buckets.
    const bucketDefs = [
      { range: "<50%", min: 0, max: 50 },
      { range: "50-75%", min: 50, max: 75 },
      { range: "75-90%", min: 75, max: 90 },
      { range: "90-100%", min: 90, max: 100 },
      { range: ">=100%", min: 100, max: Infinity },
    ];
    const buckets = bucketDefs.map((b) => ({ range: b.range, count: 0 }));
    const nearLimit: NearLimitUser[] = [];
    const planAgg = new Map<string, { activeUsers: number; sumPercent: number }>();
    let activeUsersToday = 0;
    let atLimitCount = 0;

    for (const doc of dailyDocs as any[]) {
      const user = userMap.get(doc.userId);
      if (!user) continue; // admin or deleted — exclude
      activeUsersToday++;

      const plan = user.plan || "free";
      const cfg = (planMap.get(plan) as any) || fallback;
      const messagesLimit = cfg.messagesPerDay || fallback.messagesPerDay;
      const tokensLimit = cfg.tokensPerDay || fallback.tokensPerDay;
      const messagesPercent = Math.min(
        100,
        Math.round((doc.messagesCount / messagesLimit) * 100)
      );
      const tokensPercent = Math.min(
        100,
        Math.round((doc.totalTokens / tokensLimit) * 100)
      );
      const effectivePercent = Math.max(messagesPercent, tokensPercent);

      const bucketIdx = bucketDefs.findIndex(
        (b) => effectivePercent >= b.min && effectivePercent < b.max
      );
      buckets[bucketIdx === -1 ? buckets.length - 1 : bucketIdx].count++;

      if (effectivePercent >= 100) atLimitCount++;
      if (effectivePercent >= 90) {
        nearLimit.push({
          userId: doc.userId,
          email: user.email,
          plan,
          messagesUsed: doc.messagesCount,
          messagesLimit,
          messagesPercent,
          tokensUsed: doc.totalTokens,
          tokensLimit,
          tokensPercent,
          effectivePercent,
        });
      }

      const pa = planAgg.get(plan) || { activeUsers: 0, sumPercent: 0 };
      pa.activeUsers++;
      pa.sumPercent += effectivePercent;
      planAgg.set(plan, pa);
    }

    nearLimit.sort((a, b) => b.effectivePercent - a.effectivePercent);

    const byPlan = Array.from(planAgg.entries()).map(([plan, v]) => ({
      plan,
      activeUsers: v.activeUsers,
      avgPercent: v.activeUsers ? Math.round(v.sumPercent / v.activeUsers) : 0,
    }));

    // 4. Blocks today + N-day trend.
    const blocksTodayDocs = await LimitBlockDaily.find({ day: today }).lean();
    const blocksToday = (blocksTodayDocs as any[]).reduce(
      (acc, d) => {
        acc.usersBlocked++;
        acc.messageBlocks += d.messageBlocks || 0;
        acc.tokenBlocks += d.tokenBlocks || 0;
        acc.totalBlocks += (d.messageBlocks || 0) + (d.tokenBlocks || 0);
        return acc;
      },
      { usersBlocked: 0, totalBlocks: 0, messageBlocks: 0, tokenBlocks: 0 }
    );

    const since = new Date(dayStart);
    since.setUTCDate(since.getUTCDate() - (days - 1));
    const trendAgg = await LimitBlockDaily.aggregate([
      { $match: { dayStart: { $gte: since } } },
      {
        $group: {
          _id: "$day",
          usersBlocked: { $sum: 1 },
          totalBlocks: { $sum: { $add: ["$messageBlocks", "$tokenBlocks"] } },
        },
      },
      { $sort: { _id: 1 } },
    ]);
    const trend = trendAgg.map(
      (r: { _id: string; usersBlocked: number; totalBlocks: number }) => ({
        day: r._id,
        usersBlocked: r.usersBlocked,
        totalBlocks: r.totalBlocks,
      })
    );

    return {
      activeUsersToday,
      nearLimitCount: nearLimit.length,
      atLimitCount,
      buckets,
      nearLimit: nearLimit.slice(0, 100),
      byPlan,
      blocks: { today: blocksToday, trend },
    };
  }

  /**
   * Coarse onboarding funnel from backend-only signals (no client changes).
   * Buckets: completed (not skipped) / skipped / dropped-off (partial) /
   * not-started (fresh vs abandoned).
   *
   * "Dropped off" relies on a mid-flow backend write: UserState.userDemographics
   * (web "About You" step) or communicationProfile — both default to undefined,
   * so their presence is a genuine signal. LIMITATION: mobile writes nothing to
   * the backend until the final completion call, so mobile mid-flow drop-off is
   * not observable here — those users resolve to completed or not-started only.
   */
  async getOnboardingFunnel(): Promise<OnboardingFunnel> {
    const freshCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [totalUsers, completed, skipped, notCompleted] = await Promise.all([
      User.countDocuments({ role: "user" }),
      User.countDocuments({
        role: "user",
        onboardingComplete: true,
        skippedOnboarding: { $ne: true },
      }),
      User.countDocuments({ role: "user", skippedOnboarding: true }),
      User.find({ role: "user", onboardingComplete: false })
        .select("_id createdAt")
        .lean(),
    ]);

    // Partial-progress signal among not-completed users.
    const notCompletedIds = (notCompleted as any[]).map((u) => u._id.toString());
    const partialStateDocs = notCompletedIds.length
      ? await UserState.find({
          userId: { $in: notCompletedIds },
          $or: [
            { userDemographics: { $exists: true, $ne: null } },
            { communicationProfile: { $exists: true, $ne: null } },
          ],
        })
          .select("userId")
          .lean()
      : [];
    const partialIds = new Set(
      (partialStateDocs as any[]).map((d) => d.userId)
    );

    let droppedOff = 0;
    let notStartedFresh = 0;
    let notStartedAbandoned = 0;
    for (const u of notCompleted as any[]) {
      if (partialIds.has(u._id.toString())) {
        droppedOff++;
      } else if (u.createdAt && new Date(u.createdAt) > freshCutoff) {
        notStartedFresh++;
      } else {
        notStartedAbandoned++;
      }
    }

    const finished = completed + skipped;
    const completionRate = totalUsers
      ? Math.round((finished / totalUsers) * 100)
      : 0;
    const skipRate = finished ? Math.round((skipped / finished) * 100) : 0;

    return {
      totalUsers,
      completed,
      skipped,
      droppedOff,
      notStartedFresh,
      notStartedAbandoned,
      completionRate,
      skipRate,
      medianTimeToCompleteMinutes: await this.computeMedianOnboardingMinutes(),
    };
  }

  // Median minutes from account creation to personality-survey completion,
  // over a bounded recent sample (keeps memory bounded). null when no data.
  private async computeMedianOnboardingMinutes(): Promise<number | null> {
    const states = await UserState.find({
      "communicationProfile.completedAt": { $exists: true },
    })
      .sort({ "communicationProfile.completedAt": -1 })
      .limit(500)
      .select("userId communicationProfile.completedAt")
      .lean();
    if (!states.length) return null;

    const completedAtById = new Map(
      (states as any[]).map((s) => [
        s.userId,
        s.communicationProfile?.completedAt,
      ])
    );
    const ids = Array.from(completedAtById.keys());
    const users = await User.find({ _id: { $in: ids } })
      .select("_id createdAt")
      .lean();

    const diffs: number[] = [];
    for (const u of users as any[]) {
      const completedAt = completedAtById.get(u._id.toString());
      if (!completedAt || !u.createdAt) continue;
      const mins =
        (new Date(completedAt).getTime() - new Date(u.createdAt).getTime()) /
        60000;
      if (mins >= 0 && mins < 60 * 24 * 30) diffs.push(mins); // drop outliers/negatives
    }
    if (!diffs.length) return null;
    diffs.sort((a, b) => a - b);
    const mid = Math.floor(diffs.length / 2);
    const median =
      diffs.length % 2 ? diffs[mid] : (diffs[mid - 1] + diffs[mid]) / 2;
    return Math.round(median);
  }

  private normalizeDateRange(filters: UsageExplorerFilters): {
    startDate: Date;
    endDate: Date;
  } {
    const endDate = filters.endDate ? new Date(filters.endDate) : new Date();
    const startDate = filters.startDate
      ? new Date(filters.startDate)
      : new Date(endDate);

    if (!filters.startDate) {
      startDate.setUTCDate(endDate.getUTCDate() - (filters.days || 7));
    }

    startDate.setUTCHours(0, 0, 0, 0);
    endDate.setUTCHours(23, 59, 59, 999);
    return { startDate, endDate };
  }

  private async normalizeUsageFilters(
    filters: UsageExplorerFilters
  ): Promise<NormalizedUsageFilters> {
    const { startDate, endDate } = this.normalizeDateRange(filters);
    const page = Math.max(1, Number(filters.page || 1));
    const limit = Math.min(100, Math.max(1, Number(filters.limit || 25)));
    const match: Record<string, unknown> = {
      timestamp: { $gte: startDate, $lte: endDate },
    };
    const filtersApplied: Record<string, unknown> = {
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      page,
      limit,
    };

    if (filters.family) {
      match.family = filters.family;
      filtersApplied.family = filters.family;
    }
    if (filters.feature) {
      match.feature = filters.feature;
      filtersApplied.feature = filters.feature;
    }
    if (filters.provider) {
      match.provider = filters.provider;
      filtersApplied.provider = filters.provider;
    }
    if (filters.model) {
      match.model = filters.model;
      filtersApplied.model = filters.model;
    }
    if (filters.userId) {
      match.userId = filters.userId;
      filtersApplied.userId = filters.userId;
    }

    const orClauses: Record<string, unknown>[] = [];
    const search = filters.search?.trim().slice(0, 64);
    if (search) {
      const safeSearch = escapeRegex(search);
      orClauses.push(
        { feature: { $regex: safeSearch, $options: "i" } },
        { provider: { $regex: safeSearch, $options: "i" } },
        { model: { $regex: safeSearch, $options: "i" } },
        { sourceService: { $regex: safeSearch, $options: "i" } }
      );
      filtersApplied.search = search;
    }

    if (filters.email) {
      const userQuery: Record<string, unknown> = {};
      if (filters.email) {
        userQuery.email = filters.email.trim().toLowerCase();
        filtersApplied.email = filters.email.trim().toLowerCase();
      }

      const matchedUsers = await User.find(userQuery)
        .select("_id")
        .lean();
      const matchedIds = matchedUsers.map((user) => String(user._id));

      if (filters.userId) {
        if (!matchedIds.includes(filters.userId)) {
          match.userId = "__no_match__";
        }
      } else if (matchedIds.length > 0) {
        match.userId = { $in: matchedIds };
      } else if (filters.email) {
        match.userId = "__no_match__";
      }
    }

    if (orClauses.length > 0) {
      match.$or = orClauses;
    }

    return { match, startDate, endDate, page, limit, filtersApplied };
  }

  private async getUserMap(userIds: string[]): Promise<Record<string, any>> {
    if (userIds.length === 0) {
      return {};
    }

    const users = await User.find({ _id: { $in: userIds } })
      .select("username email plan")
      .lean();
    return Object.fromEntries(
      users.map((user) => [String(user._id), user])
    );
  }

  async getTokenUsageStats(days: number = 7): Promise<any> {
    return this.getUsageExplorer({ days, limit: 20, page: 1 });
  }

  async getUserTokenUsage(
    userId: string,
    days: number = 7
  ): Promise<any> {
    return this.getUsageExplorer({ userId, days, limit: 25, page: 1 });
  }

  async getUserTokenUsageByEmail(email: string, days: number = 7): Promise<any> {
    return this.getUsageExplorer({
      email: email.trim().toLowerCase(),
      days,
      limit: 25,
      page: 1,
    });
  }

  async getUsageExplorer(filters: UsageExplorerFilters): Promise<any> {
    const { match, page, limit, filtersApplied } =
      await this.normalizeUsageFilters(filters);
    const skip = (page - 1) * limit;

    const [totalsAgg, daily, breakdownByFamily, breakdownByFeature, breakdownByProvider, userTotals, entries, totalEntries] =
      await Promise.all([
        TokenUsage.aggregate([
          { $match: match },
          {
            $group: {
              _id: null,
              totalTokens: { $sum: "$totalTokens" },
              promptTokens: { $sum: "$promptTokens" },
              completionTokens: { $sum: "$completionTokens" },
              totalMessages: {
                $sum: { $cond: [{ $eq: ["$family", "chat"] }, 1, 0] },
              },
              activeUsers: { $addToSet: "$userId" },
            },
          },
        ]),
        TokenUsage.aggregate([
          { $match: match },
          {
            $group: {
              _id: {
                $dateToString: { format: "%Y-%m-%d", date: "$timestamp" },
              },
              totalTokens: { $sum: "$totalTokens" },
              promptTokens: { $sum: "$promptTokens" },
              completionTokens: { $sum: "$completionTokens" },
              messagesCount: {
                $sum: { $cond: [{ $eq: ["$family", "chat"] }, 1, 0] },
              },
              activeUsers: { $addToSet: "$userId" },
            },
          },
          { $sort: { _id: 1 } },
        ]),
        TokenUsage.aggregate([
          { $match: match },
          {
            $group: {
              _id: "$family",
              totalTokens: { $sum: "$totalTokens" },
              promptTokens: { $sum: "$promptTokens" },
              completionTokens: { $sum: "$completionTokens" },
              totalMessages: {
                $sum: { $cond: [{ $eq: ["$family", "chat"] }, 1, 0] },
              },
            },
          },
          { $sort: { totalTokens: -1 } },
        ]),
        TokenUsage.aggregate([
          { $match: match },
          {
            $group: {
              _id: "$feature",
              family: { $first: "$family" },
              totalTokens: { $sum: "$totalTokens" },
              promptTokens: { $sum: "$promptTokens" },
              completionTokens: { $sum: "$completionTokens" },
              totalMessages: {
                $sum: { $cond: [{ $eq: ["$family", "chat"] }, 1, 0] },
              },
            },
          },
          { $sort: { totalTokens: -1 } },
        ]),
        TokenUsage.aggregate([
          { $match: match },
          {
            $group: {
              _id: { provider: "$provider", model: "$model" },
              totalTokens: { $sum: "$totalTokens" },
              promptTokens: { $sum: "$promptTokens" },
              completionTokens: { $sum: "$completionTokens" },
              entries: { $sum: 1 },
            },
          },
          { $sort: { totalTokens: -1 } },
        ]),
        TokenUsage.aggregate([
          { $match: match },
          {
            $group: {
              _id: "$userId",
              totalTokens: { $sum: "$totalTokens" },
              promptTokens: { $sum: "$promptTokens" },
              completionTokens: { $sum: "$completionTokens" },
              totalMessages: {
                $sum: { $cond: [{ $eq: ["$family", "chat"] }, 1, 0] },
              },
              lastSeenAt: { $max: "$timestamp" },
            },
          },
          { $sort: { totalTokens: -1 } },
          { $limit: 25 },
        ]),
        TokenUsage.find(match)
          .sort({ timestamp: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        TokenUsage.countDocuments(match),
      ]);

    const userIds = Array.from(
      new Set([
        ...userTotals.map((row: { _id: string }) => row._id),
        ...entries.map((entry: any) => String(entry.userId)),
      ])
    );
    const userMap = await this.getUserMap(userIds);

    const totals = totalsAgg[0] || {
      totalTokens: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalMessages: 0,
      activeUsers: [],
    };

    return {
      filtersApplied,
      totalTokens: totals.totalTokens || 0,
      totalMessages: totals.totalMessages || 0,
      promptTokens: totals.promptTokens || 0,
      completionTokens: totals.completionTokens || 0,
      totals: {
        totalTokens: totals.totalTokens || 0,
        promptTokens: totals.promptTokens || 0,
        completionTokens: totals.completionTokens || 0,
        totalMessages: totals.totalMessages || 0,
        activeUsers: totals.activeUsers?.length || 0,
        entryCount: totalEntries,
      },
      daily: daily.map((row: any) => ({
        _id: row._id,
        totalTokens: row.totalTokens,
        promptTokens: row.promptTokens,
        completionTokens: row.completionTokens,
        messagesCount: row.messagesCount,
        activeUsers: row.activeUsers?.length || 0,
      })),
      breakdownByFamily: breakdownByFamily.map((row: any) => ({
        family: row._id || "unknown",
        totalTokens: row.totalTokens,
        promptTokens: row.promptTokens,
        completionTokens: row.completionTokens,
        totalMessages: row.totalMessages,
      })),
      breakdownByFeature: breakdownByFeature.map((row: any) => ({
        feature: row._id || "unknown",
        family: row.family || "auxiliary",
        totalTokens: row.totalTokens,
        promptTokens: row.promptTokens,
        completionTokens: row.completionTokens,
        totalMessages: row.totalMessages,
      })),
      breakdownByProvider: breakdownByProvider.map((row: any) => ({
        provider: row._id.provider,
        model: row._id.model,
        totalTokens: row.totalTokens,
        promptTokens: row.promptTokens,
        completionTokens: row.completionTokens,
        entries: row.entries,
      })),
      users: userTotals.map((row: any) => {
        const user = userMap[row._id] || {};
        return {
          userId: row._id,
          username: user.username || "unknown",
          email: user.email || "",
          plan: user.plan || "free",
          totalTokens: row.totalTokens,
          promptTokens: row.promptTokens,
          completionTokens: row.completionTokens,
          totalMessages: row.totalMessages,
          lastSeenAt: row.lastSeenAt,
        };
      }),
      entries: entries.map((entry: any) => {
        const user = userMap[String(entry.userId)] || {};
        return {
          id: String(entry._id),
          timestamp: entry.timestamp,
          userId: entry.userId,
          username: user.username || "unknown",
          email: user.email || "",
          plan: user.plan || "free",
          sessionId: entry.sessionId,
          messageId: entry.messageId,
          activityId: entry.activityId,
          family: entry.family,
          feature: entry.feature,
          provider: entry.provider,
          model: entry.model,
          promptTokens: entry.promptTokens,
          completionTokens: entry.completionTokens,
          totalTokens: entry.totalTokens,
          usageSource: entry.usageSource,
          sourceService: entry.sourceService,
        };
      }),
      pagination: {
        page,
        limit,
        total: totalEntries,
        pages: Math.ceil(totalEntries / limit),
      },
    };
  }

  async getUsageByPlan(
    days: number = 7
  ): Promise<
    Array<{
      plan: string;
      totalTokens: number;
      totalMessages: number;
      userCount: number;
    }>
  > {
    const { match } = await this.normalizeUsageFilters({ days, limit: 1, page: 1 });
    const usageByUser = await TokenUsage.aggregate([
      { $match: match },
      {
        $group: {
          _id: "$userId",
          totalTokens: { $sum: "$totalTokens" },
          totalMessages: {
            $sum: { $cond: [{ $eq: ["$family", "chat"] }, 1, 0] },
          },
        },
      },
    ]);

    const userMap = await this.getUserMap(usageByUser.map((row: any) => row._id));
    const planMap: Record<string, { totalTokens: number; totalMessages: number; userIds: Set<string> }> = {};

    usageByUser.forEach((row: any) => {
      const plan = userMap[row._id]?.plan || "free";
      if (!planMap[plan]) {
        planMap[plan] = { totalTokens: 0, totalMessages: 0, userIds: new Set() };
      }
      planMap[plan].totalTokens += row.totalTokens;
      planMap[plan].totalMessages += row.totalMessages;
      planMap[plan].userIds.add(row._id);
    });

    return Object.entries(planMap).map(([plan, data]) => ({
      plan,
      totalTokens: data.totalTokens,
      totalMessages: data.totalMessages,
      userCount: data.userIds.size,
    }));
  }

  async getTopUsers(days: number = 7, limit: number = 10): Promise<any[]> {
    const usage = await this.getUsageExplorer({ days, limit: 1, page: 1 });
    return usage.users.slice(0, limit);
  }

  async isUserAdmin(userId: string): Promise<boolean> {
    const user = await User.findById(userId).select("role").lean();
    return user?.role === "admin";
  }

  async ensureAdminExists(): Promise<void> {
    const adminEmail = process.env.ADMIN_EMAIL?.trim();
    if (!adminEmail) {
      logger.info("No ADMIN_EMAIL set, skipping admin bootstrap");
      return;
    }

    const existingAdmin = await User.findOne({ role: "admin" });
    if (existingAdmin) {
      logger.info(`Admin already exists: ${existingAdmin.email}`);
      return;
    }

    const user = await User.findOne({ email: adminEmail.toLowerCase() });
    if (user) {
      user.role = "admin";
      user.status = "approved";
      await user.save();
      logger.info(`Promoted ${adminEmail} to admin`);
    } else {
      logger.warn(
        `ADMIN_EMAIL=${adminEmail} not found in database. Register this user first.`
      );
    }
  }

  async getAppSettings(): Promise<IAppSettings> {
    let settings = await AppSettings.findOne();
    if (!settings) {
      settings = await AppSettings.create({ requireApproval: true });
    }
    // Backfill defaults for new fields on legacy docs so callers can rely on them.
    let mutated = false;
    if (!settings.inactivityPause) {
      settings.inactivityPause = { ...DEFAULT_INACTIVITY_PAUSE } as any;
      mutated = true;
    }
    if (!settings.winback) {
      settings.winback = {
        ...DEFAULT_WINBACK,
        channels: [...DEFAULT_WINBACK.channels],
      } as any;
      mutated = true;
    }
    if (!settings.winbackLongTerm) {
      settings.winbackLongTerm = {
        ...DEFAULT_WINBACK_LONG_TERM,
        channels: [...DEFAULT_WINBACK_LONG_TERM.channels],
      } as any;
      mutated = true;
    }
    if (!settings.introspection) {
      settings.introspection = { ...DEFAULT_INTROSPECTION } as any;
      mutated = true;
    }
    if (mutated) {
      await settings.save();
    }
    return settings;
  }

  async updateAppSettings(
    updates: AppSettingsUpdateInput,
    adminId: string
  ): Promise<IAppSettings> {
    const currentSettings = await this.getAppSettings();
    const safeUpdates: AppSettingsUpdateInput = {};

    if (typeof updates.requireApproval === "boolean") {
      safeUpdates.requireApproval = updates.requireApproval;
    }
    if (typeof updates.paymentsWaitlistMode === "boolean") {
      safeUpdates.paymentsWaitlistMode = updates.paymentsWaitlistMode;
    }
    if (typeof updates.journalImageUploadEnabled === "boolean") {
      safeUpdates.journalImageUploadEnabled = updates.journalImageUploadEnabled;
    }
    if (updates.maintenance) {
      safeUpdates.maintenance = {
        enabled:
          typeof updates.maintenance.enabled === "boolean"
            ? updates.maintenance.enabled
            : currentSettings.maintenance?.enabled ?? false,
        title:
          updates.maintenance.title?.trim() ||
          currentSettings.maintenance?.title ||
          "Maintenance in progress",
        message:
          updates.maintenance.message?.trim() ||
          currentSettings.maintenance?.message ||
          "Synpse is under maintenance. Messaging is temporarily paused.",
      };
    }
    if (Array.isArray(updates.announcements)) {
      safeUpdates.announcements = updates.announcements
        .filter((announcement) => announcement.title.trim() && announcement.message.trim())
        .map((announcement) => ({
          id: announcement.id || uuidv4(),
          title: announcement.title.trim(),
          message: announcement.message.trim(),
          enabled: announcement.enabled ?? true,
        }));
    }
    if (updates.inactivityPause) {
      const current = currentSettings.inactivityPause || DEFAULT_INACTIVITY_PAUSE;
      safeUpdates.inactivityPause = {
        enabled:
          typeof updates.inactivityPause.enabled === "boolean"
            ? updates.inactivityPause.enabled
            : current.enabled,
        consolidationDays: clampDays(
          updates.inactivityPause.consolidationDays,
          current.consolidationDays
        ),
        reflectionDays: clampDays(
          updates.inactivityPause.reflectionDays,
          current.reflectionDays
        ),
        consolidationJournalDays: clampDays(
          updates.inactivityPause.consolidationJournalDays,
          current.consolidationJournalDays
        ),
        autoJournalDigestDays: clampDays(
          updates.inactivityPause.autoJournalDigestDays,
          current.autoJournalDigestDays
        ),
      };
    }
    if (updates.winback) {
      const current = currentSettings.winback || DEFAULT_WINBACK;
      const sanitizedChannels = Array.isArray(updates.winback.channels)
        ? Array.from(
            new Set(
              updates.winback.channels.filter((c): c is WinbackChannel =>
                ["webPush", "mobilePush", "telegram"].includes(c)
              )
            )
          )
        : current.channels;
      safeUpdates.winback = {
        enabled:
          typeof updates.winback.enabled === "boolean"
            ? updates.winback.enabled
            : current.enabled,
        minInactiveDays: clampDays(
          updates.winback.minInactiveDays,
          current.minInactiveDays
        ),
        maxInactiveDays: clampDays(
          updates.winback.maxInactiveDays,
          current.maxInactiveDays,
          730
        ),
        intervalDays: clampDays(
          updates.winback.intervalDays,
          current.intervalDays
        ),
        maxAttempts: clampInt(
          updates.winback.maxAttempts,
          current.maxAttempts,
          1,
          20
        ),
        sendHourLocal: clampInt(
          updates.winback.sendHourLocal,
          current.sendHourLocal,
          0,
          23
        ),
        channels: sanitizedChannels,
        saveAsArtifact:
          typeof updates.winback.saveAsArtifact === "boolean"
            ? updates.winback.saveAsArtifact
            : current.saveAsArtifact,
      };
    }
    if (updates.winbackLongTerm) {
      const current = currentSettings.winbackLongTerm || DEFAULT_WINBACK_LONG_TERM;
      const sanitizedChannels = Array.isArray(updates.winbackLongTerm.channels)
        ? Array.from(
            new Set(
              updates.winbackLongTerm.channels.filter((c): c is WinbackChannel =>
                ["webPush", "mobilePush", "telegram"].includes(c)
              )
            )
          )
        : current.channels;
      safeUpdates.winbackLongTerm = {
        enabled:
          typeof updates.winbackLongTerm.enabled === "boolean"
            ? updates.winbackLongTerm.enabled
            : current.enabled,
        startInactiveDays: clampDays(
          updates.winbackLongTerm.startInactiveDays,
          current.startInactiveDays
        ),
        intervalDays: clampDays(
          updates.winbackLongTerm.intervalDays,
          current.intervalDays
        ),
        durationDays: clampDays(
          updates.winbackLongTerm.durationDays,
          current.durationDays,
          730
        ),
        sendHourLocal: clampInt(
          updates.winbackLongTerm.sendHourLocal,
          current.sendHourLocal,
          0,
          23
        ),
        channels: sanitizedChannels,
        saveAsArtifact:
          typeof updates.winbackLongTerm.saveAsArtifact === "boolean"
            ? updates.winbackLongTerm.saveAsArtifact
            : current.saveAsArtifact,
      };
    }

    if (updates.introspection) {
      const current = currentSettings.introspection || DEFAULT_INTROSPECTION;
      safeUpdates.introspection = {
        enabled:
          typeof updates.introspection.enabled === "boolean"
            ? updates.introspection.enabled
            : current.enabled,
        thinkingTriggerEnabled:
          typeof updates.introspection.thinkingTriggerEnabled === "boolean"
            ? updates.introspection.thinkingTriggerEnabled
            : current.thinkingTriggerEnabled,
        thinkingTriggerEveryNCycles: clampInt(
          updates.introspection.thinkingTriggerEveryNCycles,
          current.thinkingTriggerEveryNCycles,
          1,
          100
        ),
        maxSubQueries: clampInt(
          updates.introspection.maxSubQueries,
          current.maxSubQueries,
          1,
          12
        ),
        perDimensionLimit: clampInt(
          updates.introspection.perDimensionLimit,
          current.perDimensionLimit,
          1,
          50
        ),
      };
    }

    const settings = await AppSettings.findOneAndUpdate(
      {},
      { $set: { ...safeUpdates, updatedBy: adminId } },
      { new: true, upsert: true }
    );
    logger.info(`App settings updated by admin ${adminId}`);
    return settings!;
  }

  async getClientAppConfig(userId: string): Promise<{
    maintenance: IAppSettings["maintenance"];
    announcements: IAppSettings["announcements"];
    features: { journalImageUpload: boolean };
  }> {
    const settings = await this.getAppSettings();
    const activeAnnouncements = (settings.announcements || []).filter(
      (announcement) => announcement.enabled
    );
    const dismissed = await AppAnnouncementInteraction.find({
      userId,
      announcementId: { $in: activeAnnouncements.map((item) => item.id) },
      dismissedAt: { $exists: true },
    }).select("announcementId");
    const dismissedIds = new Set(
      dismissed.map((interaction) => interaction.announcementId)
    );

    return {
      maintenance: settings.maintenance,
      announcements: activeAnnouncements.filter(
        (announcement) => !dismissedIds.has(announcement.id)
      ),
      features: {
        journalImageUpload: !!settings.journalImageUploadEnabled,
      },
    };
  }

  async recordAnnouncementViewed(userId: string, announcementId: string) {
    await AppAnnouncementInteraction.updateOne(
      { userId, announcementId },
      { $set: { viewedAt: new Date() } },
      { upsert: true }
    );
  }

  async dismissAnnouncement(userId: string, announcementId: string) {
    await AppAnnouncementInteraction.updateOne(
      { userId, announcementId },
      {
        $set: { dismissedAt: new Date() },
        $setOnInsert: { viewedAt: new Date() },
      },
      { upsert: true }
    );
  }

  async getAnnouncementAnalytics(): Promise<{
    total: number;
    active: number;
    announcements: Array<{
      id: string;
      title: string;
      enabled: boolean;
      viewedUsers: number;
      dismissedUsers: number;
      createdAt: Date;
      updatedAt: Date;
    }>;
  }> {
    const settings = await this.getAppSettings();
    const announcements = settings.announcements || [];
    const ids = announcements.map((announcement) => announcement.id);
    const [viewAgg, dismissAgg] = await Promise.all([
      AppAnnouncementInteraction.aggregate([
        { $match: { announcementId: { $in: ids }, viewedAt: { $exists: true } } },
        { $group: { _id: "$announcementId", count: { $sum: 1 } } },
      ]),
      AppAnnouncementInteraction.aggregate([
        { $match: { announcementId: { $in: ids }, dismissedAt: { $exists: true } } },
        { $group: { _id: "$announcementId", count: { $sum: 1 } } },
      ]),
    ]);
    const viewed = new Map(viewAgg.map((row) => [row._id, row.count]));
    const dismissed = new Map(dismissAgg.map((row) => [row._id, row.count]));

    return {
      total: announcements.length,
      active: announcements.filter((announcement) => announcement.enabled).length,
      announcements: announcements.map((announcement) => ({
        id: announcement.id,
        title: announcement.title,
        enabled: announcement.enabled,
        viewedUsers: viewed.get(announcement.id) || 0,
        dismissedUsers: dismissed.get(announcement.id) || 0,
        createdAt: announcement.createdAt,
        updatedAt: announcement.updatedAt,
      })),
    };
  }

  // ── Feedback ──────────────────────────────────────────────

  async listFeedback(
    filters: FeedbackFilters,
    pagination: PaginationParams
  ): Promise<{
    feedbacks: IFeedback[];
    total: number;
    page: number;
    pages: number;
  }> {
    const query: Record<string, unknown> = {};

    if (filters.status) query.status = filters.status;
    if (filters.type) query.type = filters.type;
    if (filters.search) {
      const normalizedSearch = filters.search
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 64);
      if (normalizedSearch) {
        const safeSearch = escapeRegex(normalizedSearch);
        query.$or = [
          { subject: { $regex: safeSearch, $options: "i" } },
          { email: { $regex: safeSearch, $options: "i" } },
        ];
      }
    }

    const total = await Feedback.countDocuments(query);
    const pages = Math.ceil(total / pagination.limit);
    const skip = (pagination.page - 1) * pagination.limit;

    const feedbacks = await Feedback.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(pagination.limit);

    return { feedbacks, total, page: pagination.page, pages };
  }

  async getFeedbackStats(): Promise<{
    total: number;
    byStatus: Record<string, number>;
    byType: Record<string, number>;
  }> {
    const [total, statusAgg, typeAgg] = await Promise.all([
      Feedback.countDocuments(),
      Feedback.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      Feedback.aggregate([{ $group: { _id: "$type", count: { $sum: 1 } } }]),
    ]);

    const byStatus: Record<string, number> = {};
    for (const s of statusAgg) byStatus[s._id] = s.count;

    const byType: Record<string, number> = {};
    for (const t of typeAgg) byType[t._id] = t.count;

    return { total, byStatus, byType };
  }

  async updateFeedbackStatus(
    feedbackId: string,
    status: FeedbackStatus
  ): Promise<IFeedback | null> {
    return Feedback.findByIdAndUpdate(
      feedbackId,
      { $set: { status } },
      { new: true }
    );
  }

  // ── Subscriptions ─────────────────────────────────────────

  async listSubscriptions(
    filters: SubscriptionFilters,
    pagination: PaginationParams
  ): Promise<{
    subscriptions: Array<
      Omit<ISubscriptionRecord, "userId"> & {
        userId: string;
        user: { id: string; username: string; email: string; plan: string } | null;
      }
    >;
    total: number;
    page: number;
    pages: number;
  }> {
    const query: Record<string, unknown> = {};
    if (filters.status) query.status = filters.status;
    if (filters.plan) query.plan = filters.plan;
    if (filters.provider) query.provider = filters.provider;
    if (filters.currency) query.currency = filters.currency;

    if (filters.search) {
      const normalizedSearch = filters.search
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 64);
      if (normalizedSearch) {
        const safeSearch = escapeRegex(normalizedSearch);
        const matchingUsers = await User.find({
          $or: [
            { email: { $regex: safeSearch, $options: "i" } },
            { username: { $regex: safeSearch, $options: "i" } },
          ],
        })
          .select("_id")
          .lean();
        const userIds = matchingUsers.map((u) => u._id);

        query.$or = [
          { providerSubscriptionId: { $regex: safeSearch, $options: "i" } },
          { latestPaymentId: { $regex: safeSearch, $options: "i" } },
          { providerCustomerId: { $regex: safeSearch, $options: "i" } },
          ...(userIds.length > 0 ? [{ userId: { $in: userIds } }] : []),
        ];
      }
    }

    const total = await SubscriptionRecord.countDocuments(query);
    const pages = Math.ceil(total / pagination.limit);
    const skip = (pagination.page - 1) * pagination.limit;

    const records = await SubscriptionRecord.find(query)
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(pagination.limit)
      .lean();

    const userMap = await this.getUserMap(
      records.map((r) => String(r.userId))
    );

    const subscriptions = records.map((r) => {
      const user = userMap[String(r.userId)];
      return {
        ...r,
        userId: String(r.userId),
        user: user
          ? {
              id: String(user._id),
              username: user.username,
              email: user.email,
              plan: user.plan,
            }
          : null,
      } as any;
    });

    return { subscriptions, total, page: pagination.page, pages };
  }

  async getSubscriptionStats(): Promise<{
    total: number;
    activePaid: number;
    byStatus: Record<string, number>;
    byPlan: Record<string, number>;
    byCurrency: Record<string, number>;
  }> {
    const [total, statusAgg, planAgg, currencyAgg] = await Promise.all([
      SubscriptionRecord.countDocuments(),
      SubscriptionRecord.aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      SubscriptionRecord.aggregate([
        { $group: { _id: "$plan", count: { $sum: 1 } } },
      ]),
      SubscriptionRecord.aggregate([
        { $group: { _id: "$currency", count: { $sum: 1 } } },
      ]),
    ]);

    const byStatus: Record<string, number> = {};
    for (const row of statusAgg as Array<{ _id: string; count: number }>) {
      byStatus[row._id || "unknown"] = row.count;
    }
    const byPlan: Record<string, number> = {};
    for (const row of planAgg as Array<{ _id: string; count: number }>) {
      byPlan[row._id || "unknown"] = row.count;
    }
    const byCurrency: Record<string, number> = {};
    for (const row of currencyAgg as Array<{ _id: string; count: number }>) {
      byCurrency[row._id || "unknown"] = row.count;
    }

    const activePaid =
      (byStatus.active || 0) +
      (byStatus.authenticated || 0) +
      (byStatus.cancel_requested || 0);

    return { total, activePaid, byStatus, byPlan, byCurrency };
  }

  async getSubscriptionById(
    id: string
  ): Promise<ISubscriptionRecord | null> {
    return SubscriptionRecord.findById(id);
  }

  // ── Stale account management ─────────────────────────────────

  /**
   * Find accounts that are inactive for > inactiveDays AND have < maxMessages
   * lifetime user messages. Always excludes admin accounts.
   */
  async findStaleUsers(
    filters: StaleUserFilters,
    pagination: PaginationParams
  ): Promise<{
    users: StaleUserResult[];
    total: number;
    page: number;
    pages: number;
  }> {
    const inactiveDays = Math.max(1, filters.inactiveDays ?? 30);
    const maxMessages = Math.max(0, filters.maxMessages ?? 5);
    const statuses = filters.statuses?.length
      ? filters.statuses
      : ["approved", "pending"];
    const cutoffDate = new Date(
      Date.now() - inactiveDays * 24 * 60 * 60 * 1000
    );

    // 1. Candidate users (always exclude admins)
    const userQuery: Record<string, unknown> = {
      role: "user",
      status: { $in: statuses },
    };
    if (filters.plan) userQuery.plan = filters.plan;

    const allUsers = await User.find(userQuery)
      .select("_id username email plan status createdAt lastLoginAt")
      .lean();

    if (allUsers.length === 0) {
      return { users: [], total: 0, page: pagination.page, pages: 0 };
    }

    // 2. Aggregate lifetime message counts + last message date
    const userIds = allUsers.map((u) => String(u._id));
    const messageStats: Array<{
      _id: string;
      count: number;
      lastMessageAt: Date;
    }> = await Message.aggregate([
      {
        $match: {
          userId: { $in: userIds },
          role: "user",
          isDeleted: { $ne: true },
        },
      },
      {
        $group: {
          _id: "$userId",
          count: { $sum: 1 },
          lastMessageAt: { $max: "$timestamp" },
        },
      },
    ]);

    const statsMap = new Map(messageStats.map((s) => [s._id, s]));

    // 3. Filter + enrich
    const now = Date.now();
    const staleUsers: StaleUserResult[] = allUsers
      .map((user) => {
        const stats = statsMap.get(String(user._id));
        const lifetimeMessages = stats?.count ?? 0;
        const lastMessageAt = stats?.lastMessageAt ?? null;
        const lastActive = lastMessageAt ?? (user as any).lastLoginAt ?? null;
        const daysSinceActive = lastActive
          ? Math.floor(
              (now - new Date(lastActive).getTime()) / (24 * 60 * 60 * 1000)
            )
          : Math.floor(
              (now - new Date((user as any).createdAt).getTime()) /
                (24 * 60 * 60 * 1000)
            );

        return {
          _id: String(user._id),
          username: (user as any).username,
          email: (user as any).email,
          plan: (user as any).plan,
          status: (user as any).status,
          createdAt: (user as any).createdAt,
          lastLoginAt: (user as any).lastLoginAt ?? null,
          lifetimeMessages,
          lastMessageAt,
          daysSinceActive,
        };
      })
      .filter((user) => {
        const isInactive =
          !user.lastMessageAt ||
          new Date(user.lastMessageAt) < cutoffDate;
        const hasLowMessages = user.lifetimeMessages < maxMessages;
        return isInactive && hasLowMessages;
      })
      .sort((a, b) => b.daysSinceActive - a.daysSinceActive);

    const total = staleUsers.length;
    const pages = Math.ceil(total / pagination.limit) || 0;
    const skip = (pagination.page - 1) * pagination.limit;
    const paginated = staleUsers.slice(skip, skip + pagination.limit);

    return { users: paginated, total, page: pagination.page, pages };
  }

  /**
   * Bulk-suspend all stale users matching the given filters.
   * Returns the number of users suspended.
   */
  async bulkSuspendStaleUsers(
    filters: StaleUserFilters,
    adminId: string
  ): Promise<{ suspended: number }> {
    const result = await this.findStaleUsers(filters, {
      page: 1,
      limit: 10_000,
    });
    if (result.users.length === 0) return { suspended: 0 };

    const ids = result.users.map((u) => u._id);
    const updated = await User.updateMany(
      { _id: { $in: ids }, role: "user" },
      { $set: { status: "suspended" } }
    );

    logger.info(
      `Admin ${adminId} bulk-suspended ${updated.modifiedCount} stale users`
    );
    return { suspended: updated.modifiedCount };
  }

  /**
   * Bulk-delete all stale users matching the given filters.
   * Performs full cascade deletion of user data.
   */
  async bulkDeleteStaleUsers(
    filters: StaleUserFilters,
    adminId: string
  ): Promise<{ deleted: number; errors: number; userIds: string[] }> {
    const { accountDeletionService } = await import(
      "./account-deletion.service"
    );

    const result = await this.findStaleUsers(filters, {
      page: 1,
      limit: 10_000,
    });
    if (result.users.length === 0)
      return { deleted: 0, errors: 0, userIds: [] };

    let deleted = 0;
    let errors = 0;
    const deletedIds: string[] = [];

    for (const user of result.users) {
      const outcome = await accountDeletionService.directAdminDelete(
        user._id,
        adminId
      );
      if (outcome.success) {
        deleted++;
        deletedIds.push(user._id);
      } else {
        errors++;
        logger.error(
          `Stale bulk delete: failed for user ${user._id} (${user.email})`
        );
      }
    }

    logger.info(
      `Admin ${adminId} bulk-deleted ${deleted} stale users (${errors} errors)`
    );
    return { deleted, errors, userIds: deletedIds };
  }

  /**
   * Aggregate win-back outreach metrics over a sliding window.
   * Powers `/admin/winback`: totals, channel CTR, attempt-number breakdown,
   * tier comparison, and a list of the most recent attempts.
   */
  async getWinbackAnalytics(days: number = 30): Promise<{
    range: { from: Date; to: Date; days: number };
    totals: {
      attempts: number;
      delivered: number;
      clicked: number;
      replied: number;
      gaveUp: number;
    };
    byTier: Record<
      "short_term" | "long_term",
      { attempts: number; clicked: number; replied: number }
    >;
    byChannel: Record<
      "webPush" | "mobilePush" | "telegram",
      { attempts: number; clicked: number; ctr: number }
    >;
    byAttemptNumber: Array<{
      n: number;
      attempts: number;
      clicked: number;
      replied: number;
    }>;
    recent: Array<{
      _id: string;
      userId: string;
      sentAt: Date;
      tier: "short_term" | "long_term";
      attemptNumber: number;
      channels: { webPush: boolean; mobilePush: boolean; telegram: boolean };
      clicked: boolean;
      clickedAt: Date | null;
      replied: boolean;
      repliedAt: Date | null;
      daysSinceLastMessage: number;
    }>;
  }> {
    const { WinbackAttempt } = await import("../models/winback-attempt.model");
    const safeDays = Math.max(1, Math.min(365, Math.round(days)));
    const to = new Date();
    const from = new Date(to.getTime() - safeDays * 24 * 60 * 60 * 1000);
    const match = { sentAt: { $gte: from, $lte: to } };

    const [rows, byTierRaw, byAttemptRaw, recent] = await Promise.all([
      WinbackAttempt.aggregate([
        { $match: match },
        {
          $group: {
            _id: null,
            attempts: { $sum: 1 },
            clicked: {
              $sum: { $cond: [{ $ifNull: ["$clickedAt", false] }, 1, 0] },
            },
            replied: { $sum: { $cond: ["$userReplied", 1, 0] } },
            webPush: { $sum: { $cond: ["$channels.webPush", 1, 0] } },
            mobilePush: { $sum: { $cond: ["$channels.mobilePush", 1, 0] } },
            telegram: { $sum: { $cond: ["$channels.telegram", 1, 0] } },
            clickedWebPush: {
              $sum: {
                $cond: [{ $eq: ["$clickChannel", "webPush"] }, 1, 0],
              },
            },
            clickedMobilePush: {
              $sum: {
                $cond: [{ $eq: ["$clickChannel", "mobilePush"] }, 1, 0],
              },
            },
            clickedTelegram: {
              $sum: {
                $cond: [{ $eq: ["$clickChannel", "telegram"] }, 1, 0],
              },
            },
          },
        },
      ]),
      WinbackAttempt.aggregate([
        { $match: match },
        {
          $group: {
            _id: "$tier",
            attempts: { $sum: 1 },
            clicked: {
              $sum: { $cond: [{ $ifNull: ["$clickedAt", false] }, 1, 0] },
            },
            replied: { $sum: { $cond: ["$userReplied", 1, 0] } },
          },
        },
      ]),
      WinbackAttempt.aggregate([
        { $match: match },
        {
          $group: {
            _id: "$attemptNumber",
            attempts: { $sum: 1 },
            clicked: {
              $sum: { $cond: [{ $ifNull: ["$clickedAt", false] }, 1, 0] },
            },
            replied: { $sum: { $cond: ["$userReplied", 1, 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      WinbackAttempt.find(match)
        .sort({ sentAt: -1 })
        .limit(20)
        .select(
          "userId sentAt tier attemptNumber channels clickedAt userReplied repliedAt daysSinceLastMessage"
        )
        .lean(),
    ]);

    const totals = rows[0] || {
      attempts: 0,
      clicked: 0,
      replied: 0,
      webPush: 0,
      mobilePush: 0,
      telegram: 0,
      clickedWebPush: 0,
      clickedMobilePush: 0,
      clickedTelegram: 0,
    };

    // Count attempts where at least one channel delivered.
    const deliveredAgg = await WinbackAttempt.countDocuments({
      ...match,
      $or: [
        { "channels.webPush": true },
        { "channels.mobilePush": true },
        { "channels.telegram": true },
      ],
    });
    const gaveUpAgg = await WinbackAttempt.aggregate([
      { $match: match },
      {
        $group: {
          _id: "$userId",
          maxAttempt: { $max: "$attemptNumber" },
        },
      },
      { $count: "users" },
    ]);

    const byTier: Record<
      "short_term" | "long_term",
      { attempts: number; clicked: number; replied: number }
    > = {
      short_term: { attempts: 0, clicked: 0, replied: 0 },
      long_term: { attempts: 0, clicked: 0, replied: 0 },
    };
    for (const row of byTierRaw) {
      const key = (row._id === "long_term" ? "long_term" : "short_term") as
        | "short_term"
        | "long_term";
      byTier[key] = {
        attempts: row.attempts ?? 0,
        clicked: row.clicked ?? 0,
        replied: row.replied ?? 0,
      };
    }

    const byChannel = {
      webPush: {
        attempts: totals.webPush ?? 0,
        clicked: totals.clickedWebPush ?? 0,
        ctr:
          totals.webPush > 0
            ? (totals.clickedWebPush ?? 0) / totals.webPush
            : 0,
      },
      mobilePush: {
        attempts: totals.mobilePush ?? 0,
        clicked: totals.clickedMobilePush ?? 0,
        ctr:
          totals.mobilePush > 0
            ? (totals.clickedMobilePush ?? 0) / totals.mobilePush
            : 0,
      },
      telegram: {
        attempts: totals.telegram ?? 0,
        clicked: totals.clickedTelegram ?? 0,
        ctr:
          totals.telegram > 0
            ? (totals.clickedTelegram ?? 0) / totals.telegram
            : 0,
      },
    };

    return {
      range: { from, to, days: safeDays },
      totals: {
        attempts: totals.attempts ?? 0,
        delivered: deliveredAgg,
        clicked: totals.clicked ?? 0,
        replied: totals.replied ?? 0,
        gaveUp: gaveUpAgg[0]?.users ?? 0,
      },
      byTier,
      byChannel,
      byAttemptNumber: byAttemptRaw.map((r: any) => ({
        n: r._id,
        attempts: r.attempts,
        clicked: r.clicked,
        replied: r.replied,
      })),
      recent: recent.map((r: any) => ({
        _id: String(r._id),
        userId: r.userId,
        sentAt: r.sentAt,
        tier: (r.tier === "long_term" ? "long_term" : "short_term") as
          | "short_term"
          | "long_term",
        attemptNumber: r.attemptNumber,
        channels: {
          webPush: !!r.channels?.webPush,
          mobilePush: !!r.channels?.mobilePush,
          telegram: !!r.channels?.telegram,
        },
        clicked: !!r.clickedAt,
        clickedAt: r.clickedAt ?? null,
        replied: !!r.userReplied,
        repliedAt: r.repliedAt ?? null,
        daysSinceLastMessage: r.daysSinceLastMessage ?? 0,
      })),
    };
  }
}

export const adminService = new AdminService();
