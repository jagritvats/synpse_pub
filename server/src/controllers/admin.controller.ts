import { Router, Request, Response } from "express";
import { z } from "zod";
import {
  authMiddleware,
  requireAdmin,
} from "../middlewares/auth.middleware";
import { adminService, AppSettingsUpdateInput, StaleUserFilters } from "../services/admin.service";
import { failureLogService } from "../services/failure-log.service";
import { notificationService } from "../services/notification.service";
import { planService } from "../services/plan.service";
import { rateLimitService } from "../services/rate-limit.service";
import { webSubscriptionService } from "../services/web-subscription.service";
import User, { UserPlan, UserRole } from "../models/user.model";
import { objectIdSchema, parseSchema } from "../utils/validation";

const router = Router();
const listUsersQuerySchema = z.object({
  status: z.string().trim().optional(),
  role: z.string().trim().optional(),
  plan: z.string().trim().optional(),
  search: z.string().trim().max(64).optional(),
  page: z.string().optional().default("1"),
  limit: z.string().optional().default("20"),
});
const userIdParamSchema = z.object({
  userId: objectIdSchema,
});
const usageQuerySchema = z.object({
  days: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  family: z.enum(["chat", "thinking", "auxiliary"]).optional(),
  feature: z.string().trim().optional(),
  provider: z.string().trim().optional(),
  model: z.string().trim().optional(),
  userId: objectIdSchema.optional(),
  email: z.string().trim().email().optional(),
  search: z.string().trim().max(64).optional(),
  page: z.string().optional(),
  limit: z.string().optional(),
});
const announcementSchema = z.object({
  id: z.string().trim().optional(),
  title: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(1000),
  enabled: z.boolean().optional(),
});
const inactivityPauseSchema = z
  .object({
    enabled: z.boolean().optional(),
    consolidationDays: z.number().int().min(1).max(365).optional(),
    reflectionDays: z.number().int().min(1).max(365).optional(),
    consolidationJournalDays: z.number().int().min(1).max(365).optional(),
    autoJournalDigestDays: z.number().int().min(1).max(365).optional(),
  })
  .optional();
const winbackSchema = z
  .object({
    enabled: z.boolean().optional(),
    minInactiveDays: z.number().int().min(1).max(365).optional(),
    maxInactiveDays: z.number().int().min(1).max(730).optional(),
    intervalDays: z.number().int().min(1).max(365).optional(),
    maxAttempts: z.number().int().min(1).max(20).optional(),
    sendHourLocal: z.number().int().min(0).max(23).optional(),
    channels: z
      .array(z.enum(["webPush", "mobilePush", "telegram"]))
      .max(3)
      .optional(),
    saveAsArtifact: z.boolean().optional(),
  })
  .optional();
const winbackLongTermSchema = z
  .object({
    enabled: z.boolean().optional(),
    startInactiveDays: z.number().int().min(1).max(365).optional(),
    intervalDays: z.number().int().min(1).max(365).optional(),
    durationDays: z.number().int().min(1).max(730).optional(),
    sendHourLocal: z.number().int().min(0).max(23).optional(),
    channels: z
      .array(z.enum(["webPush", "mobilePush", "telegram"]))
      .max(3)
      .optional(),
    saveAsArtifact: z.boolean().optional(),
  })
  .optional();
const introspectionSchema = z
  .object({
    enabled: z.boolean().optional(),
    thinkingTriggerEnabled: z.boolean().optional(),
    thinkingTriggerEveryNCycles: z.number().int().min(1).max(100).optional(),
    maxSubQueries: z.number().int().min(1).max(12).optional(),
    perDimensionLimit: z.number().int().min(1).max(50).optional(),
  })
  .optional();
