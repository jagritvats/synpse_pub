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
import { Loader2, Coins, MessageSquare, Users, TrendingUp, ChevronDown, ChevronUp } from "lucide-react";
import { adminApi, type AnalyticsData, type UsageStats } from "@/lib/admin-api";

const planColors: Record<string, string> = {
  free: "bg-gray-100 text-gray-800",
  pro: "bg-blue-100 text-blue-800",
  max: "bg-purple-100 text-purple-800",
};

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export default function AdminAnalyticsPage() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState("7");
  const [expandedUser, setExpandedUser] = useState<string | null>(null);
  const [userDetail, setUserDetail] = useState<UsageStats | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const fetchAnalytics = async () => {
    setLoading(true);
    try {
      const result = await adminApi.getAnalytics(parseInt(days));
      setData(result);
    } catch (error) {
      console.error("Failed to fetch analytics:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAnalytics();
  }, [days]);

  const handleExpandUser = async (userId: string) => {
    if (expandedUser === userId) {
      setExpandedUser(null);
      setUserDetail(null);
      return;
    }
    setExpandedUser(userId);
    setLoadingDetail(true);
    try {
      const detail = await adminApi.getUserUsage(userId, parseInt(days));
      setUserDetail(detail);
    } catch (error) {
      console.error("Failed to fetch user detail:", error);
    } finally {
      setLoadingDetail(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!data) {
    return <p className="text-muted-foreground py-12 text-center">Failed to load analytics data.</p>;
  }

  const maxPlanTokens = Math.max(...data.usageByPlan.map((p) => p.totalTokens), 1);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Analytics</h1>
          <p className="text-muted-foreground text-sm">Application usage statistics</p>
        </div>
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="14">Last 14 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Summary Cards — 2-col on mobile, 5-col on desktop */}
      <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Total Tokens</CardTitle>
            <Coins className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatTokens(data.summary.totalTokens)}</div>
            <p className="text-xs text-muted-foreground">Last {days} days</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Messages</CardTitle>
            <MessageSquare className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.summary.totalMessages.toLocaleString()}</div>
            <p className="text-xs text-muted-foreground">Chat messages sent</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Prompt Tokens</CardTitle>
            <Coins className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatTokens(data.summary.promptTokens)}</div>
            <p className="text-xs text-muted-foreground">Input volume</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Active Today</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.summary.activeUsers}</div>
            <p className="text-xs text-muted-foreground">Users active today</p>
          </CardContent>
        </Card>
        <Card className="col-span-2 md:col-span-1">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-xs font-medium">Total Users</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.summary.totalUsers}</div>
            <p className="text-xs text-muted-foreground">Registered accounts</p>
          </CardContent>
        </Card>
      </div>

      {/* Breakdown by Family */}
      <Card>
        <CardHeader>
          <CardTitle>Breakdown by Family</CardTitle>
          <CardDescription>Chat, thinking, and auxiliary usage for the selected period</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 grid-cols-1 sm:grid-cols-3">
          {data.breakdownByFamily.map((row) => (
            <div key={row.family} className="rounded-lg border p-4">
              <p className="text-sm capitalize text-muted-foreground">{row.family}</p>
              <p className="mt-1 text-xl font-semibold">{formatTokens(row.totalTokens)}</p>
              <p className="text-xs text-muted-foreground">{row.totalMessages || 0} messages</p>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Usage by Plan */}
      <Card>
        <CardHeader>
          <CardTitle>Usage by Plan</CardTitle>
          <CardDescription>Token consumption and user count per subscription tier</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {data.usageByPlan.map((plan) => (
              <div key={plan.plan} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <Badge className={planColors[plan.plan] || "bg-gray-100"}>
                      {plan.plan.toUpperCase()}
                    </Badge>
                    <span className="text-sm text-muted-foreground">
                      {plan.userCount} user{plan.userCount !== 1 ? "s" : ""}
                    </span>
                  </div>
                  <div className="text-right text-sm">
                    <span className="font-medium">{formatTokens(plan.totalTokens)}</span>
                    <span className="text-muted-foreground ml-1">tokens</span>
                    <span className="text-muted-foreground mx-1">·</span>
                    <span className="font-medium">{plan.totalMessages}</span>
                    <span className="text-muted-foreground ml-1">msgs</span>
                  </div>
                </div>
                <Progress
                  value={maxPlanTokens > 0 ? (plan.totalTokens / maxPlanTokens) * 100 : 0}
                  className="h-2"
                />
              </div>
            ))}
            {data.usageByPlan.every((p) => p.totalTokens === 0) && (
              <p className="text-sm text-muted-foreground text-center py-4">
                No usage data for this period
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Top Users */}
      <Card>
        <CardHeader>
          <CardTitle>Top Users</CardTitle>
          <CardDescription>
            Highest token consumers — tap a row for daily breakdown
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0 sm:p-6">
          {/* Mobile card list */}
          <div className="sm:hidden divide-y">
            {data.topUsers.map((user) => (
              <div key={user.userId}>
                <button
                  className="w-full text-left px-4 py-3 hover:bg-muted/50 transition-colors"
                  onClick={() => handleExpandUser(user.userId)}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{user.username}</div>
                      <div className="text-xs text-muted-foreground truncate">{user.email}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge className={planColors[user.plan] || "bg-gray-100"}>
                        {user.plan}
                      </Badge>
                      {expandedUser === user.userId ? (
                        <ChevronUp className="h-4 w-4 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-muted-foreground" />
                      )}
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-4 text-sm">
                    <span>
                      <span className="font-mono font-medium">{formatTokens(user.totalTokens)}</span>
                      <span className="text-muted-foreground ml-1">tokens</span>
                    </span>
                    <span>
                      <span className="font-mono font-medium">{user.totalMessages}</span>
                      <span className="text-muted-foreground ml-1">msgs</span>
                    </span>
                    <span className="text-muted-foreground text-xs ml-auto">
                      {data.summary.totalTokens > 0
                        ? `${((user.totalTokens / data.summary.totalTokens) * 100).toFixed(1)}%`
                        : "0%"}
                    </span>
                  </div>
                </button>
                {expandedUser === user.userId && (
                  <div className="px-4 py-3 bg-muted/20 border-t text-sm">
                    {loadingDetail ? (
                      <div className="flex justify-center py-2">
                        <Loader2 className="h-4 w-4 animate-spin" />
                      </div>
                    ) : userDetail ? (
                      <div className="space-y-1">
                        <p className="text-xs font-medium text-muted-foreground mb-2">Daily breakdown</p>
                        {userDetail.daily.length > 0 ? userDetail.daily.map((day) => (
                          <div key={day._id} className="flex justify-between text-xs">
                            <span className="text-muted-foreground">{day._id}</span>
                            <span className="font-mono">{formatTokens(day.totalTokens)} · {day.messagesCount} msgs</span>
                          </div>
                        )) : (
                          <p className="text-xs text-muted-foreground">No daily data</p>
                        )}
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            ))}
            {data.topUsers.length === 0 && (
              <p className="px-4 py-8 text-center text-muted-foreground text-sm">No usage data for this period</p>
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden sm:block overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead className="text-right">Tokens</TableHead>
                  <TableHead className="text-right">Messages</TableHead>
                  <TableHead className="text-right">% of Total</TableHead>
                  <TableHead className="w-8"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.topUsers.map((user) => (
                  <>
                    <TableRow
                      key={user.userId}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => handleExpandUser(user.userId)}
                    >
                      <TableCell>
                        <div>
                          <div className="font-medium">{user.username}</div>
                          <div className="text-xs text-muted-foreground">{user.email}</div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge className={planColors[user.plan] || "bg-gray-100"}>
                          {user.plan}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        {formatTokens(user.totalTokens)}
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        {user.totalMessages}
                      </TableCell>
                      <TableCell className="text-right font-mono">
                        {data.summary.totalTokens > 0
                          ? `${((user.totalTokens / data.summary.totalTokens) * 100).toFixed(1)}%`
                          : "0%"}
                      </TableCell>
                      <TableCell>
                        {expandedUser === user.userId ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </TableCell>
                    </TableRow>
                    {expandedUser === user.userId && (
                      <TableRow key={`${user.userId}-detail`}>
                        <TableCell colSpan={6} className="bg-muted/30 p-4">
                          {loadingDetail ? (
                            <div className="flex justify-center py-4">
                              <Loader2 className="h-5 w-5 animate-spin" />
                            </div>
                          ) : userDetail ? (
                            <div className="space-y-2">
                              <p className="text-xs font-medium text-muted-foreground mb-2">
                                Daily breakdown for {user.username}
                              </p>
                              {userDetail.daily.length > 0 ? (
                                <div className="grid grid-cols-3 gap-1 text-xs">
                                  <div className="font-medium text-muted-foreground">Date</div>
                                  <div className="font-medium text-muted-foreground text-right">Tokens</div>
                                  <div className="font-medium text-muted-foreground text-right">Messages</div>
                                  {userDetail.daily.map((day) => (
                                    <>
                                      <div key={`${day._id}-d`}>{day._id}</div>
                                      <div key={`${day._id}-t`} className="text-right font-mono">
                                        {formatTokens(day.totalTokens)}
                                      </div>
                                      <div key={`${day._id}-m`} className="text-right font-mono">
                                        {day.messagesCount}
                                      </div>
                                    </>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-xs text-muted-foreground">No daily data</p>
                              )}
                            </div>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    )}
                  </>
                ))}
                {data.topUsers.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                      No usage data for this period
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Daily Trend */}
      <Card>
        <CardHeader>
          <CardTitle>Daily Trend</CardTitle>
          <CardDescription>Token and message volume per day</CardDescription>
        </CardHeader>
        <CardContent>
          {data.daily.length > 0 ? (
            <div className="space-y-3">
              {data.daily.map((day) => {
                const maxDayTokens = Math.max(...data.daily.map((d) => d.totalTokens), 1);
                return (
                  <div key={day._id}>
                    <div className="flex items-center justify-between mb-1 gap-2">
                      <span className="text-xs text-muted-foreground shrink-0">{day._id}</span>
                      <span className="text-xs text-right shrink-0">
                        <span className="font-mono font-medium">{formatTokens(day.totalTokens)}</span>
                        <span className="text-muted-foreground ml-1">/ {day.messagesCount} msgs</span>
                      </span>
                    </div>
                    <Progress
                      value={(day.totalTokens / maxDayTokens) * 100}
                      className="h-2"
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground text-center py-8">
              No data for the selected period
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
