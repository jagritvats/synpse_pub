"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Bell, Check, CreditCard, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/auth-context";
import { apiClient } from "@/lib/api-client";
import { cacheGet, cacheSet } from "@/lib/offline-cache";
import { detectBillingCurrency } from "@/lib/detect-billing-currency";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
// Currency selector imports kept for future multi-currency support
// import {
//   Select,
//   SelectContent,
//   SelectItem,
//   SelectTrigger,
//   SelectValue,
// } from "@/components/ui/select";

type BillingCurrency = "INR" | "USD";
type PlanAvailability = "disabled" | "waitlist" | "active";

interface PlanConfig {
  plan: "free" | "pro" | "max";
  displayName: string;
  price: number;
  messagesPerDay: number;
  tokensPerDay: number;
  maxTokensPerMessage: number;
  features: {
    thinking: boolean;
    activities: boolean;
    telegram: boolean;
    social: boolean;
    imageGeneration: boolean;
    voiceNotes: boolean;
  };
  billing: {
    web: {
      availability: PlanAvailability;
      currencies: Record<
        BillingCurrency,
        {
          amount: number;
          razorpayPlanId?: string;
        }
      >;
    };
  };
}

interface ManagedSubscriptionSummary {
  id: string;
  plan: "pro" | "max";
  provider: "razorpay";
  currency: BillingCurrency;
  providerSubscriptionId: string;
  latestPaymentId?: string | null;
  status:
    | "created"
    | "authenticated"
    | "active"
    | "pending"
    | "cancel_requested"
    | "cancelled"
    | "completed"
    | "expired"
    | "halted"
    | "failed";
  cancelAtCycleEnd: boolean;
  currentStart?: string | null;
  currentEnd?: string | null;
  updatedAt: string;
}

interface SubscriptionStatus {
  plan: string;
  paymentsEnabled: boolean;
  razorpayConfigured: boolean;
  googlePlayConfigured: boolean;
  waitlistedPlans: Array<"pro" | "max">;
  planAvailability: Record<
    "pro" | "max",
    {
      availability: PlanAvailability;
      supportedCurrencies: BillingCurrency[];
      waitlisted: boolean;
    }
  >;
  managedSubscription: ManagedSubscriptionSummary | null;
}

interface CreateRazorpaySubscriptionResponse {
  key: string;
  subscriptionId: string;
  plan: "pro" | "max";
  currency: BillingCurrency;
  amount: number;
  displayName: string;
  prefill: {
    name: string;
    email: string;
  };
}

interface VerifyRazorpaySubscriptionResponse {
  verified: boolean;
  status: "processing" | "active";
  managedSubscription: ManagedSubscriptionSummary | null;
}

interface SubscriptionPlansProps {
  currentPlan: string;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, handler: (response: any) => void) => void;
    };
  }
}

function formatCurrency(currency: BillingCurrency, amount: number): string {
  if (currency === "INR") {
    return `Rs ${amount.toLocaleString("en-IN")}`;
  }

  return `$${amount.toLocaleString("en-US")}`;
}

async function loadRazorpayScript(): Promise<void> {
  if (typeof window === "undefined") return;
  if (window.Razorpay) return;

  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("Failed to load Razorpay Checkout")),
        { once: true }
      );
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Razorpay Checkout"));
    document.body.appendChild(script);
  });
}