const settingsUpdateSchema = z.object({
  requireApproval: z.boolean().optional(),
  paymentsWaitlistMode: z.boolean().optional(),
  journalImageUploadEnabled: z.boolean().optional(),
  maintenance: z
    .object({
      enabled: z.boolean().optional(),
      title: z.string().trim().min(1).max(120).optional(),
      message: z.string().trim().min(1).max(1000).optional(),
    })
    .optional(),
  announcements: z.array(announcementSchema).max(20).optional(),
  inactivityPause: inactivityPauseSchema,
  winback: winbackSchema,
  winbackLongTerm: winbackLongTermSchema,
  introspection: introspectionSchema,
});
const testMobileNotificationSchema = z.object({
  email: z.string().trim().email(),
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(500),
});

/**
 * Guard: prevent admins from modifying themselves or other admins
 */
/**
 * Guard: prevent destructive actions on self or other admins.
 * Use allowSelf=true for non-destructive actions (e.g. plan change on own account).
 */
async function guardAdminAction(
  targetUserId: string,
  actingAdminId: string,
  res: Response,
  options?: { allowSelf?: boolean }
): Promise<boolean> {
  if (targetUserId === actingAdminId && !options?.allowSelf) {
    res.status(400).json({ message: "Cannot modify your own account" });
    return false;
  }
  if (targetUserId !== actingAdminId) {
    const isTargetAdmin = await adminService.isUserAdmin(targetUserId);
    if (isTargetAdmin) {
      res.status(403).json({ message: "Cannot modify another admin" });
      return false;
    }
  }
  return true;
}

// All admin routes require authentication + admin role
router.use(authMiddleware, requireAdmin);

/**
 * GET /api/admin/users
 * List users with optional filters and pagination
 */
router.get("/users", async (req: Request, res: Response) => {
  try {
    const parsedQuery = parseSchema(listUsersQuerySchema, req.query, res);
    if (!parsedQuery) {
      return;
    }

    const { status, role, plan, search, page = "1", limit = "20" } = parsedQuery;

    const result = await adminService.listUsers(
      {
        status: status as string,
        role: role as string,
        plan: plan as string,
        search: search?.trim(),
      },
      {
        page: parseInt(page as string, 10),
        limit: Math.min(parseInt(limit as string, 10), 100),
      }
    );

    res.json(result);
  } catch (error) {
    console.error("Admin list users error:", error);
    res.status(500).json({ message: "Failed to list users" });
  }
});

/**
 * POST /api/admin/users/:userId/approve
 */
router.post("/users/:userId/approve", async (req: Request, res: Response) => {
  try {
    const params = parseSchema(userIdParamSchema, req.params, res);
    if (!params) {
      return;
    }
    const user = await adminService.approveUser(
      params.userId,
      req.user!.id
    );
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    res.json({ message: "User approved", user });
  } catch (error) {
    console.error("Admin approve error:", error);
    res.status(500).json({ message: "Failed to approve user" });
  }
});

/**
 * POST /api/admin/users/:userId/reject
 */
router.post("/users/:userId/reject", async (req: Request, res: Response) => {
  try {
    const params = parseSchema(userIdParamSchema, req.params, res);
    if (!params) {
      return;
    }
    if (!(await guardAdminAction(params.userId, req.user!.id, res))) return;
    const user = await adminService.rejectUser(
      params.userId,
      req.user!.id
    );
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    res.json({ message: "User rejected", user });
  } catch (error) {
    console.error("Admin reject error:", error);
    res.status(500).json({ message: "Failed to reject user" });
  }
});

/**
 * POST /api/admin/users/:userId/suspend
 */
router.post("/users/:userId/suspend", async (req: Request, res: Response) => {
  try {
    const params = parseSchema(userIdParamSchema, req.params, res);
    if (!params) {
      return;
    }
    if (!(await guardAdminAction(params.userId, req.user!.id, res))) return;
    const user = await adminService.suspendUser(
      params.userId,
      req.user!.id
    );
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    res.json({ message: "User suspended", user });
  } catch (error) {
    console.error("Admin suspend error:", error);
    res.status(500).json({ message: "Failed to suspend user" });
  }
});

