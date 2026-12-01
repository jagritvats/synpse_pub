import { memoryService } from "../memory.service";
import { sessionService } from "../session.service";
import { telegramBotManager } from "./telegram-bot-manager";
import { enhancedChatService } from "../enhanced-chat.service";
import { loggerFactory } from "../../utils/logger.service";
import { serendipityService } from "../serendipity.service";
import { notificationService } from "../notification.service";
import { userStateService } from "../user-state.service";
import { companionStateService } from "../companion-state.service";
import { planService } from "../plan.service";
import { ProceduralPattern } from "../../models/procedural-pattern.model";
import { getLocalHour, getTimeOfDay } from "../../utils/time-context";
import {
  PROACTIVE_OUTREACH_PROMPT,
  PROACTIVE_OUTREACH_SYSTEM_PROMPT,
} from "../../constants/prompts";

const logger = loggerFactory.getLogger("TelegramSchedulerService");

// Interface for storing last message tracking
interface UserMessageTracking {
  lastMessageTimestamp: Date;
  lastScheduledMessageTimestamp: Date | null;
}

class TelegramSchedulerService {
  private userMessagingStatus: Map<string, UserMessageTracking> = new Map();
  private MIN_MESSAGE_INTERVAL_MS = 2 * 60 * 60 * 1000; // 2 hours minimum between scheduled messages
  private isRunning = false;
  private scheduledJobInterval: NodeJS.Timeout | null = null;

  /**
   * Start the scheduler service
   */
  public start(): void {
    if (this.isRunning) {
      logger.info("Telegram scheduler is already running");
      return;
    }

    logger.info("Starting Telegram scheduler service");
    this.isRunning = true;

    // Run the scheduled task every 30 minutes
    this.scheduledJobInterval = setInterval(
      () => {
        this.checkAndSendScheduledMessages();
      },
      30 * 60 * 1000
    );

    // Run it once immediately
    this.checkAndSendScheduledMessages();
  }

  /**
   * Stop the scheduler service
   */
  public stop(): void {
    if (!this.isRunning) {
      logger.info("Telegram scheduler is not running");
      return;
    }

    logger.info("Stopping Telegram scheduler service");
    this.isRunning = false;

    if (this.scheduledJobInterval) {
      clearInterval(this.scheduledJobInterval);
      this.scheduledJobInterval = null;
    }
  }

  /**
   * Update user's message tracking
   */
  public trackUserMessage(userId: string): void {
    const userTracking = this.userMessagingStatus.get(userId) || {
      lastMessageTimestamp: new Date(),
      lastScheduledMessageTimestamp: null,
    };

    userTracking.lastMessageTimestamp = new Date();
    this.userMessagingStatus.set(userId, userTracking);
    logger.debug(`Updated message tracking for user ${userId}`);
  }

  /**
   * Check all users with active Telegram integrations and send messages if appropriate
   */
  public async checkAndSendScheduledMessages(): Promise<void> {
    try {
      logger.info("Running scheduled message check for Telegram users");

      // Get all users with active Telegram integrations
      const integrations =
        await userStateService.getAllActiveTelegramIntegrations();

      // Filter to only users who have completed /start (have chatId)
      const usersWithChatId = integrations.filter((i) => !!i.chatId);

      // Each proactive message is a paid LLM call — only plans with both
      // Telegram and AI threads get them.
      const entitled = await planService.filterUsersWithFeature(
        usersWithChatId.map((i) => String(i.userId)),
        ["telegram", "chat"]
      );
      const eligible = usersWithChatId.filter((i) => entitled.has(String(i.userId)));
      logger.info(
        `Found ${usersWithChatId.length} Telegram users with active bots and chatId (${eligible.length} on plans with proactive messaging)`
      );

      for (const integration of eligible) {
        await this.processUserForScheduledMessage(integration.userId);
      }
    } catch (error) {
      logger.error("Error in scheduled message task:", error);
    }
  }

  /**
   * Send a scheduled message to a specific user
   */
  public async sendScheduledMessageToUser(userId: string): Promise<boolean> {
    return this.processUserForScheduledMessage(userId, true);
  }

