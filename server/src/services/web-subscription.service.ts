import { Types } from "mongoose";
import {
  AndroidPlanAvailability,
  BillingCurrency,
  IPlanConfig,
  WebPlanAvailability,
} from "../models/plan-config.model";
import {
  ISubscriptionRecord,
  SubscriptionRecord,
  SubscriptionRecordStatus,
} from "../models/subscription-record.model";
import User from "../models/user.model";
import Waitlist from "../models/waitlist.model";
import { WebhookEvent } from "../models/webhook-event.model";
import { emailService } from "./email.service";
import { googlePlayBillingService } from "./google-play-billing.service";
import { planService } from "./plan.service";
import { razorpaySubscriptionService } from "./razorpay-subscription.service";
import {
  ManagedSubscriptionSummary,
  subscriptionService,
} from "./subscription.service";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("WebSubscriptionService");

type PaidPlan = "pro" | "max";

interface PlanAvailabilitySummary {
  availability: WebPlanAvailability;
  androidAvailability: AndroidPlanAvailability;
  androidProductId?: string;
  supportedCurrencies: BillingCurrency[];
  waitlisted: boolean;
}

export interface SubscriptionStatusResponse {
  plan: string;
  paymentsEnabled: boolean;
  androidPaymentsEnabled: boolean;
  razorpayConfigured: boolean;
  googlePlayConfigured: boolean;
  waitlistedPlans: PaidPlan[];
  planAvailability: Record<PaidPlan, PlanAvailabilitySummary>;
  managedSubscription: ManagedSubscriptionSummary | null;
}

export interface CreateRazorpaySubscriptionResponse {
  key: string;
  subscriptionId: string;
  plan: PaidPlan;
  currency: BillingCurrency;
  amount: number;
  displayName: string;
  prefill: {
    name: string;
    email: string;
  };
}

export interface VerifyRazorpaySubscriptionResponse {
  verified: boolean;
  status: "processing" | "active";
  managedSubscription: ManagedSubscriptionSummary | null;
}

interface RazorpayWebhookPayload {
  event: string;
  payload?: {
    subscription?: { entity?: Record<string, any> };
    payment?: { entity?: Record<string, any> };
    refund?: { entity?: Record<string, any> };
  };
}

const REFUND_EVENTS = new Set([
  "refund.created",
  "refund.processed",
  "refund.failed",
]);

class WebSubscriptionService {
  private ensurePaidPlan(plan: string): PaidPlan {
    if (plan !== "pro" && plan !== "max") {
      throw new Error("Invalid plan. Must be 'pro' or 'max'");
    }

    return plan;
  }

  private getBillingCurrency(currency: string): BillingCurrency {
    if (currency !== "INR" && currency !== "USD") {
      throw new Error("Unsupported currency");
    }

    return currency;
  }

  private normalizeDate(timestamp?: number | null): Date | null {
    if (!timestamp) return null;
    return new Date(timestamp * 1000);
  }

  private buildPlanAvailability(
    plans: IPlanConfig[],
    waitlistedPlans: PaidPlan[]
  ): Record<PaidPlan, PlanAvailabilitySummary> {
    return {
      pro: this.buildSinglePlanAvailability("pro", plans, waitlistedPlans),
      max: this.buildSinglePlanAvailability("max", plans, waitlistedPlans),
    };
  }

  private buildSinglePlanAvailability(
    planName: PaidPlan,
    plans: IPlanConfig[],
    waitlistedPlans: PaidPlan[]
  ): PlanAvailabilitySummary {
    const plan = plans.find((entry) => entry.plan === planName);
    if (!plan) {
      return {
        availability: "disabled",
        androidAvailability: "disabled",
        supportedCurrencies: [],
        waitlisted: waitlistedPlans.includes(planName),
      };
    }

    return {
      availability: planService.getWebAvailability(plan),
      androidAvailability: planService.getAndroidAvailability(plan),
      androidProductId: planService.getAndroidProductId(plan),
      supportedCurrencies: planService.getSupportedCurrencies(plan),
      waitlisted: waitlistedPlans.includes(planName),
    };
  }