/**
 * PATCH /api/admin/users/:userId/plan
 */
router.patch("/users/:userId/plan", async (req: Request, res: Response) => {
  try {
    const params = parseSchema(userIdParamSchema, req.params, res);
    if (!params) {
      return;
    }
    const { plan } = req.body;
    if (!["free", "pro", "max"].includes(plan)) {
      return res.status(400).json({ message: "Invalid plan" });
    }
    if (!(await guardAdminAction(params.userId, req.user!.id, res, { allowSelf: true }))) return;

    const user = await adminService.changeUserPlan(
      params.userId,
      plan as UserPlan,
      req.user!.id
    );
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    res.json({ message: "Plan updated", user });
  } catch (error) {
    console.error("Admin change plan error:", error);
    res.status(500).json({ message: "Failed to change plan" });
  }
});

/**
 * PATCH /api/admin/users/:userId/role
 */
router.patch("/users/:userId/role", async (req: Request, res: Response) => {
  try {
    const params = parseSchema(userIdParamSchema, req.params, res);
    if (!params) {
      return;
    }
    const { role } = req.body;
    if (!["admin", "user"].includes(role)) {
      return res.status(400).json({ message: "Invalid role" });
    }
    if (!(await guardAdminAction(params.userId, req.user!.id, res))) return;

    const user = await adminService.changeUserRole(
      params.userId,
      role as UserRole,
      req.user!.id
    );
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    res.json({ message: "Role updated", user });
  } catch (error) {
    console.error("Admin change role error:", error);
    res.status(500).json({ message: "Failed to change role" });
  }
});

/**
 * GET /api/admin/analytics
 * Combined analytics: usage by plan, top users, daily totals, summary
 */
router.get("/analytics", async (req: Request, res: Response) => {
  try {
    const days = parseInt(req.query.days as string, 10) || 7;
    const limit = parseInt(req.query.limit as string, 10) || 10;

    const [usageByPlan, topUsers, usageExplorer, userStats] = await Promise.all([
      adminService.getUsageByPlan(days),
      adminService.getTopUsers(days, limit),
      adminService.getUsageExplorer({ days, limit: 25, page: 1 }),
      adminService.getUserStats(),
    ]);

    res.json({
      period: days,
      summary: {
        totalTokens: usageExplorer.totals.totalTokens,
        promptTokens: usageExplorer.totals.promptTokens,
        completionTokens: usageExplorer.totals.completionTokens,
        totalMessages: usageExplorer.totals.totalMessages,
        activeUsers: userStats.activeToday,
        totalUsers: userStats.total,
      },
      usageByPlan,
      topUsers,
      daily: usageExplorer.daily,
      breakdownByFamily: usageExplorer.breakdownByFamily,
      breakdownByFeature: usageExplorer.breakdownByFeature,
      breakdownByProvider: usageExplorer.breakdownByProvider,
    });
  } catch (error) {
    console.error("Admin analytics error:", error);
    res.status(500).json({ message: "Failed to get analytics" });
  }
});

/**
 * GET /api/admin/stats
 */
router.get("/stats", async (req: Request, res: Response) => {
  try {
    const stats = await adminService.getUserStats();
    res.json(stats);
  } catch (error) {
    console.error("Admin stats error:", error);
    res.status(500).json({ message: "Failed to get stats" });
  }
});

/**
 * GET /api/admin/usage
 */
router.get("/usage", async (req: Request, res: Response) => {
  try {
    const days = parseInt(req.query.days as string, 10) || 7;
    const usage = await adminService.getTokenUsageStats(days);
    res.json(usage);
  } catch (error) {
    console.error("Admin usage error:", error);
    res.status(500).json({ message: "Failed to get usage stats" });
  }
});

