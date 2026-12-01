"use client";

import { useState, useEffect } from "react";
import { StatsCards } from "@/components/admin/stats-cards";
import { adminApi, type UserStats, type UsageStats } from "@/lib/admin-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function AdminOverviewPage() {
  const [stats, setStats] = useState<UserStats | null>(null);
  const [usage, setUsage] = useState<UsageStats | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [statsData, usageData] = await Promise.all([
        adminApi.getStats(),
        adminApi.getUsageStats(7),
      ]);
      setStats(statsData);
      setUsage(usageData);
    } catch (error) {
      console.error("Failed to fetch admin data:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Admin Dashboard</h1>
        <p className="text-muted-foreground">Overview of your platform</p>
      </div>

      <StatsCards stats={stats} loading={loading} />

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">
              Token Usage (7 days)
            </CardTitle>
          </CardHeader>
          <CardContent>
            {usage ? (
              <div className="space-y-3">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total Tokens</span>
                  <span className="font-medium">
                    {usage.totalTokens.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total Messages</span>
                  <span className="font-medium">
                    {usage.totalMessages.toLocaleString()}
                  </span>
                </div>
                {usage.daily.length > 0 && (
                  <div className="mt-4 space-y-2">
                    <p className="text-xs font-medium text-muted-foreground">Daily breakdown</p>
                    {usage.daily.map((day) => (
                      <div key={day._id} className="flex justify-between text-sm">
                        <span>{day._id}</span>
                        <span>
                          {day.totalTokens.toLocaleString()} tokens / {day.messagesCount} msgs
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="h-20 animate-pulse rounded bg-muted" />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">
              Users by Plan
            </CardTitle>
          </CardHeader>
          <CardContent>
            {stats ? (
              <div className="space-y-3">
                {Object.entries(stats.byPlan).map(([plan, count]) => (
                  <div key={plan} className="flex justify-between">
                    <span className="capitalize text-muted-foreground">{plan}</span>
                    <span className="font-medium">{count}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="h-20 animate-pulse rounded bg-muted" />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
