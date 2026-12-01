import { Router, Request, Response } from "express";
import { z } from "zod";
import {
  authMiddleware,
  requireAdmin,
} from "../middlewares/auth.middleware";
import { AISessionTrace } from "../models/ai-session-trace.model";
import ThinkingRecord from "../models/thinking-record.model";
import ActionLog from "../models/action-log.model";
import Message from "../models/message.model";
import SessionModel from "../models/session.model";
function safeParse<T>(schema: z.ZodSchema<T>, input: unknown, fallback: T): T {
  const result = schema.safeParse(input);
  return result.success ? result.data : fallback;
}

const router = Router();
router.use(authMiddleware, requireAdmin);

const CROSS_USER = process.env.ADMIN_CROSS_USER_TRACES === "true";

/**
 * Resolve the effective userId scope for an admin request. By default the
 * inspector shows only the admin's own data. A `?userId=` override is honored
 * iff the env flag is on; otherwise it 403s.
 */
function resolveScopeUserId(req: Request, res: Response): string | null {
  const selfId = String((req as any).user?._id || (req as any).user?.id || "");
  const requested = String(req.query.userId || "") || selfId;
  if (requested !== selfId && !CROSS_USER) {
    res
      .status(403)
      .json({ error: "Cross-user trace inspection is disabled in this environment." });
    return null;
  }
  return requested;
}

const daysSchema = z.coerce.number().int().min(1).max(90).default(7);
const workflowSchema = z
  .enum(["chat", "thinking", "auxiliary"])
  .optional();

// GET /sessions — admin's recent sessions with trace data
router.get("/sessions", async (req: Request, res: Response) => {
  const userId = resolveScopeUserId(req, res);
  if (!userId) return;
  const days = safeParse(daysSchema, req.query.days, 7);
  const workflow = safeParse(workflowSchema, req.query.workflow, undefined);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  try {
    const match: any = { userId, startedAt: { $gte: since } };
    if (workflow) match.workflow = workflow;

    const grouped = await AISessionTrace.aggregate([
      { $match: { ...match, sessionId: { $ne: null } } },
      {
        $group: {
          _id: "$sessionId",
          turnIds: { $addToSet: "$turnId" },
          totalTraces: { $sum: 1 },
          totalTokens: { $sum: { $ifNull: ["$tokens.total", 0] } },
          errorCount: {
            $sum: { $cond: [{ $eq: ["$status", "error"] }, 1, 0] },
          },
          lastTraceAt: { $max: "$startedAt" },
        },
      },
      { $sort: { lastTraceAt: -1 } },
      { $limit: 50 },
    ]);

    const sessionIds = grouped.map((g) => g._id).filter(Boolean);
    const sessionDocs = await SessionModel.find({
      _id: { $in: sessionIds.filter((id) => /^[a-f0-9]{24}$/.test(id)) },
    })
      .select("_id metadata createdAt")
      .lean();
    const titleMap = new Map(
      sessionDocs.map((s) => [
        String(s._id),
        (s.metadata?.title as string) || "Untitled",
      ])
    );

    const sessions = grouped.map((g) => ({
      sessionId: g._id,
      sessionTitle: titleMap.get(String(g._id)) || "Untitled",
      turnCount: (g.turnIds || []).filter((t: any) => t).length,
      traceCount: g.totalTraces,
      totalTokens: g.totalTokens,
      errorCount: g.errorCount,
      lastTraceAt: g.lastTraceAt,
    }));

    return res.json({ sessions });
  } catch (err: any) {
    console.error("[AI Sessions] listSessions error:", err);
    return res.status(500).json({ error: err.message });
  }
});

// GET /sessions/:sessionId/turns — chronological turns for one session
router.get("/sessions/:sessionId/turns", async (req: Request, res: Response) => {
  const userId = resolveScopeUserId(req, res);
  if (!userId) return;
  const sessionId = String(req.params.sessionId);

  try {
    const traces = await AISessionTrace.find({
      userId,
      sessionId,
      turnId: { $ne: null },
    })
      .sort({ startedAt: 1 })
      .lean();

    // Group by turnId
    const turnsMap = new Map<string, any[]>();
    for (const t of traces) {
      const key = String(t.turnId);
      if (!turnsMap.has(key)) turnsMap.set(key, []);
      turnsMap.get(key)!.push(t);
    }

    // Look up the user messages once
    const messageIds = Array.from(
      new Set(traces.map((t) => t.messageId).filter(Boolean))
    ) as string[];
    const messageDocs = messageIds.length
      ? await Message.find({ id: { $in: messageIds } })
          .select("id content role timestamp")
          .lean()
      : [];
    const msgMap = new Map(messageDocs.map((m: any) => [m.id, m]));

    const turns = Array.from(turnsMap.entries()).map(([turnId, rows]) => {
      const foreground = rows.find((r) => r.workflow === "chat") || rows[0];
      const tails = rows.filter((r) => r !== foreground);
      const totalTokens = rows.reduce(
        (sum, r) => sum + (r.tokens?.total || 0),
        0
      );
      const hasError = rows.some((r) => r.status === "error");
      const linkedMessage =
        foreground.messageId && msgMap.get(foreground.messageId);
      return {
        turnId,
        startedAt: foreground.startedAt,
        userMessage:
          (linkedMessage && (linkedMessage as any).content) ||
          foreground.userMessage ||
          "",
        foreground: {
          workflow: foreground.workflow,
          feature: foreground.feature,
          model: foreground.model,
          provider: foreground.provider,
          durationMs: foreground.durationMs,
          tokens: foreground.tokens,
          status: foreground.status,
        },
        tailCount: tails.length,
        tailWorkflows: Array.from(new Set(tails.map((r) => r.feature))),
        totalTokens,
        hasError,
      };
    });

    turns.sort((a, b) =>
      new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
    );

    return res.json({ turns });
  } catch (err: any) {
    console.error("[AI Sessions] listTurns error:", err);
    return res.status(500).json({ error: err.message });
  }
});

