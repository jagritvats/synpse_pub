import { google } from "googleapis";
import { Types } from "mongoose";
import User from "../models/user.model";
import {
  SubscriptionRecord,
  SubscriptionRecordStatus,
} from "../models/subscription-record.model";
import { WebhookEvent } from "../models/webhook-event.model";
import { subscriptionService } from "./subscription.service";
import { loggerFactory } from "../utils/logger.service";
import { OAuth2Client } from "google-auth-library";

const logger = loggerFactory.getLogger("GooglePlayBilling");

/** Map Google Play subscription product IDs to backend plan names */
const PRODUCT_TO_PLAN: Record<string, "pro" | "max"> = {
  pro_monthly: "pro",
  max_monthly: "max",
};

const OPEN_GOOGLE_PLAY_RECORD_STATUSES: SubscriptionRecordStatus[] = [
  "created",
  "authenticated",
  "active",
  "pending",
  "cancel_requested",
];
const STATUS_READ_RECONCILE_STALE_MS = 10 * 60 * 1000;
const BACKGROUND_RECONCILE_INTERVAL_MS = 60 * 60 * 1000;
const BACKGROUND_RECONCILE_BATCH_SIZE = 100;

interface GooglePlayRTDNMessage {
  subscriptionNotification?: {
    purchaseToken: string;
    subscriptionId: string;
    notificationType: number;
  };
  testNotification?: Record<string, unknown>;
}

class GooglePlayBillingService {
  private androidPublisher: ReturnType<typeof google.androidpublisher> | null = null;
  private pubSubTokenVerifier = new OAuth2Client();
  private backgroundReconcileTimer: NodeJS.Timeout | null = null;
  private backgroundReconcileRunning = false;
  private packageName: string;

  constructor() {
    this.packageName = process.env.GOOGLE_PLAY_PACKAGE_NAME || "com.synapy.app";

    const serviceAccountJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    if (serviceAccountJson) {
      try {
        const credentials = JSON.parse(serviceAccountJson);
        const auth = new google.auth.GoogleAuth({
          credentials,
          scopes: ["https://www.googleapis.com/auth/androidpublisher"],
        });

        this.androidPublisher = google.androidpublisher({
          version: "v3",
          auth,
        });

        logger.info("Google Play Billing service initialized");
      } catch (err) {
        logger.error("Failed to initialize Google Play Billing:", err);
      }
    } else {
      logger.warn(
        "GOOGLE_PLAY_SERVICE_ACCOUNT_JSON not set — Google Play Billing verification disabled"
      );
    }
  }

  isConfigured(): boolean {
    return !!this.androidPublisher;
  }

  /**
   * RTDN is the fast path. This sweep keeps Google Play state moving when
   * Pub/Sub is unavailable or a notification is missed.
   */
  startFallbackReconciliation(): void {
    if (!this.androidPublisher || this.backgroundReconcileTimer) {
      return;
    }

    void this.reconcileOpenSubscriptionsBatch();
    this.backgroundReconcileTimer = setInterval(() => {
      void this.reconcileOpenSubscriptionsBatch();
    }, BACKGROUND_RECONCILE_INTERVAL_MS);
    this.backgroundReconcileTimer.unref?.();

    logger.info("Google Play fallback subscription reconciliation started");
  }

  stopFallbackReconciliation(): void {
    if (!this.backgroundReconcileTimer) {
      return;
    }

    clearInterval(this.backgroundReconcileTimer);
    this.backgroundReconcileTimer = null;
  }

