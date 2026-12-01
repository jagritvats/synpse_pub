"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, Save } from "lucide-react";
import { adminApi, type PlanConfig } from "@/lib/admin-api";
import { toast } from "sonner";

interface PlanEditorProps {
  plans: PlanConfig[];
  onRefresh: () => void;
}

export function PlanEditor({ plans, onRefresh }: PlanEditorProps) {
  const [saving, setSaving] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, Partial<PlanConfig>>>({});

  const getEditedValue = (plan: PlanConfig, field: keyof PlanConfig) => {
    return edits[plan.plan]?.[field] ?? plan[field];
  };

  const setField = (planName: string, field: string, value: any) => {
    setEdits((prev) => ({
      ...prev,
      [planName]: { ...prev[planName], [field]: value },
    }));
  };

  const setFeature = (planName: string, feature: string, value: boolean) => {
    const currentFeatures = edits[planName]?.features ||
      plans.find((p) => p.plan === planName)?.features || {} as any;
    setEdits((prev) => ({
      ...prev,
      [planName]: {
        ...prev[planName],
        features: { ...currentFeatures, [feature]: value } as any,
      },
    }));
  };

  const getBilling = (planName: string) => {
    return (
      edits[planName]?.billing ||
      plans.find((p) => p.plan === planName)?.billing || {
        web: {
          availability: "disabled",
          currencies: {
            INR: { amount: 0, razorpayPlanId: "" },
            USD: { amount: 0, razorpayPlanId: "" },
          },
        },
        android: {
          availability: "disabled",
          productId: "",
        },
      }
    ) as PlanConfig["billing"];
  };

  const setAndroidAvailability = (
    planName: string,
    value: "disabled" | "active"
  ) => {
    const currentBilling = getBilling(planName);
    setEdits((prev) => ({
      ...prev,
      [planName]: {
        ...prev[planName],
        billing: {
          ...currentBilling,
          android: {
            ...(currentBilling.android ?? { availability: "disabled", productId: "" }),
            availability: value,
          },
        },
      },
    }));
  };

  const setAndroidProductId = (planName: string, value: string) => {
    const currentBilling = getBilling(planName);
    setEdits((prev) => ({
      ...prev,
      [planName]: {
        ...prev[planName],
        billing: {
          ...currentBilling,
          android: {
            ...(currentBilling.android ?? { availability: "disabled", productId: "" }),
            productId: value,
          },
        },
      },
    }));
  };

  const setBillingAvailability = (
    planName: string,
    value: "disabled" | "waitlist" | "active"
  ) => {
    const currentBilling = getBilling(planName);
    setEdits((prev) => ({
      ...prev,
      [planName]: {
        ...prev[planName],
        billing: {
          ...currentBilling,
          web: {
            ...currentBilling.web,
            availability: value,
          },
        },
      },
    }));
  };

  const setBillingCurrencyField = (
    planName: string,
    currency: "INR" | "USD",
    field: "amount" | "razorpayPlanId",
    value: number | string
  ) => {
    const currentBilling = getBilling(planName);
    setEdits((prev) => ({
      ...prev,
      [planName]: {
        ...prev[planName],
        billing: {
          ...currentBilling,
          web: {
            ...currentBilling.web,
            currencies: {
              ...currentBilling.web.currencies,
              [currency]: {
                ...currentBilling.web.currencies[currency],
                [field]: value,
              },
            },
          },
        },
      },
    }));
  };

  const handleSave = async (planName: string) => {
    const updates = edits[planName];
    if (!updates) return;

    setSaving(planName);
    try {
      await adminApi.updatePlan(planName, updates);
      toast.success(`${planName} plan updated`);
      setEdits((prev) => {
        const next = { ...prev };
        delete next[planName];
        return next;
      });
      onRefresh();
    } catch (error: any) {
      toast.error(`Failed to update plan: ${error.message}`);
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="grid gap-6 md:grid-cols-3">
      {plans.map((plan) => {
        const features = (edits[plan.plan]?.features || plan.features) as any;
        const hasEdits = !!edits[plan.plan];
        const billing = getBilling(plan.plan);

        return (
          <Card key={plan.plan}>
            <CardHeader>
              <CardTitle>{plan.displayName}</CardTitle>
              <CardDescription>
                ${getEditedValue(plan, "price") as number}/month
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Price ($/month)</Label>
                <Input
                  type="number"
                  value={getEditedValue(plan, "price") as number}
                  onChange={(e) =>
                    setField(plan.plan, "price", Number(e.target.value))
                  }
                />
              </div>
              <div className="space-y-2">
                <Label>Messages/Day</Label>
                <Input
                  type="number"
                  value={getEditedValue(plan, "messagesPerDay") as number}
                  onChange={(e) =>
                    setField(plan.plan, "messagesPerDay", Number(e.target.value))
                  }
                />
              </div>
              <div className="space-y-2">
                <Label>Tokens/Day</Label>
                <Input
                  type="number"
                  value={getEditedValue(plan, "tokensPerDay") as number}
                  onChange={(e) =>
                    setField(plan.plan, "tokensPerDay", Number(e.target.value))
                  }
                />
              </div>
              <div className="space-y-2">
                <Label>Max Tokens/Message</Label>
                <Input
                  type="number"
                  value={getEditedValue(plan, "maxTokensPerMessage") as number}
                  onChange={(e) =>
                    setField(
                      plan.plan,
                      "maxTokensPerMessage",
                      Number(e.target.value)
                    )
                  }
                />
              </div>
              {plan.plan !== "free" && (
                <>
                  <div className="space-y-2">
                    <Label>Web Availability</Label>
                    <Select
                      value={billing.web.availability}
                      onValueChange={(value) =>
                        setBillingAvailability(
                          plan.plan,
                          value as "disabled" | "waitlist" | "active"
                        )
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="disabled">Disabled</SelectItem>
                        <SelectItem value="waitlist">Waitlist</SelectItem>
                        <SelectItem value="active">Active</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {(["INR", "USD"] as const).map((currency) => (
                    <div key={currency} className="space-y-3 rounded-md border p-3">
                      <Label>{currency} Billing</Label>
                      <div className="space-y-2">
                        <Label>{currency} Monthly Price</Label>
                        <Input
                          type="number"
                          value={billing.web.currencies[currency].amount}
                          onChange={(e) =>
                            setBillingCurrencyField(
                              plan.plan,
                              currency,
                              "amount",
                              Number(e.target.value)
                            )
                          }
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>{currency} Razorpay Plan ID</Label>
                        <Input
                          value={
                            billing.web.currencies[currency].razorpayPlanId || ""
                          }
                          onChange={(e) =>
                            setBillingCurrencyField(
                              plan.plan,
                              currency,
                              "razorpayPlanId",
                              e.target.value
                            )
                          }
                        />
                      </div>
                    </div>
                  ))}
                  <div className="space-y-3 rounded-md border p-3">
                    <Label>Android (Google Play) Billing</Label>
                    <div className="space-y-2">
                      <Label>Availability</Label>
                      <Select
                        value={billing.android?.availability ?? "disabled"}
                        onValueChange={(value) =>
                          setAndroidAvailability(
                            plan.plan,
                            value as "disabled" | "active"
                          )
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="disabled">Disabled</SelectItem>
                          <SelectItem value="active">Active</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Play Console Product ID</Label>
                      <Input
                        value={billing.android?.productId ?? ""}
                        placeholder={
                          plan.plan === "pro" ? "pro_monthly" : "max_monthly"
                        }
                        onChange={(e) =>
                          setAndroidProductId(plan.plan, e.target.value)
                        }
                      />
                    </div>
                  </div>
                </>
              )}
              <div className="space-y-3 pt-2">
                <Label className="text-sm font-medium">Features</Label>
                {["chat", "journalAI", "thinking", "activities", "telegram", "social", "imageGeneration", "voiceNotes"].map((feat) => (
                  <div key={feat} className="flex items-center justify-between">
                    <span className="text-sm capitalize">{feat}</span>
                    <Switch
                      checked={features?.[feat] ?? false}
                      onCheckedChange={(val) => setFeature(plan.plan, feat, val)}
                    />
                  </div>
                ))}
              </div>
              {hasEdits && (
                <Button
                  className="w-full"
                  onClick={() => handleSave(plan.plan)}
                  disabled={saving === plan.plan}
                >
                  {saving === plan.plan ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  Save Changes
                </Button>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