  /**
   * Process a single user for scheduled messaging
   */
  private async processUserForScheduledMessage(
    userId: string,
    forceSend: boolean = false
  ): Promise<boolean> {
    // Verify the bot is running for this user
    if (!telegramBotManager.isUserBotRunning(userId)) {
      logger.debug(`Skipping user ${userId}: bot not running`);
      return false;
    }

    // Get or initialize user tracking
    let userTracking = this.userMessagingStatus.get(userId);
    if (!userTracking) {
      // Try to get last activity from session
      const globalSessionId = sessionService.getTelegramSessionId(userId);
      const session = await sessionService.getSession(globalSessionId);
      userTracking = {
        lastMessageTimestamp: session?.lastActivity || new Date(),
        lastScheduledMessageTimestamp: null,
      };
      this.userMessagingStatus.set(userId, userTracking);
    }

    // Check if enough time has passed since the last message
    const now = new Date();
    const userTimezone = await userStateService.getUserTimezone(userId);
    const timeSinceLastMessage =
      now.getTime() - userTracking.lastMessageTimestamp.getTime();
    const timeSinceLastScheduledMessage =
      userTracking.lastScheduledMessageTimestamp
        ? now.getTime() - userTracking.lastScheduledMessageTimestamp.getTime()
        : Infinity;

    if (
      !forceSend &&
      (timeSinceLastMessage < this.MIN_MESSAGE_INTERVAL_MS ||
        timeSinceLastScheduledMessage < this.MIN_MESSAGE_INTERVAL_MS)
    ) {
      logger.debug(`Not sending scheduled message to ${userId}: Too soon`);
      return false;
    }

    // Generate a message using the AI service
    const sessionId = sessionService.getTelegramSessionId(userId);

    // Check for proactive impulses first — companion-driven outreach
    let systemPrompt: string;
    let usedImpulse: any = null;

    try {
      const companionState = await companionStateService.getOrCreateCompanionState(userId);
      const impulses = (companionState.metadata?.proactiveImpulses || [])
        .filter((i: any) => !i.actedOn)
        .sort((a: any, b: any) => (b.urgency || 0) - (a.urgency || 0));

      // Check temporal preference — skip if bad time (unless urgent)
      const temporalPat = await ProceduralPattern.findOne({
        userId,
        patternType: "temporal_preference",
        isActive: true,
        strength: { $gte: 0.3 },
      }).lean();
      const currentPeriod = getTimeOfDay(getLocalHour(now, userTimezone));
      const peakPeriod = temporalPat?.rawData?.peakEngagementPeriod;
      const isBadTime = peakPeriod && currentPeriod !== peakPeriod;
      const topImpulse = impulses[0];

      if (topImpulse && (!isBadTime || topImpulse.urgency >= 4)) {
        // Impulse-driven outreach — companion has something specific on their mind
        usedImpulse = topImpulse;
        systemPrompt = PROACTIVE_OUTREACH_PROMPT
          .replace("{impulse}", JSON.stringify(topImpulse))
          .replace("{temporal_pattern}", temporalPat?.observation || "no pattern yet")
          .replace("{context}", `Time since last message: ${Math.floor(timeSinceLastMessage / (60 * 60 * 1000))} hours`);
      } else {
        // Fallback to existing serendipity-based approach
        const memories = await memoryService.getUserMemories(userId);
        const suggestions = await serendipityService.getSuggestions(userId, {
          onlyUnseen: true,
          limit: 3,
        });

        systemPrompt = `
You are about to send a scheduled message to a user who hasn't been active for a while.
This message should be engaging, personalized, and relevant to the user's interests and memories.
It should encourage them to respond and continue the conversation.

Current time: ${now.toLocaleString("en-US", { timeZone: userTimezone })}
Time since last user message: ${Math.floor(timeSinceLastMessage / (60 * 60 * 1000))} hours

Here are some of the user's recent memories:
${memories.slice(0, 5).map((m: any) => `- ${m.text}`).join("\n")}

Consider these topics that might interest the user:
${suggestions.map((s: any) => `- ${s.content}`).join("\n")}

Write a brief, friendly message to re-engage the user. Make it feel spontaneous rather than scheduled.
Keep it under 100 words. Be conversational and ask an open-ended question.
`;
      }
    } catch (impulseError) {
      logger.debug(`Impulse check failed, using fallback: ${impulseError}`);
      const memories = await memoryService.getUserMemories(userId);
      systemPrompt = `You are reaching out to your companion. Current time: ${now.toLocaleString("en-US", { timeZone: userTimezone })}. Recent memories: ${memories.slice(0, 3).map((m: any) => m.text).join("; ")}. Write a brief, friendly message under 80 words.`;
    }

    try {
      // Generate proactive message — only saves assistant message, no user message
      const aiResponse = await enhancedChatService.generateProactiveMessage(
        userId,
        sessionId,
        systemPrompt
      );

      // Send the message to the user via their personal bot
      const success = await telegramBotManager.sendMessageToUser(
        userId,
        aiResponse.content
      );

      if (success) {
        // Update tracking
        userTracking.lastScheduledMessageTimestamp = now;
        this.userMessagingStatus.set(userId, userTracking);

        // Remove used impulse if applicable
        if (usedImpulse) {
          try {
            const state = await companionStateService.getOrCreateCompanionState(userId);
            const remaining = (state.metadata?.proactiveImpulses || [])
              .filter((i: any) => i.content !== usedImpulse.content);
            await companionStateService.updateMetadata(userId, {
              proactiveImpulses: remaining,
            });
          } catch {
            // Non-critical
          }
        }

        // Also send web push notification for the proactive message
        try {
          await notificationService.sendToUser(userId, {
            title: "Synapy",
            body:
              aiResponse.content.substring(0, 120) +
              (aiResponse.content.length > 120 ? "..." : ""),
            icon: "/icons/icon-192x192.png",
            url: "/chat",
            tag: "proactive-message",
          });
        } catch (pushErr) {
          logger.debug(`Web push failed for user ${userId}: ${pushErr}`);
        }

        logger.info(
          `Successfully sent scheduled message to user ${userId}`
        );
        return true;
      } else {
        logger.warn(
          `Failed to send scheduled message to user ${userId}`
        );
        return false;
      }
    } catch (error) {
      logger.error(
        `Error generating or sending scheduled message to ${userId}:`,
        error
      );
      return false;
    }
  }
}

// Create singleton instance
export const telegramSchedulerService = new TelegramSchedulerService();
