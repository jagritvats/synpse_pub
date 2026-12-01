"use client";

import { useEffect, useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Loader2, AlertCircle } from "lucide-react";
import { adminApi, type AITrace } from "@/lib/admin-api";
import { cn } from "@/lib/utils";

const workflowTone: Record<string, string> = {
  chat: "bg-blue-100 text-blue-700",
  thinking: "bg-purple-100 text-purple-700",
  auxiliary: "bg-gray-100 text-gray-700",
};
const statusTone: Record<string, string> = {
  ok: "bg-green-100 text-green-700",
  error: "bg-red-100 text-red-700",
  running: "bg-amber-100 text-amber-700",
};

function fmtMs(n?: number | null): string {
  if (n == null) return "—";
  if (n < 1000) return `${n}ms`;
  return `${(n / 1000).toFixed(1)}s`;
}

export function WorkflowTable({ days }: { days: number }) {
  const [traces, setTraces] = useState<AITrace[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [workflow, setWorkflow] = useState<string>("");
  const [feature, setFeature] = useState<string>("");
  const [status, setStatus] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr(null);
    adminApi.aiSessions
      .listWorkflows({
        days,
        workflow: workflow ? (workflow as any) : undefined,
        feature: feature || undefined,
        status: status ? (status as any) : undefined,
      })
      .then((res) => {
        if (cancelled) return;
        setTraces(res.traces || []);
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
  }, [days, workflow, feature, status]);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">
          Background workflows (non-chat LLM calls)
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Memory consolidation, social graph, scheduled extractions — anything
          without a `turnId`.
        </p>
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <Select value={workflow || "all"} onValueChange={(v) => setWorkflow(v === "all" ? "" : v)}>
            <SelectTrigger className="w-[140px] h-8 text-xs">
              <SelectValue placeholder="Workflow" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All workflows</SelectItem>
              <SelectItem value="chat">chat</SelectItem>
              <SelectItem value="thinking">thinking</SelectItem>
              <SelectItem value="auxiliary">auxiliary</SelectItem>
            </SelectContent>
          </Select>
          <Input
            value={feature}
            onChange={(e) => setFeature(e.target.value)}
            placeholder="Feature name…"
            className="w-[200px] h-8 text-xs"
          />
          <Select value={status || "all"} onValueChange={(v) => setStatus(v === "all" ? "" : v)}>
            <SelectTrigger className="w-[120px] h-8 text-xs">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="ok">ok</SelectItem>
              <SelectItem value="error">error</SelectItem>
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground ml-auto">
            {traces.length} traces · last {days}d
          </span>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : err ? (
          <div className="text-sm text-red-700 flex items-center gap-2">
            <AlertCircle className="h-4 w-4" /> {err}
          </div>
        ) : traces.length === 0 ? (
          <div className="text-sm text-muted-foreground py-6 text-center">
            No background workflow traces match these filters.
          </div>
        ) : (
          <div className="rounded-md border overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Workflow</TableHead>
                  <TableHead className="text-xs">Feature</TableHead>
                  <TableHead className="text-xs">Model</TableHead>
                  <TableHead className="text-xs text-right">Tokens</TableHead>
                  <TableHead className="text-xs text-right">Duration</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                  <TableHead className="text-xs">When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {traces.map((t) => (
                  <TableRow key={String((t as any)._id)}>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={cn("text-[10px]", workflowTone[t.workflow])}
                      >
                        {t.workflow}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">{t.feature}</TableCell>
                    <TableCell className="text-xs">
                      {t.provider}/{t.model}
                    </TableCell>
                    <TableCell className="text-xs text-right">
                      {(t.tokens?.total || 0).toLocaleString()}
                    </TableCell>
                    <TableCell className="text-xs text-right">
                      {fmtMs(t.durationMs)}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={cn("text-[10px]", statusTone[t.status])}
                      >
                        {t.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(t.startedAt).toLocaleString()}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
