import express, { Request, Response } from "express";
import { artifactService } from "../../services/artifact.service";
import {
  authMiddleware,
  requireAdmin,
} from "../../middlewares/auth.middleware";
import { loggerFactory } from "../../utils/logger.service";

const logger = loggerFactory.getLogger("DailyReflectionDevController");
const router = express.Router();

router.use(authMiddleware, requireAdmin);

/**
 * @route POST /api/dev/daily-reflection/generate
 * @desc Force-generate a daily reflection for the authenticated admin user (or :userId).
 * @access Private (admin)
 */
router.post("/generate", async (req: Request, res: Response) => {
  try {
    const userId = (req.body?.userId as string) || req.user?.id;
    if (!userId) {
      return res.status(400).json({ message: "Missing userId" });
    }

    const artifact = await artifactService.generateDailyReflection(userId);
    if (!artifact) {
      return res.json({
        success: true,
        skipped: true,
        reason: "no journal or thinking activity in last 24h",
      });
    }

    return res.json({ success: true, artifact });
  } catch (error: any) {
    logger.error(`Error generating daily reflection: ${error.message}`);
    return res.status(500).json({
      success: false,
      message: error.message || "Error generating daily reflection",
    });
  }
});

export default router;