router.get("/usage/explorer", async (req: Request, res: Response) => {
  try {
    const parsed = parseSchema(usageQuerySchema, req.query, res);
    if (!parsed) {
      return;
    }

    const usage = await adminService.getUsageExplorer({
      days: parsed.days ? parseInt(parsed.days, 10) : undefined,
      startDate: parsed.startDate,
      endDate: parsed.endDate,
      family: parsed.family,
      feature: parsed.feature,
      provider: parsed.provider,
      model: parsed.model,
      userId: parsed.userId,
      email: parsed.email?.toLowerCase(),
      search: parsed.search,
      page: parsed.page ? parseInt(parsed.page, 10) : undefined,
      limit: parsed.limit ? parseInt(parsed.limit, 10) : undefined,
    });
    res.json(usage);
  } catch (error) {
    console.error("Admin usage explorer error:", error);
    res.status(500).json({ message: "Failed to get usage explorer data" });
  }
});

router.get("/usage/user-detail", async (req: Request, res: Response) => {
  try {
    const parsed = parseSchema(usageQuerySchema, req.query, res);
    if (!parsed) {
      return;
    }

    const days = parsed.days ? parseInt(parsed.days, 10) : 7;
    if (parsed.userId) {
      return res.json(await adminService.getUserTokenUsage(parsed.userId, days));
    }
    if (parsed.email) {
      return res.json(
        await adminService.getUserTokenUsageByEmail(
          parsed.email.toLowerCase(),
          days
        )
      );
    }

    return res.status(400).json({ message: "userId or email is required" });
  } catch (error) {
    console.error("Admin usage user detail error:", error);
    res.status(500).json({ message: "Failed to get user usage detail" });
  }
});

/**
 * GET /api/admin/users/:userId/usage
 */
router.get("/users/:userId/usage", async (req: Request, res: Response) => {
  try {
    const params = parseSchema(userIdParamSchema, req.params, res);
    if (!params) {
      return;
    }
    const days = parseInt(req.query.days as string, 10) || 7;
    const usage = await adminService.getUserTokenUsage(
      params.userId,
      days
    );
    res.json(usage);
  } catch (error) {
    console.error("Admin user usage error:", error);
    res.status(500).json({ message: "Failed to get user usage" });
  }
});

/**
 * GET /api/admin/plans
 */
router.get("/plans", async (req: Request, res: Response) => {
  try {
    const plans = await planService.getAllPlans();
    res.json(plans);
  } catch (error) {
    console.error("Admin get plans error:", error);
    res.status(500).json({ message: "Failed to get plans" });
  }
});

/**
 * PATCH /api/admin/plans/:planName
 */
router.patch("/plans/:planName", async (req: Request, res: Response) => {
  try {
    const { planName } = req.params;
    if (!["free", "pro", "max"].includes(planName)) {
      return res.status(400).json({ message: "Invalid plan name" });
    }

    const updated = await planService.updatePlan(
      planName as UserPlan,
      req.body,
      req.user!.id
    );

    if (!updated) {
      return res.status(404).json({ message: "Plan not found" });
    }

    // Clear rate limit cache so new limits take effect immediately
    rateLimitService.clearCache();

    res.json({ message: "Plan updated", plan: updated });
  } catch (error) {
    console.error("Admin update plan error:", error);
    res.status(500).json({ message: "Failed to update plan" });
  }
});

/**
 * GET /api/admin/settings
 */
router.get("/settings", async (req: Request, res: Response) => {
  try {
    const settings = await adminService.getAppSettings();
    res.json(settings);
  } catch (error) {
    console.error("Admin get settings error:", error);
    res.status(500).json({ message: "Failed to get settings" });
  }
});

/**
 * PATCH /api/admin/settings
 */
router.patch("/settings", async (req: Request, res: Response) => {
  try {
    const parsed = parseSchema<z.infer<typeof settingsUpdateSchema>>(
      settingsUpdateSchema,
      req.body,
      res
    );
    if (!parsed) return;

    const settings = await adminService.updateAppSettings(
      parsed as AppSettingsUpdateInput,
      req.user!.id
    );
    res.json({ message: "Settings updated", settings });
  } catch (error) {
    console.error("Admin update settings error:", error);
    res.status(500).json({ message: "Failed to update settings" });
  }
});