// GET /turns/:turnId — full bundle
router.get("/turns/:turnId", async (req: Request, res: Response) => {
  const userId = resolveScopeUserId(req, res);
  if (!userId) return;
  const turnId = String(req.params.turnId);

  try {
    const traces = await AISessionTrace.find({ userId, turnId })
      .sort({ startedAt: 1 })
      .lean();

    if (traces.length === 0) {
      return res.status(404).json({ error: "Turn not found" });
    }

    const foreground = traces.find((t) => t.workflow === "chat") || traces[0];
    const tails = traces.filter((t) => t !== foreground);

    const messageId = foreground.messageId;
    const sessionId = foreground.sessionId;

    const [thinkingRecords, actionLogs, userMessageDoc] = await Promise.all([
      ThinkingRecord.find({ userId, sessionId, messageId })
        .sort({ timestamp: -1 })
        .limit(5)
        .lean(),
      messageId
        ? ActionLog.find({ userId, messageId })
            .sort({ executedAt: -1 })
            .limit(20)
            .lean()
        : Promise.resolve([]),
      messageId ? Message.findOne({ id: messageId }).lean() : Promise.resolve(null),
    ]);

    return res.json({
      bundle: {
        turnId,
        sessionId,
        userMessage:
          ((userMessageDoc as any) && (userMessageDoc as any).content) ||
          foreground.userMessage ||
          "",
        messageTimestamp:
          ((userMessageDoc as any) && (userMessageDoc as any).timestamp) ||
          null,
        foreground,
        tails,
        thinkingRecords,
        actionLogs,
      },
    });
  } catch (err: any) {
    console.error("[AI Sessions] getTurn error:", err);
    return res.status(500).json({ error: err.message });
  }
});

// GET /workflows — non-turn traces (background workflows)
router.get("/workflows", async (req: Request, res: Response) => {
  const userId = resolveScopeUserId(req, res);
  if (!userId) return;
  const days = safeParse(daysSchema, req.query.days, 7);
  const workflow = safeParse(workflowSchema, req.query.workflow, undefined);
  const feature = req.query.feature ? String(req.query.feature) : undefined;
  const status = req.query.status ? String(req.query.status) : undefined;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  try {
    const filter: any = {
      userId,
      startedAt: { $gte: since },
      turnId: null,
    };
    if (workflow) filter.workflow = workflow;
    if (feature) filter.feature = feature;
    if (status) filter.status = status;

    const traces = await AISessionTrace.find(filter)
      .sort({ startedAt: -1 })
      .limit(200)
      .lean();
    return res.json({ traces });
  } catch (err: any) {
    console.error("[AI Sessions] listWorkflows error:", err);
    return res.status(500).json({ error: err.message });
  }
});

// GET /analytics — aggregate stats
router.get("/analytics", async (req: Request, res: Response) => {
  const userId = resolveScopeUserId(req, res);
  if (!userId) return;
  const days = safeParse(daysSchema, req.query.days, 7);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  try {
    const agg = await AISessionTrace.aggregate([
      { $match: { userId, startedAt: { $gte: since } } },
      {
        $group: {
          _id: { workflow: "$workflow", feature: "$feature" },
          count: { $sum: 1 },
          totalTokens: { $sum: { $ifNull: ["$tokens.total", 0] } },
          errors: {
            $sum: { $cond: [{ $eq: ["$status", "error"] }, 1, 0] },
          },
          durations: { $push: "$durationMs" },
        },
      },
      { $sort: { count: -1 } },
    ]);

    const byFeature = agg.map((row: any) => {
      const durations = (row.durations || [])
        .filter((d: any) => typeof d === "number")
        .sort((a: number, b: number) => a - b);
      const p50 = durations.length
        ? durations[Math.floor(durations.length * 0.5)]
        : 0;
      const p95 = durations.length
        ? durations[Math.floor(durations.length * 0.95)]
        : 0;
      return {
        workflow: row._id.workflow,
        feature: row._id.feature,
        count: row.count,
        totalTokens: row.totalTokens,
        errors: row.errors,
        errorRate: row.count > 0 ? row.errors / row.count : 0,
        p50DurationMs: p50,
        p95DurationMs: p95,
      };
    });

    const summary = {
      totalCalls: byFeature.reduce((s, r) => s + r.count, 0),
      totalTokens: byFeature.reduce((s, r) => s + r.totalTokens, 0),
      totalErrors: byFeature.reduce((s, r) => s + r.errors, 0),
      errorRate: 0,
    };
    summary.errorRate =
      summary.totalCalls > 0 ? summary.totalErrors / summary.totalCalls : 0;

    return res.json({ summary, byFeature, days });
  } catch (err: any) {
    console.error("[AI Sessions] analytics error:", err);
    return res.status(500).json({ error: err.message });
  }
});

export default router;
