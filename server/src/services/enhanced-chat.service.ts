import { v4 as uuidv4 } from "uuid";
import {
  ChatSession,
  ChatMessage,
  ChatMessageModel,
  MessageRole,
  MessageStatus,
  ChatConfig,
  ChatSessionModel,
  ImageAttachment,
} from "../models/chat.model";
import { aiService } from "./ai.service";
import { getArchetypePrompts } from "../constants/prompts";
import { contextService } from "./context.service";
import { memoryService } from "./memory.service";
import { chatSessionManager } from "./chat-session.service";
import { sessionService } from "./session.service";
import { ISession } from "../models/session.model";
import { loggerFactory } from "../utils/logger.service";
import { companionStateService } from "./companion-state.service";
import { CompanionEmotion } from "../models/companion-state.model";
import MessageModel from "../models/message.model";
import { activityService } from "./activity.service";
import { IActivity } from "../models/activity.model";
import { Activity } from "../models/activity.model";
import { IMessage } from "../models/message.model";
import { modelEnum } from "../constants/models";
import { actionManager } from "./action-manager.service";
import { actionLogService } from "./action-log.service";
import { failureLogService } from "./failure-log.service";
import { summaryService } from "./summary.service";
import { contentPolicyService } from "./content-policy.service";
import { userStateService } from "./user-state.service";

export type ThoughtCategory =
  | "observation"
  | "reflection"
  | "plan"
  | "question"
  | "insight";

const logger = loggerFactory.getLogger("EnhancedChatService");

// Constants for activity-related features
const IRRELEVANT_THRESHOLD = 3; // Number of consecutive irrelevant messages to prompt for continuation
const ACTION_CONFIDENCE_THRESHOLD = 0.6; // Threshold for auto-executing actions

export interface CompanionEmotionPayload {
  emotion: string;
  intensity: number;
}

export type ChatMessageWithCompanionEmotion = ChatMessage & {
  companionEmotion?: CompanionEmotionPayload;
};

/**
 * Enhanced chat service that integrates with memory and provides personalized responses
 */
class EnhancedChatService {
  /**
   * Public entry point: Handles user message, manages session, generates response.
   */
  async handleMessage(
    userId: string,
    messageText: string,
    sessionId?: string,
    clientMessageId?: string,
    config?: ChatConfig,
    attachments?: ImageAttachment[],
    onPhase?: (phase: string) => void,
    onStreamStart?: (messageId: string) => void,
    onToken?: (token: string) => void,
    onActionProgress?: (data: { messageId: string; actionName: string; status: "executing" | "success" | "failed" }) => void,
    parentMessageId?: string,
    // Fired by the deferred post-response action pipeline when an action
    // mutates the assistant message (attachments, metadata, content append).
    // The controller wires this to an SSE `messageUpdate` so the client
    // receives the delta after the initial response was already shown.
    onMessageDelta?: (msg: ChatMessageModel) => void
  ): Promise<ChatMessageWithCompanionEmotion> {
    logger.info(
      `Handling message for user ${userId}, session ID: ${sessionId || "None provided (will use global)"}`
    );

    // 1. Ensure Session Exists and is Loaded
    const { persistentSession, finalSessionId, chatSession, folderContext } =
      await this._ensureSession(userId, sessionId);
    if (!persistentSession || !chatSession) {
      // Error handled within _ensureSession, but double-check
      throw new Error(
        `Failed to establish session ${finalSessionId || sessionId || "global"} for user ${userId}.`
      );
    }

    // 2. Check for and potentially handle Activity Command
    const commandResult = await this._handleActivityCommand(
      userId,
      finalSessionId,
      messageText,
      clientMessageId
    );
    if (commandResult.handled) {
      return commandResult.responseMessage!; // Return the command response
    }
    // Update activeActivity based on command result (e.g., if /end was used)
    let activeActivity = commandResult.currentActivity;

    // 3. Process Non-Command Message (including potential activity message)
    const { userMessage, assistantMessage } =
      await this._processNonCommandMessage(
        userId,
        finalSessionId,
        messageText,
        clientMessageId,
        activeActivity, // Pass potentially updated activity
        persistentSession,
        chatSession,
        attachments,
        onPhase,
        onStreamStart,
        onToken,
        onActionProgress,
        folderContext,
        parentMessageId,
        onMessageDelta
      );

    // --- Post-processing ---
    // Persist companion state in the background so delivery is not blocked.
    (assistantMessage as ChatMessageWithCompanionEmotion).companionEmotion =
      this._scheduleCompanionStateUpdate(
        assistantMessage,
        userId
      );

    // Generate title if needed
    if (
      !persistentSession.metadata?.title &&
      chatSession.chatHistory.length >= 2 // Ensure history is populated
    ) {
      const messagesContent = chatSession.chatHistory
        .filter(
          (msg) =>
            msg.role === MessageRole.USER || msg.role === MessageRole.ASSISTANT
        )
        .map((msg) => msg.content);

      this._generateSessionTitleIfRequired(
        messagesContent,
        finalSessionId,
        userId
      );
    }

    return assistantMessage;
  }

  // --- Private Helper Methods ---

