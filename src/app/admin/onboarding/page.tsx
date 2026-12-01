"use client";

import { useState, useEffect } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  Loader2,
  CheckCircle2,
  SkipForward,
  TrendingDown,
  UserPlus,
} from "lucide-react";
import { adminApi, type OnboardingFunnel } from "@/lib/admin-api";

const segments: Array<{
  key: keyof Pick<
    OnboardingFunnel,
    | "completed"
    | "skipped"
    | "droppedOff"
    | "notStartedFresh"
    | "notStartedAbandoned"
  >;
  label: string;
  color: string;
  hint: string;
}> = [
  {
    key: "completed",
    label: "Completed",
    color: "bg-emerald-500",
    hint: "Finished the full flow",
  },
  {
    key: "skipped",
    label: "Skipped",
    color: "bg-blue-500",
    hint: "Used skip-all to finish",
  },
  {
    key: "droppedOff",
    label: "Dropped off",
    color: "bg-amber-500",
    hint: "Started, has partial progress, never finished",
  },
  {
    key: "notStartedFresh",
    label: "Not started (fresh)",
    color: "bg-gray-400",
    hint: "No progress, account < 24h old — may still be onboarding",
  },
  {
    key: "notStartedAbandoned",
    label: "Not started (abandoned)",
    color: "bg-gray-600",
    hint: "No progress, account > 24h old",
  },
];

export default function AdminOnboardingPage() {
  const [data, setData] = useState<OnboardingFunnel | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    adminApi
      .getOnboardingFunnel()
      .then((result) => {
        if (active) setData(result);
      })
      .catch((error) =>
        console.error("Failed to fetch onboarding funnel:", error)
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!data) {
    return (
      <p className="text-muted-foreground py-12 text-center">
        Failed to load onboarding funnel.
      </p>
    );
  }

  const total = data.totalUsers || 1;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold">Onboarding</h1>
        <p className="text-muted-foreground text-sm">
          Completion, skips, and drop-off across all users
        </p>
      </div>

      {/* Summary cards */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Completion Rate</CardTitle>
            <CheckCircle2 className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-emerald-600">
              {data.completionRate}%
            </div>
            <p className="text-xs text-muted-foreground">
              Finished (incl. skip)
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Skip Rate</CardTitle>
            <SkipForward className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.skipRate}%</div>
            <p className="text-xs text-muted-foreground">Of those who finished</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Dropped Off</CardTitle>
            <TrendingDown className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-amber-600">
              {data.droppedOff}
            </div>
            <p className="text-xs text-muted-foreground">Partial, unfinished</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Median Time</CardTitle>
            <UserPlus className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {data.medianTimeToCompleteMinutes != null
                ? `${data.medianTimeToCompleteMinutes}m`
                : "—"}
            </div>
            <p className="text-xs text-muted-foreground">Signup → survey done</p>
          </CardContent>
        </Card>
      </div>

      {/* Funnel breakdown */}
      <Card>
        <CardHeader>
          <CardTitle>Funnel Breakdown</CardTitle>
          <CardDescription>
            {data.totalUsers} total users — each bar is a share of all users
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* Stacked bar */}
          <div className="mb-6 flex h-3 w-full overflow-hidden rounded-full">
            {segments.map((seg) => {
              const value = data[seg.key] as number;
              const pct = (value / total) * 100;
              if (pct <= 0) return null;
              return (
                <div
                  key={seg.key}
                  className={seg.color}
                  style={{ width: `${pct}%` }}
                  title={`${seg.label}: ${value}`}
                />
              );
            })}
          </div>

          <div className="space-y-4">
            {segments.map((seg) => {
              const value = data[seg.key] as number;
              const pct = Math.round((value / total) * 100);
              return (
                <div key={seg.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-3 w-3 rounded-sm ${seg.color}`}
                        aria-hidden
                      />
                      <span className="text-sm font-medium">{seg.label}</span>
                      <span className="text-xs text-muted-foreground hidden sm:inline">
                        — {seg.hint}
                      </span>
                    </div>
                    <span className="text-sm">
                      <span className="font-mono font-medium">{value}</span>
                      <span className="text-muted-foreground ml-1">({pct}%)</span>
                    </span>
                  </div>
                  <Progress value={pct} className="h-2" />
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Methodology note */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">About this data</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2">
          <p>
            Buckets are derived from backend signals only:{" "}
            <span className="font-mono text-xs">onboardingComplete</span> /{" "}
            <span className="font-mono text-xs">skippedOnboarding</span> flags,
            plus saved demographics or personality-survey data as a mid-flow
            progress signal.
          </p>
          <p>
            <strong>Limitation:</strong> the mobile app does not write anything
            to the backend until the final completion step, so mobile mid-flow
            drop-off is not directly observable here — those users appear as
            either &quot;completed&quot; or &quot;not started&quot;. The only
            reliable mid-flow signal today comes from the web &quot;About
            You&quot; step.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