  private async getPlanForCheckout(
    planName: PaidPlan,
    currency: BillingCurrency
  ): Promise<IPlanConfig> {
    const plan = await planService.getPlan(planName);
    if (!plan) {
      throw new Error("Plan not found");
    }

    if (planService.getWebAvailability(plan) !== "active") {
      throw new Error("This plan is not available for checkout");
    }

    const currencyConfig = plan.billing?.web?.currencies?.[currency];
    if (!currencyConfig || currencyConfig.amount <= 0 || !currencyConfig.razorpayPlanId) {
      throw new Error(`This plan is not configured for ${currency}`);
    }

    return plan;
  }

  private async ensureNoOpenSubscription(userId: string): Promise<void> {
    const open = await subscriptionService.hasAnyOpenSubscription(userId);
    if (open.open) {
      const where =
        open.source === "google-play"
          ? "via Google Play"
          : "via web";
      throw new Error(
        `You already have an active or pending subscription ${where}. Cancel it before subscribing again.`
      );
    }
  }

  async getSubscriptionStatus(userId: string): Promise<SubscriptionStatusResponse> {
    await googlePlayBillingService.reconcileUserSubscriptionIfStale(userId);

    const [user, plans, waitlistEntries, latestRecord] = await Promise.all([
      User.findById(userId).select("plan"),
      planService.getAllPlans(),
      Waitlist.find({ userId }).select("plan").lean(),
      subscriptionService.getDisplaySubscriptionRecord(userId),
    ]);

    const waitlistedPlans = waitlistEntries.map((entry) => entry.plan) as PaidPlan[];
    const planAvailability = this.buildPlanAvailability(plans, waitlistedPlans);

    const googlePlayConfigured = googlePlayBillingService.isConfigured();
    const androidPaymentsEnabled =
      googlePlayConfigured &&
      Object.values(planAvailability).some(
        (entry) => entry.androidAvailability === "active"
      );

    return {
      plan: user?.plan || "free",
      paymentsEnabled: Object.values(planAvailability).some(
        (entry) => entry.availability === "active"
      ),
      androidPaymentsEnabled,
      razorpayConfigured: razorpaySubscriptionService.isConfigured(),
      googlePlayConfigured,
      waitlistedPlans,
      planAvailability,
      managedSubscription: subscriptionService.toManagedSubscriptionSummary(
        latestRecord
      ),
    };
  }

  async joinWaitlist(userId: string, plan: string): Promise<{ email: string; plan: PaidPlan }> {
    const paidPlan = this.ensurePaidPlan(plan);
    const [user, planConfig] = await Promise.all([
      User.findById(userId).select("email"),
      planService.getPlan(paidPlan),
    ]);

    if (!user) {
      throw new Error("User not found");
    }

    if (!planConfig || planService.getWebAvailability(planConfig) !== "waitlist") {
      throw new Error("Waitlist is not enabled for this plan");
    }

    await Waitlist.findOneAndUpdate(
      { userId, plan: paidPlan },
      {
        userId: new Types.ObjectId(userId),
        email: user.email,
        plan: paidPlan,
      },
      { upsert: true, new: true }
    );

    return { email: user.email, plan: paidPlan };
  }

  async createRazorpaySubscription(params: {
    userId: string;
    plan: string;
    currency: string;
  }): Promise<CreateRazorpaySubscriptionResponse> {
    if (!razorpaySubscriptionService.isConfigured()) {
      throw new Error("Razorpay is not configured");
    }

    const planName = this.ensurePaidPlan(params.plan);
    const currency = this.getBillingCurrency(params.currency);
    const [user, plan] = await Promise.all([
      User.findById(params.userId).select("name email"),
      this.getPlanForCheckout(planName, currency),
    ]);

    if (!user) {
      throw new Error("User not found");
    }

    await this.ensureNoOpenSubscription(params.userId);

    const currencyConfig = plan.billing.web.currencies[currency]!;
    const subscription = await razorpaySubscriptionService.createSubscription({
      razorpayPlanId: currencyConfig.razorpayPlanId || "",
      plan: planName,
      currency,
      userId: params.userId,
      email: user.email,
      name: user.name,
    });

    await SubscriptionRecord.findOneAndUpdate(
      { providerSubscriptionId: subscription.id },
      {
        userId: new Types.ObjectId(params.userId),
        plan: planName,
        provider: "razorpay",
        currency,
        providerCustomerId: subscription.customer_id || null,
        providerSubscriptionId: subscription.id,
        status: subscription.status,
        cancelAtCycleEnd: false,
        currentStart: this.normalizeDate(subscription.current_start),
        currentEnd: this.normalizeDate(subscription.current_end),
        rawTimestamps: {
          currentStart: subscription.current_start,
          currentEnd: subscription.current_end,
          chargeAt: subscription.charge_at,
          endedAt: subscription.ended_at,
        },
        metadata: {
          razorpayPlanId: currencyConfig.razorpayPlanId,
          shortUrl: subscription.short_url,
        },
      },
      { upsert: true, new: true }
    );

    return {
      key: razorpaySubscriptionService.getCheckoutKey(),
      subscriptionId: subscription.id,
      plan: planName,
      currency,
      amount: currencyConfig.amount,
      displayName: plan.displayName,
      prefill: {
        name: user.name || user.email,
        email: user.email,
      },
    };
  }