  /**
   * Ensures a persistent session exists (DB) and loads/initializes
   * the corresponding session in the ChatSessionManager (Memory).
   * Also checks for active activity on load.
   */
  private async _ensureSession(
    userId: string,
    sessionId?: string
  ): Promise<{
    persistentSession: ISession | null;
    finalSessionId: string;
    chatSession: ChatSession | null;
    initialActivity: IActivity | null;
    folderContext: { folderId: string; name: string; description: string; isIsolated: boolean } | null;
  }> {
    let persistentSession: ISession | null = null;
    let finalSessionId = sessionId;
    let initialActivity: IActivity | null = null;

    // 1. Resolve Persistent Session (DB)
    if (finalSessionId) {
      persistentSession = await sessionService.getSession(finalSessionId);
      if (persistentSession && persistentSession.userId !== userId) {
        logger.warn(
          `Session ${finalSessionId} requested by user ${userId}, but belongs to user ${persistentSession.userId}. Falling back to global.`
        );
        persistentSession = null;
        finalSessionId = undefined; // Force fallback to global
      } else if (persistentSession) {
        logger.debug(`Found existing persistent session ${finalSessionId}`);
        await sessionService.updateSessionActivity(finalSessionId);
      } else {
        logger.warn(
          `Session ${finalSessionId} provided but not found. Falling back to global.`
        );
        finalSessionId = undefined; // Force fallback to global
      }
    }

    // 2. Fallback to Global Session if needed
    if (!persistentSession) {
      const globalSessionId = sessionService.getGlobalSessionId(userId);
      logger.debug(
        `Using global session ${globalSessionId} for user ${userId}`
      );
      persistentSession = await sessionService.ensureGlobalSession(userId);
      finalSessionId = persistentSession._id;
    }

    if (!persistentSession || !finalSessionId) {
      logger.error(`Failed to get or create a session for user ${userId}.`);
      // Consider throwing an error here or returning nulls carefully
      return {
        persistentSession: null,
        finalSessionId: "",
        chatSession: null,
        initialActivity: null,
        folderContext: null,
      };
    }

    // 3. Initialize/Load In-Memory Session (ChatSessionManager)
    let chatSession = chatSessionManager.getSession(finalSessionId);
    if (!chatSession) {
      logger.warn(
        `Session ${finalSessionId} not found in ChatSessionManager, initializing.`
      );
      chatSessionManager.initializeSession(finalSessionId, userId, {
        title: persistentSession.metadata?.title,
      });
      await this._loadHistoryFromDB(finalSessionId, userId, false); // Load history AFTER initializing, exclude deleted messages
      chatSession = chatSessionManager.getSession(finalSessionId);

      if (!chatSession) {
        logger.error(
          `FATAL: Failed to initialize session ${finalSessionId} in ChatSessionManager even after attempt.`
        );
        // This indicates a deeper issue
        return {
          persistentSession,
          finalSessionId,
          chatSession: null,
          initialActivity: null,
          folderContext: null,
        };
      }

      // Update title if missing in memory but present in DB
      if (persistentSession.metadata?.title && !chatSession.title) {
        chatSessionManager.updateSessionTitle(
          finalSessionId,
          persistentSession.metadata.title
        );
      }

      // Check for active activity in DB on initial load ONLY
      initialActivity = await activityService.getActiveActivity(
        userId,
        finalSessionId
      );
      if (initialActivity) {
        logger.info(
          `[Activity Resumed] Found active activity ${initialActivity._id} (${initialActivity.type}) for session ${finalSessionId} on initial load.`
        );
      }
    } else {
      logger.debug(
        `Found existing session ${finalSessionId} in ChatSessionManager.`
      );
      // If session already existed in manager, check activity state again
      // (Handles cases where server restarted but session was kept in memory somehow, or ensures consistency)
      initialActivity = await activityService.getActiveActivity(
        userId,
        finalSessionId
      );
      if (initialActivity) {
        logger.info(
          `[Activity Check] Confirmed active activity ${initialActivity._id} (${initialActivity.type}) for existing session ${finalSessionId}.`
        );
      } else {
        logger.info(
          `[Activity Check] No active activity found for existing session ${finalSessionId}.`
        );
      }
    }

    // 4. Resolve Folder Context
    let folderContext: { folderId: string; name: string; description: string; isIsolated: boolean } | null = null;
    if (persistentSession.folderId) {
      try {
        const { folderService } = await import("./folder.service");
        const folder = await folderService.getFolder(persistentSession.folderId);
        if (folder) {
          folderContext = {
            folderId: folder._id,
            name: folder.name,
            description: folder.description,
            isIsolated: folder.isIsolated,
          };
        }
      } catch (err) {
        logger.warn(`Failed to resolve folder for session ${finalSessionId}:`, err);
      }
    }

    return { persistentSession, finalSessionId, chatSession, initialActivity, folderContext };
  }

  /**
   * Processes the message as an activity command.
   * Returns { handled: true, responseMessage, currentActivity } if it was a command,
   * otherwise { handled: false, currentActivity }.
   */
  private async _handleActivityCommand(
    userId: string,
    sessionId: string,
    messageText: string,
    clientMessageId?: string
  ): Promise<{
    handled: boolean;
    responseMessage?: ChatMessage;
    currentActivity: IActivity | null;
  }> {
    const activityCommandResult = await activityService.processActivityCommand(
      userId,
      sessionId,
      messageText,
      clientMessageId
    );

    let currentActivity: IActivity | null = null;

    if (activityCommandResult.handled) {
      logger.info(`Message identified as activity command: ${messageText}`);

      // Add user command message to history
      const userMessage = new ChatMessageModel({
        id: clientMessageId || uuidv4(),
        sessionId: sessionId,
        role: MessageRole.USER,
        content: messageText,
        status: MessageStatus.COMPLETED,
        timestamp: new Date().toISOString(),
        metadata: {
          activityId: activityCommandResult.activityId,
          isActivityCommand: true,
        },
      });
      chatSessionManager.addMessage(sessionId, userMessage);
      this._saveMessageToDB(userMessage, userId); // Save async

      // Create and add assistant response message
      const assistantMessage = new ChatMessageModel({
        id: uuidv4(),
        sessionId: sessionId,
        role: MessageRole.ASSISTANT,
        content:
          activityCommandResult.response || "Activity command processed.",
        status: MessageStatus.COMPLETED,
        timestamp: new Date().toISOString(),
        metadata: {
          activityId: activityCommandResult.activityId,
          isActivityResponse: true,
          systemGenerated: true, // Indicates it's not from the main AI
        },
      });
      chatSessionManager.addMessage(sessionId, assistantMessage);
      this._saveMessageToDB(assistantMessage, userId); // Save async

      // Update currentActivity based on the command's effect
      if (activityCommandResult.activity?.isActive) {
        currentActivity = activityCommandResult.activity;
        logger.debug(`Activity ${currentActivity._id} is now active.`);
      } else if (activityCommandResult.activityId) {
        // If an activity ended, ensure currentActivity is null
        const endedActivity = await Activity.findById(
          activityCommandResult.activityId
        );
        if (endedActivity && !endedActivity.isActive) {
          logger.debug(`Activity ${endedActivity._id} was ended by command.`);
          currentActivity = null;

          // Activity has ended - reload session history to show only non-activity messages
          logger.debug(
            `Reloading session history after activity end to filter out activity messages`
          );

          // First clear the existing messages from the chat manager
          chatSessionManager.clearSessionHistory(sessionId);

          // Reload history with only non-activity messages
          await this._loadHistoryFromDB(sessionId, userId, false);

          // We've already added the command messages above, so they're still in the history
        } else {
          // Should not happen if command result is correct, but handle defensively
          currentActivity = await activityService.getActiveActivity(
            userId,
            sessionId
          );
        }
      }

      return {
        handled: true,
        responseMessage: assistantMessage,
        currentActivity,
      };
    } else {
      // If not handled as a command, get the currently active activity
      currentActivity = await activityService.getActiveActivity(
        userId,
        sessionId
      );
      return { handled: false, currentActivity };
    }
  }

