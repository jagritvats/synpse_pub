import mongoose from "mongoose";
import { Router, Request, Response } from "express";
import { z } from "zod";
import { MessageRole, MessageStatus } from "../models/chat.model";
import { chatSessionManager } from "../services/chat-session.service";
import { sessionService } from "../services/session.service";
import { v4 as uuidv4 } from "uuid";
import { authMiddleware, requireApproved } from "../middlewares/auth.middleware";
import { checkUsageLimit, requirePlanFeature } from "../middlewares/rate-limit.middleware";
import Message from "../models/message.model";
import SessionModel from "../models/session.model";
import { enhancedChatService } from "../services/enhanced-chat.service";
import { failureLogService } from "../services/failure-log.service";
import { loggerFactory } from "../utils/logger.service";
import { SSEWrapper } from "../utils/sse.wrapper";
import { userService } from "../services/user.service";
import Memory from "../models/memory.model";
import VectorDocument from "../models/vector-document.model";
import UserSummary from "../models/summary.model";
import multer from "multer";
import { imageStorageService } from "../services/image-storage.service";
import { adminService } from "../services/admin.service";
import { authTokenService } from "../services/auth-token.service";
import { sseConnectionRegistry } from "../services/sse-connection-registry.service";
import {
  anySessionIdSchema,
  messageIdSchema,
  mongoBackedSessionIdSchema,
  objectIdSchema,
  parseSchema,
} from "../utils/validation";

const logger = loggerFactory.getLogger("ChatController");

const router = Router();
// Note: authMiddleware + requireApproved applied per-route (not globally)

async function rejectDuringMaintenance(req: Request, res: Response): Promise<boolean> {
  if (req.user?.role === "admin") {
    return false;
  }

  const settings = await adminService.getAppSettings();
  if (!settings.maintenance?.enabled) {
    return false;
  }

  res.status(503).json({
    message:
      settings.maintenance.message ||
      "Synpse is under maintenance. Messaging is temporarily paused.",
    maintenance: settings.maintenance,
  });
  return true;
}
// because the SSE events endpoint uses query param token auth instead of headers.

const sessionParamSchema = z.object({ sessionId: mongoBackedSessionIdSchema });
const anySessionParamSchema = z.object({ sessionId: anySessionIdSchema });
const messageParamSchema = z.object({
  sessionId: anySessionIdSchema,
  messageId: messageIdSchema,
});
const messageBodySchema = z.object({
  message: z.string().min(1).max(10000),
  config: z.any().optional(),
  clientTempId: z.string().optional(),
  attachmentIds: z.array(z.string()).optional(),
  parentMessageId: messageIdSchema.optional(),
});
const branchBodySchema = z.object({
  messageId: messageIdSchema,
});
const sessionStatusSchema = z.object({
  status: z.enum(["active", "archived", "favorite"]),
});
const sessionFolderSchema = z.object({
  folderId: z.string().nullable().optional(),
});
const sessionTitleSchema = z.object({
  title: z.string().trim().min(1),
});

/**
 * @route   POST /api/chat/sessions
 * @desc    Create a new chat session for the authenticated user
 * @access  Private
 */