  async verifyRazorpaySubscription(params: {
    userId: string;
    paymentId: string;
    subscriptionId: string;
    signature: string;
  }): Promise<VerifyRazorpaySubscriptionResponse> {
    const isValid = razorpaySubscriptionService.verifyCheckoutSignature({
      paymentId: params.paymentId,
      subscriptionId: params.subscriptionId,
      signature: params.signature,
    });

    if (!isValid) {
      throw new Error("Invalid Razorpay signature");
    }

    const [record, remote] = await Promise.all([
      SubscriptionRecord.findOne({
        userId: params.userId,
        providerSubscriptionId: params.subscriptionId,
      }),
      razorpaySubscriptionService.fetchSubscription(params.subscriptionId),
    ]);

    if (!record) {
      throw new Error("Subscription record not found");
    }

    record.latestPaymentId = params.paymentId;
    record.status = remote.status;
    record.providerCustomerId = remote.customer_id || record.providerCustomerId;
    record.currentStart = this.normalizeDate(remote.current_start);
    record.currentEnd = this.normalizeDate(remote.current_end);
    record.rawTimestamps = {
      ...(record.rawTimestamps || {}),
      currentStart: remote.current_start,
      currentEnd: remote.current_end,
      chargeAt: remote.charge_at,
      endedAt: remote.ended_at,
    };
    await record.save();

    return {
      verified: true,
      status: subscriptionService.isPaidEntitlementStatus(remote.status)
        ? "active"
        : "processing",
      managedSubscription: subscriptionService.toManagedSubscriptionSummary(
        record
      ),
    };
  }

  async cancelSubscription(
    userId: string
  ): Promise<{ cancelled: true; managedSubscription: ManagedSubscriptionSummary }> {
    const user = await User.findById(userId).select("email name");
    const record = await subscriptionService.getOpenSubscriptionRecord(userId);

    if (!user) {
      throw new Error("User not found");
    }

    if (!record || !["active", "authenticated", "cancel_requested"].includes(record.status)) {
      throw new Error("No active subscription found");
    }

    return this.cancelRazorpayRecord(record, {
      sendEmail: true,
      userEmail: user.email,
      source: "user",
    });
  }

  /**
   * Admin-triggered cancellation. Same Razorpay flow but tagged in metadata,
   * does not surface a user-facing email by default.
   */
  async adminCancelSubscription(params: {
    recordId: string;
    adminId: string;
  }): Promise<ManagedSubscriptionSummary> {
    const record = await SubscriptionRecord.findById(params.recordId);
    if (!record) {
      throw new Error("Subscription record not found");
    }
    if (record.provider !== "razorpay") {
      throw new Error(
        "Admin cancel is only supported for Razorpay records (Google Play subs cancel via Play Console)"
      );
    }
    if (!["active", "authenticated", "cancel_requested", "pending"].includes(record.status)) {
      throw new Error(
        `Cannot cancel a record in status "${record.status}"`
      );
    }

    const result = await this.cancelRazorpayRecord(record, {
      sendEmail: false,
      source: `admin:${params.adminId}`,
    });
    return result.managedSubscription;
  }

