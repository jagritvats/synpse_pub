"use client";

import { useState, useEffect, useCallback, Fragment } from "react";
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
import { Button } from "@/components/ui/button";
import {
  Loader2,
  AlertTriangle,
  Clock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  adminApi,
  type FailureLogEntry,
  type FailureSummary,
} from "@/lib/admin-api";

const severityColors: Record<string, string> = {
  high: "bg-red-100 text-red-800",
  medium: "bg-amber-100 text-amber-800",
  low: "bg-gray-100 text-gray-800",
};

const typeLabels: Record<string, string> = {
  message_send: "Message send",
  message_receive: "Message receive",
  journal_save: "Journal save",
  artifact_save: "Artifact save",
  api_5xx: "API 5xx",
  other: "Other",
};

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function AdminFailuresPage() {
  const [summary, setSummary] = useState<FailureSummary | null>(null);
  const [failures, setFailures] = useState<FailureLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState("all");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [resolvedFilter, setResolvedFilter] = useState("false");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [resolving, setResolving] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [summaryRes, listRes] = await Promise.all([
        adminApi.getFailureSummary(7),
        adminApi.getFailures({
          failureType: typeFilter === "all" ? undefined : typeFilter,
          severity: severityFilter === "all" ? undefined : severityFilter,
          resolved: resolvedFilter === "all" ? undefined : resolvedFilter,
          limit: 100,
        }),
      ]);
      setSummary(summaryRes);
      setFailures(listRes.failures);
    } catch (error) {
      console.error("Failed to fetch failures:", error);
    } finally {
      setLoading(false);
    }
  }, [typeFilter, severityFilter, resolvedFilter]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleResolve = async (id: string) => {
    setResolving(id);
    try {
      await adminApi.resolveFailure(id);
      await fetchData();
    } catch (error) {
      console.error("Failed to resolve failure:", error);
    } finally {
      setResolving(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold">Failures</h1>
        <p className="text-muted-foreground text-sm">
          Breaking failures that disrupt user flows (message send/receive,
          journal saves, unhandled 5xx). Transient SSE disconnects are excluded.
        </p>
      </div>

      {/* Summary cards */}
      {summary && (
        <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium">Last 24h</CardTitle>
              <Clock className="h-4 w-4 text-muted-foreground shrink-0" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{summary.last24h}</div>
              <p className="text-xs text-muted-foreground">Failures recorded</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium">Unresolved</CardTitle>
              <AlertTriangle className="h-4 w-4 text-muted-foreground shrink-0" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-orange-600">
                {summary.unresolved}
              </div>
              <p className="text-xs text-muted-foreground">Need attention</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium">7-day Total</CardTitle>
              <AlertTriangle className="h-4 w-4 text-muted-foreground shrink-0" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{summary.totalFailures}</div>
              <p className="text-xs text-muted-foreground">All severities</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-xs font-medium">Top Type</CardTitle>
              <AlertTriangle className="h-4 w-4 text-muted-foreground shrink-0" />
            </CardHeader>
            <CardContent>
              {(() => {
                const top = [...summary.byType].sort(
                  (a, b) => b.count - a.count
                )[0];
                return (
                  <>
                    <div className="text-lg font-bold truncate">
                      {top ? typeLabels[top.type] || top.type : "—"}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {top ? `${top.count} occurrences` : "No failures"}
                    </p>
                  </>
                );
              })()}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-44">
            <SelectValue placeholder="Type" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="message_send">Message send</SelectItem>
            <SelectItem value="message_receive">Message receive</SelectItem>
            <SelectItem value="journal_save">Journal save</SelectItem>
            <SelectItem value="artifact_save">Artifact save</SelectItem>
            <SelectItem value="api_5xx">API 5xx</SelectItem>
            <SelectItem value="other">Other</SelectItem>
          </SelectContent>
        </Select>
        <Select value={severityFilter} onValueChange={setSeverityFilter}>
          <SelectTrigger className="w-36">
            <SelectValue placeholder="Severity" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All severities</SelectItem>
            <SelectItem value="high">High</SelectItem>
            <SelectItem value="medium">Medium</SelectItem>
            <SelectItem value="low">Low</SelectItem>
          </SelectContent>
        </Select>
        <Select value={resolvedFilter} onValueChange={setResolvedFilter}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="false">Unresolved</SelectItem>
            <SelectItem value="true">Resolved</SelectItem>
            <SelectItem value="all">All</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Failures table */}
      <Card>
        <CardHeader>
          <CardTitle>Recent Failures</CardTitle>
          <CardDescription>Tap a row to see the full error detail</CardDescription>
        </CardHeader>
        <CardContent className="p-0 sm:p-6">
          {loading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Severity</TableHead>
                    <TableHead>Context</TableHead>
                    <TableHead className="text-right">Count</TableHead>
                    <TableHead className="w-24"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {failures.map((f) => (
                    <Fragment key={f._id}>
                      <TableRow
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() =>
                          setExpanded(expanded === f._id ? null : f._id)
                        }
                      >
                        <TableCell className="whitespace-nowrap text-muted-foreground text-xs">
                          {timeAgo(f.occurredAt)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {typeLabels[f.failureType] || f.failureType}
                        </TableCell>
                        <TableCell>
                          <Badge
                            className={severityColors[f.severity] || "bg-gray-100"}
                          >
                            {f.severity}
                          </Badge>
                        </TableCell>
                        <TableCell className="max-w-[280px] truncate">
                          {f.context}
                        </TableCell>
                        <TableCell className="text-right font-mono">
                          {f.occurrences}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center justify-end gap-1">
                            {f.resolved ? (
                              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={resolving === f._id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleResolve(f._id);
                                }}
                              >
                                {resolving === f._id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  "Resolve"
                                )}
                              </Button>
                            )}
                            {expanded === f._id ? (
                              <ChevronUp className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                      {expanded === f._id && (
                        <TableRow>
                          <TableCell colSpan={6} className="bg-muted/30 p-4">
                            <div className="space-y-2 text-xs">
                              <div>
                                <span className="font-medium text-muted-foreground">
                                  Error:{" "}
                                </span>
                                <span className="font-mono">{f.errorMessage}</span>
                              </div>
                              {f.route && (
                                <div>
                                  <span className="font-medium text-muted-foreground">
                                    Route:{" "}
                                  </span>
                                  <span className="font-mono">
                                    {f.method} {f.route}
                                    {f.statusCode ? ` → ${f.statusCode}` : ""}
                                  </span>
                                </div>
                              )}
                              {f.userId && (
                                <div>
                                  <span className="font-medium text-muted-foreground">
                                    User:{" "}
                                  </span>
                                  <span className="font-mono">{f.userId}</span>
                                </div>
                              )}
                              {f.sessionId && (
                                <div>
                                  <span className="font-medium text-muted-foreground">
                                    Session:{" "}
                                  </span>
                                  <span className="font-mono">{f.sessionId}</span>
                                </div>
                              )}
                              {f.errorStack && (
                                <pre className="mt-2 max-h-48 overflow-auto rounded bg-background p-2 text-[10px] leading-relaxed">
                                  {f.errorStack}
                                </pre>
                              )}
                              {f.resolved && f.resolvedAt && (
                                <div className="text-emerald-700">
                                  Resolved {timeAgo(f.resolvedAt)}
                                  {f.notes ? ` — ${f.notes}` : ""}
                                </div>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  ))}
                  {failures.length === 0 && (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="text-center py-10 text-muted-foreground"
                      >
                        No failures match these filters 🎉
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