  /**
   * Verify a subscription purchase with Google Play and activate the user's plan.
   */
  async verifyAndActivate(
    userId: string,
    subscriptionId: string,
    purchaseToken: string
  ): Promise<{ verified: boolean; plan: string }> {
    if (!this.androidPublisher) {
      throw new Error("Google Play Billing not configured");
    }

    // Block dual-billing across providers — fail fast if user has an open
    // Razorpay subscription. (The standard cross-provider check.)
    const open = await subscriptionService.hasAnyOpenSubscription(userId);
    if (open.open && open.source === "razorpay") {
      throw new Error(
        "User has an open web subscription. Cancel it before subscribing via Google Play."
      );
    }

    // Verify with Google Play Developer API v2
    const response =
      await this.androidPublisher.purchases.subscriptionsv2.get({
        packageName: this.packageName,
        token: purchaseToken,
      });

    const subscription = response.data;
    const state = subscription.subscriptionState;
    const productId = this.getVerifiedProductId(subscription, subscriptionId);
    const plan = PRODUCT_TO_PLAN[productId];

    logger.info(
      `Google Play subscription ${subscriptionId} state: ${state} for user ${userId}`
    );

    if (
      state !== "SUBSCRIPTION_STATE_ACTIVE" &&
      state !== "SUBSCRIPTION_STATE_IN_GRACE_PERIOD"
    ) {
      throw new Error(
        `Subscription is not active (state: ${state})`
      );
    }

    // Persist provider truth before mutating entitlement. A retry can safely
    // reconcile this record even if plan update or acknowledgement fails.
    await this.upsertRecord({
      userId,
      plan,
      purchaseToken,
      subscription,
      productId,
      eventSource: "google-play:verify",
    });

    // RTDN lookup needs the purchase token as soon as this account has claimed
    // the verified Play purchase.
    await User.findByIdAndUpdate(userId, {
      googlePlayPurchaseToken: purchaseToken,
    });

    // Update user plan only after the verified purchase is durably associated
    // with the account.
    await subscriptionService.updateUserPlan(userId, plan, "google-play");

    // Entitlement has been granted. Acknowledge on the trusted backend so the
    // purchase is not left dependent on the mobile process staying alive.
    await this.acknowledgeSubscription(productId, purchaseToken);

    return { verified: true, plan };
  }

  private getVerifiedProductId(
    subscription: any,
    requestedProductId: string
  ): keyof typeof PRODUCT_TO_PLAN {
    const verifiedProductId = this.getSupportedProductId(subscription);
    if (!verifiedProductId) {
      throw new Error("Google Play purchase is not for a supported subscription product");
    }

    if (requestedProductId !== verifiedProductId) {
      logger.warn(
        `Google Play purchase client product mismatch: requested=${requestedProductId} verified=${verifiedProductId}`
      );
    }

    return verifiedProductId;
  }

  private async acknowledgeSubscription(
    productId: string,
    purchaseToken: string
  ): Promise<void> {
    if (!this.androidPublisher) {
      throw new Error("Google Play Billing not configured");
    }

    try {
      await this.androidPublisher.purchases.subscriptions.acknowledge({
        packageName: this.packageName,
        subscriptionId: productId,
        token: purchaseToken,
      });
    } catch (error: any) {
      const status = error?.response?.status ?? error?.code;
      if (status === 409) {
        logger.debug(`Google Play subscription already acknowledged: ${productId}`);
        return;
      }

      throw error;
    }
  }

  /**
   * Upsert a SubscriptionRecord for the given Google Play purchase. Currency
   * is inferred from `regionalConfigs[0]` when present, otherwise falls back
   * to "USD" as a placeholder.
   */
  private async assertPurchaseTokenOwner(
    userId: string,
    purchaseToken: string
  ): Promise<void> {
    const existing = await SubscriptionRecord.findOne({
      provider: "google-play",
      providerSubscriptionId: purchaseToken,
    })
      .select("userId")
      .lean();

    if (existing && String(existing.userId) !== userId) {
      throw new Error("Google Play purchase is already linked to another user");
    }
  }

  private async upsertRecord(params: {
    userId: string;
    plan: "pro" | "max";
    purchaseToken: string;
    subscription: any;
    productId: string;
    eventSource: string;
  }): Promise<void> {
    await this.assertPurchaseTokenOwner(params.userId, params.purchaseToken);

    const sub = params.subscription;
    const lineItem = sub?.lineItems?.[0];
    const expiryIso = lineItem?.expiryTime;
    const startIso = sub?.startTime;
    const currency =
      sub?.regionCode || // 2-letter region; not currency, but useful in metadata
      "USD";

    const status = this.mapPlayStateToStatus(sub?.subscriptionState);
    const recordUpdate = {
      userId: new Types.ObjectId(params.userId),
      plan: params.plan,
      provider: "google-play" as const,
      currency: typeof currency === "string" ? currency : "USD",
      providerCustomerId: sub?.linkedPurchaseToken || null,
      providerSubscriptionId: params.purchaseToken,
      status,
      cancelAtCycleEnd: Boolean(sub?.canceledStateContext),
      currentStart: startIso ? new Date(startIso) : null,
      currentEnd: expiryIso ? new Date(expiryIso) : null,
      rawTimestamps: {
        startTime: startIso,
        expiryTime: expiryIso,
      },
      metadata: {
        productId: params.productId,
        regionCode: sub?.regionCode,
        subscriptionState: sub?.subscriptionState,
        lastWebhookEvent: params.eventSource,
      },
    };

    try {
      await SubscriptionRecord.findOneAndUpdate(
        {
          providerSubscriptionId: params.purchaseToken,
          provider: "google-play",
          userId: new Types.ObjectId(params.userId),
        },
        recordUpdate,
        { upsert: true, new: true }
      );
    } catch (error: any) {
      if (error?.code === 11000) {
        await this.assertPurchaseTokenOwner(params.userId, params.purchaseToken);
        const duplicateUpdate = await SubscriptionRecord.updateOne(
          {
            providerSubscriptionId: params.purchaseToken,
            provider: "google-play",
            userId: new Types.ObjectId(params.userId),
          },
          { $set: recordUpdate }
        );
        if (duplicateUpdate.matchedCount > 0) {
          return;
        }
      }

      throw error;
    }
  }