  /**
   * Checks if an activity continuation prompt is needed and sends it.
   * Returns the prompt message if sent, otherwise null.
   */
  private async _handleActivityContinuation(
    userId: string,
    sessionId: string,
    activeActivity: IActivity,
    activityProcessResult: { shouldPromptContinuation: boolean }
  ): Promise<ChatMessage | null> {
    if (activityProcessResult?.shouldPromptContinuation) {
      const continuationPrompt =
        activityService.getContinuationPrompt(activeActivity);

      // Update the last prompt time in the DB *before* sending the message
      if (activeActivity.engagement) {
        activeActivity.engagement.lastPromptTime = new Date();
        try {
          await activeActivity.save(); // Use await here
        } catch (saveError) {
          logger.error(
            `Failed to save activity ${activeActivity._id} after updating prompt time:`,
            saveError
          );
          // Decide how to handle this - potentially proceed without saving?
        }
      }

      const continuationMessage = new ChatMessageModel({
        id: uuidv4(),
        sessionId: sessionId,
        role: MessageRole.ASSISTANT,
        content: continuationPrompt,
        status: MessageStatus.COMPLETED,
        timestamp: new Date().toISOString(),
        metadata: {
          activityId: activeActivity._id,
          isActivityContinuationPrompt: true,
          activityType: activeActivity.type,
          activityName: activeActivity.name,
        },
      });

      chatSessionManager.addMessage(sessionId, continuationMessage);
      this._saveMessageToDB(continuationMessage, userId); // Save async
      // We might want to update companion state here too?
      // await this._updateCompanionState(continuationMessage, userId);
      return continuationMessage;
    }
    return null; // No continuation prompt sent
  }

  /**
   * Handles processing a message that is NOT an activity command.
   * This includes adding the user message, potentially processing it within an activity,
   * checking for continuation prompts, and generating the AI response.
   */
  private async _processNonCommandMessage(
    userId: string,
    sessionId: string,
    messageText: string,
    clientMessageId: string | undefined,
    initialActivity: IActivity | null, // Activity state *before* processing this message
    persistentSession: ISession, // Pass persistent session for title check
    chatSession: ChatSession, // Pass chat session for title check
    attachments?: ImageAttachment[],
    onPhase?: (phase: string) => void,
    onStreamStart?: (messageId: string) => void,
    onToken?: (token: string) => void,
    onActionProgress?: (data: { messageId: string; actionName: string; status: "executing" | "success" | "failed" }) => void,
    folderContext?: { folderId: string; name: string; description: string; isIsolated: boolean } | null,
    parentMessageId?: string,
    onMessageDelta?: (msg: ChatMessageModel) => void
  ): Promise<{
    userMessage: ChatMessageModel;
    assistantMessage: ChatMessageModel;
  }> {
    // Check if this message ID already exists in the session to prevent duplicate processing
    if (
      clientMessageId &&
      chatSession.chatHistory.some((msg) => msg.id === clientMessageId)
    ) {
      logger.warn(
        `Message with ID ${clientMessageId} already exists in session ${sessionId}. Preventing duplicate processing.`
      );

      // Find the existing message and its response
      const existingUserMsg = chatSession.chatHistory.find(
        (msg) => msg.id === clientMessageId
      );

      // Look for an assistant message that has this message ID in its metadata.userMessageId
      const existingAssistantMsg = chatSession.chatHistory.find(
        (msg) =>
          msg.role === MessageRole.ASSISTANT &&
          msg.metadata?.userMessageId === clientMessageId
      );

      if (existingUserMsg && existingAssistantMsg) {
        logger.info(`Returning existing message pair instead of reprocessing.`);
        return {
          userMessage: existingUserMsg as ChatMessageModel,
          assistantMessage: existingAssistantMsg as ChatMessageModel,
        };
      }
    }

    // Correlate every LLM call for this user turn (chat + thinking + tails)
    const turnId = uuidv4();

    // 1. Create and Store User Message
    const userMessage = new ChatMessageModel({
      id: clientMessageId || uuidv4(),
      sessionId: sessionId,
      role: MessageRole.USER,
      content: messageText,
      status: MessageStatus.COMPLETED, // Assume user message is always complete
      timestamp: new Date().toISOString(),
      metadata: {}, // Initialize metadata
      attachments: attachments,
      folderId: folderContext?.folderId ?? null,
      parentMessageId: parentMessageId || undefined,
    });

    let activityProcessResult: {
      isRelevant: boolean;
      shouldPromptContinuation: boolean;
      activity: IActivity | null; // Activity state *after* processing this message
    } | null = null;
    let currentActivity = initialActivity; // Start with the activity state passed in

    // 2. Process within Activity Context (if active)
    if (currentActivity) {
      logger.debug(
        `Processing message within active activity ${currentActivity._id}`
      );
      userMessage.metadata = {
        ...userMessage.metadata,
        activityId: currentActivity._id,
        activityType: currentActivity.type,
        activityName: currentActivity.name,
      };

      activityProcessResult = await activityService.processActivityMessage(
        currentActivity._id,
        userMessage.id, // Pass user message ID
        messageText // Pass message content
      );
      // Update currentActivity with the result from processing the message
      currentActivity = activityProcessResult.activity;

      // If processing failed (activity became inactive/deleted), log it
      if (!currentActivity) {
        logger.warn(
          `Active activity ${userMessage.metadata.activityId} became inactive or was deleted during message processing.`
        );
      } else {
        logger.debug(
          `Activity ${currentActivity._id} state potentially updated after message processing.`
        );
      }
    }

    // Log the message ID so it can be tracked through the system
    logger.info(
      `Created user message with ID ${userMessage.id} in session ${sessionId}`
    );

    // Add the message to the session
    chatSessionManager.addMessage(sessionId, userMessage);
    logger.debug(
      `Added user message to session manager, current history length: ${chatSessionManager.getSession(sessionId)?.chatHistory.length}`
    );
    this._saveMessageToDB(userMessage, userId); // Save async

    // 3. Check for Activity Continuation Prompt
    if (currentActivity && activityProcessResult) {
      const continuationMessage = await this._handleActivityContinuation(
        userId,
        sessionId,
        currentActivity,
        activityProcessResult
      );
      if (continuationMessage) {
        // If continuation prompt was sent, it becomes the assistant's response for this turn
        return { userMessage, assistantMessage: continuationMessage };
      }
    }

    // 4. Generate AI Response (if no continuation prompt was sent)
    const assistantMessagePlaceholder = new ChatMessageModel({
      id: uuidv4(),
      sessionId: sessionId,
      role: MessageRole.ASSISTANT,
      content: "",
      status: MessageStatus.PROCESSING,
      timestamp: new Date().toISOString(),
    });
    logger.debug(
      `Created assistant placeholder ${assistantMessagePlaceholder.id} for session ${sessionId}`
    );

    try {
      // Emit SSE phase: context/memory assembly happening
      onPhase?.("remembering");

      // Inject reply context so the AI knows what the user is responding to
      let messageTextForAI = messageText;
      if (parentMessageId) {
        logger.debug(`Reply context: looking up parent message ${parentMessageId}`);
        const parentMsg = await MessageModel.findOne({ _id: parentMessageId }).lean().exec();
        if (parentMsg) {
          const truncated = parentMsg.content.length > 200
            ? parentMsg.content.slice(0, 200) + "..."
            : parentMsg.content;
          const replyTz = await userStateService.getUserTimezone(userId);
          const time = new Date(parentMsg.timestamp).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: replyTz });
          messageTextForAI = `[User replying to message sent at ${time}: "${truncated}"]\n${messageText}`;
          logger.debug(`Reply context injected: replying to "${truncated.slice(0, 50)}..."`);
        } else {
          logger.warn(`Reply context: parent message ${parentMessageId} not found in DB`);
        }
      } else {
        logger.debug(`No parentMessageId provided for message`);
      }

