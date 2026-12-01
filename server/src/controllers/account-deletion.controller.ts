import { Router, Request, Response } from "express";
import { z } from "zod";
import {
  authMiddleware,
  requireAdmin,
} from "../middlewares/auth.middleware";
import { accountDeletionService } from "../services/account-deletion.service";
import { objectIdSchema } from "../utils/validation";

const router = Router();

// --- Public endpoints (no auth) ---

/**
 * POST /api/account-deletion/request
 * Public: submit a deletion request by email.
 */
router.post(
  "/request",
  async (req: Request, res: Response): Promise<void> => {
    const schema = z.object({
      email: z.string().trim().email().max(256),
      reason: z.string().trim().max(2000).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "A valid email address is required." });
      return;
    }

    try {
      const result = await accountDeletionService.requestDeletion(
        parsed.data.email,
        parsed.data.reason
      );
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: "Failed to process request." });
    }
  }
);

/**
 * GET /api/account-deletion/verify/:token
 * Public: verify a deletion request via emailed token.
 */
router.get(
  "/verify/:token",
  async (req: Request, res: Response): Promise<void> => {
    const token = req.params.token;
    if (!token || token.length < 16) {
      res.status(400).json({ error: "Invalid verification token." });
      return;
    }

    try {
      const result = await accountDeletionService.verifyRequest(token);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: "Failed to verify request." });
    }
  }
);

// --- Authenticated endpoint (for settings page) ---

/**
 * POST /api/account-deletion/request-authenticated
 * Authenticated: request deletion using JWT identity.
 */
router.post(
  "/request-authenticated",
  authMiddleware,
  async (req: Request, res: Response): Promise<void> => {
    const user = req.user;
    if (!user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const schema = z.object({
      reason: z.string().trim().max(2000).optional(),
    });
    const parsed = schema.safeParse(req.body);

    try {
      const result = await accountDeletionService.requestDeletionAuthenticated(
        user.id,
        user.email,
        parsed.success ? parsed.data.reason : undefined
      );
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: "Failed to process request." });
    }
  }
);

// --- Admin endpoints ---

/**
 * GET /api/account-deletion/
 * Admin: list deletion requests.
 */
router.get(
  "/",
  authMiddleware,
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const querySchema = z.object({
      status: z
        .enum([
          "pending_verification",
          "verified",
          "approved",
          "completed",
          "rejected",
        ])
        .optional(),
      search: z.string().trim().max(64).optional(),
      page: z.string().optional().default("1"),
      limit: z.string().optional().default("20"),
    });

    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid query parameters." });
      return;
    }

    try {
      const result = await accountDeletionService.listRequests(
        {
          status: parsed.data.status,
          search: parsed.data.search,
        },
        {
          page: Math.max(1, parseInt(parsed.data.page, 10)),
          limit: Math.min(100, Math.max(1, parseInt(parsed.data.limit, 10))),
        }
      );
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: "Failed to fetch requests." });
    }
  }
);

/**
 * GET /api/account-deletion/stats
 * Admin: get deletion request stats.
 */
router.get(
  "/stats",
  authMiddleware,
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const stats = await accountDeletionService.getStats();
      res.json(stats);
    } catch (err: any) {
      res.status(500).json({ error: "Failed to fetch stats." });
    }
  }
);

/**
 * POST /api/account-deletion/:id/approve
 * Admin: approve a deletion request.
 */
router.post(
  "/:id/approve",
  authMiddleware,
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const paramSchema = z.object({ id: objectIdSchema });
    const parsed = paramSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request ID." });
      return;
    }

    try {
      const result = await accountDeletionService.approveRequest(
        parsed.data.id,
        req.user!.id
      );
      if (result.success) {
        res.json(result);
      } else {
        res.status(400).json(result);
      }
    } catch (err: any) {
      res.status(500).json({ error: "Failed to approve request." });
    }
  }
);

/**
 * POST /api/account-deletion/:id/reject
 * Admin: reject a deletion request.
 */
router.post(
  "/:id/reject",
  authMiddleware,
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const paramSchema = z.object({ id: objectIdSchema });
    const parsed = paramSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request ID." });
      return;
    }

    try {
      const result = await accountDeletionService.rejectRequest(
        parsed.data.id,
        req.user!.id
      );
      if (result.success) {
        res.json(result);
      } else {
        res.status(400).json(result);
      }
    } catch (err: any) {
      res.status(500).json({ error: "Failed to reject request." });
    }
  }
);

export default router;
