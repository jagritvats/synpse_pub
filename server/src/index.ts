import express, { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import cors from "cors";
import dotenv from "dotenv";
import morgan from "morgan";
import helmet from "helmet";
import path from "path";

// Load environment variables
dotenv.config();

// Import Middleware
import { errorHandler } from "./middlewares/error.middleware"; // Use specific error handler
import { authMiddleware, requireApproved } from "./middlewares/auth.middleware";

// Import service singletons to initialize them (and potentially use them)
import { actionManager } from "./services/action-manager.service";
import { aiActionSuggester } from "./services/ai-action-suggester.service";
import { contextService } from "./services/context.service";
import { memoryService } from "./services/memory.service";
import { aiService } from "./services/ai.service";
import { mongoVectorDbService } from "./services/mongo-vector-db.service";
import { socialService } from "./services/social.service";
import { connectToDatabase, databaseService } from "./config/mongodb";
import { initScheduler } from "./services/scheduler.service"; // Import scheduler init
import { telegramBotManager } from "./services/telegram/telegram-bot-manager"; // Import telegram bot manager
import { actionLogService } from "./services/action-log.service";
import { companionThinkingService } from "./services/companion-thinking.service"; // Import companion thinking service
import { summaryService } from "./services/summary.service"; // Import summary service
import { memoryConsolidationService } from "./services/memory-consolidation.service"; // Import memory consolidation
import { journalGenerationService } from "./services/journal-generation.service"; // Scheduled journal generation (daily + weekly)
import { winbackService } from "./services/winback.service"; // Re-engagement loop for dormant users (short-term tier)
import { longTermWinbackService } from "./services/long-term-winback.service"; // Re-engagement loop for deeply dormant users (3-month tier)
import {
  getCompanionBridgeRouter,
  startCompanionBridge,
  stopCompanionBridge,
} from "./companion-bridge"; // AIRI desktop-companion bridge (feature-flagged, additive)

// Import Controllers (containing routes)
import healthRoutes from "./controllers/dev/health.controller";
import userRoutes from "./controllers/user.controller";
import authRoutes from "./controllers/auth.controller";
import chatRoutes from "./controllers/chat.controller";
import folderRoutes from "./controllers/folder.controller";
import aiParametersRoutes from "./controllers/dev/ai-parameters.controller";
import serendipityRoutes from "./controllers/serendipity.controller"; // Uncommented and path confirmed
import memoryRoutes from "./controllers/memory.controller";
import contextRoutes from "./controllers/context.controller";
import schedulerRoutes from "./controllers/dev/scheduler.controller"; // Corrected path
import actionManagerRoutes from "./controllers/dev/action-manager.controller";
import companionStateRoutes from "./controllers/dev/companion-state.controller";
import socialRoutes from "./controllers/social.controller";
import socialStreamRoutes from "./controllers/social-stream.controller";
import socialGraphRoutes from "./controllers/social-graph.controller";
import knowledgeGraphRoutes from "./controllers/knowledge-graph.controller";
import actionRoutes from "./controllers/action.controller"; // Corrected path (removed dev/)
import triggerRoutes from "./controllers/dev/triggers.controller";

import telegramRoutes from "./controllers/dev/telegram.controller";
import vectorDbRoutes from "./controllers/vector-db.controller"; // Added import
import notionRoutes from "./controllers/dev/notion.controller";
import { timelineController as timelineRoutes } from "./controllers/dev/timeline.controller"; // Use named import
import userStateRoutes from "./controllers/user-state.controller"; // Import user state routes
import telegramSchedulerRoutes from "./controllers/telegram/telegram-scheduler.controller";
import telegramIntegrationRoutes from "./controllers/telegram/telegram-integration.controller";
import companionThinkingRoutes from "./controllers/dev/companion-thinking.controller"; // Import companion thinking routes
import summaryRoutes from "./controllers/dev/summary.controller"; // Import summary routes
import dailyReflectionDevRoutes from "./controllers/dev/daily-reflection.controller"; // Daily reflection dev/test route
import adminRoutes from "./controllers/admin.controller"; // Import admin routes
import adminAiExtractionRoutes from "./controllers/admin-ai-extraction.controller"; // Admin AI-extraction dry-run tool
import adminAISessionsRoutes from "./controllers/admin-ai-sessions.controller"; // Admin AI session inspector
import appConfigRoutes from "./controllers/app-config.controller"; // Import app config routes
import wearRoutes from "./controllers/wear.controller";
import notificationRoutes from "./controllers/notification.controller"; // Import notification routes
import subscriptionRoutes from "./controllers/subscription.controller"; // Import subscription routes
import waitlistRoutes from "./controllers/waitlist.controller"; // Import waitlist routes
import accountDeletionRoutes from "./controllers/account-deletion.controller"; // Import account deletion routes

// Import admin/plan services for startup
import { planService } from "./services/plan.service";
import { adminService } from "./services/admin.service";
import { googlePlayBillingService } from "./services/google-play-billing.service";

// Import the telegram scheduler service
import { telegramSchedulerService } from "./services/telegram/telegram-scheduler.service";

// Import EventBus
import { initializeEventBus, shutdownEventBus, eventBus } from "./events";

// Validate required environment variables
if (!process.env.JWT_SECRET) {
  console.error("FATAL: JWT_SECRET environment variable is not set. Exiting.");
  process.exit(1);
}

// Create Express application
const app = express();
const port = process.env.PORT || 3000; // Use PORT from env, fallback to 3000

// Trust proxy (Nginx) — required for secure cookies and correct req.ip behind reverse proxy
app.set("trust proxy", 1);

// Apply middleware
app.use(helmet({ contentSecurityPolicy: false })); // Kept CSP false based on app.ts

// Companion bridge is a local-first, loopback-only + token-gated surface consumed
// by the AIRI desktop companion, whose Electron renderer has its OWN origin
// (vite dev server, or file:///null in a packaged build) — not localhost:3000.
// Give that path permissive CORS BEFORE the global policy below, so its preflight
// (which the global cors() would otherwise answer without an Allow-Origin header,
// surfacing as "Failed to fetch" in AIRI) reflects the caller's origin.
// Helmet's default Cross-Origin-Resource-Policy is same-origin, which Chromium
// enforces even when Allow-Origin is set, so the renderer still cannot read the
// body. cross-origin lifts that for this path only. Safe because the bridge
// enforces loopback + a static token itself.
app.use("/api/companion-bridge", (_req, res, next) => {
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  next();
});
app.use("/api/companion-bridge", cors({ origin: true, credentials: true }));

app.use(cors({
  origin: process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(",").map((o) => o.trim())
    : ["http://localhost:3000"],
  credentials: true,
}));
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as any).rawBody = Buffer.from(buf);
    },
  })
);
app.use(express.urlencoded({ extended: true })); // Added from app.ts
app.use(morgan("dev"));

