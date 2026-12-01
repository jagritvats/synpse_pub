'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { fetchInsights, type InsightData, type InsightsResponse } from '@/lib/settings-api';
import { Brain, Lightbulb, Heart, Target, Eye, ChevronLeft, ChevronRight } from 'lucide-react';

const INSIGHT_TYPES = [
  { value: "all", label: "All Types" },
  { value: "FACT", label: "Facts" },
  { value: "PREFERENCE", label: "Preferences" },
  { value: "INTEREST", label: "Interests" },
  { value: "BEHAVIOR", label: "Behaviors" },
  { value: "GOAL", label: "Goals" },
];

const TYPE_CONFIG: Record<string, { icon: React.ElementType; color: string; bg: string }> = {
  FACT: { icon: Brain, color: "text-blue-700", bg: "bg-blue-50" },
  PREFERENCE: { icon: Heart, color: "text-pink-700", bg: "bg-pink-50" },
  INTEREST: { icon: Lightbulb, color: "text-amber-700", bg: "bg-amber-50" },
  BEHAVIOR: { icon: Eye, color: "text-purple-700", bg: "bg-purple-50" },
  GOAL: { icon: Target, color: "text-green-700", bg: "bg-green-50" },
};

export default function InsightsPage() {
  const [data, setData] = useState<InsightsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [filterType, setFilterType] = useState("all");
  const limit = 20;

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetchInsights(page, limit, filterType === "all" ? undefined : filterType);
      setData(res);
    } catch {
      toast.error("Failed to load AI insights.");
    } finally {
      setIsLoading(false);
    }
  }, [page, filterType]);

  useEffect(() => { load(); }, [load]);

  const totalPages = data ? Math.ceil(data.total / limit) : 0;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-gray-900">AI Insights</h2>
        <p className="text-sm text-gray-500 mt-1">
          Knowledge your companion has automatically extracted from conversations.
        </p>
      </div>

      {/* Stats cards */}
      {data?.stats && Object.keys(data.stats).length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {INSIGHT_TYPES.filter(t => t.value !== "all").map(t => {
            const count = data.stats[t.value] || 0;
            const cfg = TYPE_CONFIG[t.value];
            const Icon = cfg?.icon || Brain;
            return (
              <Card key={t.value} className="cursor-pointer hover:shadow-md transition-shadow"
                onClick={() => { setFilterType(t.value); setPage(1); }}>
                <CardContent className="p-3 flex items-center gap-2">
                  <div className={`rounded-md p-1.5 ${cfg?.bg || 'bg-gray-50'}`}>
                    <Icon className={`h-4 w-4 ${cfg?.color || 'text-gray-600'}`} />
                  </div>
                  <div>
                    <p className="text-lg font-semibold leading-none">{count}</p>
                    <p className="text-xs text-gray-500">{t.label}</p>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Filter + pagination controls */}
      <div className="flex items-center justify-between gap-4">
        <Select value={filterType} onValueChange={(v) => { setFilterType(v); setPage(1); }}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Filter by type" />
          </SelectTrigger>
          <SelectContent>
            {INSIGHT_TYPES.map(t => (
              <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        {data && (
          <p className="text-sm text-gray-500">
            {data.total} insight{data.total !== 1 ? 's' : ''} total
          </p>
        )}
      </div>

      {/* Insights list */}
      <ScrollArea className="max-h-[600px]">
        {isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full rounded-lg" />
            ))}
          </div>
        ) : !data?.insights.length ? (
          <Card>
            <CardContent className="py-10 text-center text-gray-500">
              {filterType !== "all"
                ? `No ${filterType.toLowerCase()} insights found.`
                : "No AI-extracted insights yet. Keep chatting and insights will appear here."}
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-2">
            {data.insights.map((insight, i) => {
              const type = insight.metadata?.insightType || insight.category || "FACT";
              const cfg = TYPE_CONFIG[type] || TYPE_CONFIG.FACT;
              const Icon = cfg.icon;
              return (
                <Card key={i} className="hover:bg-gray-50/50 transition-colors">
                  <CardContent className="p-3 flex items-start gap-3">
                    <div className={`rounded-md p-1.5 mt-0.5 shrink-0 ${cfg.bg}`}>
                      <Icon className={`h-4 w-4 ${cfg.color}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-gray-900">{insight.text}</p>
                      <div className="flex items-center gap-2 mt-1">
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0">{type}</Badge>
                        <span className="text-[10px] text-gray-400">
                          importance: {insight.importance}/10
                        </span>
                        <span className="text-[10px] text-gray-400">
                          {new Date(insight.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </ScrollArea>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1}
            onClick={() => setPage(p => p - 1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-sm text-gray-600">Page {page} of {totalPages}</span>
          <Button variant="outline" size="sm" disabled={page >= totalPages}
            onClick={() => setPage(p => p + 1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
  );
}
