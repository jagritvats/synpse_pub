import { Router, Request, Response } from "express";
import { z } from "zod";
import { authMiddleware, requireApproved } from "../middlewares/auth.middleware";
import { adminService } from "../services/admin.service";
import { parseSchema } from "../utils/validation";

const router = Router();
const announcementParamSchema = z.object({
  announcementId: z.string().trim().min(1).max(100),
});

router.use(authMiddleware, requireApproved);

router.get("/", async (req: Request, res: Response) => {
  try {
    const config = await adminService.getClientAppConfig(req.user!.id);
    res.json(config);
  } catch (error) {
    console.error("Get app config error:", error);
    res.status(500).json({ message: "Failed to get app config" });
  }
});

router.post(
  "/announcements/:announcementId/view",
  async (req: Request, res: Response) => {
    try {
      const params = parseSchema(announcementParamSchema, req.params, res);
      if (!params) return;

      await adminService.recordAnnouncementViewed(
        req.user!.id,
        params.announcementId
      );
      res.status(204).send();
    } catch (error) {
      console.error("Record announcement view error:", error);
      res.status(500).json({ message: "Failed to record announcement view" });
    }
  }
);

router.post(
  "/announcements/:announcementId/dismiss",
  async (req: Request, res: Response) => {
    try {
      const params = parseSchema(announcementParamSchema, req.params, res);
      if (!params) return;

      await adminService.dismissAnnouncement(req.user!.id, params.announcementId);
      res.status(204).send();
    } catch (error) {
      console.error("Dismiss announcement error:", error);
      res.status(500).json({ message: "Failed to dismiss announcement" });
    }
  }
);

export default router;
