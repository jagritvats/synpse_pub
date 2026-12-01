import { isValidObjectId } from "mongoose";
import {
  AndroidPlanAvailability,
  BillingCurrency,
  PlanConfig,
  IPlanConfig,
  DEFAULT_PLANS,
  PlanFeatureKey,
  WebPlanAvailability,
} from "../models/plan-config.model";
import { AppSettings } from "../models/app-settings.model";
import { User } from "../models/user.model";
import { UserPlan } from "../models/user.model";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("PlanService");

const PAID_PLANS: UserPlan[] = ["pro", "max"];
const FEATURE_CACHE_TTL_MS = 60 * 1000;

class PlanService {
  // plan name → feature flags. Background jobs check entitlements per user
  // every cycle, so plan configs (which change rarely) are cached briefly.
  private featureCache: {
    at: number;
    byPlan: Map<string, Record<string, boolean>>;
  } | null = null;
  private buildSeedPlan(
    plan: any,
    legacyWaitlistMode?: boolean
  ): Record<string, unknown> {
    const seedPlan = JSON.parse(JSON.stringify(plan));

    if (seedPlan.plan === "free") {
      seedPlan.billing.web.availability = "disabled";
      seedPlan.billing.android.availability = "disabled";
      return seedPlan;
    }

    const paidPlan = seedPlan.plan as Extract<UserPlan, "pro" | "max">;
    seedPlan.billing.web.availability =
      this.getEnvAvailability(paidPlan) ??
      (legacyWaitlistMode ? "waitlist" : seedPlan.billing.web.availability);

    seedPlan.billing.android.availability =
      this.getEnvAndroidAvailability(paidPlan) ??
      seedPlan.billing.android.availability;

    for (const currency of ["INR", "USD"] as BillingCurrency[]) {
      seedPlan.billing.web.currencies[currency].amount =
        this.getEnvCurrencyAmount(paidPlan, currency) ??
        seedPlan.billing.web.currencies[currency].amount;
      seedPlan.billing.web.currencies[currency].razorpayPlanId =
        this.getEnvRazorpayPlanId(paidPlan, currency) ??
        seedPlan.billing.web.currencies[currency].razorpayPlanId;
    }

    return seedPlan;
  }

  private getEnvAvailability(
    plan: Extract<UserPlan, "pro" | "max">
  ): WebPlanAvailability | undefined {
    const raw = process.env[`PLAN_${plan.toUpperCase()}_WEB_AVAILABILITY`];
    if (!raw) return undefined;

    if (raw === "disabled" || raw === "waitlist" || raw === "active") {
      return raw;
    }

    logger.warn(`Ignoring invalid availability env for ${plan}: ${raw}`);
    return undefined;
  }

  private getEnvAndroidAvailability(
    plan: Extract<UserPlan, "pro" | "max">
  ): AndroidPlanAvailability | undefined {
    const raw = process.env[`PLAN_${plan.toUpperCase()}_ANDROID_AVAILABILITY`];
    if (!raw) return undefined;

    if (raw === "disabled" || raw === "active") {
      return raw;
    }

    logger.warn(
      `Ignoring invalid android availability env for ${plan}: ${raw}`
    );
    return undefined;
  }

  private getEnvCurrencyAmount(
    plan: Extract<UserPlan, "pro" | "max">,
    currency: BillingCurrency
  ): number | undefined {
    const raw = process.env[`PLAN_${plan.toUpperCase()}_PRICE_${currency}`];
    if (!raw) return undefined;

    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  }

  private getEnvRazorpayPlanId(
    plan: Extract<UserPlan, "pro" | "max">,
    currency: BillingCurrency
  ): string | undefined {
    const raw =
      process.env[`PLAN_${plan.toUpperCase()}_RAZORPAY_PLAN_ID_${currency}`];
    return raw?.trim() || undefined;
  }

