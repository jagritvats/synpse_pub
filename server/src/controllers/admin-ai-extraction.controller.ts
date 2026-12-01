import { Router, Request, Response } from "express";
import { z } from "zod";
import { authMiddleware, requireAdmin } from "../middlewares/auth.middleware";
import { dryRunService, RunPreviewInput } from "../services/dry-run.service";
import { parseSchema } from "../utils/validation";

const router = Router();

// Admin-only across the board.
router.use(authMiddleware, requireAdmin);

const sourceSchema = z.object({
  kind: z.enum(["session", "window", "custom_message", "user_wide"]),
  sessionId: z.string().optional(),
  messageId: z.string().optional(),
  customMessage: z.string().max(8000).optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
  capturedMessageIds: z.array(z.string()).optional(),
  options: z.record(z.any()).optional(),
});

const previewSchema = z.object({
  targetUserId: z.string().min(1),
  operation: z.enum([
    "people",
    "knowledge_graph",
    "digest_day",
    "digest_week",
    "digest_month",
    "digest_year",
    "drill_down",
    "consolidation",
    "introspection",
  ]),
  source: sourceSchema,
});

const applySchema = z.object({
  mode: z.enum(["live", "sandbox"]),
});

/**
 * POST /api/admin/ai-extraction/preview
 * Run a dry-run preview of any pipeline operation. Returns the stored audit.
 */
router.post("/preview", async (req: Request, res: Response) => {
  try {
    const body = parseSchema(previewSchema, req.body, res);
    if (!body) return;
    const audit = await dryRunService.runPreview(
      req.user!.id,
      body as RunPreviewInput
    );
    res.json({ audit });
  } catch (error: any) {
    console.error("Dry-run preview error:", error);
    res
      .status(400)
      .json({ error: error?.message || "Failed to run preview" });
  }
});

/**
 * POST /api/admin/ai-extraction/:auditId/apply
 * Apply a stored preview. body { mode: "live" | "sandbox" }.
 */
router.post("/:auditId/apply", async (req: Request, res: Response) => {
  try {
    const body = parseSchema(applySchema, req.body, res);
    if (!body) return;
    const audit = await dryRunService.apply(
      req.user!.id,
      req.params.auditId,
      body.mode
    );
    res.json({ audit });
  } catch (error: any) {
    console.error("Dry-run apply error:", error);
    res
      .status(400)
      .json({ error: error?.message || "Failed to apply preview" });
  }
});

/**
 * POST /api/admin/ai-extraction/:auditId/discard
 */
router.post("/:auditId/discard", async (req: Request, res: Response) => {
  try {
    const audit = await dryRunService.discard(
      req.user!.id,
      req.params.auditId
    );
    res.json({ audit });
  } catch (error: any) {
    console.error("Dry-run discard error:", error);
    res
      .status(400)
      .json({ error: error?.message || "Failed to discard preview" });
  }
});

/**
 * GET /api/admin/ai-extraction/audits — history list with filters.
 */
router.get("/audits", async (req: Request, res: Response) => {
  try {
    const filters = {
      adminId: req.query.adminId as string | undefined,
      targetUserId: req.query.targetUserId as string | undefined,
      operation: req.query.operation as any,
      status: req.query.status as any,
    };
    const pagination = {
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    };
    const result = await dryRunService.listAudits(filters, pagination);
    res.json(result);
  } catch (error) {
    console.error("List audits error:", error);
    res.status(500).json({ error: "Failed to list audits" });
  }
});

/**
 * GET /api/admin/ai-extraction/audits/:auditId
 */
router.get("/audits/:auditId", async (req: Request, res: Response) => {
  try {
    const audit = await dryRunService.getAudit(req.params.auditId);
    if (!audit) return res.status(404).json({ error: "Audit not found" });
    res.json({ audit });
  } catch (error) {
    console.error("Get audit error:", error);
    res.status(500).json({ error: "Failed to get audit" });
  }
});

/**
 * GET /api/admin/ai-extraction/users/:userId/sessions?days=30
 */
router.get(
  "/users/:userId/sessions",
  async (req: Request, res: Response) => {
    try {
      const days = req.query.days ? Number(req.query.days) : 30;
      const sessions = await dryRunService.listUserSessions(
        req.params.userId,
        days
      );
      res.json({ sessions });
    } catch (error) {
      console.error("List sessions error:", error);
      res.status(500).json({ error: "Failed to list sessions" });
    }
  }
);

/**
 * GET /api/admin/ai-extraction/users/:userId/messages
 */
router.get(
  "/users/:userId/messages",
  async (req: Request, res: Response) => {
    try {
      const messages = await dryRunService.listUserMessages(
        req.params.userId,
        {
          sessionId: req.query.sessionId as string | undefined,
          since: req.query.since
            ? new Date(req.query.since as string)
            : undefined,
          until: req.query.until
            ? new Date(req.query.until as string)
            : undefined,
          limit: req.query.limit ? Number(req.query.limit) : 50,
        }
      );
      res.json({ messages });
    } catch (error) {
      console.error("List messages error:", error);
      res.status(500).json({ error: "Failed to list messages" });
    }
  }
);

export default router;
