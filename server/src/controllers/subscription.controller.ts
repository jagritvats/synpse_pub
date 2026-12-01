import { Router, Request, Response } from "express";
import {
  authMiddleware,
  requireApproved,
} from "../middlewares/auth.middleware";
import { googlePlayBillingService } from "../services/google-play-billing.service";
import { webSubscriptionService } from "../services/web-subscription.service";
import Waitlist from "../models/waitlist.model";

const router = Router();

// Razorpay webhooks are unauthenticated and verified via webhook secret.
router.post("/razorpay/webhook", async (req: Request, res: Response) => {
  try {
    const rawBody = (req as any).rawBody as Buffer | undefined;
    if (!rawBody) {
      res.status(400).json({ error: "Missing raw request body" });
      return;
    }

    await webSubscriptionService.handleRazorpayWebhook(
      rawBody,
      req.headers["x-razorpay-signature"] as string | undefined,
      req.headers["x-razorpay-event-id"] as string | undefined
    );

    res.status(200).json({ received: true });
  } catch (error: any) {
    console.error("Razorpay webhook error:", error);
    res.status(400).json({ error: error.message });
  }
});

// Google Play RTDN webhook
router.post(
  "/google-play/notification",
  async (req: Request, res: Response) => {
    try {
      await googlePlayBillingService.verifyRTDNPushAuthorization(
        req.headers.authorization
      );

      const pubsubMessage = req.body?.message;
      if (!pubsubMessage?.data) {
        res.status(400).json({ error: "Invalid Pub/Sub message" });
        return;
      }

      const decoded = JSON.parse(
        Buffer.from(pubsubMessage.data, "base64").toString("utf8")
      );

      await googlePlayBillingService.handleRTDN(
        decoded,
        pubsubMessage.messageId || pubsubMessage.message_id
      );
      res.status(200).json({ received: true });
    } catch (err: any) {
      console.error("Google Play RTDN error:", err.message);
      const status =
        err.message?.includes("not configured")
          ? 503
          : err.message?.includes("bearer token") ||
            err.message?.includes("push identity")
          ? 401
          : 500;
      res.status(status).json({ error: err.message });
    }
  }
);

router.use(authMiddleware, requireApproved);

router.get("/status", async (req: Request, res: Response) => {
  try {
    const status = await webSubscriptionService.getSubscriptionStatus(
      req.user!.id
    );
    res.json(status);
  } catch (error: any) {
    console.error("Subscription status error:", error);
    res.status(500).json({ error: error.message });
  }
});

router.post("/join-waitlist", async (req: Request, res: Response) => {
  try {
    const result = await webSubscriptionService.joinWaitlist(
      req.user!.id,
      req.body?.plan
    );

    res.json({ joined: true, ...result });
  } catch (error: any) {
    console.error("Join waitlist error:", error);
    res.status(400).json({ error: error.message });
  }
});

router.get("/waitlist-status", async (req: Request, res: Response) => {
  try {
    const entries = await Waitlist.find({ userId: req.user!.id })
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      onWaitlist: entries.length > 0,
      waitlistedPlans: entries.map((entry) => entry.plan),
      entries: entries.map((entry) => ({
        email: entry.email,
        plan: entry.plan,
        joinedAt: entry.createdAt,
      })),
    });
  } catch (error: any) {
    console.error("Waitlist status error:", error);
    res.status(500).json({ error: error.message });
  }
});

router.post("/razorpay/create", async (req: Request, res: Response) => {
  try {
    const result = await webSubscriptionService.createRazorpaySubscription({
      userId: req.user!.id,
      plan: req.body?.plan,
      currency: req.body?.currency,
    });

    res.json(result);
  } catch (error: any) {
    console.error("Create Razorpay subscription error:", error);
    res.status(400).json({ error: error.message });
  }
});

router.post("/razorpay/verify", async (req: Request, res: Response) => {
  try {
    const { razorpay_payment_id, razorpay_subscription_id, razorpay_signature } =
      req.body || {};

    if (
      !razorpay_payment_id ||
      !razorpay_subscription_id ||
      !razorpay_signature
    ) {
      res.status(400).json({
        error:
          "razorpay_payment_id, razorpay_subscription_id, and razorpay_signature are required",
      });
      return;
    }

    const result = await webSubscriptionService.verifyRazorpaySubscription({
      userId: req.user!.id,
      paymentId: razorpay_payment_id,
      subscriptionId: razorpay_subscription_id,
      signature: razorpay_signature,
    });

    res.json(result);
  } catch (error: any) {
    console.error("Verify Razorpay subscription error:", error);
    res.status(400).json({ error: error.message });
  }
});

router.post("/cancel", async (req: Request, res: Response) => {
  try {
    const result = await webSubscriptionService.cancelSubscription(req.user!.id);
    res.json(result);
  } catch (error: any) {
    console.error("Cancel subscription error:", error);
    res.status(400).json({ error: error.message });
  }
});

router.post("/google-play/verify", async (req: Request, res: Response) => {
  try {
    if (!googlePlayBillingService.isConfigured()) {
      res.status(503).json({ error: "Google Play Billing not configured" });
      return;
    }

    const { purchaseToken, subscriptionId } = req.body;
    if (!purchaseToken || !subscriptionId) {
      res
        .status(400)
        .json({ error: "purchaseToken and subscriptionId required" });
      return;
    }

    const result = await googlePlayBillingService.verifyAndActivate(
      req.user!.id,
      subscriptionId,
      purchaseToken
    );

    res.json(result);
  } catch (error: any) {
    console.error("Google Play verify error:", error);
    res.status(500).json({ error: error.message });
  }
});

export default router;
