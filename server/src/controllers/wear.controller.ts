import { Request, Response, Router } from "express";
import { sessionService } from "../services/session.service";

const router = Router();

router.post("/session/init", async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User ID required to initialize Wear OS session" });
    }

    const session = await sessionService.ensureWearOsSession(userId);
    res.json({
      sessionId: session._id,
      lastActivity: session.lastActivity,
    });
  } catch (error) {
    console.error("Error initializing Wear OS session:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