      // Content safety check on user input
      const policyCheck = contentPolicyService.checkUserInput(messageTextForAI);
      if (!policyCheck.allowed) {
        logger.warn(`Blocked message from user ${userId}: ${policyCheck.reason}`);
        assistantMessagePlaceholder.content = "I'd rather not go there. Want to talk about something else?";
        assistantMessagePlaceholder.status = MessageStatus.COMPLETED;
        chatSessionManager.addMessage(sessionId, assistantMessagePlaceholder);
        this._saveMessageToDB(assistantMessagePlaceholder, userId);
        return { userMessage, assistantMessage: assistantMessagePlaceholder };
      }
      if (policyCheck.flagged) {
        logger.warn(`Flagged message from user ${userId}: ${policyCheck.reason}`);
      }

      const aiResult = await aiService.processUserMessage(
        userId,
        sessionId,
        messageTextForAI,
        userMessage.id,
        currentActivity, // Pass the potentially updated activity state
        attachments,
        onPhase, // Pass phase callback for composing phase
        onStreamStart,
        onToken,
        folderContext,
        turnId
      );

      logger.info(
        `AI processing complete for session ${sessionId}. Returning assistant message ${aiResult.assistantMessage.id}`
      );
      const finalAssistantMessage = aiResult.assistantMessage;

      // Add activity metadata to assistant message if applicable AND activity is still active
      if (currentActivity) {
        finalAssistantMessage.metadata = {
          ...finalAssistantMessage.metadata,
          activityId: currentActivity._id,
          activityType: currentActivity.type,
          activityName: currentActivity.name,
        };

        // Associate assistant message with activity (without reprocessing engagement)
        await activityService.addMessageToActivity(
          currentActivity._id,
          finalAssistantMessage.id
        );

        // Update activity state based on conversation (potentially with AI help)
        // Pass both user and assistant messages for context
        await activityService.updateActivityState(
          currentActivity._id,
          undefined, // No explicit state data here
          undefined, // No explicit metadata update here
          userMessage.content,
          finalAssistantMessage.content
        );
        logger.debug(
          `Updated activity ${currentActivity._id} state after AI response.`
        );
      }

      // 5. Save the assistant message in its current state and return.
      // Action-manager checking + execution is moved off the critical path
      // (see _runPostResponseActions) so the controller can emit the SSE
      // final messageUpdate immediately. The deferred pipeline mutates the
      // message later and pushes a delta via onMessageDelta if needed.
      if (finalAssistantMessage.attachments?.length) {
        logger.info(
          `Message ${finalAssistantMessage.id} has ${finalAssistantMessage.attachments.length} attachment(s): ${JSON.stringify(finalAssistantMessage.attachments.map(a => ({ id: a.id, url: a.url })))}`
        );
      }
      chatSessionManager.addMessage(sessionId, finalAssistantMessage);
      logger.debug(
        `Added assistant message ${finalAssistantMessage.id} to manager.`
      );
      this._saveMessageToDB(finalAssistantMessage, userId); // Save async

      // Fire and forget — action checking runs after the response is emitted.
      void this._runPostResponseActions(
        userId,
        sessionId,
        finalAssistantMessage,
        messageText,
        onActionProgress,
        onMessageDelta
      );