/**
 * POST /api/admin/notifications/test-mobile
 * Send a static Expo push separately from AI-generated scheduled flows.
 */
router.post("/notifications/test-mobile", async (req: Request, res: Response) => {
  try {
    const parsed = parseSchema(testMobileNotificationSchema, req.body, res);
    if (!parsed) return;

    const user = await User.findOne({
      email: parsed.email.toLowerCase(),
    })
      .select("_id username email")
      .lean();

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const userId = String(user._id);
    const targets = await notificationService.getMobilePushTargetSummary(userId);
    const sent = await notificationService.sendToMobileDevice(userId, {
      title: parsed.title,
      body: parsed.body,
      data: {
        route: "/(tabs)/chat",
        source: "admin-mobile-test",
      },
    });

    res.json({
      message:
        sent > 0
          ? "Test mobile notification sent"
          : "No Expo mobile notification was sent",
      recipient: {
        userId,
        username: user.username,
        email: user.email,
      },
      ...targets,
      sent,
    });
  } catch (error) {
    console.error("Admin test mobile notification error:", error);
    res.status(500).json({ message: "Failed to send test mobile notification" });
  }
});

// ── Subscriptions ───────────────────────────────────────────

/**
 * GET /api/admin/announcement-analytics
 */
router.get("/announcement-analytics", async (_req: Request, res: Response) => {
  try {
    const analytics = await adminService.getAnnouncementAnalytics();
    res.json(analytics);
  } catch (error) {
    console.error("Admin announcement analytics error:", error);
    res.status(500).json({ message: "Failed to get announcement analytics" });
  }
});

const listSubscriptionsQuerySchema = z.object({
  status: z.string().trim().optional(),
  plan: z.string().trim().optional(),
  provider: z.string().trim().optional(),
  currency: z.string().trim().optional(),
  search: z.string().trim().max(64).optional(),
  page: z.string().optional().default("1"),
  limit: z.string().optional().default("20"),
});

/**
 * GET /api/admin/subscriptions
 * List subscription records with filters + pagination
 */
router.get("/subscriptions", async (req: Request, res: Response) => {
  try {
    const parsed = parseSchema(listSubscriptionsQuerySchema, req.query, res);
    if (!parsed) return;

    const result = await adminService.listSubscriptions(
      {
        status: parsed.status,
        plan: parsed.plan,
        provider: parsed.provider,
        currency: parsed.currency,
        search: parsed.search?.trim(),
      },
      {
        page: parseInt(parsed.page, 10),
        limit: Math.min(parseInt(parsed.limit, 10), 100),
      }
    );
    res.json(result);
  } catch (error) {
    console.error("Admin list subscriptions error:", error);
    res.status(500).json({ message: "Failed to list subscriptions" });
  }
});

/**
 * GET /api/admin/subscriptions/stats
 */
router.get("/subscriptions/stats", async (req: Request, res: Response) => {
  try {
    const stats = await adminService.getSubscriptionStats();
    res.json(stats);
  } catch (error) {
    console.error("Admin subscription stats error:", error);
    res.status(500).json({ message: "Failed to get subscription stats" });
  }
});

const subscriptionIdParamSchema = z.object({
  id: objectIdSchema,
});

/**
 * POST /api/admin/subscriptions/:id/cancel
 * Admin-triggered cancellation. Cancels at cycle end (same as user-facing
 * cancel) and tags metadata.lastCancelSource with the admin id.
 */