router.post("/sessions", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    // Use req.user.id; must be present for creating a user-specific session
    const userId = req.user?.id;
    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User ID required to create session" });
    }
    const metadata = req.body.metadata || {};
    const folderId = req.body.folderId || null;

    console.log(`Creating new chat session for user ${userId}`);

    const session = await sessionService.createSession(userId, metadata, folderId);
    if (!session) {
      return res.status(500).json({ error: "Failed to create session" });
    }

    // Initialize chat session state
    chatSessionManager.initializeSession(session.id, session.userId);

    res.status(201).json(session);
  } catch (error) {
    console.error("Error creating session:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * @route   GET /api/chat/sessions
 * @desc    Get all chat sessions for the authenticated user
 * @access  Private
 */
router.get("/sessions", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    // Use req.user.id; must be present to get user's sessions
    const userId = req.user?.id;
    if (!userId) {
      // If anonymous access to list sessions is ever needed, this logic would change,
      // but based on the goal, we require a logged-in user here.
      return res
        .status(401)
        .json({ error: "Unauthorized: User ID required to list sessions" });
    }
    const limit = Math.min(parseInt(req.query.limit as string) || 10, 10);
    const before = req.query.before as string | undefined;
    const result = await sessionService.getUserSessions(userId, limit, before);
    res.json(result);
  } catch (error) {
    console.error("Error getting sessions:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * @route   GET /api/chat/sessions/deleted
 * @desc    Get soft-deleted sessions for the authenticated user
 * @access  Private
 */
router.get("/sessions/deleted", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    const sessions = await sessionService.getDeletedSessions(userId);
    res.json(sessions);
  } catch (error) {
    console.error("Error fetching deleted sessions:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * @route   GET /api/chat/sessions/:sessionId
 * @desc    Get a specific chat session (verify ownership)
 * @access  Private
 */
router.get("/sessions/:sessionId", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    const params = parseSchema(anySessionParamSchema, req.params, res);
    if (!params) {
      return;
    }
    const { sessionId } = params;
    // Use req.user.id; must be present to verify ownership
    const userId = req.user?.id;
    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User ID required to view session" });
    }
    const session = await sessionService.getSession(sessionId);

    if (!session) {
      return res.status(404).json({ error: "Session not found" });
    }

    if (session.userId !== userId) {
      return res.status(403).json({ error: "Access denied" });
    }

    res.json(session);
  } catch (error) {
    console.error("Error getting session:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * @route   DELETE /api/chat/sessions/:sessionId
 * @desc    Soft-delete a chat session (30-day retention, verify ownership)
 * @access  Private
 */
router.delete("/sessions/:sessionId", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    const params = parseSchema(anySessionParamSchema, req.params, res);
    if (!params) {
      return;
    }
    const { sessionId } = params;
    const userId = req.user?.id;
    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User ID required to delete session" });
    }

    const session = await sessionService.getSession(sessionId);
    if (!session) {
      return res.status(404).json({ error: "Session not found" });
    }
    if (session.userId !== userId) {
      return res.status(403).json({ error: "Access denied" });
    }

    // Prevent deleting global/telegram/Wear OS sessions
    if (
      sessionId.startsWith("global-") ||
      sessionId.startsWith("telegram-") ||
      sessionId.startsWith("wearos-")
    ) {
      return res.status(400).json({ error: "Cannot delete this session" });
    }

    const success = await sessionService.softDeleteSession(sessionId);

    // Clean up in-memory state and SSE
    chatSessionManager.endSession(sessionId);
    sseConnectionRegistry.closeSession(sessionId);

    res.status(200).json({ success: true, message: "Session deleted. It can be restored within 30 days." });
  } catch (error) {
    console.error("Error deleting session:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * @route   POST /api/chat/sessions/:sessionId/restore
 * @desc    Restore a soft-deleted session
 * @access  Private
 */
router.post("/sessions/:sessionId/restore", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    const params = parseSchema(anySessionParamSchema, req.params, res);
    if (!params) {
      return;
    }
    const { sessionId } = params;
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    // Verify the session belongs to this user (fetch even if deleted)
    const session = await SessionModel.findById(sessionId).lean();
    if (!session) {
      return res.status(404).json({ error: "Session not found" });
    }
    if (session.userId !== userId) {
      return res.status(403).json({ error: "Access denied" });
    }
    if (!session.deletedAt) {
      return res.status(400).json({ error: "Session is not deleted" });
    }

    const restored = await sessionService.restoreSession(sessionId);
    if (!restored) {
      return res.status(500).json({ error: "Failed to restore session" });
    }

    res.json(restored);
  } catch (error) {
    console.error("Error restoring session:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * @route   POST /api/chat/sessions/:sessionId/branch
 * @desc    Branch a conversation from a specific message checkpoint
 * @access  Private
 */
router.post("/sessions/:sessionId/branch", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    const params = parseSchema(anySessionParamSchema, req.params, res);
    const body = parseSchema(branchBodySchema, req.body, res);
    if (!params || !body) {
      return;
    }
    const { sessionId } = params;
    const { messageId } = body;
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    // 1. Verify source session ownership
    const sourceSession = await sessionService.getSession(sessionId);
    if (!sourceSession) {
      return res.status(404).json({ error: "Source session not found" });
    }
    if (sourceSession.userId !== userId) {
      return res.status(403).json({ error: "Access denied" });
    }

    // 2. Find the target message
    const targetMessage = await Message.findById(messageId);
    if (!targetMessage) {
      return res.status(404).json({ error: "Message not found" });
    }
    if (targetMessage.sessionId !== sessionId) {
      return res.status(400).json({ error: "Message does not belong to this session" });
    }

    // 3. Fetch all messages up to and including the target message
    const messagesToCopy = await Message.find({
      sessionId,
      timestamp: { $lte: targetMessage.timestamp },
      isDeleted: { $ne: true },
    }).sort({ timestamp: 1 }).lean();

    // 4. Create new session (inherit folderId from source)
    const sourceTitle = (sourceSession.metadata as any)?.title || "Chat";
    const sourceFolderId = sourceSession.folderId || null;
    const newSession = await sessionService.createSession(userId, {
      title: `Branch of ${sourceTitle}`,
      branchedFrom: { sessionId, messageId, timestamp: targetMessage.timestamp },
    }, sourceFolderId);

    // 5. Clone messages with new IDs pointing to new session (inherit folderId)
    if (messagesToCopy.length > 0) {
      const clonedMessages = messagesToCopy.map((msg: any) => ({
        ...msg,
        _id: new mongoose.Types.ObjectId(),
        sessionId: newSession._id,
        folderId: sourceFolderId,
      }));
      await Message.insertMany(clonedMessages);
    }

    // 6. Copy the latest summary from source session
    const latestSummary = await UserSummary.findOne({
      userId,
      sessionId,
      isActive: true,
    }).sort({ timestamp: -1 }).lean();

    if (latestSummary) {
      await UserSummary.create({
        userId,
        sessionId: newSession._id,
        summary: latestSummary.summary,
        memoryCount: latestSummary.memoryCount,
        isActive: true,
        metadata: { branchedFrom: sessionId },
      });
    }

    // 7. Initialize in-memory session
    chatSessionManager.initializeSession(newSession._id, userId);

    logger.info(`Session branched: ${sessionId} -> ${newSession._id} at message ${messageId} (${messagesToCopy.length} messages copied)`);

    res.status(201).json(newSession);
  } catch (error) {
    console.error("Error branching session:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// --- Image Upload ---
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("Only image files are allowed"));
    }
  },
});

// Temporary store for uploaded attachments (cleared after message send)
const pendingAttachments: Record<string, any[]> = {};

/**
 * @route   POST /api/chat/:sessionId/upload
 * @desc    Upload an image attachment for a chat session
 * @access  Private
 */
router.post("/:sessionId/upload", authMiddleware, requireApproved, requirePlanFeature("imageGeneration"), upload.single("image"), async (req: Request, res: Response) => {
  try {
    const params = parseSchema(anySessionParamSchema, req.params, res);
    if (!params) {
      return;
    }
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }
    if (await rejectDuringMaintenance(req, res)) {
      return;
    }

    if (!req.file) {
      return res.status(400).json({ message: "No image file provided" });
    }

    const attachment = await imageStorageService.saveUploadedImage(
      req.file.buffer,
      req.file.mimetype,
      req.file.originalname
    );

    // Store in pending attachments for this session
    const { sessionId } = params;
    if (!pendingAttachments[sessionId]) {
      pendingAttachments[sessionId] = [];
    }
    pendingAttachments[sessionId].push(attachment);

    logger.info(`Image uploaded for session ${sessionId}: ${attachment.id}`);
    res.status(200).json(attachment);
  } catch (error: any) {
    logger.error("Image upload failed:", error);
    res.status(500).json({ message: "Image upload failed", error: error.message });
  }
});

/**
 * @route   POST /api/chat/:sessionId/message
 * @desc    Send a message in a chat session.
 *          Handles session validation, message processing via EnhancedChatService,
 *          and SSE updates.
 * @access  Private (or Anonymous)
 */
// requirePlanFeature("chat"): AI threads are a paid add-on in the journal-first
// product — this is the web/mobile entry to the paid LLM pipeline.
router.post("/:sessionId/message", authMiddleware, requireApproved, requirePlanFeature("chat"), checkUsageLimit, async (req: Request, res: Response) => {
  const params = parseSchema(anySessionParamSchema, req.params, res);
  const body = parseSchema(messageBodySchema, req.body, res);
  if (!params || !body) {
    return;
  }
  const { sessionId } = params;
  const { message, config, clientTempId, parentMessageId } = body;
  // Get user ID from auth middleware; must be present to send a message
  const userId = req.user?.id;
  if (!userId) {
    // This implies anonymous users cannot send messages at all.
    // If anonymous messaging was intended, the session would need to be created/fetched differently.
    return res
      .status(401)
      .json({ message: "Unauthorized: User ID required to send message" });
  }
  if (await rejectDuringMaintenance(req, res)) {
    return;
  }

  const clientMessageId = uuidv4(); // Generate a REAL ID for the user's message submission
  let assistantMessageId: string | undefined;

  logger.info(
    `Received message POST for session ${sessionId}, user ${userId}, clientMsgId ${clientMessageId}, tempId ${clientTempId}`
  );

  try {
    // Indicate processing started via SSE
    if (sseConnectionRegistry.hasOpenSession(sessionId)) {
      sseConnectionRegistry.sendToSession(
        sessionId,
        {
          messageId: clientMessageId, // Send the REAL backend-generated ID
          clientTempId: clientTempId, // Include the client's temp ID for reconciliation
          sessionId: sessionId,
          role: MessageRole.USER,
          content: message,
          status: MessageStatus.PROCESSING, // Or COMPLETED if we consider it done on receipt
          timestamp: new Date().toISOString(),
          userId: userId,
          parentMessageId: parentMessageId || undefined,
        },
        "messageUpdate"
      );
      sseConnectionRegistry.sendToSession(sessionId, { isTyping: true }, "typing");
      sseConnectionRegistry.sendToSession(sessionId, { phase: "thinking" }, "thinkingPhase");
    } else {
      logger.warn(
        `SSE connection not found for session ${sessionId} before processing message.`
      );
    }

    // Collect pending attachments for this session (from prior upload calls)
    const attachments = pendingAttachments[sessionId] || [];
    delete pendingAttachments[sessionId]; // Clear after use

    // Phase callback for SSE thinking phases
    const onPhase = (phase: string) => {
      sseConnectionRegistry.sendToSession(sessionId, { phase }, "thinkingPhase");
    };

    // Streaming callbacks
    const onStreamStart = (messageId: string) => {
      // Capture the in-flight assistant id so a mid-stream error can reuse it
      // to transition the client's streaming placeholder into the ERROR state
      // (otherwise the placeholder is orphaned at PROCESSING).
      assistantMessageId = messageId;
      sseConnectionRegistry.sendToSession(sessionId, { messageId }, "streamStart");
    };

    const onToken = (token: string) => {
      sseConnectionRegistry.sendToSession(sessionId, { token }, "streamToken");
    };

    const onActionProgress = (data: { messageId: string; actionName: string; status: string }) => {
      sseConnectionRegistry.sendToSession(sessionId, data, "actionProgress");
    };

    // Fired by the deferred post-response action pipeline when an action
    // mutates the assistant message after the initial SSE final emit. Pushes
    // an additional `messageUpdate` so the client renders the updated state
    // (attachment, action metadata, content append on failure).
    const onMessageDelta = (msg: any) => {
      if (!sseConnectionRegistry.hasOpenSession(sessionId)) return;
      sseConnectionRegistry.sendToSession(
        sessionId,
        {
          messageId: msg.id,
          sessionId: msg.sessionId,
          role: msg.role,
          content: msg.content,
          timestamp: msg.timestamp,
          status: msg.status,
          metadata: msg.metadata,
          attachments: msg.attachments,
        },
        "messageUpdate"
      );
    };

    // Call the centralized EnhancedChatService
    // This handles session finding/creation/validation, AI call, persistence etc.
    const finalAssistantMessage = await enhancedChatService.handleMessage(
      userId,
      message,
      sessionId, // Pass the requested sessionId
      clientMessageId, // Pass the generated client message ID
      config,
      attachments.length > 0 ? attachments : undefined,
      onPhase, // Pass thinking phase callback
      onStreamStart,
      onToken,
      onActionProgress,
      parentMessageId, // Pass reply-to reference
      onMessageDelta
    );

    assistantMessageId = finalAssistantMessage.id;
    const finalSessionId = finalAssistantMessage.sessionId; // Get the actual sessionId used

    logger.info(
      `EnhancedChatService processed message for session ${finalSessionId}. Assistant Msg ID: ${assistantMessageId}`
    );

    // Send final assistant message via SSE
    if (sseConnectionRegistry.hasOpenSession(finalSessionId)) {
      sseConnectionRegistry.sendToSession(
        finalSessionId,
        { messageId: clientMessageId, status: MessageStatus.COMPLETED },
        "statusUpdate"
      );

      // Send the complete assistant message
      // Construct the payload explicitly to ensure 'messageId' field is used
      const assistantPayload = {
        messageId: finalAssistantMessage.id, // Map the internal ID to messageId
        sessionId: finalAssistantMessage.sessionId,
        role: finalAssistantMessage.role,
        content: finalAssistantMessage.content,
        timestamp: finalAssistantMessage.timestamp,
        status: finalAssistantMessage.status,
        metadata: finalAssistantMessage.metadata, // Explicitly include metadata
        attachments: finalAssistantMessage.attachments, // Include image attachments
        companionEmotion: finalAssistantMessage.companionEmotion, // Include companion's current emotional state
      };

      sseConnectionRegistry.sendToSession(finalSessionId, assistantPayload, "messageUpdate");

      // Indicate typing stopped
      sseConnectionRegistry.sendToSession(
        finalSessionId,
        { isTyping: false, messageId: assistantMessageId },
        "typing"
      );
    } else {
      logger.warn(
        `SSE connection not found for session ${finalSessionId} after processing message.`
      );
    }

    // Respond to the POST request successfully
    res.status(200).json({
      userMessageId: clientMessageId,
      assistantMessageId: assistantMessageId,
      sessionId: finalSessionId, // Return the actual session ID used
      status: "Message processed successfully",
    });
  } catch (error: any) {
    logger.error(
      `Error processing message in POST /${sessionId}/message for user ${userId}:`,
      error
    );

    void failureLogService.logFailure({
      failureType: "message_send",
      context: "Failed to process chat message",
      errorMessage: error?.message || "Unknown error",
      errorStack: error?.stack,
      userId,
      sessionId,
      route: `POST /api/chat/:sessionId/message`,
      method: "POST",
      severity: "high",
    });

    // Attempt to send an error message via SSE
    if (sseConnectionRegistry.hasOpenSession(sessionId)) {
      // If streaming had already started, reuse the in-flight assistant id so
      // the client's streaming placeholder gets transitioned into the error
      // state (rather than being orphaned at PROCESSING with partial content
      // while a separate ERROR bubble appears below it).
      const errorAssistantMessageId = assistantMessageId || uuidv4();
      const errorContent = error.message?.includes("Access denied")
        ? "Error: Access Denied."
        : "Sorry, an internal error occurred processing your message.";

      sseConnectionRegistry.sendToSession(
        sessionId,
        {
          messageId: errorAssistantMessageId,
          sessionId: sessionId,
          role: MessageRole.ASSISTANT,
          content: errorContent,
          status: MessageStatus.ERROR,
          timestamp: new Date().toISOString(),
          userId: userId,
          metadata: { error: true, errorMessage: error.message },
        },
        "messageUpdate"
      );
      // Send typing stopped
      sseConnectionRegistry.sendToSession(
        sessionId,
        { isTyping: false, messageId: errorAssistantMessageId },
        "typing"
      );
    }

    // Determine appropriate status code based on error type
    let statusCode = 500;
    if (error.message?.includes("not found")) {
      statusCode = 404;
    } else if (error.message?.includes("Access denied")) {
      statusCode = 403;
    }

    res.status(statusCode).json({
      error: "Failed to process message",
      message: error.message || "Unknown error",
      userMessageId: clientMessageId,
      assistantMessageId: undefined, // No assistant message was successfully created
    });
  }
});

/**
 * @route   GET /api/chat/sessions/:sessionId/messages
 * @desc    Get all messages for a specific chat session (verify ownership if not anonymous)
 * @access  Private (or Anonymous)
 */
router.get("/:sessionId/messages", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    const params = parseSchema(anySessionParamSchema, req.params, res);
    if (!params) {
      return;
    }
    const { sessionId } = params;
    // Use req.user.id; must be present to verify ownership
    const userId = req.user?.id;
    if (!userId) {
      // This implies anonymous users cannot fetch messages.
      // If needed, access control would need to check session properties (e.g., isPublic)
      // instead of relying on a userId match.
      return res
        .status(401)
        .json({ error: "Unauthorized: User ID required to fetch messages" });
    }
    const limit = Math.min(parseInt(req.query.limit as string) || 30, 30);

    // Verify session existence and access rights
    const session = await sessionService.getSession(sessionId);
    if (!session) {
      return res.status(404).json({ error: "Session not found" });
    }

    // Verify ownership/access rights
    if (session.userId !== userId) {
      return res
        .status(403)
        .json({ error: "Access denied - Not your session" });
    }

    // Get query parameter for showing deleted messages
    const includeDeleted = req.query.includeDeleted === "true";

    // Fetch messages directly from the Message collection
    let query: any = { sessionId };

    // Only filter out deleted messages if includeDeleted is false
    if (!includeDeleted) {
      query = { ...query, isDeleted: { $ne: true } };
    }

    // Support ?since= for SSE reconnect catch-up (fetch only newer messages)
    const since = req.query.since as string;
    if (since) {
      const sinceDate = new Date(since);
      if (!isNaN(sinceDate.getTime())) {
        query = { ...query, timestamp: { $gt: sinceDate } };
      }
    }

    // Support ?before= cursor for paginating older messages
    const before = req.query.before as string;
    if (before) {
      const beforeDate = new Date(before);
      if (!isNaN(beforeDate.getTime())) {
        query = { ...query, timestamp: { ...query.timestamp, $lt: beforeDate } };
      }
    }

    // Fetch limit + 1 to determine hasMore without a separate count query
    const fetched = await Message.find(query)
      .sort({ timestamp: -1 })
      .limit(limit + 1);

    const hasMore = fetched.length > limit;
    const page = hasMore ? fetched.slice(0, limit) : fetched;
    const chronological = page.reverse();

    res.json({
      messages: chronological,
      hasMore,
      oldestTimestamp: chronological.length > 0
        ? chronological[0].timestamp.toISOString()
        : null,
    });
  } catch (error) {
    console.error("Error getting session messages:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * @route   GET /api/chat/:sessionId/events
 * @desc    Establish SSE connection for real-time session updates
 * @access  Private (or Anonymous)
 */
router.get("/:sessionId/events", async (req: Request, res: Response) => {
  const params = parseSchema(anySessionParamSchema, req.params, res);
  if (!params) {
    return;
  }
  const { sessionId } = params;
  const token = req.query.token as string;
  let userId: string | undefined = undefined; // Initialize as undefined

  // --- Authentication ---
  // Remove explicit anonymous token check
  if (token) {
    // Only proceed if a token is provided
    try {
      // Use the correct environment variable (JWT_SECRET) consistent with middleware/signing
      const decoded = authTokenService.verifyAccessToken(token);
      if (decoded.tokenType && decoded.tokenType !== "access") {
        throw new Error("Invalid token type");
      }
      // Check if user exists in DB (optional but good practice)
      const user = await userService.findUserById(decoded.id);
      if (!user) {
        logger.warn(
          `SSE Auth: User ${decoded.id} from token not found in DB for session ${sessionId}.`
        );
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized: User not found" }));
        return;
      }
      // Check approval and email verification status
      if (user.role !== "admin") {
        if (user.status !== "approved") {
          logger.warn(
            `SSE Auth: User ${decoded.id} not approved (status: ${user.status}) for session ${sessionId}.`
          );
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Account not approved", status: user.status }));
          return;
        }
        if (!user.emailVerified) {
          logger.warn(
            `SSE Auth: User ${decoded.id} email not verified for session ${sessionId}.`
          );
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Email not verified", emailVerified: false }));
          return;
        }
      }
      userId = String(user._id);
      logger.debug(
        `SSE Auth: User ${userId} verified via token for session ${sessionId}.`
      );
    } catch (e: unknown) {
      // Log the specific JWT error
      const errorMessage = e instanceof Error ? e.message : String(e);
      logger.warn(
        `SSE Auth: Invalid token for session ${sessionId}. Error: ${errorMessage}`
      );
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: `Unauthorized: Invalid token (${errorMessage})`,
        })
      );
      return;
    }
  } else {
    logger.warn(`SSE Auth: No token provided for session ${sessionId}.`);
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Unauthorized: No token provided" }));
    return;
  }
  // --- End Authentication ---

  // userId should now be a valid user ID or the request should have ended
  if (!userId) {
    // This case should technically be unreachable due to checks above, but acts as a safeguard.
    logger.error(
      `SSE Auth: userId is unexpectedly undefined after auth checks for session ${sessionId}.`
    );
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({ error: "Internal Server Error during authentication" })
    );
    return;
  }

  logger.info(
    `SSE connection attempt for session ${sessionId}, user ${userId}`
  );

  try {
    // 1. Verify Session Existence & Access Rights using SessionService
    const session = await sessionService.getSession(sessionId);
    if (!session) {
      logger.warn(`SSE connection failed: Session ${sessionId} not found.`);
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Session not found" }));
      return;
    }

    // Access check: Simply check if the session belongs to the authenticated user.
    // Remove all anonymous/global session specific logic.
    // const isGlobalSession = ...;
    if (session.userId !== userId) {
      logger.warn(
        `SSE connection denied: User ${userId} cannot access session ${sessionId} owned by ${session.userId}.`
      );
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Access denied - Not your session" }));
      return;
    }

    const canRegister = sseConnectionRegistry.canRegister(sessionId, userId);
    if (canRegister.ok === false) {
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: canRegister.reason }));
      return;
    }

    // 2. Setup SSE Connection using our wrapper
    // Create wrapper with session and user info
    const sseWrapper = new SSEWrapper(sessionId, userId);

    // Initialize the wrapper - will handle all the headers, initial message, etc.
    const initialized = sseWrapper.init(req, res);
    if (!initialized) {
      logger.error(`Failed to initialize SSE wrapper for session ${sessionId}`);
      if (!res.headersSent) {
        res.status(500).json({ error: "Failed to initialize SSE connection" });
      }
      return;
    }

    // Store in global map for access in message handler/etc
    const registration = sseConnectionRegistry.register(sessionId, userId, sseWrapper);
    if (!registration.ok) {
      sseWrapper.close();
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }

    // 3. Handle Client Disconnect - Our wrapper handles this internally as well
    req.on("close", () => {
      logger.info(
        `SSE connection closed for session ${sessionId}, user ${userId}.`
      );
      sseConnectionRegistry.unregister(registration.entry.connectionId);
    });
  } catch (error) {
    logger.error(
      `Error establishing SSE for session ${sessionId}, user ${userId}:`,
      error
    );
    // Handle error response if possible
    if (!res.headersSent) {
      res.status(500).json({ error: "Internal server error setting up SSE" });
    } else {
      logger.error(
        "SSE stream headers already sent, cannot send JSON error for SSE setup failure."
      );
      if (!res.writableEnded) {
        try {
          res.end();
        } catch (endError) {
          logger.error("Error ending response after SSE failure:", endError);
        }
      }
    }
  }
});

/**
 * @route   DELETE /api/chat/:sessionId/messages/:messageId
 * @desc    Soft delete a message by ID (mark as deleted)
 * @access  Private
 */
router.delete(
  "/:sessionId/messages/:messageId",
  authMiddleware, requireApproved,
  async (req: Request, res: Response) => {
    try {
      const params = parseSchema(messageParamSchema, req.params, res);
      if (!params) {
        return;
      }
      const { sessionId, messageId } = params;
      // Get user ID from auth middleware; must be present to delete a message
      const userId = req.user?.id;
      if (!userId) {
        return res
          .status(401)
          .json({ error: "Unauthorized: User ID required to delete messages" });
      }

      // First check if the session exists and user has access
      const session = await sessionService.getSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: "Session not found" });
      }

      // Verify ownership/access rights
      if (session.userId !== userId) {
        return res
          .status(403)
          .json({ error: "Access denied - Not your session" });
      }

      // 1. First update the message in the database
      const message = await Message.findById(messageId);
      if (!message) {
        return res.status(404).json({ error: "Message not found" });
      }

      if (message.sessionId !== sessionId) {
        return res
          .status(400)
          .json({ error: "Message does not belong to this session" });
      }

      // Mark the message as deleted
      message.isDeleted = true;
      await message.save();

      // 2. Update any related memories that have this message ID (scoped to user)
      await Memory.updateMany(
        { userId, "metadata.messageId": messageId },
        { isDeleted: true }
      );

      // 3. Update any related vector documents (scoped to user)
      await VectorDocument.updateMany(
        { userId, sourceId: messageId },
        { isDeleted: true }
      );

      // 4. Update the in-memory chat session
      const inMemoryUpdated = chatSessionManager.softDeleteMessage(
        sessionId,
        messageId
      );

      // 5. Send SSE update if connection exists
      if (sseConnectionRegistry.hasOpenSession(sessionId)) {
        sseConnectionRegistry.sendToSession(
          sessionId,
          {
            messageId: messageId,
            isDeleted: true,
          },
          "messageUpdate"
        );
      }

      res.status(200).json({
        success: true,
        message: "Message soft-deleted successfully",
      });
    } catch (error) {
      console.error("Error deleting message:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

/**
 * @route   POST /api/chat/:sessionId/messages/:messageId/restore
 * @desc    Restore a soft-deleted message
 * @access  Private
 */
router.post(
  "/:sessionId/messages/:messageId/restore",
  authMiddleware, requireApproved,
  async (req: Request, res: Response) => {
    try {
      const params = parseSchema(messageParamSchema, req.params, res);
      if (!params) {
        return;
      }
      const { sessionId, messageId } = params;
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({
          error: "Unauthorized: User ID required to restore messages",
        });
      }

      // First check if the session exists and user has access
      const session = await sessionService.getSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: "Session not found" });
      }

      // Verify ownership/access rights
      if (session.userId !== userId) {
        return res
          .status(403)
          .json({ error: "Access denied - Not your session" });
      }

      // 1. First update the message in the database
      const message = await Message.findById(messageId);
      if (!message) {
        return res.status(404).json({ error: "Message not found" });
      }

      if (message.sessionId !== sessionId) {
        return res
          .status(400)
          .json({ error: "Message does not belong to this session" });
      }

      // Mark the message as not deleted
      message.isDeleted = false;
      await message.save();

      // 2. Update any related memories (scoped to user)
      await Memory.updateMany(
        { userId, "metadata.messageId": messageId },
        { isDeleted: false }
      );

      // 3. Update any related vector documents (scoped to user)
      await VectorDocument.updateMany(
        { userId, sourceId: messageId },
        { isDeleted: false }
      );

      // 4. Update the in-memory chat session
      const inMemoryUpdated = chatSessionManager.restoreMessage(
        sessionId,
        messageId
      );

      // 5. Send SSE update if connection exists
      if (sseConnectionRegistry.hasOpenSession(sessionId)) {
        sseConnectionRegistry.sendToSession(
          sessionId,
          {
            messageId: messageId,
            isDeleted: false,
          },
          "messageUpdate"
        );
      }

      res.status(200).json({
        success: true,
        message: "Message restored successfully",
      });
    } catch (error) {
      console.error("Error restoring message:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

/**
 * @route   PATCH /api/chat/sessions/:sessionId/status
 * @desc    Update session status (e.g., active, archived, favorite)
 * @access  Private (or Anonymous)
 */
router.patch(
  "/sessions/:sessionId/status",
  authMiddleware, requireApproved,
  async (req: Request, res: Response) => {
    try {
      const params = parseSchema(anySessionParamSchema, req.params, res);
      const body = parseSchema(sessionStatusSchema, req.body, res);
      if (!params || !body) {
        return;
      }
      const { sessionId } = params;
      const { status } = body;
      // Get user ID; must be present to modify session status
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({
          error: "Unauthorized: User ID required to update session status",
        });
      }

      // Verify session existence and access
      const session = await sessionService.getSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: "Session not found" });
      }

      // Remove anonymous/global session checks
      // const isGlobalSession = ...;
      // Add access control checks similar to other routes...
      if (session.userId !== userId) {
        return res
          .status(403)
          .json({ error: "Access denied - Not your session" });
      }
      // if (userId === "anonymous" ...) { ... } // Remove this block
      // if (userId === "anonymous" ...) { ... } // Remove this block
      // Global session probably shouldn't be archived/favorited? // Remove comment

      // Update the session metadata
      const updatedSession = await sessionService.updateSessionMetadata(
        sessionId,
        { status }
      );

      if (!updatedSession) {
        // This might happen if the session disappeared between check and update
        return res
          .status(404)
          .json({ error: "Session not found during update" });
      }

      res.json(updatedSession); // Return updated session
    } catch (error) {
      console.error("Error updating session status:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

/**
 * @route   PATCH /api/chat/sessions/:sessionId/folder
 * @desc    Move a session to a folder or remove from folder
 * @access  Private
 */
router.patch(
  "/sessions/:sessionId/folder",
  authMiddleware, requireApproved,
  async (req: Request, res: Response) => {
    try {
      const params = parseSchema(anySessionParamSchema, req.params, res);
      const body = parseSchema(sessionFolderSchema, req.body ?? {}, res);
      if (!params || !body) {
        return;
      }
      const { sessionId } = params;
      const { folderId } = body;
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      // Verify session ownership
      const session = await sessionService.getSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: "Session not found" });
      }
      if (session.userId !== userId) {
        return res.status(403).json({ error: "Access denied" });
      }

      // Prevent moving global sessions
      if (sessionId.startsWith("global-")) {
        return res.status(400).json({ error: "Cannot move global session to a folder" });
      }

      const { folderService } = await import("../services/folder.service");
      await folderService.moveSessionToFolder(sessionId, folderId ?? null);

      const updatedSession = await sessionService.getSession(sessionId);
      res.json(updatedSession);
    } catch (error: any) {
      if (error.message?.includes("not found")) {
        return res.status(404).json({ error: error.message });
      }
      console.error("Error moving session to folder:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

/**
 * @route   PATCH /api/chat/sessions/:sessionId/title
 * @desc    Rename a session
 * @access  Private
 */
router.patch(
  "/sessions/:sessionId/title",
  authMiddleware, requireApproved,
  async (req: Request, res: Response) => {
    try {
      const params = parseSchema(anySessionParamSchema, req.params, res);
      const body = parseSchema(sessionTitleSchema, req.body, res);
      if (!params || !body) {
        return;
      }
      const { sessionId } = params;
      const { title } = body;
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({ error: "Unauthorized" });
      }

      const session = await sessionService.getSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: "Session not found" });
      }
      if (session.userId !== userId) {
        return res.status(403).json({ error: "Access denied" });
      }

      const updated = await sessionService.updateSessionMetadata(sessionId, { title: title.trim() });
      if (!updated) {
        return res.status(404).json({ error: "Session not found during update" });
      }
      res.json(updated);
    } catch (error) {
      console.error("Error renaming session:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export default router;
