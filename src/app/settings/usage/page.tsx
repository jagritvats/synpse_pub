"use client";

import { useState, useEffect } from "react";
import { useAuth } from "@/context/auth-context";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { apiClient } from "@/lib/api-client";
import { Loader2 } from "lucide-react";
import { SubscriptionPlans } from "@/components/subscription/subscription-plans";

interface UsageData {
  messagesUsed: number;
  messagesLimit: number;
  messagesPercent: number;
  tokensUsed: number;
  tokensLimit: number;
  tokensPercent: number;
  plan: string;
  breakdown?: {
    byFamily: Array<{ family: string; totalTokens: number }>;
    byFeature: Array<{ feature: string; totalTokens: number }>;
  };
}

export default function UsagePage() {
  const { user } = useAuth();
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchUsage = async () => {
      try {
        const data = await apiClient<UsageData>("/auth/usage");
        setUsage(data);
      } catch (error) {
        console.error("Failed to fetch usage:", error);
      } finally {
        setLoading(false);
      }
    };
    fetchUsage();
  }, []);

  const planColors: Record<string, string> = {
    free: "bg-gray-100 text-gray-800",
    pro: "bg-blue-100 text-blue-800",
    max: "bg-purple-100 text-purple-800",
  };

  const currentPlan = usage?.plan || user?.plan || "free";

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">Usage & Plan</h3>
        <p className="text-sm text-muted-foreground">
          Your current plan usage, limits, and subscription options
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : usage ? (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Current Plan</CardTitle>
                <Badge className={planColors[usage.plan] || "bg-gray-100"}>
                  {usage.plan.toUpperCase()}
                </Badge>
              </div>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Messages Today</CardTitle>
              <CardDescription>
                {usage.messagesUsed} / {usage.messagesLimit} messages used
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                <Progress value={usage.messagesPercent} className="h-3" />
                <p className="text-right text-sm font-medium">
                  {usage.messagesPercent}%
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Tokens Today</CardTitle>
              <CardDescription>
                {usage.tokensUsed.toLocaleString()} /{" "}
                {usage.tokensLimit.toLocaleString()} tokens used
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                <Progress value={usage.tokensPercent} className="h-3" />
                <p className="text-right text-sm font-medium">
                  {usage.tokensPercent}%
                </p>
              </div>
            </CardContent>
          </Card>

          <p className="text-xs text-muted-foreground">
            Usage resets daily at midnight UTC.
          </p>

          {usage.breakdown?.byFamily?.length ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Token Breakdown Today</CardTitle>
                <CardDescription>All AI usage counts toward the daily token budget.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {usage.breakdown.byFamily.map((item) => (
                  <div key={item.family} className="flex items-center justify-between text-sm">
                    <span className="capitalize text-muted-foreground">{item.family}</span>
                    <span className="font-medium">{item.totalTokens.toLocaleString()} tokens</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : (
        <p className="text-muted-foreground">Failed to load usage data.</p>
      )}

      {/* Subscription Plans */}
      <div className="border-t pt-6">
        <SubscriptionPlans currentPlan={currentPlan} />
      </div>
    </div>
  );
}