router.post(
  "/subscriptions/:id/cancel",
  async (req: Request, res: Response) => {
    try {
      const params = parseSchema(subscriptionIdParamSchema, req.params, res);
      if (!params) return;
      const summary = await webSubscriptionService.adminCancelSubscription({
        recordId: params.id,
        adminId: req.user!.id,
      });
      res.json({ message: "Subscription cancellation scheduled", subscription: summary });
    } catch (error: any) {
      console.error("Admin cancel subscription error:", error);
      res
        .status(400)
        .json({ message: error?.message || "Failed to cancel subscription" });
    }
  }
);

/**
 * POST /api/admin/subscriptions/:id/sync
 * Pulls current state from Razorpay and reconciles the local record.
 */
router.post("/subscriptions/:id/sync", async (req: Request, res: Response) => {
  try {
    const params = parseSchema(subscriptionIdParamSchema, req.params, res);
    if (!params) return;
    const summary = await webSubscriptionService.adminSyncSubscription(
      params.id
    );
    res.json({ message: "Subscription synced", subscription: summary });
  } catch (error: any) {
    console.error("Admin sync subscription error:", error);
    res
      .status(400)
      .json({ message: error?.message || "Failed to sync subscription" });
  }
});

// ── Stale accounts ─────────────────────────────────────────────────────────

const staleUsersQuerySchema = z.object({
  inactiveDays: z.string().optional().default("30"),
  maxMessages: z.string().optional().default("5"),
  /** Comma-separated status values, e.g. "approved,pending" */
  statuses: z.string().optional(),
  plan: z.string().trim().optional(),
  page: z.string().optional().default("1"),
  limit: z.string().optional().default("50"),
});

const bulkStaleActionSchema = z.object({
  inactiveDays: z.number().min(1).max(3650),
  maxMessages: z.number().min(0).max(100_000),
  statuses: z.array(z.string()).optional(),
  plan: z.string().optional(),
});

function parseStaleFilters(body: z.infer<typeof bulkStaleActionSchema>): StaleUserFilters {
  return {
    inactiveDays: body.inactiveDays,
    maxMessages: body.maxMessages,
    statuses: body.statuses,
    plan: body.plan,
  };
}

/**
 * GET /api/admin/stale-users
 * Preview stale accounts matching configurable criteria.
 */
router.get("/stale-users", async (req: Request, res: Response) => {
  try {
    const parsed = parseSchema(staleUsersQuerySchema, req.query, res);
    if (!parsed) return;

    const filters: StaleUserFilters = {
      inactiveDays: parseInt(parsed.inactiveDays, 10) || 30,
      maxMessages: parseInt(parsed.maxMessages, 10) || 5,
      statuses: parsed.statuses
        ? parsed.statuses.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined,
      plan: parsed.plan || undefined,
    };

    const pagination = {
      page: Math.max(1, parseInt(parsed.page, 10)),
      limit: Math.min(200, Math.max(1, parseInt(parsed.limit, 10))),
    };

    const result = await adminService.findStaleUsers(filters, pagination);
    res.json(result);
  } catch (error) {
    console.error("Admin stale users error:", error);
    res.status(500).json({ message: "Failed to find stale users" });
  }
});

/**
 * POST /api/admin/stale-users/suspend
 * Bulk-suspend all accounts matching the stale criteria.
 */
router.post("/stale-users/suspend", async (req: Request, res: Response) => {
  try {
    const body = parseSchema(bulkStaleActionSchema, req.body, res);
    if (!body) return;

    const filters = parseStaleFilters(body);
    const result = await adminService.bulkSuspendStaleUsers(
      filters,
      req.user!.id
    );
    res.json({
      message: `${result.suspended} account(s) suspended`,
      ...result,
    });
  } catch (error) {
    console.error("Admin bulk suspend stale error:", error);
    res.status(500).json({ message: "Failed to suspend stale users" });
  }
});

/**
 * POST /api/admin/stale-users/delete
 * Bulk hard-delete all accounts matching the stale criteria (full cascade).
 */