  private async ensureBillingDefaults(
    planDoc: IPlanConfig,
    legacyWaitlistMode?: boolean
  ): Promise<void> {
    const updates: Record<string, unknown> = {};
    const planName = planDoc.plan;

    if (!planDoc.billing) {
      updates.billing = {
        web: {
          availability: planName === "free" ? "disabled" : "waitlist",
          currencies: {
            INR: { amount: planDoc.price, razorpayPlanId: "" },
            USD: { amount: planDoc.price, razorpayPlanId: "" },
          },
        },
        android: {
          availability: "disabled",
          productId:
            planName === "pro"
              ? "pro_monthly"
              : planName === "max"
              ? "max_monthly"
              : "",
        },
      };
    }

    if (planName === "free") {
      updates["billing.web.availability"] = "disabled";
      updates["billing.android.availability"] = "disabled";
    }

    if (!planDoc.billing?.android) {
      updates["billing.android.availability"] = "disabled";
      updates["billing.android.productId"] =
        planName === "pro"
          ? "pro_monthly"
          : planName === "max"
          ? "max_monthly"
          : "";
    }

    if (PAID_PLANS.includes(planName)) {
      const paidPlan = planName as Extract<UserPlan, "pro" | "max">;
      const currentAvailability = planDoc.billing?.web?.availability;
      if (!currentAvailability) {
        updates["billing.web.availability"] =
          this.getEnvAvailability(paidPlan) ??
          (legacyWaitlistMode ? "waitlist" : "disabled");
      }

      const envAndroid = this.getEnvAndroidAvailability(paidPlan);
      if (envAndroid !== undefined) {
        updates["billing.android.availability"] = envAndroid;
      }

      if (!planDoc.billing?.android?.productId?.trim()) {
        updates["billing.android.productId"] =
          paidPlan === "pro" ? "pro_monthly" : "max_monthly";
      }

      for (const currency of ["INR", "USD"] as BillingCurrency[]) {
        const amountPath = `billing.web.currencies.${currency}.amount`;
        const planIdPath = `billing.web.currencies.${currency}.razorpayPlanId`;
        const currentAmount = planDoc.billing?.web?.currencies?.[currency]?.amount;
        const currentPlanId =
          planDoc.billing?.web?.currencies?.[currency]?.razorpayPlanId;

        if (currentAmount == null) {
          updates[amountPath] =
            this.getEnvCurrencyAmount(paidPlan, currency) ?? planDoc.price;
        }

        if (currentPlanId == null || currentPlanId === "") {
          const envPlanId = this.getEnvRazorpayPlanId(paidPlan, currency);
          if (envPlanId) {
            updates[planIdPath] = envPlanId;
          }
        }
      }
    }

    if (Object.keys(updates).length > 0) {
      await PlanConfig.updateOne({ _id: planDoc._id }, { $set: updates });
    }
  }

  /**
   * Backfill the journal-first flags (`chat`, `journalAI`) onto plan docs
   * seeded before they existed: Pro/Max get `true` (paying users keep what
   * they have today), Free gets `false`. Only missing keys are written, so
   * admin-edited values are never overwritten. Idempotent. Deliberately
   * limited to these keys — other absent flags (e.g. `voiceNotes`) stay an
   * admin decision rather than silently enabling paid features on deploy.
   */
  private async ensureFeatureDefaults(
    plan: (typeof DEFAULT_PLANS)[number]
  ): Promise<void> {
    const backfillKeys: PlanFeatureKey[] = ["chat", "journalAI"];
    for (const key of backfillKeys) {
      const value = plan.features[key];
      const path = `features.${key}`;
      const result = await PlanConfig.updateOne(
        { plan: plan.plan, [path]: { $exists: false } },
        { $set: { [path]: value } }
      );
      if (result.modifiedCount > 0) {
        logger.info(`Backfilled plan feature ${plan.plan}.${key}=${value}`);
      }
    }
  }

  async seedDefaultPlans(): Promise<void> {
    try {
      const settings = await AppSettings.findOne();
      const legacyWaitlistMode = settings?.paymentsWaitlistMode ?? true;

      for (const plan of DEFAULT_PLANS) {
        const existing = await PlanConfig.findOne({ plan: plan.plan });
        if (!existing) {
          await PlanConfig.create(this.buildSeedPlan(plan, legacyWaitlistMode));
          logger.info(`Seeded default plan: ${plan.plan}`);
        } else {
          await this.ensureBillingDefaults(existing, legacyWaitlistMode);
          await this.ensureFeatureDefaults(plan);
        }
      }
      this.featureCache = null;

      // Seed app settings if not present
      if (!settings) {
        await AppSettings.create({
          requireApproval: true,
          paymentsWaitlistMode: true,
        });
        logger.info("Seeded default app settings");
      }
    } catch (error) {
      logger.error("Failed to seed default plans:", error);
    }
  }

