"use client";

import { useState, useEffect } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Loader2, Gauge, AlertTriangle, Ban, Users } from "lucide-react";
import { adminApi, type UsageHealth } from "@/lib/admin-api";

const planColors: Record<string, string> = {
  free: "bg-gray-100 text-gray-800",
  pro: "bg-blue-100 text-blue-800",
  max: "bg-purple-100 text-purple-800",
};

const bucketColors: Record<string, string> = {
  "<50%": "bg-emerald-500",
  "50-75%": "bg-lime-500",
  "75-90%": "bg-amber-500",
  "90-100%": "bg-orange-500",
  ">=100%": "bg-red-500",
};

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export default function AdminLimitsPage() {
  const [data, setData] = useState<UsageHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState("7");

  useEffect(() => {
    let active = true;
    setLoading(true);
    adminApi
      .getUsageHealth(parseInt(days))
      .then((result) => {
        if (active) setData(result);
      })
      .catch((error) => console.error("Failed to fetch usage health:", error))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [days]);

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
        Failed to load usage health.
      </p>
    );
  }

  const totalBucketed = data.buckets.reduce((sum, b) => sum + b.count, 0) || 1;
  const maxTrend = Math.max(...data.blocks.trend.map((d) => d.totalBlocks), 1);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Limits</h1>
          <p className="text-muted-foreground text-sm">
            How close active users are to their daily plan limits, and how often
            limits actually block interactions
          </p>
        </div>
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="14">Last 14 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Summary Cards */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Active Today</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.activeUsersToday}</div>
            <p className="text-xs text-muted-foreground">Users with usage today</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Near Limit</CardTitle>
            <Gauge className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-600">
              {data.nearLimitCount}
            </div>
            <p className="text-xs text-muted-foreground">At ≥90% of a limit</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">At / Over Limit</CardTitle>
            <AlertTriangle className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-600">
              {data.atLimitCount}
            </div>
            <p className="text-xs text-muted-foreground">Hit 100% today</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Blocked Today</CardTitle>
            <Ban className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {data.blocks.today.usersBlocked}
            </div>
            <p className="text-xs text-muted-foreground">
              {data.blocks.today.totalBlocks} block
              {data.blocks.today.totalBlocks !== 1 ? "s" : ""}
            </p>
          </CardContent>
        </Card>
        <Card className="col-span-2 md:col-span-1">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Blocks by Cap</CardTitle>
            <Ban className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-sm font-medium">
              {data.blocks.today.messageBlocks} msg
            </div>
            <div className="text-sm font-medium">
              {data.blocks.today.tokenBlocks} token
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Bucket distribution */}
      <Card>
        <CardHeader>
          <CardTitle>Usage Distribution (today)</CardTitle>
          <CardDescription>
            Active users grouped by how much of their daily limit they&apos;ve
            used (max of message % and token %)
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.activeUsersToday > 0 ? (
            <div className="space-y-3">
              {data.buckets.map((bucket) => (
                <div key={bucket.range}>
                  <div className="flex items-center justify-between mb-1 text-sm">
                    <span className="text-muted-foreground">{bucket.range}</span>
                    <span className="font-mono font-medium">{bucket.count}</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className={`h-full rounded-full ${bucketColors[bucket.range] || "bg-gray-400"}`}
                      style={{
                        width: `${(bucket.count / totalBucketed) * 100}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground text-center py-6">
              No active users today
            </p>
          )}
        </CardContent>
      </Card>

      {/* Near-limit users */}
      <Card>
        <CardHeader>
          <CardTitle>Users Near Their Limit (≥90%)</CardTitle>
          <CardDescription>
            These users may be getting blocked — consider whether limits are too
            tight
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0 sm:p-6">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead className="text-right">Messages</TableHead>
                  <TableHead className="text-right">Tokens</TableHead>
                  <TableHead className="text-right">Peak %</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.nearLimit.map((u) => (
                  <TableRow key={u.userId}>
                    <TableCell className="max-w-[180px] truncate">
                      {u.email}
                    </TableCell>
                    <TableCell>
                      <Badge className={planColors[u.plan] || "bg-gray-100"}>
                        {u.plan}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {u.messagesUsed}/{u.messagesLimit}
                      <span className="text-muted-foreground ml-1">
                        ({u.messagesPercent}%)
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatTokens(u.tokensUsed)}/{formatTokens(u.tokensLimit)}
                      <span className="text-muted-foreground ml-1">
                        ({u.tokensPercent}%)
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-mono font-semibold">
                      <span
                        className={
                          u.effectivePercent >= 100
                            ? "text-red-600"
                            : "text-orange-600"
                        }
                      >
                        {u.effectivePercent}%
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
                {data.nearLimit.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="text-center py-8 text-muted-foreground"
                    >
                      No users near their limit today
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Per-plan averages */}
      <Card>
        <CardHeader>
          <CardTitle>Average Usage by Plan (today)</CardTitle>
          <CardDescription>
            Mean peak-limit usage across active users on each tier
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.byPlan.length > 0 ? (
            <div className="space-y-4">
              {data.byPlan.map((p) => (
                <div key={p.plan} className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <Badge className={planColors[p.plan] || "bg-gray-100"}>
                        {p.plan.toUpperCase()}
                      </Badge>
                      <span className="text-sm text-muted-foreground">
                        {p.activeUsers} active
                      </span>
                    </div>
                    <span className="text-sm font-medium">{p.avgPercent}%</span>
                  </div>
                  <Progress value={p.avgPercent} className="h-2" />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground text-center py-4">
              No usage data for today
            </p>
          )}
        </CardContent>
      </Card>

      {/* Block trend */}
      <Card>
        <CardHeader>
          <CardTitle>Rate-Limit Blocks Trend</CardTitle>
          <CardDescription>
            Users denied by daily limits per day — high or rising values suggest
            limits are choking real usage
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.blocks.trend.length > 0 ? (
            <div className="space-y-3">
              {data.blocks.trend.map((d) => (
                <div key={d.day}>
                  <div className="flex items-center justify-between mb-1 gap-2">
                    <span className="text-xs text-muted-foreground shrink-0">
                      {d.day}
                    </span>
                    <span className="text-xs text-right shrink-0">
                      <span className="font-mono font-medium">
                        {d.usersBlocked}
                      </span>
                      <span className="text-muted-foreground ml-1">
                        users / {d.totalBlocks} blocks
                      </span>
                    </span>
                  </div>
                  <Progress
                    value={(d.totalBlocks / maxTrend) * 100}
                    className="h-2"
                  />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground text-center py-8">
              No blocks recorded in this period
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
