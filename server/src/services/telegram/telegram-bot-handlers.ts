import { Bot, Context, SessionFlavor } from "grammy";
import { memoryService, MemoryType } from "../memory.service";
import { chatSessionManager } from "../chat-session.service";
import { enhancedChatService } from "../enhanced-chat.service";
import { v4 as uuidv4 } from "uuid";
import { loggerFactory } from "../../utils/logger.service";
import { sessionService } from "../session.service";
import {
  ChatMessageModel,
  MessageRole,
  MessageStatus,
} from "../../models/chat.model";
import MessageModel from "../../models/message.model";
import { activityService } from "../activity.service";
import { planService } from "../plan.service";
import { telegramSchedulerService } from "./telegram-scheduler.service";

const logger = loggerFactory.getLogger("TelegramBotHandlers");

/**
 * Session data stored per-chat in Grammy
 */
export interface SessionData {
  userId?: string;
  activeConversation: boolean;
  lastInteractionTime: number;
  sessionId?: string;
}

export type BotContext = Context & SessionFlavor<SessionData>;

/**
 * Callbacks for the bot manager to handle lifecycle events
 */
export interface BotHandlerCallbacks {
  onChatIdCaptured: (chatId: number) => void;
  onOwnerTelegramIdCaptured: (telegramId: number) => void;
  getOwnerTelegramId: () => number | undefined;
}

/**
 * Set up command handlers for a per-user bot instance
 */
export function setupCommandHandlers(
  bot: Bot<BotContext>,
  ownerUserId: string,
  callbacks: BotHandlerCallbacks
): void {
  // /start — greet the owner, capture chatId
  bot.command("start", async (ctx) => {
    try {
      const telegramUserId = ctx.from?.id;
      if (!telegramUserId) {
        await ctx.reply("Unable to identify user.");
        return;
      }

      // Bind the owner on first /start
      const existingOwner = callbacks.getOwnerTelegramId();
      if (existingOwner && existingOwner !== telegramUserId) {
        await ctx.reply("This is a private bot.");
        return;
      }

      // Capture chatId and ownerTelegramId
      callbacks.onChatIdCaptured(ctx.chat.id);
      callbacks.onOwnerTelegramIdCaptured(telegramUserId);

      // Ensure telegram session
      const telegramSessionId = sessionService.getTelegramSessionId(ownerUserId);
      await sessionService.ensureTelegramSession(ownerUserId);
      if (!chatSessionManager.getSession(telegramSessionId)) {
        chatSessionManager.initializeSession(telegramSessionId, ownerUserId);
      }

      ctx.session = {
        userId: ownerUserId,
        activeConversation: true,
        lastInteractionTime: Date.now(),
        sessionId: telegramSessionId,
      };

      logger.info(
        `Owner ${ownerUserId} started conversation on personal bot, session ${telegramSessionId}`
      );

      // Personalized greeting
      const greetingText =
        await enhancedChatService.getPersonalizedGreeting(ownerUserId);

      const greetingMessage = new ChatMessageModel({
        id: uuidv4(),
        sessionId: telegramSessionId,
        role: MessageRole.ASSISTANT,
        content: greetingText,
        status: MessageStatus.COMPLETED,
        timestamp: new Date().toISOString(),
      });
      chatSessionManager.addMessage(telegramSessionId, greetingMessage);
      saveMessageToDB(greetingMessage, ownerUserId);

      await ctx.reply(greetingText);
    } catch (error) {
      logger.error("Error handling /start command:", error);
      await ctx.reply(
        "Sorry, I encountered an error while processing your command."
      );
    }
  });

  // /help
  bot.command("help", async (ctx) => {
    try {
      const helpMessage = `
Available commands:
/start - Start a conversation with me
/help - Show this help message
/newsession - Start a new conversation session
/remember - Store the last message as a memory
/memories - Show your recent memories
      `;
      await ctx.reply(helpMessage);
    } catch (error) {
      logger.error("Error handling /help command:", error);
      await ctx.reply(
        "Sorry, I encountered an error while processing your command."
      );
    }
  });

  // /newsession
  bot.command("newsession", async (ctx) => {
    try {
      if (!ctx.session.userId) {
        await ctx.reply("Please /start a conversation first.");
        return;
      }
      logger.info(`User ${ownerUserId} requested a new session.`);
      ctx.session.sessionId = undefined;
      ctx.session.lastInteractionTime = Date.now();

      await ctx.reply(
        "Okay, any new messages will now be part of your main conversation history (using the global session)."
      );
    } catch (error) {
      logger.error("Error handling /newsession command:", error);
      await ctx.reply(
        "Sorry, I encountered an error while starting a new session context."
      );
    }
  });

  // /remember
  bot.command("remember", async (ctx) => {
    try {
      if (!ctx.session.userId) {
        await ctx.reply("Please /start a conversation first.");
        return;
      }

      const telegramSessionId = sessionService.getTelegramSessionId(ownerUserId);
      const chatSession = chatSessionManager.getSession(telegramSessionId);
      const lastUserMessage = chatSession?.chatHistory
        ?.filter((msg) => msg.role === "user" && msg.status === "completed")
        .pop();

      if (!lastUserMessage || !lastUserMessage.content) {
        await ctx.reply(
          "I couldn't find a recent message from you to remember."
        );
        return;
      }

      logger.info(
        `User ${ownerUserId} requested to remember: "${lastUserMessage.content.substring(0, 30)}..."`
      );

      await memoryService.addMemory(
        ownerUserId,
        lastUserMessage.content,
        MemoryType.MEDIUM_TERM,
        "telegram-remember-command",
        {
          sourceSessionId: ctx.session.sessionId || telegramSessionId,
          sourceMessageId: lastUserMessage.id,
        }
      );

      await ctx.reply("Okay, I've saved that to your memories.");
    } catch (error) {
      logger.error("Error handling /remember command:", error);
      await ctx.reply(
        "Sorry, I encountered an error while saving your memory."
      );
    }
  });

  // /memories
  bot.command("memories", async (ctx) => {
    try {
      if (!ctx.session.userId) {
        await ctx.reply("Please /start a conversation first.");
        return;
      }

      const memories = await memoryService.getUserMemories(ownerUserId);

      if (memories.length === 0) {
        await ctx.reply("You don't have any memories yet.");
        return;
      }

      const recentMemories = memories.slice(-5).reverse();
      let response = "Your recent memories:\n";
      recentMemories.forEach((memory) => {
        response += `\n🔹 ${memory.text}`;
      });

      await ctx.reply(response);
    } catch (error) {
      logger.error("Error handling /memories command:", error);
      await ctx.reply(
        "Sorry, I encountered an error while retrieving your memories."
      );
    }
  });
}

