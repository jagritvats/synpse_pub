import { Router, Request, Response } from "express";
import { authMiddleware, requireApproved } from "../middlewares/auth.middleware";
import { notificationService } from "../services/notification.service";
import {
  WinbackAttempt,
  WinbackClickChannel,
} from "../models/winback-attempt.model";

const router = Router();

const ALLOWED_CLICK_CHANNELS: WinbackClickChannel[] = [
  "webPush",
  "mobilePush",
  "telegram",
  "unknown",
];

// Device token registration can happen immediately after mobile auth.
// Delivery and web subscription surfaces stay approval-gated.
router.use(authMiddleware);

// Subscribe to push notifications
router.post(
  "/subscribe",
  requireApproved,
  async (req: Request, res: Response) => {
    try {
      const { subscription } = req.body;
      if (!subscription?.endpoint || !subscription?.keys) {
        res.status(400).json({ error: "Invalid subscription object" });
        return;
      }

      const userId = req.user!.id;
      const userAgent = req.headers["user-agent"] || "";

      await notificationService.subscribe(userId, subscription, userAgent);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Push subscribe error:", error);
      res.status(500).json({ error: "Failed to subscribe" });
    }
  }
);

// Unsubscribe
router.post(
  "/unsubscribe",
  requireApproved,
  async (req: Request, res: Response) => {
    try {
      const { endpoint } = req.body;
      if (!endpoint) {
        res.status(400).json({ error: "Endpoint required" });
        return;
      }

      await notificationService.unsubscribe(endpoint);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Push unsubscribe error:", error);
      res.status(500).json({ error: "Failed to unsubscribe" });
    }
  }
);

// Get VAPID public key (needed by frontend to create push subscription)
router.get(
  "/vapid-public-key",
  requireApproved,
  (req: Request, res: Response) => {
    res.json({
      key: process.env.VAPID_PUBLIC_KEY || "",
      configured: notificationService.isConfigured(),
    });
  }
);

/**
 * POST /api/notifications/winback/click
 * Body: { trackingToken: string, channel?: "webPush"|"mobilePush"|"telegram"|"unknown" }
 *
 * Records a click on a win-back notification when the user opens the artifact
 * deep-link with `?wb=<token>`. Idempotent (first click is attributed; later
 * opens only bump the counter). Silently no-ops if the token doesn't match or
 * doesn't belong to the calling user — never throws to the client.
 */
router.post("/winback/click", async (req: Request, res: Response) => {
  try {
    const { trackingToken, channel } = req.body || {};
    if (typeof trackingToken !== "string" || !trackingToken.trim()) {
      return res.status(400).json({ error: "trackingToken required" });
    }
    const safeChannel: WinbackClickChannel =
      typeof channel === "string" &&
      (ALLOWED_CLICK_CHANNELS as string[]).includes(channel)
        ? (channel as WinbackClickChannel)
        : "unknown";

    const userId = req.user!.id;
    const attempt = await WinbackAttempt.findOne({
      trackingToken: trackingToken.trim(),
    }).select("_id userId clickedAt");

    // Silently succeed on miss / cross-user attempt — we don't want to
    // expose token validity, and the client doesn't care either way.
    if (!attempt || attempt.userId !== userId) {
      return res.json({ ok: true });
    }

    if (!attempt.clickedAt) {
      // First-click attribution: set timestamp + channel, increment counter.
      await WinbackAttempt.updateOne(
        { _id: attempt._id, clickedAt: { $exists: false } },
        {
          $set: { clickedAt: new Date(), clickChannel: safeChannel },
          $inc: { clickCount: 1 },
        }
      );
    } else {
      // Subsequent opens just bump the counter.
      await WinbackAttempt.updateOne(
        { _id: attempt._id },
        { $inc: { clickCount: 1 } }
      );
    }
    res.json({ ok: true });
  } catch (error: any) {
    console.error("Win-back click tracking error:", error);
    // Never throw — analytics shouldn't break the artifact page.
    res.json({ ok: true });
  }
});

// Register a native device token (FCM/APNs) from Capacitor apps
router.post("/register-device", async (req: Request, res: Response) => {
  try {
    const { token, platform } = req.body;
    if (!token || !["android", "ios"].includes(platform)) {
      res.status(400).json({ error: "Valid token and platform (android|ios) required" });
      return;
    }

    await notificationService.registerDevice(req.user!.id, token, platform);
    res.json({ success: true });
  } catch (error: any) {
    console.error("Device registration error:", error);
    res.status(500).json({ error: "Failed to register device" });
  }
});

export default router;