  private mapPlayStateToStatus(state?: string): SubscriptionRecordStatus {
    switch (state) {
      case "SUBSCRIPTION_STATE_ACTIVE":
        return "active";
      case "SUBSCRIPTION_STATE_IN_GRACE_PERIOD":
        return "active";
      case "SUBSCRIPTION_STATE_ON_HOLD":
        return "halted";
      case "SUBSCRIPTION_STATE_PAUSED":
        return "pending";
      case "SUBSCRIPTION_STATE_CANCELED":
        return "cancel_requested";
      case "SUBSCRIPTION_STATE_EXPIRED":
        return "expired";
      case "SUBSCRIPTION_STATE_PENDING":
        return "pending";
      default:
        return "created";
    }
  }

  /**
   * Refresh an open Google Play record during an authenticated status read.
   * The local record timestamp throttles this so status polling does not turn
   * into a Google Developer API call on every screen refresh.
   */
  async reconcileUserSubscriptionIfStale(userId: string): Promise<void> {
    if (!this.androidPublisher) {
      return;
    }

    try {
      const [record, user] = await Promise.all([
        SubscriptionRecord.findOne({
          userId,
          provider: "google-play",
          status: { $in: OPEN_GOOGLE_PLAY_RECORD_STATUSES },
        })
          .sort({ updatedAt: -1 })
          .select("providerSubscriptionId currentEnd updatedAt")
          .lean(),
        User.findById(userId).select("googlePlayPurchaseToken plan").lean(),
      ]);

      const purchaseToken =
        record?.providerSubscriptionId ||
        (user?.plan !== "free" ? user?.googlePlayPurchaseToken : undefined);
      if (!purchaseToken) {
        return;
      }

      const staleCutoff = Date.now() - STATUS_READ_RECONCILE_STALE_MS;
      const pastCurrentPeriod =
        record?.currentEnd != null &&
        record.currentEnd.getTime() <= Date.now();
      const staleRecord =
        !record || record.updatedAt.getTime() <= staleCutoff;
      if (!pastCurrentPeriod && !staleRecord) {
        return;
      }

      await this.reconcilePurchaseToken({
        userId,
        purchaseToken,
        eventSource: "google-play:status-read",
      });
    } catch (error: any) {
      logger.warn(
        `Google Play status-read reconciliation failed for user ${userId}: ${
          error?.message || error
        }`
      );
    }
  }

  /**
   * Fetch raw Play state for callers that need the direct subscription state.
   * Entitlement reconciliation itself goes through reconcilePurchaseToken().
   */
  async checkSubscriptionStatus(
    purchaseToken: string
  ): Promise<{ active: boolean; state: string; productId?: string }> {
    if (!this.androidPublisher) {
      throw new Error("Google Play Billing not configured");
    }

    const response =
      await this.androidPublisher.purchases.subscriptionsv2.get({
        packageName: this.packageName,
        token: purchaseToken,
      });

    const subscription = response.data;
    const active =
      subscription.subscriptionState === "SUBSCRIPTION_STATE_ACTIVE" ||
      subscription.subscriptionState === "SUBSCRIPTION_STATE_IN_GRACE_PERIOD";

    // Extract the product ID from line items
    const productId =
      subscription.lineItems?.[0]?.productId ?? undefined;

    return {
      active,
      state: subscription.subscriptionState || "UNKNOWN",
      productId,
    };
  }

  /**
   * Handle a Google Play Real-Time Developer Notification (RTDN).
   * Called from the webhook endpoint.
   */
  async verifyRTDNPushAuthorization(
    authorization: string | undefined
  ): Promise<void> {
    const audience = process.env.GOOGLE_PLAY_RTDN_AUDIENCE?.trim();
    const serviceAccountEmail =
      process.env.GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL?.trim().toLowerCase();

    if (!audience || !serviceAccountEmail) {
      throw new Error("Google Play RTDN authenticated push is not configured");
    }

    const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) {
      throw new Error("Missing Google Play RTDN bearer token");
    }