export function SubscriptionPlans({ currentPlan }: SubscriptionPlansProps) {
  const { user, checkForExistingSession } = useAuth();
  const [plans, setPlans] = useState<PlanConfig[]>([]);
  const [subStatus, setSubStatus] = useState<SubscriptionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState<string | null>(null);
  const [processingPlan, setProcessingPlan] = useState<string | null>(null);
  const detectedCurrency = useMemo<BillingCurrency>(
    () => detectBillingCurrency(),
    []
  );

  const pickCurrency = (supported: BillingCurrency[]): BillingCurrency => {
    if (supported.includes(detectedCurrency)) return detectedCurrency;
    return supported[0] || detectedCurrency;
  };

  const fetchData = async () => {
    try {
      const [planData, statusData] = await Promise.all([
        apiClient<PlanConfig[]>("/plans", { targetBackend: "express" }).then(
          (data) => {
            cacheSet("app-config", "plans", data);
            return data;
          }
        ),
        apiClient<SubscriptionStatus>("/subscription/status").then((data) => {
          cacheSet("app-config", "subStatus", data);
          return data;
        }),
      ]);

      setPlans(planData);
      setSubStatus(statusData);
    } catch (error) {
      console.error("Failed to fetch subscription data:", error);
      const [cachedPlans, cachedStatus] = await Promise.all([
        cacheGet<PlanConfig[]>("app-config", "plans"),
        cacheGet<SubscriptionStatus>("app-config", "subStatus"),
      ]);
      if (cachedPlans) setPlans(cachedPlans);
      if (cachedStatus) setSubStatus(cachedStatus);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const managedSubscription = subStatus?.managedSubscription || null;
  const activePlanAvailability = useMemo(() => {
    if (!subStatus) return false;
    return Object.values(subStatus.planAvailability).some(
      (entry) => entry.availability === "active"
    );
  }, [subStatus]);

  const featureLabels: Record<string, string> = {
    thinking: "Background AI thinking",
    activities: "Interactive activities",
    telegram: "Telegram integration",
    social: "Social features",
    imageGeneration: "Image generation",
    voiceNotes: "Voice note journaling",
  };

  const handleJoinWaitlist = async (targetPlan: "pro" | "max") => {
    setJoining(targetPlan);
    try {
      const result = await apiClient<{ joined: boolean; email: string; plan: string }>(
        "/subscription/join-waitlist",
        { method: "POST", body: { plan: targetPlan } }
      );
      if (result.joined) {
        toast.success(
          `You're on the waitlist for ${targetPlan}. We'll notify ${result.email} when it goes live.`
        );
        await fetchData();
      }
    } catch (error: any) {
      toast.error(error.message || "Failed to join waitlist");
    } finally {
      setJoining(null);
    }
  };

  const handleSubscribe = async (targetPlan: "pro" | "max") => {
    const supported =
      subStatus?.planAvailability?.[targetPlan]?.supportedCurrencies || [];
    if (supported.length === 0) {
      toast.error("This plan is not available for checkout");
      return;
    }
    const currency: BillingCurrency = pickCurrency(supported);

    setProcessingPlan(targetPlan);
    try {
      await loadRazorpayScript();

      const checkout = await apiClient<CreateRazorpaySubscriptionResponse>(
        "/subscription/razorpay/create",
        {
          method: "POST",
          body: { plan: targetPlan, currency },
        }
      );

      if (!window.Razorpay) {
        throw new Error("Razorpay checkout is unavailable");
      }

      const razorpay = new window.Razorpay({
        key: checkout.key,
        subscription_id: checkout.subscriptionId,
        name: "Synpse",
        description: `${checkout.displayName} subscription`,
        prefill: checkout.prefill,
        notes: {
          plan: checkout.plan,
          currency: checkout.currency,
          userId: user?.id || "",
        },
        theme: {
          color: "#92400E",
        },
        handler: async (response: {
          razorpay_payment_id: string;
          razorpay_subscription_id: string;
          razorpay_signature: string;
        }) => {
          try {
            const result = await apiClient<VerifyRazorpaySubscriptionResponse>(
              "/subscription/razorpay/verify",
              {
                method: "POST",
                body: response,
              }
            );

            if (result.status === "active") {
              toast.success("Payment verified. Your subscription is being activated.");
            } else {
              toast.info("Payment received. Activation is processing.");
            }

            await fetchData();
            await checkForExistingSession();
          } catch (error: any) {
            toast.error(error.message || "Failed to verify subscription");
          } finally {
            setProcessingPlan(null);
          }
        },
      });

      razorpay.on("payment.failed", (response: any) => {
        toast.error(
          response?.error?.description || "Payment failed. Please try again."
        );
        setProcessingPlan(null);
      });

      razorpay.open();
    } catch (error: any) {
      toast.error(error.message || "Failed to start checkout");
      setProcessingPlan(null);
    }
  };

  const handleCancelSubscription = async () => {
    try {
      setProcessingPlan("cancel");
      await apiClient("/subscription/cancel", { method: "POST" });
      toast.success("Cancellation scheduled for the end of your billing cycle.");
      await fetchData();
      await checkForExistingSession();
    } catch (error: any) {
      toast.error(error.message || "Failed to cancel subscription");
    } finally {
      setProcessingPlan(null);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const isDunning =
    managedSubscription?.status === "halted" ||
    managedSubscription?.status === "failed";

  const handleResubscribe = async () => {
    if (!managedSubscription) return;
    await handleSubscribe(managedSubscription.plan);
  };

  return (
    <div className="space-y-6">
      {isDunning && managedSubscription && (
        <Card className="border-red-300 bg-red-50/60">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-red-900">
              <AlertTriangle className="h-5 w-5" />
              Payment failed
            </CardTitle>
            <CardDescription className="text-red-900/80">
              Your {managedSubscription.plan.toUpperCase()} subscription was{" "}
              {managedSubscription.status === "halted"
                ? "halted after several failed retries"
                : "marked as failed"}
              . Update your payment method and resubscribe to restore access.
            </CardDescription>
          </CardHeader>
          <CardFooter className="gap-2">
            <Button
              onClick={handleResubscribe}
              disabled={processingPlan === managedSubscription.plan}
            >
              {processingPlan === managedSubscription.plan ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CreditCard className="mr-2 h-4 w-4" />
              )}
              Resubscribe to {managedSubscription.plan.toUpperCase()}
            </Button>
          </CardFooter>
        </Card>
      )}
      {managedSubscription && !isDunning && (
        <Card className="border-amber-300 bg-amber-50/50">
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-amber-700" />
                  Manage Subscription
                </CardTitle>
                <CardDescription>
                  Your current web subscription status and renewal details
                </CardDescription>
              </div>
              <Badge variant="secondary" className="uppercase">
                {managedSubscription.status.replaceAll("_", " ")}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>
              <span className="font-medium text-foreground">Plan:</span>{" "}
              {managedSubscription.plan.toUpperCase()} ({managedSubscription.currency})
            </p>
            {managedSubscription.currentEnd && (
              <p>
                <span className="font-medium text-foreground">
                  {managedSubscription.cancelAtCycleEnd ? "Ends on:" : "Renews on:"}
                </span>{" "}
                {new Date(managedSubscription.currentEnd).toLocaleString()}
              </p>
            )}
            {managedSubscription.cancelAtCycleEnd ? (
              <p>Your subscription will remain active until the current cycle ends.</p>
            ) : (
              <p>Your subscription is managed through Razorpay recurring billing.</p>
            )}
          </CardContent>
          <CardFooter>
            <Button
              variant="outline"
              onClick={handleCancelSubscription}
              disabled={
                processingPlan === "cancel" || managedSubscription.cancelAtCycleEnd
              }
            >
              {processingPlan === "cancel" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              {managedSubscription.cancelAtCycleEnd
                ? "Cancellation Scheduled"
                : "Cancel At Period End"}
            </Button>
          </CardFooter>
        </Card>
      )}

      {!activePlanAvailability && (
        <div className="rounded-lg border border-amber-400 bg-amber-100 p-4 text-center text-sm text-foreground">
          Paid plans are not active yet. Join the waitlist for the tiers you want to be notified about.
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-3 lg:gap-8">
        {plans.map((plan) => {
          const isCurrent = currentPlan === plan.plan;
          const paidPlan = plan.plan === "free" ? null : plan.plan;
          const billing =
            plan.billing || {
              web: {
                availability: "disabled" as PlanAvailability,
                currencies: {
                  INR: { amount: 0, razorpayPlanId: "" },
                  USD: { amount: 0, razorpayPlanId: "" },
                },
              },
            };
          const availability = paidPlan
            ? subStatus?.planAvailability[paidPlan]?.availability ||
              billing.web.availability ||
              "disabled"
            : "disabled";
          const supportedCurrencies = paidPlan
            ? subStatus?.planAvailability[paidPlan]?.supportedCurrencies || []
            : [];
          const selected: BillingCurrency =
            paidPlan && supportedCurrencies.length > 0
              ? pickCurrency(supportedCurrencies)
              : detectedCurrency;
          const shownAmount =
            paidPlan && billing.web.currencies?.[selected]
              ? billing.web.currencies[selected].amount
              : plan.price;
          const isWaitlistedForThis =
            paidPlan && subStatus?.waitlistedPlans?.includes(paidPlan);
          const canSubscribe =
            paidPlan &&
            availability === "active" &&
            supportedCurrencies.length > 0 &&
            (!managedSubscription || isDunning);

          return (
            <Card
              key={plan.plan}
              className={`border-2 ${isCurrent ? "border-amber-400" : "border-transparent"}`}
            >
              <CardHeader>
                <div className="flex items-center justify-between gap-3">
                  <CardTitle className="text-2xl">{plan.displayName}</CardTitle>
                  {paidPlan ? (
                    <Badge variant="outline" className="capitalize">
                      {availability}
                    </Badge>
                  ) : null}
                </div>
                <CardDescription>
                  {plan.plan === "free" && "Get started for free"}
                  {plan.plan === "pro" && "For regular users"}
                  {plan.plan === "max" && "Maximum power"}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="text-4xl font-bold">
                  {plan.plan === "free"
                    ? "Free"
                    : formatCurrency(selected, shownAmount)}
                  <span className="text-base font-normal text-gray-500">
                    /month
                  </span>
                </div>
                <ul className="space-y-2">
                  <li className="flex items-center">
                    <Check className="mr-2 h-4 w-4 text-green-500" />
                    <span>{plan.messagesPerDay} messages/day</span>
                  </li>
                  <li className="flex items-center">
                    <Check className="mr-2 h-4 w-4 text-green-500" />
                    <span>{(plan.tokensPerDay / 1000).toLocaleString()}K tokens/day (incl. background processes)</span>
                  </li>
                  <li className="flex items-center">
                    <Check className="mr-2 h-4 w-4 text-green-500" />
                    <span>{plan.maxTokensPerMessage.toLocaleString()} max tokens/msg</span>
                  </li>
                  {Object.entries(plan.features).map(([key, enabled]) =>
                    enabled ? (
                      <li key={key} className="flex items-center">
                        <Check className="mr-2 h-4 w-4 text-green-500" />
                        <span>{featureLabels[key] || key}</span>
                      </li>
                    ) : null
                  )}
                </ul>
              </CardContent>
              <CardFooter>
                {isCurrent ? (
                  <Button
                    disabled
                    className="w-full cursor-not-allowed bg-gray-300 hover:bg-gray-300"
                  >
                    Current Plan
                  </Button>
                ) : paidPlan && availability === "waitlist" ? (
                  isWaitlistedForThis ? (
                    <Button disabled variant="outline" className="w-full gap-2">
                      <Bell className="h-4 w-4" />
                      On Waitlist
                    </Button>
                  ) : (
                    <Button
                      className="w-full gap-2 bg-amber-400 text-black hover:bg-amber-500"
                      disabled={!!joining}
                      onClick={() => handleJoinWaitlist(paidPlan)}
                    >
                      {joining === paidPlan ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Bell className="h-4 w-4" />
                      )}
                      Join Waitlist
                    </Button>
                  )
                ) : canSubscribe ? (
                  <Button
                    className="w-full gap-2"
                    onClick={() => handleSubscribe(paidPlan)}
                    disabled={
                      processingPlan === paidPlan || !subStatus?.razorpayConfigured
                    }
                  >
                    {processingPlan === paidPlan ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CreditCard className="h-4 w-4" />
                    )}
                    {subStatus?.razorpayConfigured ? "Subscribe" : "Checkout Unavailable"}
                  </Button>
                ) : paidPlan && availability === "disabled" ? (
                  <Button disabled variant="outline" className="w-full cursor-not-allowed">
                    Not Available
                  </Button>
                ) : managedSubscription && !isDunning ? (
                  <Button disabled variant="outline" className="w-full cursor-not-allowed">
                    One web subscription at a time
                  </Button>
                ) : (
                  <Button disabled variant="outline" className="w-full cursor-not-allowed">
                    {plan.displayName}
                  </Button>
                )}
              </CardFooter>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
