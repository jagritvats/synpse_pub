import { Bot, session } from "grammy";
import { loggerFactory } from "../../utils/logger.service";
import { userStateService } from "../user-state.service";
import {
  BotContext,
  SessionData,
  BotHandlerCallbacks,
  setupCommandHandlers,
  setupMessageHandler,
} from "./telegram-bot-handlers";

const logger = loggerFactory.getLogger("TelegramBotManager");

/**
 * Represents a managed bot instance for a specific user
 */
interface ManagedBot {
  bot: Bot<BotContext>;
  userId: string;
  chatId?: number;
  ownerTelegramId?: number;
  isRunning: boolean;
  botUsername?: string;
}

/**
 * Manages multiple per-user Telegram bot instances.
 * Each web user who configures a bot token gets their own Grammy Bot.
 */
class TelegramBotManager {
  private bots: Map<string, ManagedBot> = new Map();

  /**
   * Start a bot instance for a user
   */
  async startBot(
    userId: string,
    token: string
  ): Promise<{ success: boolean; botUsername?: string; error?: string }> {
    logger.info(`Starting bot for user ${userId}`);

    // Stop existing bot for this user if running
    if (this.bots.has(userId)) {
      await this.stopBot(userId);
    }

    try {
      // Validate token by calling getMe
      const bot = new Bot<BotContext>(token);
      const me = await bot.api.getMe();
      const botUsername = me.username;

      logger.info(
        `Token validated for user ${userId}: bot @${botUsername}`
      );

      // Load existing metadata (chatId, ownerTelegramId) from DB
      const existingCreds =
        await userStateService.getTelegramCredentials(userId);

      const managedBot: ManagedBot = {
        bot,
        userId,
        chatId: existingCreds?.chatId,
        ownerTelegramId: existingCreds?.ownerTelegramId,
        isRunning: false,
        botUsername,
      };

      // Set up session middleware
      bot.use(
        session({
          initial: (): SessionData => ({
            activeConversation: false,
            lastInteractionTime: Date.now(),
          }),
        })
      );

      // Create callbacks for lifecycle events
      const callbacks: BotHandlerCallbacks = {
        onChatIdCaptured: (chatId: number) => {
          managedBot.chatId = chatId;
          // Persist to DB (fire-and-forget)
          userStateService
            .saveTelegramCredentials(userId, { chatId })
            .catch((err) =>
              logger.warn(`Failed to persist chatId for ${userId}: ${err.message}`)
            );
        },
        onOwnerTelegramIdCaptured: (telegramId: number) => {
          managedBot.ownerTelegramId = telegramId;
          // Persist to DB (fire-and-forget)
          userStateService
            .saveTelegramCredentials(userId, { ownerTelegramId: telegramId })
            .catch((err) =>
              logger.warn(
                `Failed to persist ownerTelegramId for ${userId}: ${err.message}`
              )
            );
        },
        getOwnerTelegramId: () => managedBot.ownerTelegramId,
      };

      // Set up handlers
      setupCommandHandlers(bot, userId, callbacks);
      setupMessageHandler(bot, userId, callbacks);

      // Handle errors gracefully
      bot.catch((err) => {
        logger.error(
          `Bot error for user ${userId}: ${err.message}`
        );
        // If auth error, mark integration as errored
        if (
          err.message?.includes("401") ||
          err.message?.includes("Unauthorized")
        ) {
          logger.warn(
            `Bot token revoked for user ${userId}, stopping bot`
          );
          this.stopBot(userId);
          userStateService
            .saveTelegramCredentials(userId, { enabled: false })
            .catch(() => {});
        }
      });

      // Start polling
      bot.start({
        onStart: () => {
          logger.info(`Bot @${botUsername} started for user ${userId}`);
        },
      });

      managedBot.isRunning = true;
      this.bots.set(userId, managedBot);

      // Persist botUsername to DB
      await userStateService.saveTelegramCredentials(userId, { botUsername });

      return { success: true, botUsername };
    } catch (error: any) {
      logger.error(`Failed to start bot for user ${userId}: ${error.message}`);
      return {
        success: false,
        error: error.message || "Failed to start bot",
      };
    }
  }