    try {
      const ticket = await this.pubSubTokenVerifier.verifyIdToken({
        idToken: token,
        audience,
      });
      const payload = ticket.getPayload();
      const tokenEmail = payload?.email?.toLowerCase();

      if (
        payload?.email_verified &&
        tokenEmail &&
        tokenEmail === serviceAccountEmail
      ) {
        return;
      }
    } catch (error) {
      logger.warn("Google Play RTDN push token verification failed", error);
    }

    throw new Error("Invalid Google Play RTDN push identity");
  }

  async handleRTDN(
    message: GooglePlayRTDNMessage,
    pubSubMessageId: string | undefined
  ): Promise<void> {
    const eventType = this.getRTDNEventType(message);
    if (!(await this.beginRTDNEvent(pubSubMessageId, eventType, message))) {
      return;
    }

    try {
      await this.processRTDN(message);
      await this.finishRTDNEvent(pubSubMessageId, "processed");
    } catch (error: any) {
      await this.finishRTDNEvent(
        pubSubMessageId,
        "failed",
        String(error?.message || error)
      );
      throw error;
    }
  }

  private async processRTDN(message: GooglePlayRTDNMessage): Promise<void> {
    const notification = message.subscriptionNotification;
    if (!notification) {
      logger.debug("RTDN: No subscription notification in message");
      return;
    }

    const { purchaseToken, subscriptionId, notificationType } = notification;
    logger.info(
      `RTDN: type=${notificationType} product=${subscriptionId}`
    );

    // Find user by purchase token. The SubscriptionRecord fallback keeps RTDN
    // recovery working if entitlement update succeeded before user token sync.
    const record = await SubscriptionRecord.findOne({
      provider: "google-play",
      providerSubscriptionId: purchaseToken,
    })
      .select("userId")
      .lean();
    const user =
      (await User.findOne({ googlePlayPurchaseToken: purchaseToken })) ||
      (record ? await User.findById(record.userId) : null);
    if (!user) {
      logger.warn(`RTDN: No user found for purchase token`);
      return;
    }

    await this.reconcilePurchaseToken({
      userId: String(user._id),
      purchaseToken,
      fallbackProductId: subscriptionId,
      eventSource: `google-play-rtdn:${notificationType}`,
    });
  }

  private async reconcileOpenSubscriptionsBatch(): Promise<void> {
    if (!this.androidPublisher || this.backgroundReconcileRunning) {
      return;
    }

    this.backgroundReconcileRunning = true;
    try {
      const now = new Date();
      const staleCutoff = new Date(
        now.getTime() - BACKGROUND_RECONCILE_INTERVAL_MS
      );
      const records = await SubscriptionRecord.find({
        provider: "google-play",
        status: { $in: OPEN_GOOGLE_PLAY_RECORD_STATUSES },
        $or: [
          { updatedAt: { $lte: staleCutoff } },
          { currentEnd: { $lte: now } },
        ],
      })
        .sort({ updatedAt: 1 })
        .limit(BACKGROUND_RECONCILE_BATCH_SIZE)
        .select("userId providerSubscriptionId")
        .lean();

      for (const record of records) {
        try {
          await this.reconcilePurchaseToken({
            userId: String(record.userId),
            purchaseToken: record.providerSubscriptionId,
            eventSource: "google-play:background-sync",
          });
        } catch (error: any) {
          logger.warn(
            `Google Play background reconciliation failed for user ${record.userId}: ${
              error?.message || error
            }`
          );
        }
      }
    } catch (error: any) {
      logger.warn(
        `Google Play background reconciliation sweep failed: ${
          error?.message || error
        }`
      );
    } finally {
      this.backgroundReconcileRunning = false;
    }
  }

  private async reconcilePurchaseToken(params: {
    userId: string;
    purchaseToken: string;
    fallbackProductId?: string;
    eventSource: string;
  }): Promise<void> {
    if (!this.androidPublisher) {
      throw new Error("Google Play Billing not configured");
    }

    const [user, response] = await Promise.all([
      User.findById(params.userId).select("plan googlePlayPurchaseToken"),
      this.androidPublisher.purchases.subscriptionsv2.get({
        packageName: this.packageName,
        token: params.purchaseToken,
      }),
    ]);
    if (!user) {
      logger.warn(
        `Google Play reconciliation skipped because user ${params.userId} was not found`
      );
      return;
    }

    const subscription = response.data;
    const productId = this.getSupportedProductId(
      subscription,
      params.fallbackProductId
    );
    const plan = productId ? PRODUCT_TO_PLAN[productId] : undefined;
    if (!plan || !productId) {
      logger.warn(
        `Google Play reconciliation found no supported product for user ${params.userId}`
      );
      return;
    }

    await this.upsertRecord({
      userId: params.userId,
      plan,
      purchaseToken: params.purchaseToken,
      subscription,
      productId,
      eventSource: params.eventSource,
    });

    if (this.subscriptionHasEntitlement(subscription)) {
      if (user.googlePlayPurchaseToken !== params.purchaseToken) {
        user.googlePlayPurchaseToken = params.purchaseToken;
        await user.save();
      }

      if (user.plan !== plan) {
        await subscriptionService.updateUserPlan(
          params.userId,
          plan,
          params.eventSource
        );
      }

      await this.acknowledgeSubscription(productId, params.purchaseToken);
      return;
    }

    const openSubscription =
      await subscriptionService.getOpenSubscriptionRecord(params.userId);
    if (openSubscription && openSubscription.provider !== "google-play") {
      logger.info(
        `Google Play downgrade skipped for user ${params.userId}; ${openSubscription.provider} subscription is open`
      );
      return;
    }

    if (user.plan !== "free") {
      await subscriptionService.downgradeToFree(
        params.userId,
        params.eventSource
      );
    }
  }

  private getSupportedProductId(
    subscription: any,
    fallbackProductId?: string
  ): keyof typeof PRODUCT_TO_PLAN | undefined {
    const productId = (subscription?.lineItems || [])
      .map((lineItem: { productId?: string | null }) => lineItem.productId)
      .find(
        (candidate: unknown): candidate is keyof typeof PRODUCT_TO_PLAN =>
          typeof candidate === "string" && candidate in PRODUCT_TO_PLAN
      );

    if (productId) {
      return productId;
    }

    if (fallbackProductId && fallbackProductId in PRODUCT_TO_PLAN) {
      return fallbackProductId as keyof typeof PRODUCT_TO_PLAN;
    }

    return undefined;
  }

  private subscriptionHasEntitlement(subscription: any): boolean {
    const state = subscription?.subscriptionState;
    if (
      state === "SUBSCRIPTION_STATE_ACTIVE" ||
      state === "SUBSCRIPTION_STATE_IN_GRACE_PERIOD"
    ) {
      return true;
    }

    if (state !== "SUBSCRIPTION_STATE_CANCELED") {
      return false;
    }

    return (subscription?.lineItems || []).some(
      (lineItem: { expiryTime?: string | null }) =>
        lineItem.expiryTime != null &&
        new Date(lineItem.expiryTime).getTime() > Date.now()
    );
  }

  private getRTDNEventType(message: GooglePlayRTDNMessage): string {
    if (message.subscriptionNotification) {
      return `subscription:${message.subscriptionNotification.notificationType}`;
    }

    if (message.testNotification) {
      return "test";
    }

    return "unknown";
  }

  private async beginRTDNEvent(
    eventId: string | undefined,
    eventType: string,
    payload: GooglePlayRTDNMessage
  ): Promise<boolean> {
    if (!eventId) {
      logger.warn("RTDN: Missing Pub/Sub messageId; processing without dedupe");
      return true;
    }

    try {
      await WebhookEvent.create({
        provider: "google-play",
        eventId,
        eventType,
        payload: payload as unknown as Record<string, unknown>,
        status: "received",
      });
      return true;
    } catch (error: any) {
      if (error?.code !== 11000) {
        throw error;
      }

      const existing = await WebhookEvent.findOne({
        provider: "google-play",
        eventId,
      })
        .select("status receivedAt")
        .lean();

      const staleReceivedCutoff = Date.now() - 10 * 60 * 1000;
      const canRetry =
        existing?.status === "failed" ||
        (existing?.status === "received" &&
          existing.receivedAt.getTime() < staleReceivedCutoff);

      if (canRetry) {
        await WebhookEvent.updateOne(
          { provider: "google-play", eventId, status: existing.status },
          {
            $set: {
              status: "received",
              error: null,
              receivedAt: new Date(),
              processedAt: null,
            },
          }
        );
        return true;
      }

      logger.info(`RTDN Pub/Sub message ${eventId} already received, skipping`);
      return false;
    }
  }

  private async finishRTDNEvent(
    eventId: string | undefined,
    status: "processed" | "failed",
    error?: string
  ): Promise<void> {
    if (!eventId) return;

    await WebhookEvent.updateOne(
      { provider: "google-play", eventId },
      {
        $set: {
          status,
          error: error || null,
          processedAt: new Date(),
        },
      }
    ).catch((logError: any) => {
      logger.warn(
        `RTDN: failed to update webhook event ${eventId}: ${
          logError?.message || logError
        }`
      );
    });
  }
}

export const googlePlayBillingService = new GooglePlayBillingService();
