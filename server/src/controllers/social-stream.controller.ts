import express, { Request, Response } from "express";
import { authTokenService } from "../services/auth-token.service";
import { userService } from "../services/user.service";
import { socialMessageBus } from "../services/social-message-bus";
import { SSEWrapper } from "../utils/sse.wrapper";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("SocialStreamController");
const router = express.Router();

/**
 * SSE endpoint for real-time social message delivery
 * GET /api/social/messages/stream?token=JWT
 *
 * Mounted BEFORE the auth-gated /api/social mount so it can handle its own
 * JWT auth via query param (EventSource can't set Authorization headers).
 */
router.get("/messages/stream", async (req: Request, res: Response) => {
  const token = req.query.token as string | undefined;

  if (!token) {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Unauthorized: No token provided" }));
    return;
  }

  let userId: string;
  try {
    const decoded = authTokenService.verifyAccessToken(token);
    if (decoded.tokenType && decoded.tokenType !== "access") {
      throw new Error("Invalid token type");
    }
    const user = await userService.findUserById(decoded.id);
    if (!user) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized: User not found" }));
      return;
    }
    if (user.role !== "admin" && user.status !== "approved") {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Account not approved" }));
      return;
    }
    userId = String(user._id);
  } catch (e: unknown) {
    const errorMessage = e instanceof Error ? e.message : String(e);
    logger.warn(`Social SSE auth failed: ${errorMessage}`);
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({ error: `Unauthorized: Invalid token (${errorMessage})` })
    );
    return;
  }

  const sse = new SSEWrapper(`social-${userId}-${Date.now()}`, userId);
  if (!sse.init(req, res)) {
    return;
  }

  const unsubscribe = socialMessageBus.subscribe(userId, (payload) => {
    sse.send(payload, payload.type);
  });

  req.on("close", () => {
    unsubscribe();
  });
});

export default router;
