"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Loader2, AlertCircle } from "lucide-react";
import { adminApi, type AISessionAnalytics } from "@/lib/admin-api";
import { cn } from "@/lib/utils";

const workflowTone: Record<string, string> = {
  chat: "bg-blue-100 text-blue-700",
  thinking: "bg-purple-100 text-purple-700",
  auxiliary: "bg-gray-100 text-gray-700",
};

function fmtMs(n: number): string {
  if (!n) return "—";
  if (n < 1000) return `${n}ms`;
  return `${(n / 1000).toFixed(1)}s`;
}

function StatCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | number;
  tone?: "red" | "amber" | "green" | "gray";
}) {
  const colors = {
    red: "text-red-700",
    amber: "text-amber-700",
    green: "text-green-700",
    gray: "text-muted-foreground",
  };
  return (
    <div className="rounded-md border bg-muted/30 p-3">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div
        className={cn("text-xl font-semibold mt-0.5", tone ? colors[tone] : "")}
      >
        {value}
      </div>
    </div>
  );
}

export function AnalyticsPanel({ days }: { days: number }) {
  const [data, setData] = useState<AISessionAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr(null);
    adminApi.aiSessions
      .getAnalytics(days)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setErr(String(e?.message || e));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [days]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }
  if (err) {
    return (
      <div className="text-sm text-red-700 flex items-center gap-2">
        <AlertCircle className="h-4 w-4" /> {err}
      </div>
    );
  }
  if (!data) return null;

  const errorPct = (data.summary.errorRate * 100).toFixed(1);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label="Total calls" value={data.summary.totalCalls.toLocaleString()} />
        <StatCard
          label="Total tokens"
          value={data.summary.totalTokens.toLocaleString()}
        />
        <StatCard
          label="Errors"
          value={data.summary.totalErrors}
          tone={data.summary.totalErrors > 0 ? "red" : "gray"}
        />
        <StatCard
          label="Error rate"
          value={`${errorPct}%`}
          tone={data.summary.errorRate > 0.05 ? "red" : "green"}
        />
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Breakdown by feature</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {data.byFeature.length === 0 ? (
            <div className="text-sm text-muted-foreground py-6 text-center">
              No traced calls in the last {days} day{days === 1 ? "" : "s"}.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Workflow</TableHead>
                  <TableHead className="text-xs">Feature</TableHead>
                  <TableHead className="text-xs text-right">Calls</TableHead>
                  <TableHead className="text-xs text-right">Tokens</TableHead>
                  <TableHead className="text-xs text-right">p50</TableHead>
                  <TableHead className="text-xs text-right">p95</TableHead>
                  <TableHead className="text-xs text-right">Errors</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.byFeature.map((row) => (
                  <TableRow key={`${row.workflow}-${row.feature}`}>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={cn("text-[10px]", workflowTone[row.workflow])}
                      >
                        {row.workflow}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">{row.feature}</TableCell>
                    <TableCell className="text-xs text-right">
                      {row.count.toLocaleString()}
                    </TableCell>
                    <TableCell className="text-xs text-right">
                      {row.totalTokens.toLocaleString()}
                    </TableCell>
                    <TableCell className="text-xs text-right">
                      {fmtMs(row.p50DurationMs)}
                    </TableCell>
                    <TableCell className="text-xs text-right">
                      {fmtMs(row.p95DurationMs)}
                    </TableCell>
                    <TableCell
                      className={cn(
                        "text-xs text-right",
                        row.errors > 0 && "text-red-700 font-medium"
                      )}
                    >
                      {row.errors}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