  /**
   * Admin-triggered reconciliation. Pulls current state from Razorpay and
   * mirrors it into the local SubscriptionRecord. Used when a webhook is
   * missed or state has drifted.
   */
  async adminSyncSubscription(
    recordId: string
  ): Promise<ManagedSubscriptionSummary> {
    const record = await SubscriptionRecord.findById(recordId);
    if (!record) {
      throw new Error("Subscription record not found");
    }
    if (record.provider !== "razorpay") {
      throw new Error(
        "Admin sync is only supported for Razorpay records"
      );
    }

    const remote = await razorpaySubscriptionService.fetchSubscription(
      record.providerSubscriptionId
    );

    record.status = (remote.status as SubscriptionRecordStatus) || record.status;
    if (remote.customer_id) {
      record.providerCustomerId = remote.customer_id;
    }
    record.currentStart = this.normalizeDate(remote.current_start);
    record.currentEnd = this.normalizeDate(remote.current_end);
    record.rawTimestamps = {
      ...(record.rawTimestamps || {}),
      currentStart: remote.current_start,
      currentEnd: remote.current_end,
      chargeAt: remote.charge_at,
      endedAt: remote.ended_at,
    };
    record.metadata = {
      ...(record.metadata || {}),
      lastSyncedAt: new Date().toISOString(),
    };
    await record.save();

    // Reconcile user plan with the synced status.
    const user = await User.findById(record.userId).select("plan");
    if (user) {
      if (
        subscriptionService.isPaidEntitlementStatus(record.status) &&
        user.plan !== record.plan
      ) {
        await subscriptionService.updateUserPlan(
          String(user._id),
          record.plan,
          "admin-sync"
        );
      } else if (
        subscriptionService.isDowngradeStatus(record.status) &&
        user.plan !== "free"
      ) {
        const cancelAtEndPending =
          record.status === "cancelled" &&
          record.cancelAtCycleEnd &&
          record.currentEnd != null &&
          record.currentEnd > new Date();
        if (!cancelAtEndPending) {
          await subscriptionService.downgradeToFree(
            String(user._id),
            "admin-sync"
          );
        }
      }
    }

    return subscriptionService.toManagedSubscriptionSummary(record)!;
  }

  private async cancelRazorpayRecord(
    record: ISubscriptionRecord,
    opts: { sendEmail: boolean; userEmail?: string; source: string }
  ): Promise<{ cancelled: true; managedSubscription: ManagedSubscriptionSummary }> {
    const remote = await razorpaySubscriptionService.cancelSubscription(
      record.providerSubscriptionId
    );

    const previousStatus = record.status;
    record.status = "cancel_requested";
    record.cancelAtCycleEnd = true;
    record.currentStart = this.normalizeDate(remote.current_start);
    record.currentEnd = this.normalizeDate(remote.current_end);
    record.rawTimestamps = {
      ...(record.rawTimestamps || {}),
      currentStart: remote.current_start,
      currentEnd: remote.current_end,
      endedAt: remote.ended_at,
    };
    record.metadata = {
      ...(record.metadata || {}),
      lastCancelSource: opts.source,
    };
    await record.save();

    if (
      opts.sendEmail &&
      opts.userEmail &&
      previousStatus !== "cancel_requested"
    ) {
      try {
        await emailService.sendSubscriptionCancellationRequestedEmail(
          opts.userEmail,
          {
            plan: record.plan,
            currency: record.currency,
            endsAt: record.currentEnd ?? undefined,
          }
        );
      } catch (err: any) {
        logger.error(
          `Failed to send cancellation email for ${record.providerSubscriptionId}: ${err?.message}`
        );
      }
    }

    return {
      cancelled: true,
      managedSubscription: subscriptionService.toManagedSubscriptionSummary(
        record
      )!,
    };
  }

  private getWebhookStatus(
    event: string,
    subscriptionEntity?: Record<string, any>,
    paymentEntity?: Record<string, any>
  ): SubscriptionRecordStatus | null {
    if (event === "payment.failed") {
      return "failed";
    }

    const status = subscriptionEntity?.status;
    if (status && typeof status === "string") {
      if (
        [
          "created",
          "authenticated",
          "active",
          "pending",
          "cancelled",
          "completed",
          "expired",
          "halted",
        ].includes(status)
      ) {
        return status as SubscriptionRecordStatus;
      }
    }

    if (event === "subscription.charged" || paymentEntity?.status === "captured") {
      return "active";
    }

    if (event === "subscription.pending" || event === "subscription.paused") {
      return "pending";
    }

    if (event === "subscription.resumed" || event === "subscription.activated") {
      return "active";
    }

    if (event === "subscription.cancelled") {
      return "cancelled";
    }

    if (event === "subscription.halted") {
      return "halted";
    }

    if (event === "subscription.completed") {
      return "completed";
    }

    return null;
  }