  /**
   * Stop a user's bot instance
   */
  async stopBot(userId: string): Promise<void> {
    const managed = this.bots.get(userId);
    if (!managed) {
      logger.debug(`No bot found for user ${userId} to stop`);
      return;
    }

    try {
      await managed.bot.stop();
      managed.isRunning = false;
      this.bots.delete(userId);
      logger.info(`Bot stopped for user ${userId}`);
    } catch (error: any) {
      logger.error(`Error stopping bot for user ${userId}: ${error.message}`);
      // Remove from map even on error
      this.bots.delete(userId);
    }
  }

  /**
   * Stop all bot instances (for graceful shutdown)
   */
  async stopAllBots(): Promise<void> {
    logger.info(`Stopping all ${this.bots.size} bot instances`);

    const stopPromises = Array.from(this.bots.keys()).map((userId) =>
      this.stopBot(userId)
    );

    await Promise.allSettled(stopPromises);
    logger.info("All bot instances stopped");
  }

  /**
   * Restore bot instances from database on server startup
   */
  async restoreBotsFromDB(): Promise<void> {
    logger.info("Restoring bot instances from database");

    try {
      const integrations =
        await userStateService.getAllActiveTelegramIntegrations();

      logger.info(
        `Found ${integrations.length} active Telegram integrations to restore`
      );

      let successCount = 0;
      let failCount = 0;

      for (const integration of integrations) {
        const result = await this.startBot(
          integration.userId,
          integration.token
        );
        if (result.success) {
          successCount++;
        } else {
          failCount++;
          logger.warn(
            `Failed to restore bot for user ${integration.userId}: ${result.error}`
          );
        }
      }

      logger.info(
        `Bot restoration complete: ${successCount} started, ${failCount} failed`
      );
    } catch (error) {
      logger.error("Error restoring bots from database:", error);
    }
  }

  /**
   * Send a proactive message to a user via their bot
   */
  async sendMessageToUser(
    userId: string,
    message: string
  ): Promise<boolean> {
    const managed = this.bots.get(userId);
    if (!managed || !managed.isRunning) {
      logger.warn(
        `Cannot send message to ${userId}: bot not running`
      );
      return false;
    }

    if (!managed.chatId) {
      logger.warn(
        `Cannot send message to ${userId}: no chatId captured (user hasn't sent /start yet)`
      );
      return false;
    }

    try {
      await managed.bot.api.sendMessage(managed.chatId, message);
      logger.debug(`Sent proactive message to user ${userId}`);
      return true;
    } catch (error: any) {
      logger.error(
        `Failed to send message to ${userId}: ${error.message}`
      );
      return false;
    }
  }

  /**
   * Check if a user's bot is running
   */
  isUserBotRunning(userId: string): boolean {
    const managed = this.bots.get(userId);
    return managed?.isRunning ?? false;
  }

  /**
   * Get bot info for a user (for status display)
   */
  getBotInfo(
    userId: string
  ): { isRunning: boolean; botUsername?: string; hasChatId: boolean } | null {
    const managed = this.bots.get(userId);
    if (!managed) return null;

    return {
      isRunning: managed.isRunning,
      botUsername: managed.botUsername,
      hasChatId: !!managed.chatId,
    };
  }

  /**
   * Get count of running bots (for admin status)
   */
  getRunningBotCount(): number {
    return Array.from(this.bots.values()).filter((b) => b.isRunning).length;
  }

  /**
   * Get all running bot summaries (for admin overview)
   */
  getAllRunningBots(): Array<{
    userId: string;
    botUsername?: string;
    hasChatId: boolean;
  }> {
    return Array.from(this.bots.values())
      .filter((b) => b.isRunning)
      .map((b) => ({
        userId: b.userId,
        botUsername: b.botUsername,
        hasChatId: !!b.chatId,
      }));
  }
}

export const telegramBotManager = new TelegramBotManager();
