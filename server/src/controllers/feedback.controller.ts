import { Router, Request, Response } from "express";
import { z } from "zod";
import { authMiddleware } from "../middlewares/auth.middleware";
import { userService } from "../services/user.service";
import { Feedback } from "../models/feedback.model";
import { parseSchema } from "../utils/validation";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("FeedbackController");
const router = Router();

const submitFeedbackSchema = z.object({
  type: z.enum(["bug", "feedback", "feature-request", "contact"]),
  subject: z.string().trim().min(1, "Subject is required").max(200),
  description: z.string().trim().min(1, "Description is required").max(5000),
});

router.use(authMiddleware);

/**
 * POST /api/feedback — Submit feedback (authenticated user)
 * Email is resolved server-side from the user's verified account, never from body.
 */
router.post("/", async (req: Request, res: Response) => {
  try {
    const parsed = parseSchema(submitFeedbackSchema, req.body, res);
    if (!parsed) return;

    const user = await userService.findUserById(req.user!.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const feedback = await Feedback.create({
      userId: req.user!.id,
      email: user.email,
      type: parsed.type,
      subject: parsed.subject,
      description: parsed.description,
    });

    logger.info(`Feedback submitted by user ${req.user!.id}: ${parsed.type}`);
    res.status(201).json({ message: "Feedback submitted successfully", feedback });
  } catch (error) {
    logger.error("Failed to submit feedback:", error);
    res.status(500).json({ message: "Failed to submit feedback" });
  }
});

export default router;