/**
 * Set up the text message handler for a per-user bot instance
 */
export function setupMessageHandler(
  bot: Bot<BotContext>,
  ownerUserId: string,
  callbacks: BotHandlerCallbacks
): void {
  bot.on("message:text", async (ctx) => {
    try {
      const telegramUserId = ctx.from?.id;

      // Reject non-owner messages
      const ownerTelegramId = callbacks.getOwnerTelegramId();
      if (ownerTelegramId && telegramUserId !== ownerTelegramId) {
        await ctx.reply("This is a private bot.");
        return;
      }

      // Replies run the paid chat pipeline — AI threads are a plan add-on.
      if (!(await planService.userHasFeature(ownerUserId, "chat"))) {
        await ctx.reply(
          "Chatting with Synapy is part of Synpse Pro now. Your journal is still free in the app."
        );
        return;
      }

      // Auto-start if session not active
      if (!ctx.session.activeConversation || !ctx.session.userId) {
        if (!telegramUserId) {
          await ctx.reply("Unable to identify user.");
          return;
        }

        // Bind owner if first interaction
        if (!ownerTelegramId) {
          callbacks.onOwnerTelegramIdCaptured(telegramUserId);
        }
        callbacks.onChatIdCaptured(ctx.chat.id);

        const telegramSessionId = sessionService.getTelegramSessionId(ownerUserId);
        await sessionService.ensureTelegramSession(ownerUserId);
        if (!chatSessionManager.getSession(telegramSessionId)) {
          chatSessionManager.initializeSession(telegramSessionId, ownerUserId);
        }

        ctx.session = {
          userId: ownerUserId,
          activeConversation: true,
          lastInteractionTime: Date.now(),
          sessionId: telegramSessionId,
        };

        logger.info(
          `[AUTO-START] Owner ${ownerUserId} started conversation on personal bot, session ${telegramSessionId}`
        );
      }

      // Load recent conversation history
      await loadHistoryFromDB(
        ctx.session.sessionId!,
        ownerUserId,
        false
      );

      const userMessageText = ctx.message.text;
      const currentSessionId = ctx.session.sessionId;
      const clientMessageId = uuidv4();

      logger.info(
        `Received message from owner ${ownerUserId} in session context ${currentSessionId || "global"}`
      );

      // Track message for scheduler (proactive messaging timing)
      telegramSchedulerService.trackUserMessage(ownerUserId);

      // Update session activity
      sessionService
        .updateSessionActivity(
          currentSessionId || sessionService.getGlobalSessionId(ownerUserId)
        )
        .catch((error) => {
          logger.warn(
            `Failed to update session activity time: ${error.message}`
          );
        });

      // Indicate typing
      await ctx.api.sendChatAction(ctx.chat.id, "typing");

      try {
        const assistantMessage = await enhancedChatService.handleMessage(
          ownerUserId,
          userMessageText,
          currentSessionId,
          clientMessageId
        );

        // Update session context if it changed
        if (ctx.session.sessionId !== assistantMessage.sessionId) {
          logger.info(
            `Updating bot session context from ${ctx.session.sessionId} to ${assistantMessage.sessionId}`
          );
          ctx.session.sessionId = assistantMessage.sessionId;
        }

        ctx.session.lastInteractionTime = Date.now();

        if (assistantMessage.content) {
          await ctx.reply(assistantMessage.content);
        } else {
          logger.warn(
            `Assistant message ${assistantMessage.id} has empty content.`
          );
          await ctx.reply(
            "I received your message but couldn't generate a response content."
          );
        }
      } catch (error) {
        logger.error(
          `Error processing message via EnhancedChatService for owner ${ownerUserId}, session ${currentSessionId || "global"}:`,
          error
        );
        await ctx.reply(
          "Sorry, I encountered an error while processing your message. Please try again later."
        );
      }
    } catch (error) {
      logger.error("Critical error handling text message:", error);
      try {
        await ctx.reply(
          "Sorry, a critical error occurred. Please try using /start again."
        );
      } catch (replyError) {
        logger.error("Failed to send error reply to user:", replyError);
      }
    }
  });
}

