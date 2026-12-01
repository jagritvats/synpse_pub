import crypto from "crypto";
import { BillingCurrency } from "../models/plan-config.model";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("RazorpaySubscriptionService");

interface RazorpaySubscriptionEntity {
  id: string;
  status:
    | "created"
    | "authenticated"
    | "active"
    | "pending"
    | "halted"
    | "cancelled"
    | "completed"
    | "expired";
  plan_id: string;
  customer_id?: string | null;
  current_start?: number | null;
  current_end?: number | null;
  charge_at?: number | null;
  ended_at?: number | null;
  short_url?: string;
  remaining_count?: number;
  paid_count?: number;
  notes?: Record<string, string>;
}

class RazorpaySubscriptionService {
  private readonly baseUrl = "https://api.razorpay.com/v1";

  isConfigured(): boolean {
    return Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
  }

  getCheckoutKey(): string {
    const keyId =
      process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID;
    if (!keyId) {
      throw new Error("Razorpay key id is not configured");
    }

    return keyId;
  }

  private getAuthHeader(): string {
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    if (!keyId || !keySecret) {
      throw new Error("Razorpay is not configured");
    }

    return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
  }

  private async request<T>(
    path: string,
    init: RequestInit = {}
  ): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: this.getAuthHeader(),
        "Content-Type": "application/json",
        ...(init.headers || {}),
      },
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message =
        data?.error?.description ||
        data?.error?.reason ||
        data?.message ||
        `Razorpay request failed with status ${response.status}`;
      throw new Error(message);
    }

    return data as T;
  }

  async createSubscription(params: {
    razorpayPlanId: string;
    plan: "pro" | "max";
    currency: BillingCurrency;
    userId: string;
    email: string;
    name?: string;
  }): Promise<RazorpaySubscriptionEntity> {
    const payload = {
      plan_id: params.razorpayPlanId,
      total_count: 6,
      quantity: 1,
      customer_notify: true,
      notes: {
        userId: params.userId,
        plan: params.plan,
        currency: params.currency,
        email: params.email,
        name: params.name || "",
      },
    };

    logger.info(
      `Creating Razorpay subscription for user ${params.userId} on ${params.plan}/${params.currency}`
    );

    return this.request<RazorpaySubscriptionEntity>("/subscriptions", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async fetchSubscription(
    subscriptionId: string
  ): Promise<RazorpaySubscriptionEntity> {
    return this.request<RazorpaySubscriptionEntity>(
      `/subscriptions/${subscriptionId}`
    );
  }

  async cancelSubscription(
    subscriptionId: string
  ): Promise<RazorpaySubscriptionEntity> {
    return this.request<RazorpaySubscriptionEntity>(
      `/subscriptions/${subscriptionId}/cancel`,
      {
        method: "POST",
        body: JSON.stringify({ cancel_at_cycle_end: true }),
      }
    );
  }

  verifyCheckoutSignature(params: {
    paymentId: string;
    subscriptionId: string;
    signature: string;
  }): boolean {
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret) {
      throw new Error("Razorpay secret is not configured");
    }

    const generated = crypto
      .createHmac("sha256", keySecret)
      .update(`${params.paymentId}|${params.subscriptionId}`)
      .digest("hex");

    return generated === params.signature;
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret || !signature) return false;

    const generated = crypto
      .createHmac("sha256", secret)
      .update(rawBody)
      .digest("hex");

    return generated === signature;
  }
}

export const razorpaySubscriptionService = new RazorpaySubscriptionService();
