import { Request, Response, Router } from "express";
import { telegramBotManager } from "../../services/telegram/telegram-bot-manager";
import { authMiddleware } from "../../middlewares/auth.middleware";

const router = Router();

/**
 * Get status of all Telegram bots (admin overview)
 *
 * GET /api/telegram/status
 */
router.get("/status", authMiddleware, (req: Request, res: Response) => {
  try {
    if (!req.user || req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Admin privileges required",
      });
    }

    const runningBots = telegramBotManager.getAllRunningBots();

    return res.status(200).json({
      success: true,
      data: {
        totalRunning: runningBots.length,
        bots: runningBots,
      },
    });
  } catch (error) {
    console.error("Error checking Telegram bot status:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to check Telegram bot status",
      error: (error as Error).message,
    });
  }
});

export default router;
