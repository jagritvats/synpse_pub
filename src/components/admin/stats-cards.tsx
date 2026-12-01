"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Users, UserCheck, Clock, Activity } from "lucide-react";
import type { UserStats } from "@/lib/admin-api";

interface StatsCardsProps {
  stats: UserStats | null;
  loading: boolean;
}

export function StatsCards({ stats, loading }: StatsCardsProps) {
  if (loading || !stats) {
    return (
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {[...Array(4)].map((_, i) => (
          <Card key={i}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Loading...</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-8 w-16 animate-pulse rounded bg-muted" />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  const cards = [
    {
      title: "Total Users",
      value: stats.total,
      icon: Users,
      description: `${stats.byPlan?.free || 0} free · ${stats.byPlan?.pro || 0} pro · ${stats.byPlan?.max || 0} max`,
    },
    {
      title: "Pending",
      value: stats.pendingApproval,
      icon: Clock,
      description: stats.pendingApproval > 0 ? "Needs attention" : "All clear",
    },
    {
      title: "Approved",
      value: stats.byStatus?.approved || 0,
      icon: UserCheck,
      description: `${stats.byStatus?.rejected || 0} rejected · ${stats.byStatus?.suspended || 0} suspended`,
    },
    {
      title: "Active Today",
      value: stats.activeToday,
      icon: Activity,
      description: "Messages sent today",
    },
  ];

  return (
    <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <Card key={card.title}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium leading-tight">{card.title}</CardTitle>
              <Icon className="h-4 w-4 text-muted-foreground shrink-0" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{card.value}</div>
              <p className="text-xs text-muted-foreground mt-0.5 leading-tight">{card.description}</p>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