  private async sendLifecycleEmail(
    userEmail: string,
    record: ISubscriptionRecord,
    previousStatus: SubscriptionRecordStatus | undefined
  ): Promise<void> {
    if (previousStatus === record.status) return;

    if (
      subscriptionService.isPaidEntitlementStatus(record.status) &&
      !subscriptionService.isPaidEntitlementStatus(previousStatus || "created")
    ) {
      await emailService.sendSubscriptionActivatedEmail(userEmail, {
        plan: record.plan,
        currency: record.currency,
        renewsAt: record.currentEnd ?? undefined,
      });
      return;
    }

    if (record.status === "failed") {
      await emailService.sendSubscriptionPaymentFailedEmail(userEmail, {
        plan: record.plan,
        currency: record.currency,
      });
      return;
    }

    if (subscriptionService.isDowngradeStatus(record.status)) {
      await emailService.sendSubscriptionEndedEmail(userEmail, {
        plan: record.plan,
        currency: record.currency,
        endedAt: record.currentEnd ?? record.updatedAt,
      });
    }
  }

  async handleRazorpayWebhook(
    rawBody: Buffer,
    signature: string | undefined,
    eventId: string | undefined
  ): Promise<void> {
    if (!razorpaySubscriptionService.verifyWebhookSignature(rawBody, signature)) {
      throw new Error("Invalid Razorpay webhook signature");
    }

    const body = JSON.parse(rawBody.toString("utf8")) as RazorpayWebhookPayload;

    // Idempotency: x-razorpay-event-id is unique per delivered event (Razorpay
    // explicitly says duplicates can occur). Insert a record; if the unique
    // index trips, this event was already processed → no-op.
    if (eventId) {
      try {
        await WebhookEvent.create({
          provider: "razorpay",
          eventId,
          eventType: body.event,
          payload: body as unknown as Record<string, unknown>,
          status: "received",
        });
      } catch (err: any) {
        if (err?.code === 11000) {
          logger.info(
            `Razorpay webhook ${eventId} (${body.event}) already processed, skipping`
          );
          return;
        }
        logger.warn(`Failed to log webhook event ${eventId}: ${err?.message}`);
      }
    }

    try {
      if (REFUND_EVENTS.has(body.event)) {
        await this.handleRefundEvent(body);
      } else {
        await this.handleSubscriptionLifecycleEvent(body);
      }

      if (eventId) {
        await WebhookEvent.updateOne(
          { provider: "razorpay", eventId },
          { $set: { status: "processed", processedAt: new Date() } }
        );
      }
    } catch (err: any) {
      if (eventId) {
        await WebhookEvent.updateOne(
          { provider: "razorpay", eventId },
          {
            $set: {
              status: "failed",
              error: String(err?.message || err),
              processedAt: new Date(),
            },
          }
        ).catch(() => {});
      }
      throw err;
    }
  }