      return { userMessage, assistantMessage: finalAssistantMessage };
    } catch (error) {
      logger.error(
        `Error during AI processing pipeline for session ${sessionId}:`,
        error
      );

      // The error is swallowed into an error placeholder below (so the client
      // gets a graceful bubble) — meaning it never reaches the controller's
      // catch or the global handler. Log it here so admins can see when users
      // fail to receive a real response.
      void failureLogService.logFailure({
        failureType: "message_receive",
        context: "AI processing pipeline failed; returned error placeholder",
        errorMessage: (error as Error).message || "Unknown error",
        errorStack: (error as Error).stack,
        userId,
        sessionId,
        severity: "high",
      });

      // Update placeholder with error info
      assistantMessagePlaceholder.status = MessageStatus.ERROR;
      assistantMessagePlaceholder.content = `Sorry, I encountered an error: ${(error as Error).message}`;
      assistantMessagePlaceholder.metadata = {
        ...assistantMessagePlaceholder.metadata,
        error: true,
        errorMessage: (error as Error).message,
      };
      assistantMessagePlaceholder.timestamp = new Date().toISOString(); // Update timestamp

      // --- Add error message to manager and save ---
      chatSessionManager.addMessage(sessionId, assistantMessagePlaceholder); // Add the error placeholder
      logger.debug(
        `Added assistant error placeholder ${assistantMessagePlaceholder.id} to manager.`
      );
      this._saveMessageToDB(assistantMessagePlaceholder, userId); // Save the error placeholder

      // Return the error message as the assistant response
      return { userMessage, assistantMessage: assistantMessagePlaceholder };
    }
  }

  /**
   * Runs action-manager scoring + execution AFTER the assistant message has
   * already been emitted via SSE. Detached from the request lifecycle —
   * exceptions are logged, never propagated. Only emits the delta SSE when
   * the message was actually mutated (most chats produce no action).
   */
  private async _runPostResponseActions(
    userId: string,
    sessionId: string,
    finalAssistantMessage: ChatMessageModel,
    messageText: string,
    onActionProgress?: (data: { messageId: string; actionName: string; status: "executing" | "success" | "failed" }) => void,
    onMessageDelta?: (msg: ChatMessageModel) => void
  ): Promise<void> {
    try {
      const actionResult = await actionManager.checkAndExecuteActionsFromMessage(
        userId,
        sessionId,
        finalAssistantMessage.id,
        messageText,
        finalAssistantMessage.content,
        ACTION_CONFIDENCE_THRESHOLD,
        // Progress callback — notify client before action runs
        (actionName: string) => {
          onActionProgress?.({
            messageId: finalAssistantMessage.id,
            actionName,
            status: "executing",
          });
        }
      );

      let mutated = false;

      if (actionResult.executed) {
        onActionProgress?.({
          messageId: finalAssistantMessage.id,
          actionName: actionResult.actionName || actionResult.actionId || "Action",
          status: actionResult.error ? "failed" : "success",
        });
        finalAssistantMessage.metadata = {
          ...finalAssistantMessage.metadata,
          actionExecuted: true,
          actionId: actionResult.actionId,
          actionName: actionResult.actionName,
          actionSuccess: !actionResult.error,
          actionMessage: actionResult.error || actionResult.result?.message,
        };
        mutated = true;

        if (actionResult.result?.attachment) {
          finalAssistantMessage.attachments = [
            ...(finalAssistantMessage.attachments || []),
            actionResult.result.attachment,
          ];
          logger.info(
            `Attached ${actionResult.result.attachment.type} to message ${finalAssistantMessage.id}: ${actionResult.result.attachment.url}`
          );
        }

        logger.info(
          `Action ${actionResult.actionName} was executed and added to message metadata`
        );
      } else if (actionResult.actionId && actionResult.error) {
        // Action was attempted but failed — surface to user
        finalAssistantMessage.metadata = {
          ...finalAssistantMessage.metadata,
          actionAttempted: true,
          actionId: actionResult.actionId,
          actionName: actionResult.actionName,
          actionSuccess: false,
          actionError: actionResult.error,
        };
        finalAssistantMessage.content += `\n\n*[I tried to ${actionResult.actionName?.toLowerCase() || "perform an action"} but it didn't work: ${actionResult.error}]*`;
        mutated = true;
        logger.warn(
          `Action ${actionResult.actionName} failed: ${actionResult.error}`
        );
      }

      if (mutated) {
        // Persist the post-mutation state — overwrite the earlier save.
        this._saveMessageToDB(finalAssistantMessage, userId);
        // Push the delta to the client via SSE so the rendered message
        // reflects the action result (attachment, metadata, content append).
        onMessageDelta?.(finalAssistantMessage);
      }
    } catch (err) {
      logger.error(
        `Post-response action pipeline failed for message ${finalAssistantMessage.id}:`,
        err
      );
    }
  }

  /**
   * Handle updating game state based on messages - COULD BE MOVED TO ActivityService
   */
  private async _handleGameStateUpdate(
    userId: string,
    sessionId: string,
    activityId: string,
    userMessage: string,
    assistantMessage: string
  ): Promise<void> {
    try {
      // Get the current activity
      const activity = await activityService.getActiveActivity(
        userId,
        sessionId
      );
      if (!activity || activity._id !== activityId) {
        return;
      }

      // For tic-tac-toe, look for moves in the messages
      if (activity.metadata?.gameType === "tictactoe") {
        const board = activity.state.data.board;
        const currentPlayer = activity.state.data.currentPlayer;
        const moves = activity.state.data.moves;
        let winner = activity.state.data.winner;

        // Check if the AI response indicates a move (e.g., "I place an O in the top right corner")
        const aiMoveMatch = assistantMessage.match(
          /(?:I(?:'ll)?\s+(?:place|put|mark|choose))\s+(?:an?\s+)?O\s+(?:in|at)\s+(?:the\s+)?(top|middle|bottom)(?:\s+)(left|middle|right)/i
        );

        if (aiMoveMatch && currentPlayer === "O" && !winner) {
          const row = aiMoveMatch[1].toLowerCase();
          const col = aiMoveMatch[2].toLowerCase();

          let rowIndex = row === "top" ? 0 : row === "middle" ? 1 : 2;
          let colIndex = col === "left" ? 0 : col === "middle" ? 1 : 2;

          // Update the board if the cell is empty
          if (board[rowIndex][colIndex] === null) {
            board[rowIndex][colIndex] = "O";

            // Check for winner or draw
            winner = this._checkTicTacToeWinner(board);

            // Update activity state
            await activityService.updateActivityState(activityId, {
              board,
              currentPlayer: "X", // Switch to user
              moves: moves + 1,
              winner,
            });
          }
        }
      }
    } catch (error) {
      logger.warn(
        `Error updating game state for activity ${activityId}:`,
        error
      );
    }
  }

  /**
   * Check if there's a winner in tic-tac-toe - COULD BE MOVED TO ActivityService
   */
  private _checkTicTacToeWinner(board: (string | null)[][]): string | null {
    // Check rows
    for (let i = 0; i < 3; i++) {
      if (
        board[i][0] &&
        board[i][0] === board[i][1] &&
        board[i][0] === board[i][2]
      ) {
        return board[i][0];
      }
    }

    // Check columns
    for (let i = 0; i < 3; i++) {
      if (
        board[0][i] &&
        board[0][i] === board[1][i] &&
        board[0][i] === board[2][i]
      ) {
        return board[0][i];
      }
    }

    // Check diagonals
    if (
      board[0][0] &&
      board[0][0] === board[1][1] &&
      board[0][0] === board[2][2]
    ) {
      return board[0][0];
    }

    if (
      board[0][2] &&
      board[0][2] === board[1][1] &&
      board[0][2] === board[2][0]
    ) {
      return board[0][2];
    }

    // Check for draw
    let isDraw = true;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        if (board[i][j] === null) {
          isDraw = false;
          break;
        }
      }
      if (!isDraw) break;
    }

    return isDraw ? "draw" : null;
  }

  /**
   * Updates companion state based on the assistant's message.
   */
  private _scheduleCompanionStateUpdate(
    finalAssistantMessage: ChatMessageModel,
    userId: string
  ): CompanionEmotionPayload | undefined {
    // --- Lightweight Companion State Update ---
    try {
      const aiResponseContent = String(finalAssistantMessage).toLowerCase();
      let inferredEmotion = CompanionEmotion.THOUGHTFUL; // Default

      if (
        aiResponseContent.includes("sorry") ||
        aiResponseContent.includes("unable to") ||
        aiResponseContent.includes("i can't")
      ) {
        inferredEmotion = CompanionEmotion.CONCERNED;
      } else if (
        aiResponseContent.includes("i understand") ||
        aiResponseContent.includes("that makes sense")
      ) {
        inferredEmotion = CompanionEmotion.EMPATHETIC;
      } else if (
        aiResponseContent.includes("great") ||
        aiResponseContent.includes("excellent") ||
        aiResponseContent.includes("wonderful")
      ) {
        inferredEmotion = CompanionEmotion.HAPPY;
      } else if (
        aiResponseContent.includes("interesting") ||
        aiResponseContent.includes("let me think") ||
        aiResponseContent.includes("curious")
      ) {
        inferredEmotion = CompanionEmotion.CURIOUS;
      } else if (
        aiResponseContent.includes("sure") ||
        aiResponseContent.includes("certainly") ||
        aiResponseContent.includes("i can help")
      ) {
        inferredEmotion = CompanionEmotion.DETERMINED;
      }

      void (async () => {
        await companionStateService.updateEmotion(userId, inferredEmotion);
        await companionStateService.addThought(
          userId,
          "just talked to user",
          "reflection", // category
          2 // priority
        );
        logger.debug(
          `Updated companion state for user ${userId} after AI response.`
        );
      })().catch((stateUpdateError) => {
        logger.warn(
          `[EnhancedChatService] Failed to update companion state for user ${userId} after AI response: ${stateUpdateError}`
        );
      });

      return {
        emotion: inferredEmotion,
        intensity: 5,
      };
    } catch (stateUpdateError) {
      logger.warn(
        `[EnhancedChatService] Failed to update companion state for user ${userId} after AI response: ${stateUpdateError}`
      );
      // Do not re-throw, just log the warning.
    }
    // --- End Companion State Update ---
    return undefined;
  }

  /**
   * Loads message history from the database into the ChatSessionManager.
   * @param includeDeleted Whether to include messages marked as deleted (defaults to false)
   */
  private async _loadHistoryFromDB(
    sessionId: string,
    userId: string,
    includeDeleted: boolean = false
  ): Promise<void> {
    try {
      // Clear any existing in-memory history first to avoid duplicates
      const cleared = chatSessionManager.clearSessionHistory(sessionId);
      if (cleared) {
        logger.debug(
          `Cleared existing in-memory history for session ${sessionId} before loading from DB.`
        );
      } else {
        // This might happen if the session was somehow removed between initializeSession and here, log a warning.
        logger.warn(
          `Session ${sessionId} not found in manager when trying to clear history before DB load.`
        );
        // We can still proceed to load into a potentially new session object if initializeSession created it.
      }

      // Check if there's an active activity for this session
      const activeActivity = await activityService.getActiveActivity(
        userId,
        sessionId
      );

      logger.debug(
        `Loading history from DB for session ${sessionId} for user ${userId}${
          activeActivity ? ` with active activity ${activeActivity._id}` : ""
        }${includeDeleted ? " (including deleted messages)" : ""}`
      );

      // Build query based on activity context
      let queryConditions: any = { sessionId };

      if (activeActivity) {
        // If in an activity session, show only messages related to that activity
        logger.debug(`Filtering messages for activity ${activeActivity._id}`);
        queryConditions["metadata.activityId"] = activeActivity._id;
      } else {
        // If in a normal session, exclude ALL activity-related messages
        logger.debug(
          `Excluding ALL activity-related messages from normal session`
        );
        queryConditions["metadata.activityId"] = { $exists: false };
      }

      // Only filter out deleted messages if includeDeleted is false
      if (!includeDeleted) {
        queryConditions.isDeleted = { $ne: true };
      }

      // Query for the last 20 messages for this session, with activity filtering
      const messagesFromDB = await MessageModel.find(queryConditions)
        .sort({ timestamp: -1 }) // Sort DESCENDING to get newest first
        .limit(20) // Limit to the last 20 messages
        .lean() // Use lean for performance
        .exec();

      // Add logging to verify fetched messages
      if (messagesFromDB && messagesFromDB.length > 0) {
        const fetchedTimestamps = messagesFromDB
          .map((m) => new Date(m.timestamp).toISOString())
          .join(", ");
        logger.debug(
          `[_loadHistoryFromDB] Fetched ${messagesFromDB.length} messages (newest first initially): Timestamps [${fetchedTimestamps}]`
        );
      } else {
        logger.debug(
          `[_loadHistoryFromDB] No messages found in DB for session ${sessionId}${
            activeActivity
              ? ` and activity ${activeActivity._id}`
              : " (normal session)"
          }.`
        );
      }

      if (messagesFromDB && messagesFromDB.length > 0) {
        logger.info(
          `Found ${messagesFromDB.length} messages in DB for session ${sessionId}${
            activeActivity
              ? ` and activity ${activeActivity._id}`
              : " (normal session)"
          }. Adding to manager.`
        );
        // *** FIX: Reverse the array so oldest messages in the batch are added first ***
        const messagesInChronologicalOrder = messagesFromDB.reverse();

        // Add messages to the session manager in the correct chronological order
        for (const msgData of messagesInChronologicalOrder) {
          // Reconstruct the ChatMessageModel from the lean object if necessary
          // Assuming the structure is compatible or can be mapped
          const chatMessage = new ChatMessageModel({
            ...msgData,
            id: msgData._id?.toString() || uuidv4(), // Ensure id is a string
            // Explicitly cast the role from DB string to MessageRole enum
            role: msgData.role as MessageRole,
            timestamp:
              msgData.timestamp?.toISOString() || new Date().toISOString(), // Ensure timestamp is string
            // Map other fields if necessary, ensure role, content, status exist
          });
          chatSessionManager.addMessage(sessionId, chatMessage);
        }
        logger.debug(
          `Finished loading ${messagesFromDB.length} messages into session ${sessionId}`
        );
      } else {
        logger.debug(`No history found in DB for session ${sessionId}.`);
      }
    } catch (error) {
      logger.error(
        `[EnhancedChatService] Error loading history from DB for session ${sessionId}:`,
        error
      );
      // Decide if you want to throw or just log
    }
  }

  /**
   * Saves a message to the database asynchronously.
   */
  private _saveMessageToDB(message: ChatMessageModel, userId: string) {
    try {
      logger.debug(`Saving message ${message.id} to DB`);

      // Create executedActions array if actions were found in metadata
      const executedActions = message.metadata?.actionExecuted
        ? [
            {
              actionId: message.metadata.actionId,
              success: message.metadata.actionSuccess,
              result: message.metadata.actionMessage,
              error: message.metadata.actionSuccess
                ? undefined
                : message.metadata.actionMessage,
            },
          ]
        : undefined;

      // Create a database message from the chat message
      const messageDoc = new MessageModel({
        _id: message.id,
        userId: userId,
        sessionId: message.sessionId,
        role: message.role,
        content: message.content,
        timestamp: new Date(message.timestamp),
        metadata: message.metadata,
        attachments: message.attachments,
        executedActions,
        parentMessageId: message.parentMessageId,
        isDeleted: false,
      });

      // Save to database
      const isUserMessage = message.role === MessageRole.USER;
      messageDoc
        .save()
        .then(() => {
          logger.debug(`Message ${message.id} saved to DB`);
          if (isUserMessage) {
            // Fire-and-forget: reset win-back streak so the scheduler treats
            // this user as freshly active. Failures are logged inside the
            // service itself and don't affect message persistence.
            userStateService.onUserMessageReceived(userId).catch(() => {});
          }
        })
        .catch((err) => {
          logger.error(`Error saving message ${message.id} to DB:`, err);
        });
    } catch (err) {
      logger.error(`Error creating message document for ${message.id}:`, err);
    }
  }

  /**
   * Generates a suggested interaction prompt.
   */
  async generateSuggestion(userId: string): Promise<string> {
    logger.debug(`Generating suggestion for user ${userId}`);
    const memories = await memoryService.getUserMemories(userId);
    if (memories.length === 0) {
      logger.debug(
        `No memories found for user ${userId}, cannot generate suggestion.`
      );
      return "";
    }

    const context = await contextService.generateContext(true, true);

    const relevantMemories = await memoryService.getRelevantMemories(
      userId,
      context,
      5
    );
    if (relevantMemories.length === 0) {
      logger.debug(
        `No relevant memories found for current context, cannot generate suggestion for user ${userId}.`
      );
      return "";
    }

    const memoryContext = relevantMemories.map((m) => m.memory.text).join("\n");

    const prompt = `
      Based on the current context and what you know about the user, generate a helpful,
      non-intrusive suggestion they might appreciate. This could be a productivity tip,
      activity suggestion, or something relevant to their interests.
      Keep it brief (1-2 sentences) and conversational. Avoid generic suggestions.
      
      Current context:
      ${context}
      
      User information:
      ${memoryContext}
      
      Suggestion:
    `;

    try {
      const state = await companionStateService.getOrCreateCompanionState(userId);
      const archetypePrompts = getArchetypePrompts(state?.personalityArchetype || "warm");
      const response = await aiService.generateAuxiliaryResponse(
        prompt,
        { model: modelEnum.gemma3o4b, max_tokens: 150, temperature: 0.85 },
        archetypePrompts.suggestionSystemPrompt,
        userId,
        {
          family: "auxiliary",
          feature: "chat-suggestion",
          userId,
          sourceService: "EnhancedChatService",
        }
      );
      const suggestion = response.text.trim();
      return suggestion &&
        suggestion !== "[Error generating auxiliary response]"
        ? suggestion
        : "";
    } catch (error) {
      logger.error(`Error generating suggestion for user ${userId}:`, error);
      return "";
    }
  }

  /**
   * Analyzes the conversation history of a session.
   */
  async analyzeConversation(sessionId: string): Promise<Record<string, any>> {
    logger.debug(`Analyzing conversation for session ${sessionId}`);
    const session = chatSessionManager.getSession(sessionId);
    if (!session) {
      logger.warn(
        `Cannot analyze conversation: Session ${sessionId} not found in ChatSessionManager.`
      );
      throw new Error(`Chat session ${sessionId} not found for analysis`);
    }

    if (session.chatHistory.length < 3) {
      logger.debug(`Not enough messages in session ${sessionId} to analyze.`);
      return {
        topics: [],
        sentiment: "neutral",
        insights: [],
      };
    }

    const conversationText = session.chatHistory
      .map((msg) => `${msg.role.toUpperCase()}: ${msg.content}`)
      .join("\n");

    const prompt = `
      Analyze this conversation and extract:
      1. Main topics discussed (up to 3)
      2. Overall sentiment (positive, negative, or neutral)
      3. Key insights or action items (up to 3)
      
      Format the response as JSON with keys "topics", "sentiment", and "insights".
      Example: {"topics": ["topic1", "topic2"], "sentiment": "positive", "insights": ["insight1"]}
      
      Conversation:
      ${conversationText}
    `;

    try {
      const response = await aiService.generateAuxiliaryResponse(
        prompt,
        { model: modelEnum.gemma3o4b, max_tokens: 250, temperature: 0.35 },
        "You are an AI assistant analyzing chat conversations and outputting JSON.",
        session.userId,
        {
          family: "auxiliary",
          feature: "chat-analysis",
          userId: session.userId,
          sessionId,
          sourceService: "EnhancedChatService",
        }
      );
      const analysisText = response.text.trim();

      if (analysisText === "[Error generating auxiliary response]") {
        throw new Error("AI failed to generate analysis.");
      }

      try {
        const cleanedJson = analysisText.replace(/```json\n?|\n?```/g, "");
        const analysisJson = JSON.parse(cleanedJson);
        if (
          analysisJson &&
          typeof analysisJson === "object" &&
          Array.isArray(analysisJson.topics) &&
          typeof analysisJson.sentiment === "string" &&
          Array.isArray(analysisJson.insights)
        ) {
          return analysisJson;
        } else {
          logger.warn(
            `Generated analysis for session ${sessionId} is not valid JSON or lacks expected keys. Content: ${analysisText}`
          );
          throw new Error("Invalid JSON structure in analysis response.");
        }
      } catch (parseError) {
        logger.error(
          `Error parsing analysis JSON for session ${sessionId}. Raw text: ${analysisText}`,
          parseError
        );
        return {
          topics: ["Conversation Analysis Failed"],
          sentiment: "unknown",
          insights: [analysisText.split("\n")[0]],
        };
      }
    } catch (error) {
      logger.error(
        `Error analyzing conversation for session ${sessionId}:`,
        error
      );
      return {
        topics: [],
        sentiment: "unknown",
        insights: [],
      };
    }
  }

  /**
   * Generates a personalized greeting for the user.
   */
  async getPersonalizedGreeting(userId: string): Promise<string> {
    logger.debug(`Generating personalized greeting for user ${userId}`);
    const userSummary = await summaryService.generateUserSummary(
      userId,
      "global",
      false // Use async mode
    );

    const timeData = await contextService.getTimeContext(userId);
    const timeOfDay = timeData?.data?.timeOfDay || "day";

    const prompt = `
      Create a personalized greeting for a user. It's currently ${timeOfDay}.
      Make the greeting warm, friendly, and personalized based on what you know about them.
      Keep it brief (1-2 sentences).
      
      What I know about the user:
      ${userSummary || "Nothing specific yet."}
      
      Personalized greeting:
    `;

    try {
      const state = await companionStateService.getOrCreateCompanionState(userId);
      const archetypePrompts = getArchetypePrompts(state?.personalityArchetype || "warm");
      const response = await aiService.generateAuxiliaryResponse(
        prompt,
        { model: modelEnum.gemma3o4b, max_tokens: 100, temperature: 0.95 },
        archetypePrompts.greetingSystemPrompt,
        userId,
        {
          family: "auxiliary",
          feature: "chat-greeting",
          userId,
          sourceService: "EnhancedChatService",
        }
      );
      const greeting = response.text.trim().replace("“", "").replace("”", "");
      return greeting && greeting !== "[Error generating auxiliary response]"
        ? greeting
        : `Good ${timeOfDay}! How can I help you today?`;
    } catch (error) {
      logger.error(
        `Error generating personalized greeting for user ${userId}:`,
        error
      );
      return `Good ${timeOfDay}! How can I help you today?`;
    }
  }

  /**
   * Generates a proactive/scheduled message without creating a visible user message.
   * The systemPrompt is used as AI instruction only — not saved to chat history.
   */
  async generateProactiveMessage(
    userId: string,
    sessionId: string,
    systemPrompt: string
  ): Promise<ChatMessageModel> {
    logger.info(
      `Generating proactive message for user ${userId}, session ${sessionId}`
    );

    const { persistentSession, finalSessionId, chatSession } =
      await this._ensureSession(userId, sessionId);
    if (!persistentSession || !chatSession) {
      throw new Error(
        `Failed to establish session ${sessionId} for proactive message.`
      );
    }

    try {
      const state =
        await companionStateService.getOrCreateCompanionState(userId);
      const archetypePrompts = getArchetypePrompts(
        state?.personalityArchetype || "warm"
      );

      const response = await aiService.generateAuxiliaryResponse(
        systemPrompt,
        { max_tokens: 200, temperature: 0.95 },
        archetypePrompts.baseCompanionPrompt,
        userId,
        {
          family: "auxiliary",
          feature: "chat-proactive-message",
          userId,
          sessionId: finalSessionId,
          sourceService: "EnhancedChatService",
        }
      );

      const content =
        response.text.trim() ||
        "Hey! Just checking in — how are things going?";

      const assistantMessage = new ChatMessageModel({
        id: uuidv4(),
        sessionId: finalSessionId,
        role: MessageRole.ASSISTANT,
        content,
        status: MessageStatus.COMPLETED,
        timestamp: new Date().toISOString(),
        metadata: { isProactive: true, isScheduledMessage: true },
      });

      chatSessionManager.addMessage(finalSessionId, assistantMessage);
      this._saveMessageToDB(assistantMessage, userId);

      return assistantMessage;
    } catch (error) {
      logger.error(
        `Error generating proactive message for user ${userId}:`,
        error
      );
      throw error;
    }
  }

  /**
   * Generates and saves a session title if one doesn't exist.
   */
  private async _generateSessionTitleIfRequired(
    messagesContent: string[],
    finalSessionId: string,
    userId: string
  ) {
    try {
      const title = await aiService
        .generateAuxiliaryResponse(
          `Generate a concise (3-5 word) title for the following chat exchange:\n\n${messagesContent.slice(-6).join("\n---\n")}`,
          { model: modelEnum.gemma3o4b, max_tokens: 20, temperature: 0.55 },
          "You are an expert at summarizing conversations into short titles.",
          userId,
          {
            family: "auxiliary",
            feature: "chat-title",
            userId,
            sessionId: finalSessionId,
            sourceService: "EnhancedChatService",
          }
        )
        .then((res) => res.text.replace(/["']/g, "").trim());

      if (
        title &&
        title !== "[Error generating auxiliary response]" &&
        !title.toLowerCase().includes("no title")
      ) {
        logger.info(`Generated title "${title}" for session ${finalSessionId}`);
        await sessionService.updateSessionMetadata(finalSessionId, {
          title: title,
        });
        chatSessionManager.updateSessionTitle(finalSessionId, title);
      } else {
        logger.warn(
          `Could not generate a valid title for session ${finalSessionId}. Generated: "${title}"`
        );
      }
    } catch (titleError) {
      logger.error(
        `Error generating title for session ${finalSessionId}:`,
        titleError
      );
    }
  }

  /**
   * Public method to reload a session's history with option to include deleted messages
   * Useful for admin interfaces or when a user wants to view deleted messages
   */
  async reloadSessionHistory(
    sessionId: string,
    userId: string,
    includeDeleted: boolean = false
  ): Promise<boolean> {
    try {
      logger.info(
        `Reloading history for session ${sessionId} with includeDeleted=${includeDeleted}`
      );
      await this._loadHistoryFromDB(sessionId, userId, includeDeleted);
      return true;
    } catch (error) {
      logger.error(`Error reloading session history for ${sessionId}:`, error);
      return false;
    }
  }
}

export const enhancedChatService = new EnhancedChatService();