router.post("/stale-users/delete", async (req: Request, res: Response) => {
  try {
    const body = parseSchema(bulkStaleActionSchema, req.body, res);
    if (!body) return;

    const filters = parseStaleFilters(body);
    const result = await adminService.bulkDeleteStaleUsers(
      filters,
      req.user!.id
    );
    res.json({
      message: `${result.deleted} account(s) deleted${result.errors > 0 ? `, ${result.errors} failed` : ""}`,
      ...result,
    });
  } catch (error) {
    console.error("Admin bulk delete stale error:", error);
    res.status(500).json({ message: "Failed to delete stale users" });
  }
});

/**
 * GET /api/admin/waitlist
 * List all waitlist entries (for gauging user interest in paid plans)
 */
router.get("/waitlist", async (req: Request, res: Response) => {
  try {
    const { default: Waitlist } = await import("../models/waitlist.model");
    const entries = await Waitlist.find().sort({ createdAt: -1 }).lean();
    const byPlan = {
      pro: entries.filter((e) => e.plan === "pro").length,
      max: entries.filter((e) => e.plan === "max").length,
    };
    res.json({ total: entries.length, byPlan, entries });
  } catch (error) {
    console.error("Admin waitlist error:", error);
    res.status(500).json({ message: "Failed to fetch waitlist" });
  }
});

// ── Feedback ────────────────────────────────────────────────

const listFeedbackQuerySchema = z.object({
  status: z.string().trim().optional(),
  type: z.string().trim().optional(),
  search: z.string().trim().max(64).optional(),
  page: z.string().optional().default("1"),
  limit: z.string().optional().default("20"),
});

const feedbackIdParamSchema = z.object({
  id: objectIdSchema,
});

const updateFeedbackStatusSchema = z.object({
  status: z.enum(["open", "reviewed", "closed"]),
});

/**
 * GET /api/admin/feedback
 * List user feedback with optional filters and pagination
 */
router.get("/feedback", async (req: Request, res: Response) => {
  try {
    const parsed = parseSchema(listFeedbackQuerySchema, req.query, res);
    if (!parsed) return;

    const result = await adminService.listFeedback(
      {
        status: parsed.status,
        type: parsed.type,
        search: parsed.search?.trim(),
      },
      {
        page: parseInt(parsed.page, 10),
        limit: Math.min(parseInt(parsed.limit, 10), 100),
      }
    );

    res.json(result);
  } catch (error) {
    console.error("Admin list feedback error:", error);
    res.status(500).json({ message: "Failed to list feedback" });
  }
});

/**
 * GET /api/admin/feedback/stats
 * Feedback counts by status and type
 */
router.get("/feedback/stats", async (req: Request, res: Response) => {
  try {
    const stats = await adminService.getFeedbackStats();
    res.json(stats);
  } catch (error) {
    console.error("Admin feedback stats error:", error);
    res.status(500).json({ message: "Failed to fetch feedback stats" });
  }
});

/**
 * PATCH /api/admin/feedback/:id/status
 * Update a feedback entry's status
 */
router.patch("/feedback/:id/status", async (req: Request, res: Response) => {
  try {
    const params = parseSchema(feedbackIdParamSchema, req.params, res);
    if (!params) return;
    const body = parseSchema(updateFeedbackStatusSchema, req.body, res);
    if (!body) return;

    const feedback = await adminService.updateFeedbackStatus(
      params.id,
      body.status
    );
    if (!feedback) {
      return res.status(404).json({ message: "Feedback not found" });
    }

    res.json({ message: "Feedback status updated", feedback });
  } catch (error) {
    console.error("Admin update feedback status error:", error);
    res.status(500).json({ message: "Failed to update feedback status" });
  }
});

/**
 * GET /api/admin/usage-health
 * Fleet-wide usage-vs-limit health snapshot + rate-limit block stats.
 */
router.get("/usage-health", async (req: Request, res: Response) => {
  try {
    const days = req.query.days ? parseInt(req.query.days as string, 10) : 7;
    const health = await adminService.getUsageHealth(
      Number.isFinite(days) ? Math.min(Math.max(days, 1), 90) : 7
    );
    res.json(health);
  } catch (error) {
    console.error("Admin usage-health error:", error);
    res.status(500).json({ message: "Failed to fetch usage health" });
  }
});

