"use client";

import { useEffect, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Loader2, HeartHandshake, MousePointerClick, MessageSquare, BellOff } from "lucide-react";
import {
  adminApi,
  type WinbackAnalytics,
  type WinbackChannel,
  type WinbackTier,
} from "@/lib/admin-api";

const CHANNEL_ORDER: WinbackChannel[] = ["mobilePush", "webPush", "telegram"];
const CHANNEL_LABEL: Record<WinbackChannel, string> = {
  mobilePush: "Mobile push",
  webPush: "Web push",
  telegram: "Telegram",
};
const TIER_LABEL: Record<WinbackTier, string> = {
  short_term: "Short-term (7-30d)",
  long_term: "Long-term (30-120d)",
};

const RANGES: { label: string; days: number }[] = [
  { label: "Last 7 days", days: 7 },
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
];

function pct(num: number, den: number): string {
  if (!den) return "—";
  return `${((num / den) * 100).toFixed(1)}%`;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    return d.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

export default function AdminWinbackPage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<WinbackAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    adminApi
      .getWinbackAnalytics(days)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((err) => {
        if (active) setError(err?.message ?? "Failed to load analytics");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [days]);

  if (loading && !data) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
        {error}
      </div>
    );
  }

  if (!data) return null;

  const { totals, byTier, byChannel, byAttemptNumber, recent } = data;
  const ctr = pct(totals.clicked, totals.attempts);
  const replyRate = pct(totals.replied, totals.attempts);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold">Win-back Analytics</h1>
          <p className="text-muted-foreground">
            Re-engagement performance across short-term and long-term tiers.
          </p>
        </div>
        <div className="flex gap-2">
          {RANGES.map((range) => (
            <Button
              key={range.days}
              size="sm"
              variant={days === range.days ? "default" : "outline"}
              onClick={() => setDays(range.days)}
            >
              {range.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          icon={<HeartHandshake className="h-4 w-4" />}
          label="Attempts sent"
          value={totals.attempts.toLocaleString()}
          sub={`${totals.delivered.toLocaleString()} delivered`}
        />
        <StatCard
          icon={<MousePointerClick className="h-4 w-4" />}
          label="Clicks"
          value={totals.clicked.toLocaleString()}
          sub={`CTR ${ctr}`}
        />
        <StatCard
          icon={<MessageSquare className="h-4 w-4" />}
          label="Replies"
          value={totals.replied.toLocaleString()}
          sub={`Reply rate ${replyRate}`}
        />
        <StatCard
          icon={<BellOff className="h-4 w-4" />}
          label="Capped out"
          value={totals.gaveUp.toLocaleString()}
          sub="Hit max attempts"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle>By tier</CardTitle>
            <CardDescription>Compare short vs long-term performance</CardDescription>
          </CardHeader>
          <CardContent>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b">
                  <th className="py-2 font-medium">Tier</th>
                  <th className="py-2 font-medium text-right">Attempts</th>
                  <th className="py-2 font-medium text-right">CTR</th>
                  <th className="py-2 font-medium text-right">Reply</th>
                </tr>
              </thead>
              <tbody>
                {(Object.keys(byTier) as WinbackTier[]).map((tier) => {
                  const row = byTier[tier];
                  return (
                    <tr key={tier} className="border-b last:border-0">
                      <td className="py-2">{TIER_LABEL[tier]}</td>
                      <td className="py-2 text-right">{row.attempts}</td>
                      <td className="py-2 text-right">{pct(row.clicked, row.attempts)}</td>
                      <td className="py-2 text-right">{pct(row.replied, row.attempts)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>By channel</CardTitle>
            <CardDescription>Which delivery channel earns the click</CardDescription>
          </CardHeader>
          <CardContent>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b">
                  <th className="py-2 font-medium">Channel</th>
                  <th className="py-2 font-medium text-right">Delivered</th>
                  <th className="py-2 font-medium text-right">Clicks</th>
                  <th className="py-2 font-medium text-right">CTR</th>
                </tr>
              </thead>
              <tbody>
                {CHANNEL_ORDER.map((channel) => {
                  const row = byChannel[channel];
                  return (
                    <tr key={channel} className="border-b last:border-0">
                      <td className="py-2">{CHANNEL_LABEL[channel]}</td>
                      <td className="py-2 text-right">{row.attempts}</td>
                      <td className="py-2 text-right">{row.clicked}</td>
                      <td className="py-2 text-right">
                        {row.attempts > 0
                          ? `${(row.ctr * 100).toFixed(1)}%`
                          : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>By attempt number</CardTitle>
          <CardDescription>
            Does later in the sequence still bring users back?
          </CardDescription>
        </CardHeader>
        <CardContent>
          {byAttemptNumber.length === 0 ? (
            <p className="text-sm text-muted-foreground">No attempts in range</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b">
                  <th className="py-2 font-medium">Attempt #</th>
                  <th className="py-2 font-medium text-right">Sent</th>
                  <th className="py-2 font-medium text-right">CTR</th>
                  <th className="py-2 font-medium text-right">Reply</th>
                </tr>
              </thead>
              <tbody>
                {byAttemptNumber.map((row) => (
                  <tr key={row.n} className="border-b last:border-0">
                    <td className="py-2">#{row.n}</td>
                    <td className="py-2 text-right">{row.attempts}</td>
                    <td className="py-2 text-right">{pct(row.clicked, row.attempts)}</td>
                    <td className="py-2 text-right">{pct(row.replied, row.attempts)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent attempts</CardTitle>
          <CardDescription>Last 20 win-back deliveries</CardDescription>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">No attempts in range</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground border-b">
                    <th className="py-2 font-medium">User</th>
                    <th className="py-2 font-medium">Sent</th>
                    <th className="py-2 font-medium">Tier</th>
                    <th className="py-2 font-medium text-right">#</th>
                    <th className="py-2 font-medium">Channels</th>
                    <th className="py-2 font-medium text-right">Day-since</th>
                    <th className="py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((row) => {
                    const channels = (Object.keys(row.channels) as WinbackChannel[])
                      .filter((c) => row.channels[c])
                      .map((c) => CHANNEL_LABEL[c])
                      .join(", ") || "—";
                    return (
                      <tr key={row._id} className="border-b last:border-0">
                        <td className="py-2 font-mono text-xs truncate max-w-[10rem]">
                          {row.userId}
                        </td>
                        <td className="py-2 whitespace-nowrap">{fmtDate(row.sentAt)}</td>
                        <td className="py-2 text-xs">
                          {row.tier === "long_term" ? "long" : "short"}
                        </td>
                        <td className="py-2 text-right">{row.attemptNumber}</td>
                        <td className="py-2 text-xs">{channels}</td>
                        <td className="py-2 text-right">{row.daysSinceLastMessage}</td>
                        <td className="py-2 text-xs">
                          {row.replied ? (
                            <span className="rounded bg-emerald-100 text-emerald-900 px-1.5 py-0.5">
                              replied
                            </span>
                          ) : row.clicked ? (
                            <span className="rounded bg-amber-100 text-amber-900 px-1.5 py-0.5">
                              clicked
                            </span>
                          ) : (
                            <span className="text-muted-foreground">sent</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <Card>
      <CardContent className="pt-6 space-y-1">
        <div className="flex items-center gap-2 text-muted-foreground text-sm">
          {icon}
          <span>{label}</span>
        </div>
        <div className="text-2xl font-semibold">{value}</div>
        <div className="text-xs text-muted-foreground">{sub}</div>
      </CardContent>
    </Card>
  );
}
