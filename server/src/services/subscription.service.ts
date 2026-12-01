import User, { UserPlan } from "../models/user.model";
import {
  ISubscriptionRecord,
  SubscriptionRecord,
  SubscriptionRecordStatus,
} from "../models/subscription-record.model";
import { rateLimitService } from "./rate-limit.service";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("SubscriptionService");

export interface ManagedSubscriptionSummary {
  id: string;
  plan: "pro" | "max";
  provider: "razorpay" | "google-play";
  currency: string;
  providerSubscriptionId: string;
  latestPaymentId?: string | null;
  status: SubscriptionRecordStatus;
  cancelAtCycleEnd: boolean;
  currentStart?: string | null;
  currentEnd?: string | null;
  updatedAt: string;
}

class SubscriptionService {
  /**
   * Shared entry point for any payment provider (Google Play, Razorpay, admin override)
   * to update a user's plan. Clears rate-limit cache after update.
   */
  async updateUserPlan(
    userId: string,
    plan: UserPlan,
    source: string
  ): Promise<void> {
    const user = await User.findById(userId);
    if (!user) throw new Error("User not found");

    const previousPlan = user.plan;
    user.plan = plan;
    await user.save();
    rateLimitService.clearCache();

    logger.info(
      `User ${userId} plan changed: ${previousPlan} → ${plan} (source: ${source})`
    );
  }

  /**
   * Downgrade a user to free plan.
   */
  async downgradeToFree(userId: string, reason: string): Promise<void> {
    await this.updateUserPlan(userId, "free", `downgrade:${reason}`);
  }

  isPaidEntitlementStatus(status: SubscriptionRecordStatus): boolean {
    return ["active", "authenticated", "cancel_requested"].includes(status);
  }

  isDowngradeStatus(status: SubscriptionRecordStatus): boolean {
    return ["cancelled", "completed", "expired", "halted", "failed"].includes(
      status
    );
  }

  async getLatestSubscriptionRecord(
    userId: string
  ): Promise<ISubscriptionRecord | null> {
    return SubscriptionRecord.findOne({ userId }).sort({ updatedAt: -1 });
  }

  async getOpenSubscriptionRecord(
    userId: string
  ): Promise<ISubscriptionRecord | null> {
    return SubscriptionRecord.findOne({
      userId,
      status: {
        $in: ["created", "authenticated", "active", "pending", "cancel_requested"],
      },
    }).sort({ updatedAt: -1 });
  }

  /**
   * Returns true if the user has any open paid subscription across ANY provider
   * (Razorpay record OR a Google Play purchase token bound to their account).
   * Used to prevent dual-billing across providers.
   */
  async hasAnyOpenSubscription(userId: string): Promise<{
    open: boolean;
    source: "razorpay" | "google-play" | null;
  }> {
    const open = await this.getOpenSubscriptionRecord(userId);
    if (open) return { open: true, source: open.provider };

    const user = await User.findById(userId)
      .select("googlePlayPurchaseToken plan")
      .lean();
    if (
      user?.googlePlayPurchaseToken &&
      user.plan &&
      user.plan !== "free"
    ) {
      return { open: true, source: "google-play" };
    }

    return { open: false, source: null };
  }

  async findRecordByPaymentId(
    paymentId: string
  ): Promise<ISubscriptionRecord | null> {
    return SubscriptionRecord.findOne({ latestPaymentId: paymentId });
  }

  /**
   * Returns the record to surface in the UI:
   *   1. any open record (active/pending/cancel_requested/etc.), or
   *   2. a cancelled-at-cycle-end record that still has time remaining, or
   *   3. a recently halted/failed record (within the dunning window) so the
   *      user can be prompted to resubscribe with their card fixed.
   */
  async getDisplaySubscriptionRecord(
    userId: string
  ): Promise<ISubscriptionRecord | null> {
    const open = await this.getOpenSubscriptionRecord(userId);
    if (open) return open;

    const cancelAtEnd = await SubscriptionRecord.findOne({
      userId,
      status: "cancelled",
      cancelAtCycleEnd: true,
      currentEnd: { $gt: new Date() },
    }).sort({ updatedAt: -1 });
    if (cancelAtEnd) return cancelAtEnd;

    const dunningCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    return SubscriptionRecord.findOne({
      userId,
      status: { $in: ["halted", "failed"] },
      updatedAt: { $gte: dunningCutoff },
    }).sort({ updatedAt: -1 });
  }

  toManagedSubscriptionSummary(
    record: ISubscriptionRecord | null
  ): ManagedSubscriptionSummary | null {
    if (!record) return null;

    return {
      id: String(record._id),
      plan: record.plan,
      provider: record.provider,
      currency: record.currency,
      providerSubscriptionId: record.providerSubscriptionId,
      latestPaymentId: record.latestPaymentId ?? null,
      status: record.status,
      cancelAtCycleEnd: record.cancelAtCycleEnd,
      currentStart: record.currentStart?.toISOString() ?? null,
      currentEnd: record.currentEnd?.toISOString() ?? null,
      updatedAt: record.updatedAt.toISOString(),
    };
  }
}

export const subscriptionService = new SubscriptionService();