// Mount Controller Routes
app.use("/api/health", healthRoutes);
app.use("/api/users", userRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/folders", folderRoutes);
app.use("/api/ai-parameters", authMiddleware, requireApproved, aiParametersRoutes);
app.use("/api/serendipity", authMiddleware, requireApproved, serendipityRoutes);
app.use("/api/memories", authMiddleware, requireApproved, memoryRoutes);
app.use("/api/context", authMiddleware, requireApproved, contextRoutes);
app.use("/api/scheduler", authMiddleware, requireApproved, schedulerRoutes);
app.use("/api/action-manager", authMiddleware, requireApproved, actionManagerRoutes);
import { requirePlanFeature } from "./middlewares/rate-limit.middleware";
// SSE stream is mounted first with its own inline JWT-via-query auth
// (EventSource cannot set Authorization headers).
app.use("/api/social", socialStreamRoutes);
app.use("/api/social", authMiddleware, requireApproved, requirePlanFeature("social"), socialRoutes);
app.use("/api/social-graph", authMiddleware, requireApproved, socialGraphRoutes);
app.use("/api/knowledge-graph", authMiddleware, requireApproved, knowledgeGraphRoutes);
app.use("/api/actions", authMiddleware, requireApproved, actionRoutes);
app.use("/api/triggers", authMiddleware, requireApproved, triggerRoutes);

app.use("/api/telegram", authMiddleware, requireApproved, requirePlanFeature("telegram"), telegramRoutes);
app.use("/api/wear", authMiddleware, requireApproved, wearRoutes);
app.use("/api/vector-db", authMiddleware, requireApproved, vectorDbRoutes);
app.use("/api/notion", authMiddleware, requireApproved, notionRoutes);
app.use("/api/user-state", authMiddleware, requireApproved, userStateRoutes);
app.use("/api/telegram/scheduler", authMiddleware, requireApproved, telegramSchedulerRoutes);
app.use("/api/telegram/integration", authMiddleware, requireApproved, requirePlanFeature("telegram"), telegramIntegrationRoutes);
app.use("/api/dev/companion-thinking", authMiddleware, requireApproved, requirePlanFeature("thinking"), companionThinkingRoutes);
app.use("/api/dev/summary", summaryRoutes); // Mount summary routes
app.use("/api/dev/daily-reflection", dailyReflectionDevRoutes); // Daily reflection dev/test route (admin-gated)
app.use("/api/admin", adminRoutes); // Mount admin routes
app.use("/api/admin/ai-extraction", adminAiExtractionRoutes); // Admin dry-run tool
app.use("/api/admin/ai-sessions", adminAISessionsRoutes); // Admin AI session inspector
app.use("/api/app-config", appConfigRoutes); // Mount user-facing app config routes
import feedbackRoutes from "./controllers/feedback.controller";
app.use("/api/feedback", feedbackRoutes); // Mount user feedback route
app.use("/api/notifications", notificationRoutes); // Mount notification routes
app.use("/api/subscription", subscriptionRoutes); // Mount subscription routes
app.use("/api/waitlist", waitlistRoutes); // Public waitlist signup (no auth)
app.use("/api/account-deletion", accountDeletionRoutes); // Account deletion (mixed auth: public request + admin endpoints)

// Companion state routes - mount at both /api/companion-state and /api/dev/companion-state for compatibility
app.use("/api/companion-state", authMiddleware, requireApproved, companionStateRoutes);

// Activity routes
import activityApiRoutes from "./routes/activity.routes";
app.use("/api/activities", authMiddleware, requireApproved, activityApiRoutes);

// Artifact/Journal routes
import artifactRoutes from "./controllers/artifact.controller";
app.use("/api/artifacts", authMiddleware, requireApproved, artifactRoutes);

// Plans endpoint (requires auth + approval)
app.get("/api/plans", authMiddleware, requireApproved, async (req, res) => {
  try {
    const plans = await planService.getAllPlans();
    res.json(plans);
  } catch (error) {
    console.error("Error fetching plans:", error);
    res.status(500).json({ error: "Failed to fetch plans" });
  }
});

// Companion bridge (AIRI desktop companion) — feature-flagged + loopback-only.
// Mounted under the /api convention; OpenAI-compatible base URL for AIRI is
// http://localhost:5000/api/companion-bridge/v1 . Bridge has its own loopback +
// optional static-token guard (no JWT) since it is a local-first surface.
const companionBridgeRouter = getCompanionBridgeRouter();
if (companionBridgeRouter) {
  app.use("/api/companion-bridge", companionBridgeRouter);
  console.log("Companion bridge router mounted at /api/companion-bridge");
}

// Development routes
app.use("/api/timeline", authMiddleware, requireApproved, timelineRoutes);

// Serve uploaded images — auth-gated via header OR ?token= query param
// (img tags can't send headers, so query param is needed like SSE does)
app.use("/uploads", async (req: Request, res: Response, next: NextFunction) => {
  // Try Authorization header first, then ?token= query param
  const headerToken = req.headers.authorization?.replace("Bearer ", "");
  const queryToken = req.query.token as string;
  const token = headerToken || queryToken;

  if (!token) {
    return res.status(401).json({ error: "Authentication required" });
  }

  let decoded: any;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET!);
  } catch {
    return res.status(401).json({ error: "Invalid token" });
  }

  // Verify user exists and is approved + email verified
  try {
    const { userService } = await import("./services/user.service");
    const user = await userService.findUserById(decoded.id);
    if (!user) {
      return res.status(401).json({ error: "User not found" });
    }
    if (user.role !== "admin") {
      if (user.status !== "approved") {
        return res.status(403).json({ error: "Account not approved" });
      }
      if (!user.emailVerified) {
        return res.status(403).json({ error: "Email not verified" });
      }
    }
  } catch {
    return res.status(500).json({ error: "Failed to verify user status" });
  }

  // Prevent directory traversal
  const basePath = path.resolve(process.env.IMAGE_STORAGE_PATH || "./data/uploads");
  const filePath = path.resolve(basePath, req.path.replace(/^\//, ""));
  if (!filePath.startsWith(basePath)) {
    return res.status(403).json({ error: "Forbidden" });
  }

  res.sendFile(filePath, (err) => {
    if (err && !res.headersSent) {
      res.status(404).json({ error: "Not found" });
    }
  });
});

// JSON 404 for any unmatched /api/* route. Without this, Express's default
// HTML 404 ("Cannot POST /api/...") reaches the frontend, which expects JSON
// and surfaces a generic "Failed" toast that hides the real cause.
app.use("/api", (req: Request, res: Response) => {
  res.status(404).json({
    error: "Not Found",
    message: `Route ${req.method} ${req.originalUrl} does not exist`,
    method: req.method,
    path: req.originalUrl,
  });
});

// Global error handler (from old index.ts, using imported handler)
app.use(errorHandler);

// Start the server
app.listen(port, () => {
  console.log(`Server running on port ${port}`);
  console.log(`http://localhost:${port}`); // Log link from old index.ts

  // Connect to MongoDB (from app.ts)
  connectToDatabase()
    .then(async () => {
      console.log("MongoDB connection established successfully");
      // Seed default plans and ensure admin exists
      await planService.seedDefaultPlans();
      await adminService.ensureAdminExists();
      console.log("Plan configs and admin bootstrap complete");

      // Initialize scheduler — restores pending task timers from DB
      await initScheduler();

      // Initialize EventBus after MongoDB is ready
      try {
        await initializeEventBus();
        console.log(`EventBus initialized (mode: ${eventBus.getMode()})`);
      } catch (eventBusErr) {
        console.error("EventBus initialization failed (will use sync mode):", eventBusErr);
        // Not fatal — SyncEventBus is the fallback
      }

      // Restore per-user Telegram bot instances from DB
      try {
        await telegramBotManager.restoreBotsFromDB();
        console.log("Per-user Telegram bots restored from database");
      } catch (err) {
        console.error("Failed to restore Telegram bots:", err);
      }

      // Start the Telegram scheduler service after DB is connected
      telegramSchedulerService.start();
      console.log("Telegram scheduler service started (after DB connection)");

      // Start memory consolidation service (4h cycle)
      memoryConsolidationService.start();
      console.log("Memory consolidation service started (after DB connection)");

      // Start scheduled journal generation (15-min poll; daily + weekly cadence)
      journalGenerationService.start();
      console.log("Journal generation service started (after DB connection)");

      // Start win-back outreach scheduler (hourly tick; gated by AppSettings.winback.enabled)
      winbackService.start();
      console.log("Win-back service started (after DB connection)");

      // Start long-term win-back scheduler (hourly tick; AppSettings.winbackLongTerm.enabled)
      longTermWinbackService.start();
      console.log("Long-term win-back service started (after DB connection)");

      // Keep Google Play subscriptions fresh when RTDN is unavailable or missed.
      googlePlayBillingService.startFallbackReconciliation();

      // Start the companion bridge (AIRI) AFTER DB — identity/session resolution
      // and turns touch Mongo. No-op unless COMPANION_BRIDGE_ENABLED=true.
      try {
        await startCompanionBridge();
      } catch (bridgeErr) {
        console.error("Companion bridge failed to start:", bridgeErr);
      }
    })
    .catch((err) => {
      console.error("Initial MongoDB connection failed:", err);
      console.log("Services will use in-memory fallback where available");
    });

  // Set up database service event listeners for ongoing monitoring (from app.ts)
  databaseService.on("error", (err) => {
    console.error("MongoDB connection error:", err);
  });
  databaseService.on("disconnected", () => {
    console.warn("MongoDB disconnected - services will use in-memory fallback");
  });
  databaseService.on("reconnected", () => {
    console.log("MongoDB reconnected - resuming normal operation");
  });
  databaseService.on("maxReconnectAttemptsReached", () => {
    console.error(
      "MongoDB max reconnect attempts reached - check database server"
    );
  });

  // Register the AI action suggester (commented out in app.ts, kept commented)
  // actionManager.registerDefaultActions(aiActionSuggester);
  // console.log("Registered AI action suggester with action manager");

  // Enable companion thinking service by default unless explicitly disabled
  if (process.env.DISABLE_COMPANION_THINKING !== "true") {
    companionThinkingService.setEnabled(true);
    console.log("Companion thinking service enabled");
  } else {
    companionThinkingService.setEnabled(false);
    console.log("Companion thinking service disabled by configuration");
  }

  // Enable user summary service by default
  summaryService.setEnabled(true);
  console.log("User summary service enabled");
});

// Graceful shutdown handler
async function gracefulShutdown(signal: string) {
  console.log(`\n${signal} received — starting graceful shutdown...`);
  try {
    await telegramBotManager.stopAllBots();
    console.log("All Telegram bots stopped");
  } catch (err) {
    console.error("Error stopping Telegram bots:", err);
  }
  memoryConsolidationService.stop();
  console.log("Memory consolidation service stopped");
  journalGenerationService.stop();
  console.log("Journal generation service stopped");
  winbackService.stop();
  console.log("Win-back service stopped");
  longTermWinbackService.stop();
  console.log("Long-term win-back service stopped");
  googlePlayBillingService.stopFallbackReconciliation();
  console.log("Google Play fallback reconciliation stopped");
  try {
    await stopCompanionBridge();
    console.log("Companion bridge stopped");
  } catch (err) {
    console.error("Error stopping companion bridge:", err);
  }
  try {
    await shutdownEventBus();
    console.log("EventBus shut down");
  } catch (err) {
    console.error("Error shutting down EventBus:", err);
  }
  process.exit(0);
}

process.on("SIGINT", () => gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));

// Handle unhandled promise rejections (from old index.ts)
process.on("unhandledRejection", (err: Error) => {
  console.error("Unhandled Promise Rejection:", err);
  // Consider more robust handling like logging service or graceful shutdown
});

// Handle uncaught exceptions (from old index.ts)
process.on("uncaughtException", (err: Error) => {
  console.error("Uncaught Exception:", err);
  // It's generally recommended to exit after an uncaught exception
  process.exit(1);
});

// Export action-related services
export { actionManager } from "./services/action-manager.service";
export { actionLogService } from "./services/action-log.service";

export default app;
