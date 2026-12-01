import { Request, Response, Router } from "express";

import { userStateService } from "../../services/user-state.service";
import { telegramBotManager } from "../../services/telegram/telegram-bot-manager";
import { loggerFactory } from "../../utils/logger.service";

const logger = loggerFactory.getLogger("TelegramIntegrationController");
const router = Router();

/**
 * Test a Telegram bot token
 *
 * POST /api/telegram/integration/test
 * Body: { token: string }
 */
router.post("/test", async (req: Request, res: Response) => {
  try {
    const { token } = req.body;

    if (!token) {
      return res.status(400).json({
        success: false,
        message: "Bot token is required",
      });
    }

    // Validate token by calling Telegram getMe API
    const response = await fetch(
      `https://api.telegram.org/bot${token}/getMe`
    );
    const data = await response.json();

    if (!data.ok) {
      return res.status(400).json({
        success: false,
        message: "Invalid bot token. Please check your token from @BotFather.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Bot token is valid",
      botUsername: data.result.username,
      botName: data.result.first_name,
    });
  } catch (error) {
    logger.error("Error testing Telegram bot token:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to validate bot token",
      error: (error as Error).message,
    });
  }
});

/**
 * Save/update Telegram integration settings
 *
 * PUT /api/telegram/integration/settings
 * Body: { token: string, enabled: boolean }
 */
router.put("/settings", async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const { token, enabled } = req.body;

    if (!token) {
      return res.status(400).json({
        success: false,
        message: "Bot token is required",
      });
    }

    // Validate token first
    const validateResponse = await fetch(
      `https://api.telegram.org/bot${token}/getMe`
    );
    const validateData = await validateResponse.json();

    if (!validateData.ok) {
      return res.status(400).json({
        success: false,
        message: "Invalid bot token. Please check your token from @BotFather.",
      });
    }

    const botUsername = validateData.result.username;

    // Save credentials to DB
    await userStateService.saveTelegramCredentials(userId, {
      token,
      enabled: enabled !== false,
      botUsername,
    });

    // Start or stop bot based on enabled state
    if (enabled !== false) {
      const result = await telegramBotManager.startBot(userId, token);
      if (!result.success) {
        return res.status(500).json({
          success: false,
          message: `Token saved but bot failed to start: ${result.error}`,
          configured: true,
          botUsername,
        });
      }
    } else {
      await telegramBotManager.stopBot(userId);
    }

    return res.status(200).json({
      success: true,
      message: enabled !== false
        ? `Telegram bot @${botUsername} configured and started`
        : `Telegram bot @${botUsername} configured but disabled`,
      botUsername,
      enabled: enabled !== false,
    });
  } catch (error) {
    logger.error("Error saving Telegram integration settings:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to save Telegram integration settings",
      error: (error as Error).message,
    });
  }
});

/**
 * Get Telegram integration status
 *
 * GET /api/telegram/integration/settings
 */
router.get("/settings", async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const creds = await userStateService.getTelegramCredentials(userId);

    if (!creds || !creds.token) {
      return res.status(200).json({
        success: true,
        configured: false,
      });
    }

    // Get live bot status
    const botInfo = telegramBotManager.getBotInfo(userId);

    return res.status(200).json({
      success: true,
      configured: true,
      enabled: creds.enabled,
      botUsername: creds.botUsername,
      isRunning: botInfo?.isRunning ?? false,
      hasChatId: !!creds.chatId,
      hasToken: true,
    });
  } catch (error) {
    logger.error("Error getting Telegram integration settings:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to get Telegram integration settings",
      error: (error as Error).message,
    });
  }
});

/**
 * Delete Telegram integration
 *
 * DELETE /api/telegram/integration/settings
 */
router.delete(
  "/settings",
  async (req: Request, res: Response) => {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return res
          .status(401)
          .json({ success: false, message: "Unauthorized" });
      }

      // Stop the bot
      await telegramBotManager.stopBot(userId);

      // Clear credentials from DB
      await userStateService.saveTelegramCredentials(userId, {
        token: "",
        enabled: false,
      });

      return res.status(200).json({
        success: true,
        message: "Telegram integration removed",
      });
    } catch (error) {
      logger.error("Error deleting Telegram integration:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to delete Telegram integration",
        error: (error as Error).message,
      });
    }
  }
);

export default router;