/**
 * Save a message to the database (async, non-blocking)
 */
function saveMessageToDB(message: ChatMessageModel, userId: string): void {
  if (!message || !message.sessionId || !message.id) {
    logger.warn(
      "Attempted to save invalid message object:",
      message
    );
    return;
  }

  const messageData = {
    _id: message.id,
    id: message.id,
    sessionId: message.sessionId,
    userId: userId,
    role: message.role,
    content: message.content,
    status: message.status,
    timestamp: new Date(message.timestamp),
    metadata: message.metadata ? { ...message.metadata } : undefined,
  };

  MessageModel.create(messageData)
    .then(() => {
      logger.debug(`Saved message ${message.id} to DB.`);
    })
    .catch((err: Error) => {
      logger.warn(
        `Failed to save message ${message.id} to DB:`,
        err.message
      );
    });
}

/**
 * Load chat history from DB into the in-memory session
 */
async function loadHistoryFromDB(
  sessionId: string,
  userId: string,
  includeDeleted: boolean = false
): Promise<void> {
  try {
    const cleared = chatSessionManager.clearSessionHistory(sessionId);
    if (cleared) {
      logger.debug(
        `Cleared in-memory history for session ${sessionId} before loading from DB.`
      );
    }

    const activeActivity = await activityService.getActiveActivity(
      userId,
      sessionId
    );

    let queryConditions: any = { sessionId };

    if (activeActivity) {
      logger.debug(
        `Filtering messages for activity ${activeActivity._id}`
      );
      queryConditions["metadata.activityId"] = activeActivity._id;
    } else {
      queryConditions["metadata.activityId"] = { $exists: false };
    }

    if (!includeDeleted) {
      queryConditions.isDeleted = { $ne: true };
    }

    const messagesFromDB = await MessageModel.find(queryConditions)
      .sort({ timestamp: -1 })
      .limit(20)
      .lean()
      .exec();

    if (messagesFromDB && messagesFromDB.length > 0) {
      const messagesInChronologicalOrder = messagesFromDB.reverse();

      for (const msgData of messagesInChronologicalOrder) {
        const chatMessage = new ChatMessageModel({
          ...msgData,
          id: msgData._id?.toString() || uuidv4(),
          role: msgData.role as MessageRole,
          timestamp:
            msgData.timestamp?.toISOString() || new Date().toISOString(),
        });
        chatSessionManager.addMessage(sessionId, chatMessage);
      }
      logger.debug(
        `Loaded ${messagesFromDB.length} messages into session ${sessionId}`
      );
    }
  } catch (error) {
    logger.error(
      `Error loading history from DB for session ${sessionId}:`,
      error
    );
  }
}