  async getAllPlans(): Promise<IPlanConfig[]> {
    return PlanConfig.find().sort({ price: 1 });
  }

  async getPlan(planName: UserPlan): Promise<IPlanConfig | null> {
    return PlanConfig.findOne({ plan: planName });
  }

  getWebAvailability(plan: IPlanConfig): WebPlanAvailability {
    if (plan.plan === "free") {
      return "disabled";
    }

    return plan.billing?.web?.availability || "disabled";
  }

  getAndroidAvailability(plan: IPlanConfig): AndroidPlanAvailability {
    if (plan.plan === "free") {
      return "disabled";
    }

    return plan.billing?.android?.availability || "disabled";
  }

  getAndroidProductId(plan: IPlanConfig): string | undefined {
    if (plan.plan === "free") return undefined;
    const id = plan.billing?.android?.productId?.trim();
    return id || undefined;
  }

  getSupportedCurrencies(plan: IPlanConfig): BillingCurrency[] {
    if (plan.plan === "free") return [];

    return (["INR", "USD"] as BillingCurrency[]).filter((currency) => {
      const config = plan.billing?.web?.currencies?.[currency];
      return Boolean(config && config.amount > 0 && config.razorpayPlanId);
    });
  }

  private async getFeatureMap(): Promise<Map<string, Record<string, boolean>>> {
    if (this.featureCache && Date.now() - this.featureCache.at < FEATURE_CACHE_TTL_MS) {
      return this.featureCache.byPlan;
    }
    const plans = await PlanConfig.find().select("plan features").lean();
    const byPlan = new Map(
      plans.map((p) => [
        String(p.plan),
        (p.features ?? {}) as unknown as Record<string, boolean>,
      ])
    );
    this.featureCache = { at: Date.now(), byPlan };
    return byPlan;
  }

  async userHasFeature(userId: string, feature: string): Promise<boolean> {
    try {
      if (!isValidObjectId(userId)) return false;
      const user = await User.findById(userId).select("plan role").lean();
      if (!user) return false;
      if (user.role === "admin") return true;

      const features = (await this.getFeatureMap()).get(user.plan || "free");
      return features?.[feature] === true;
    } catch (error) {
      logger.error(`Failed checking feature "${feature}" for user ${userId}:`, error);
      return false;
    }
  }

  /**
   * Batch entitlement check for background jobs: the subset of `userIds`
   * whose plan includes every listed feature (admins always pass). Fails
   * closed — on error no one is returned, so no paid AI work runs.
   */
  async filterUsersWithFeature(
    userIds: string[],
    features: PlanFeatureKey | PlanFeatureKey[]
  ): Promise<Set<string>> {
    const wanted = Array.isArray(features) ? features : [features];
    const ids = [...new Set(userIds.map(String))].filter((id) => isValidObjectId(id));
    if (ids.length === 0) return new Set();

    try {
      const [users, byPlan] = await Promise.all([
        User.find({ _id: { $in: ids } }).select("plan role").lean(),
        this.getFeatureMap(),
      ]);
      const allowed = new Set<string>();
      for (const user of users) {
        const planFeatures = byPlan.get(user.plan || "free");
        if (user.role === "admin" || wanted.every((f) => planFeatures?.[f] === true)) {
          allowed.add(String(user._id));
        }
      }
      return allowed;
    } catch (error) {
      logger.error(`Batch feature check failed (${wanted.join(", ")}):`, error);
      return new Set();
    }
  }

  async updatePlan(
    planName: UserPlan,
    updates: Partial<IPlanConfig>,
    adminId: string
  ): Promise<IPlanConfig | null> {
    // Don't allow changing the plan key itself
    const { plan, ...safeUpdates } = updates as any;

    const updated = await PlanConfig.findOneAndUpdate(
      { plan: planName },
      { $set: { ...safeUpdates, updatedBy: adminId } },
      { new: true }
    );

    if (updated) {
      this.featureCache = null;
      logger.info(`Plan ${planName} updated by admin ${adminId}`);
    }

    return updated;
  }
}

export const planService = new PlanService();
