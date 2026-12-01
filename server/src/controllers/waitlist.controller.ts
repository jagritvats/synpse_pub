import { Router, Request, Response } from "express";
import { z } from "zod";
import WaitlistSignup from "../models/waitlist-signup.model";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("WaitlistController");
const router = Router();

const signupSchema = z.object({
  email: z.string().trim().email("Invalid email address").max(254),
});

// POST /api/waitlist/signup — public, no auth
router.post("/signup", async (req: Request, res: Response) => {
  try {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0].message });
    }

    const { email } = parsed.data;

    // Upsert so duplicate emails don't throw
    await WaitlistSignup.findOneAndUpdate(
      { email },
      { email },
      { upsert: true, new: true }
    );

    logger.info(`Waitlist signup: ${email}`);
    return res.status(200).json({ message: "You're on the list." });
  } catch (error) {
    logger.error("Waitlist signup error:", error);
    return res.status(500).json({ error: "Something went wrong. Try again." });
  }
});

export default router;