/**
 * GET /api/admin/onboarding
 * Coarse onboarding funnel (completed / skipped / dropped / not-started).
 */
router.get("/onboarding", async (_req: Request, res: Response) => {
  try {
    const funnel = await adminService.getOnboardingFunnel();
    res.json(funnel);
  } catch (error) {
    console.error("Admin onboarding funnel error:", error);
    res.status(500).json({ message: "Failed to fetch onboarding funnel" });
  }
});

/**
 * GET /api/admin/failures
 * List persisted breaking failures with filters + pagination.
 */
const failuresQuerySchema = z.object({
  failureType: z.string().trim().optional(),
  severity: z.enum(["low", "medium", "high"]).optional(),
  resolved: z.enum(["true", "false"]).optional(),
  userId: z.string().trim().optional(),
  page: z.string().optional().default("1"),
  limit: z.string().optional().default("50"),
});

router.get("/failures", async (req: Request, res: Response) => {
  try {
    const q = parseSchema(failuresQuerySchema, req.query, res);
    if (!q) return;
    const page = Math.max(parseInt(q.page, 10) || 1, 1);
    const limit = Math.min(parseInt(q.limit, 10) || 50, 200);

    const { failures, total } = await failureLogService.getFailures({
      failureType: q.failureType,
      severity: q.severity,
      resolved:
        q.resolved === undefined ? undefined : q.resolved === "true",
      userId: q.userId,
      limit,
      skip: (page - 1) * limit,
    });

    res.json({
      failures,
      total,
      page,
      pages: Math.ceil(total / limit) || 1,
    });
  } catch (error) {
    console.error("Admin list failures error:", error);
    res.status(500).json({ message: "Failed to list failures" });
  }
});

/**
 * GET /api/admin/failures/summary
 * Failure metrics: counts by type/severity, unresolved, last-24h, trend.
 */
router.get("/failures/summary", async (req: Request, res: Response) => {
  try {
    const days = req.query.days ? parseInt(req.query.days as string, 10) : 7;
    const summary = await failureLogService.getSummary(
      Number.isFinite(days) ? Math.min(Math.max(days, 1), 90) : 7
    );
    res.json(summary);
  } catch (error) {
    console.error("Admin failures summary error:", error);
    res.status(500).json({ message: "Failed to fetch failures summary" });
  }
});

/**
 * PATCH /api/admin/failures/:id/resolve
 * Mark a failure as resolved (optionally with admin notes).
 */
router.patch("/failures/:id/resolve", async (req: Request, res: Response) => {
  try {
    const notes =
      typeof req.body?.notes === "string" ? req.body.notes : undefined;
    const updated = await failureLogService.markResolved(
      req.params.id,
      req.user!.id,
      notes
    );
    if (!updated) {
      return res.status(404).json({ message: "Failure not found" });
    }
    res.json({ message: "Failure resolved", failure: updated });
  } catch (error) {
    console.error("Admin resolve failure error:", error);
    res.status(500).json({ message: "Failed to resolve failure" });
  }
});

/**
 * GET /api/admin/winback/analytics?days=30
 * Win-back outreach metrics: totals, CTR by channel, attempt-number breakdown,
 * tier comparison, recent attempts.
 */
router.get("/winback/analytics", async (req: Request, res: Response) => {
  try {
    const daysParam = Number(req.query.days ?? 30);
    const days =
      Number.isFinite(daysParam) && daysParam >= 1 ? daysParam : 30;
    const analytics = await adminService.getWinbackAnalytics(days);
    res.json(analytics);
  } catch (error) {
    console.error("Admin winback analytics error:", error);
    res.status(500).json({ message: "Failed to load win-back analytics" });
  }
});

export default router;