  private async handleSubscriptionLifecycleEvent(
    body: RazorpayWebhookPayload
  ): Promise<void> {
    const subscriptionEntity = body.payload?.subscription?.entity;
    const paymentEntity = body.payload?.payment?.entity;
    const providerSubscriptionId =
      subscriptionEntity?.id || paymentEntity?.subscription_id;

    if (!providerSubscriptionId) {
      logger.warn(`Skipping Razorpay webhook without subscription id: ${body.event}`);
      return;
    }

    const record = await SubscriptionRecord.findOne({ providerSubscriptionId });
    if (!record) {
      // Records are always created in createRazorpaySubscription before checkout.
      // If we don't have one, this is either a stale/foreign event or a tampered
      // notes payload — never trust notes.userId to materialize a record.
      logger.warn(
        `No local subscription record for Razorpay subscription ${providerSubscriptionId} (event: ${body.event})`
      );
      return;
    }

    const user = await User.findById(record.userId).select("email plan");
    if (!user) {
      logger.warn(`Webhook user missing for subscription ${providerSubscriptionId}`);
      return;
    }

    const previousStatus = record.status;
    const nextStatus = this.getWebhookStatus(
      body.event,
      subscriptionEntity,
      paymentEntity
    );
    if (nextStatus) {
      record.status = nextStatus;
    }

    if (paymentEntity?.id) {
      record.latestPaymentId = paymentEntity.id;
    }

    if (subscriptionEntity?.customer_id) {
      record.providerCustomerId = subscriptionEntity.customer_id;
    }

    if (subscriptionEntity) {
      record.currentStart = this.normalizeDate(subscriptionEntity.current_start);
      record.currentEnd = this.normalizeDate(subscriptionEntity.current_end);
      record.cancelAtCycleEnd =
        record.cancelAtCycleEnd ||
        body.event === "subscription.cancelled" ||
        record.status === "cancel_requested";
      record.rawTimestamps = {
        ...(record.rawTimestamps || {}),
        currentStart: subscriptionEntity.current_start,
        currentEnd: subscriptionEntity.current_end,
        chargeAt: subscriptionEntity.charge_at,
        endedAt: subscriptionEntity.ended_at,
      };
    }

    record.metadata = {
      ...(record.metadata || {}),
      lastWebhookEvent: body.event,
      lastPaymentStatus: paymentEntity?.status,
      lastPaymentError:
        paymentEntity?.error_description || paymentEntity?.error_reason || null,
    };

    await record.save();

    if (
      subscriptionService.isPaidEntitlementStatus(record.status) &&
      user.plan !== record.plan
    ) {
      await subscriptionService.updateUserPlan(
        String(user._id),
        record.plan,
        `razorpay-webhook:${body.event}`
      );
    } else if (subscriptionService.isDowngradeStatus(record.status) && user.plan !== "free") {
      // If cancelled at cycle end and the cycle hasn't expired yet, hold off —
      // we'll downgrade when Razorpay fires subscription.completed at actual cycle end.
      const isCancelAtCycleEndPending =
        record.status === "cancelled" &&
        record.cancelAtCycleEnd &&
        record.currentEnd != null &&
        record.currentEnd > new Date();

      if (!isCancelAtCycleEndPending) {
        await subscriptionService.downgradeToFree(
          String(user._id),
          `razorpay-webhook:${body.event}`
        );
      }
    }

    await this.safeLifecycleEmail(user.email, record, previousStatus);
  }

  private async handleRefundEvent(
    body: RazorpayWebhookPayload
  ): Promise<void> {
    const refundEntity = body.payload?.refund?.entity;
    const paymentEntity = body.payload?.payment?.entity;
    const paymentId =
      refundEntity?.payment_id || paymentEntity?.id;

    if (!paymentId) {
      logger.warn(`Refund event ${body.event} missing payment_id`);
      return;
    }

    const record = await subscriptionService.findRecordByPaymentId(paymentId);
    if (!record) {
      logger.warn(
        `Refund ${refundEntity?.id} on payment ${paymentId} has no matching subscription record`
      );
      return;
    }

    const user = await User.findById(record.userId).select("email plan");
    if (!user) {
      logger.warn(`Refund user missing for payment ${paymentId}`);
      return;
    }

    record.metadata = {
      ...(record.metadata || {}),
      lastWebhookEvent: body.event,
      lastRefundId: refundEntity?.id,
      lastRefundStatus: refundEntity?.status,
      lastRefundAmount: refundEntity?.amount,
    };

    // Only revoke entitlement on a fully processed refund.
    if (body.event === "refund.processed") {
      record.status = "cancelled";
      record.cancelAtCycleEnd = false;
      record.currentEnd = new Date();
      await record.save();

      if (user.plan !== "free") {
        await subscriptionService.downgradeToFree(
          String(user._id),
          `razorpay-webhook:${body.event}`
        );
      }
    } else {
      await record.save();
    }
  }

  private async safeLifecycleEmail(
    userEmail: string,
    record: ISubscriptionRecord,
    previousStatus: SubscriptionRecordStatus | undefined
  ): Promise<void> {
    try {
      await this.sendLifecycleEmail(userEmail, record, previousStatus);
    } catch (err: any) {
      logger.error(
        `Failed to send lifecycle email for ${record.providerSubscriptionId} (${record.status}): ${err?.message}`
      );
    }
  }
}

export const webSubscriptionService = new WebSubscriptionService();
