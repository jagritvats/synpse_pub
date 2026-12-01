"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Loader2,
  Play,
  Sparkles,
  Network,
  Calendar,
  Brain,
  Trash2,
  CheckCircle2,
  History,
} from "lucide-react";
import { toast } from "sonner";
import { UserPicker } from "@/components/admin/user-picker";
import { DryRunResultPanel } from "@/components/admin/ai-extraction/preview-panels";
import {
  adminApi,
  type AdminUser,
  type DryRunAuditRecord,
  type DryRunOperation,
  type DryRunSourceInput,
} from "@/lib/admin-api";

const OPERATIONS: Array<{
  value: DryRunOperation;
  label: string;
  icon: React.ElementType;
  description: string;
  needsMessages: boolean;
  needsQuery?: boolean;
  needsPurpose?: boolean;
}> = [
  {
    value: "people",
    label: "People extraction",
    icon: Sparkles,
    description: "Replay the LLM people-extraction step for the chosen messages.",
    needsMessages: true,
  },
  {
    value: "knowledge_graph",
    label: "Knowledge-graph extraction",
    icon: Network,
    description: "Replay concept/idea/edge extraction with semantic-neighbor diff.",
    needsMessages: true,
  },
  {
    value: "digest_day",
    label: "Daily digest",
    icon: Calendar,
    description: "Roll up the user's last 24h of activity into a daily reflection.",
    needsMessages: false,
  },
  {
    value: "digest_week",
    label: "Weekly digest",
    icon: Calendar,
    description: "Roll the week's daily reflections into a weekly synthesis.",
    needsMessages: false,
  },
  {
    value: "digest_month",
    label: "Monthly digest",
    icon: Calendar,
    description: "Roll the month's weeklies into a monthly synthesis.",
    needsMessages: false,
  },
  {
    value: "digest_year",
    label: "Yearly digest",
    icon: Calendar,
    description: "Roll the year's monthlies into a yearly synthesis.",
    needsMessages: false,
  },
  {
    value: "drill_down",
    label: "Drill-down search",
    icon: Brain,
    description: "Search digests + walk year → month → week → day to leaf messages.",
    needsMessages: false,
    needsQuery: true,
  },
  {
    value: "consolidation",
    label: "Memory consolidation",
    icon: Brain,
    description: "Preview promote/merge/decay/forget plan for the user's memories.",
    needsMessages: false,
  },
  {
    value: "introspection",
    label: "Memory introspection",
    icon: Brain,
    description:
      "Run a focused, purposeful sweep across memory (journals, people, places, concepts, time) and synthesize what the companion knows. Read-only.",
    needsMessages: false,
    needsPurpose: true,
  },
];

function statusBadgeClass(status: string): string {
  switch (status) {
    case "preview":
      return "bg-amber-100 text-amber-700";
    case "committed_live":
      return "bg-green-100 text-green-700";
    case "committed_sandbox":
      return "bg-blue-100 text-blue-700";
    case "errored":
      return "bg-red-100 text-red-700";
    case "discarded":
      return "bg-gray-100 text-gray-600";
    default:
      return "bg-gray-100 text-gray-600";
  }
}

export default function AdminAiExtractionPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Sparkles className="h-6 w-6" /> AI Extraction
        </h1>
        <p className="text-sm text-muted-foreground">
          Dry-run the AI extraction pipeline against any user's real chats: see
          exactly what would be searched, matched and written, then apply for
          real (audited) or keep it as a sandbox preview.
        </p>
      </div>
      <Tabs defaultValue="replay">
        <TabsList>
          <TabsTrigger value="replay">
            <Play className="h-4 w-4 mr-1" /> Replay
          </TabsTrigger>
          <TabsTrigger value="history">
            <History className="h-4 w-4 mr-1" /> History
          </TabsTrigger>
        </TabsList>
        <TabsContent value="replay">
          <ReplayTab />
        </TabsContent>
        <TabsContent value="history">
          <HistoryTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ─── Replay tab ───────────────────────────────────────────────────

function ReplayTab() {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [operation, setOperation] = useState<DryRunOperation>("knowledge_graph");
  const [sourceKind, setSourceKind] = useState<DryRunSourceInput["kind"]>(
    "session"
  );
  const [sessions, setSessions] = useState<
    Array<{ _id: string; lastActivity: string; messageCount: number }>
  >([]);
  const [sessionId, setSessionId] = useState<string>("");
  const [messageLimit, setMessageLimit] = useState<number>(6);
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [customMessage, setCustomMessage] = useState<string>("");
  const [query, setQuery] = useState<string>("");
  const [purpose, setPurpose] = useState<string>("");
  const [drillStartLevel, setDrillStartLevel] = useState<string>("year");
  const [allowEmpty, setAllowEmpty] = useState<boolean>(false);
  const [stickySandbox, setStickySandbox] = useState<boolean>(true);
  const [running, setRunning] = useState<boolean>(false);
  const [applying, setApplying] = useState<boolean>(false);
  const [audit, setAudit] = useState<DryRunAuditRecord | null>(null);
  const [confirmUsername, setConfirmUsername] = useState<string>("");

  const op = useMemo(
    () => OPERATIONS.find((o) => o.value === operation)!,
    [operation]
  );

  // Load sessions when user + extraction operation is selected.
  useEffect(() => {
    if (!user || !op.needsMessages) return;
    adminApi.aiExtraction
      .listUserSessions(user._id, 60)
      .then((res) => {
        setSessions(res.sessions || []);
        setSessionId(res.sessions?.[0]?._id || "");
      })
      .catch(() => setSessions([]));
  }, [user, op.needsMessages]);

  const canRun = useMemo(() => {
    if (!user) return false;
    if (op.needsMessages) {
      if (sourceKind === "session" && !sessionId) return false;
      if (sourceKind === "custom_message" && !customMessage.trim()) return false;
      if (sourceKind === "window" && !startDate && !endDate) return false;
    }
    if (op.needsQuery && !query.trim()) return false;
    if (op.needsPurpose && !purpose.trim()) return false;
    return true;
  }, [user, op, sourceKind, sessionId, customMessage, startDate, endDate, query, purpose]);

  const buildSource = useCallback((): DryRunSourceInput => {
    if (!op.needsMessages) {
      return {
        kind: "user_wide",
        options: {
          ...(op.needsQuery ? { query: query.trim(), startLevel: drillStartLevel } : {}),
          ...(op.needsPurpose ? { purpose: purpose.trim() } : {}),
          ...(operation.startsWith("digest_") ? { allowEmpty } : {}),
        },
      };
    }
    if (sourceKind === "custom_message") {
      return {
        kind: "custom_message",
        customMessage: customMessage.trim(),
        options: { limit: messageLimit },
      };
    }
    if (sourceKind === "window") {
      return {
        kind: "window",
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        options: { limit: messageLimit },
      };
    }
    return {
      kind: "session",
      sessionId,
      options: { limit: messageLimit },
    };
  }, [
    op,
    operation,
    sourceKind,
    sessionId,
    customMessage,
    messageLimit,
    startDate,
    endDate,
    query,
    purpose,
    drillStartLevel,
    allowEmpty,
  ]);

  const runPreview = useCallback(async () => {
    if (!user) return;
    setRunning(true);
    setAudit(null);
    try {
      const res = await adminApi.aiExtraction.runPreview({
        targetUserId: user._id,
        operation,
        source: buildSource(),
      });
      setAudit(res.audit);
      if (res.audit.status === "errored") {
        toast.error(`Preview errored: ${res.audit.errorMessage || "unknown"}`);
      } else {
        toast.success("Dry-run preview ready");
      }
    } catch (e: any) {
      toast.error(`Preview failed: ${e?.message || e}`);
    } finally {
      setRunning(false);
    }
  }, [user, operation, buildSource]);

  const applyMode = useCallback(
    async (mode: "live" | "sandbox") => {
      if (!audit) return;
      setApplying(true);
      try {
        const res = await adminApi.aiExtraction.apply(audit._id, mode);
        setAudit(res.audit);
        toast.success(
          mode === "live" ? "Applied LIVE — graph updated" : "Saved in sandbox"
        );
      } catch (e: any) {
        toast.error(`Apply failed: ${e?.message || e}`);
      } finally {
        setApplying(false);
        setConfirmUsername("");
      }
    },
    [audit]
  );

  const discard = useCallback(async () => {
    if (!audit) return;
    try {
      const res = await adminApi.aiExtraction.discard(audit._id);
      setAudit(res.audit);
      toast.success("Discarded");
    } catch (e: any) {
      toast.error(`Discard failed: ${e?.message || e}`);
    }
  }, [audit]);

  return (
    <div className="space-y-4 mt-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">1 — Target user</CardTitle>
          <CardDescription>
            Who will the dry-run be replayed against? Their existing chats,
            memories and graph are the source.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <UserPicker value={user} onChange={setUser} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">2 — Operation</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {OPERATIONS.map((o) => {
              const Icon = o.icon;
              const active = operation === o.value;
              return (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => setOperation(o.value)}
                  className={`rounded-md border p-3 text-left transition ${active ? "border-amber-400 bg-amber-50" : "hover:bg-muted/40"}`}
                >
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <Icon className="h-4 w-4" />
                    {o.label}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {o.description}
                  </p>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {op.needsMessages && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3 — Message source</CardTitle>
            <CardDescription>
              Which conversation slice should the LLM see?
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Tabs value={sourceKind} onValueChange={(v) => setSourceKind(v as any)}>
              <TabsList>
                <TabsTrigger value="session">Session</TabsTrigger>
                <TabsTrigger value="window">Window</TabsTrigger>
                <TabsTrigger value="custom_message">Custom</TabsTrigger>
              </TabsList>
              <TabsContent value="session" className="space-y-2 mt-3">
                <Label>Session</Label>
                <Select value={sessionId} onValueChange={setSessionId}>
                  <SelectTrigger>
                    <SelectValue
                      placeholder={
                        user ? `${sessions.length} recent session(s)` : "Pick a user first"
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {sessions.map((s) => (
                      <SelectItem key={s._id} value={s._id}>
                        {new Date(s.lastActivity).toLocaleString()} ·{" "}
                        {s.messageCount} msg
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </TabsContent>
              <TabsContent value="window" className="space-y-2 mt-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label>Start</Label>
                    <Input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>End</Label>
                    <Input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                    />
                  </div>
                </div>
              </TabsContent>
              <TabsContent value="custom_message" className="mt-3">
                <Label>Hypothetical user message</Label>
                <Textarea
                  value={customMessage}
                  onChange={(e) => setCustomMessage(e.target.value)}
                  placeholder="Type what the user would say..."
                  rows={3}
                />
              </TabsContent>
            </Tabs>
            <div>
              <Label>Last N messages to feed the LLM (max 50)</Label>
              <Input
                type="number"
                min={2}
                max={50}
                value={messageLimit}
                onChange={(e) =>
                  setMessageLimit(Math.max(2, Math.min(50, Number(e.target.value) || 6)))
                }
                className="w-24"
              />
            </div>
          </CardContent>
        </Card>
      )}

      {op.needsQuery && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3 — Drill-down query</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <Label>Query (broad is fine)</Label>
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="how was my year, work stress, weekend hiking app…"
            />
            <Label>Start at level</Label>
            <Select value={drillStartLevel} onValueChange={setDrillStartLevel}>
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="year">year</SelectItem>
                <SelectItem value="month">month</SelectItem>
                <SelectItem value="week">week</SelectItem>
                <SelectItem value="day">day</SelectItem>
              </SelectContent>
            </Select>
          </CardContent>
        </Card>
      )}

      {op.needsPurpose && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3 — Introspection purpose</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <Label>What should the companion investigate?</Label>
            <Input
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="how the user feels about their father, what happened with the job change…"
            />
            <p className="text-xs text-muted-foreground">
              Plans typed sub-queries across journals, people, places, concepts
              and time, then synthesizes what the companion knows. Read-only.
            </p>
          </CardContent>
        </Card>
      )}

      {operation.startsWith("digest_") && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3 — Digest options</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2">
              <Switch
                id="allow-empty"
                checked={allowEmpty}
                onCheckedChange={setAllowEmpty}
              />
              <Label htmlFor="allow-empty" className="text-sm">
                Allow empty (write even if no signal)
              </Label>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">4 — Run</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Switch
              id="sticky-sandbox"
              checked={stickySandbox}
              onCheckedChange={setStickySandbox}
            />
            <Label htmlFor="sticky-sandbox" className="text-sm">
              Sticky sandbox mode (default Apply to sandbox-only)
            </Label>
          </div>
          <Button onClick={runPreview} disabled={!canRun || running}>
            {running ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Play className="h-4 w-4 mr-2" />}
            Run dry-run preview
          </Button>
        </CardContent>
      </Card>

      {audit && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              5 — Preview
              <Badge variant="secondary" className={`text-[10px] ${statusBadgeClass(audit.status)}`}>
                {audit.status}
              </Badge>
              {audit.previewTruncated && (
                <Badge variant="secondary" className="text-[10px] bg-yellow-100 text-yellow-700">
                  truncated
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              Audit id: <code className="text-xs">{audit._id}</code>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <DryRunResultPanel audit={audit} />
            {audit.status === "preview" && (
              <div className="flex items-center gap-2 justify-end">
                <Button variant="ghost" onClick={discard} disabled={applying}>
                  <Trash2 className="h-4 w-4 mr-1" /> Discard
                </Button>
                <Button
                  variant={stickySandbox ? "default" : "outline"}
                  onClick={() => applyMode("sandbox")}
                  disabled={applying}
                >
                  {applying ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <CheckCircle2 className="h-4 w-4 mr-1" />}
                  Apply (sandbox)
                </Button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      variant={stickySandbox ? "outline" : "default"}
                      disabled={applying}
                    >
                      Apply LIVE
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Apply live to {user?.name || user?.username}?</AlertDialogTitle>
                      <AlertDialogDescription>
                        This writes the planned mutations to the user's real
                        graph / digests. Type the user's username (
                        <code>{user?.username}</code>) to confirm.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <Input
                      value={confirmUsername}
                      onChange={(e) => setConfirmUsername(e.target.value)}
                      placeholder={user?.username}
                    />
                    <AlertDialogFooter>
                      <AlertDialogCancel onClick={() => setConfirmUsername("")}>
                        Cancel
                      </AlertDialogCancel>
                      <AlertDialogAction
                        disabled={confirmUsername !== user?.username}
                        onClick={() => applyMode("live")}
                      >
                        Apply LIVE
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ─── History tab ──────────────────────────────────────────────────

function HistoryTab() {
  const [audits, setAudits] = useState<DryRunAuditRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterOp, setFilterOp] = useState<string>("");
  const [filterStatus, setFilterStatus] = useState<string>("");
  const [selected, setSelected] = useState<DryRunAuditRecord | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.aiExtraction.listAudits({
        operation: (filterOp as DryRunOperation) || undefined,
        status: (filterStatus as any) || undefined,
        limit: 50,
      });
      setAudits(res.audits || []);
    } catch {
      setAudits([]);
    } finally {
      setLoading(false);
    }
  }, [filterOp, filterStatus]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4 mt-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Filters</CardTitle>
        </CardHeader>
        <CardContent className="flex items-end gap-3 flex-wrap">
          <div>
            <Label>Operation</Label>
            <Select value={filterOp} onValueChange={(v) => setFilterOp(v === "all" ? "" : v)}>
              <SelectTrigger className="w-56">
                <SelectValue placeholder="any" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">any</SelectItem>
                {OPERATIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Status</Label>
            <Select value={filterStatus} onValueChange={(v) => setFilterStatus(v === "all" ? "" : v)}>
              <SelectTrigger className="w-44">
                <SelectValue placeholder="any" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">any</SelectItem>
                <SelectItem value="preview">preview</SelectItem>
                <SelectItem value="committed_live">committed live</SelectItem>
                <SelectItem value="committed_sandbox">committed sandbox</SelectItem>
                <SelectItem value="errored">errored</SelectItem>
                <SelectItem value="discarded">discarded</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button variant="outline" onClick={load} disabled={loading}>
            Refresh
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Audit log ({audits.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading...
            </div>
          ) : audits.length === 0 ? (
            <div className="text-sm text-muted-foreground py-6 text-center">
              No audits match these filters yet.
            </div>
          ) : (
            <div className="space-y-2">
              {audits.map((a) => (
                <button
                  key={a._id}
                  type="button"
                  onClick={() => setSelected(a)}
                  className="flex w-full items-center justify-between gap-2 rounded-md border p-2 text-left hover:bg-muted/40"
                >
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm">{a.operation}</span>
                      <Badge
                        variant="secondary"
                        className={`text-[10px] ${statusBadgeClass(a.status)}`}
                      >
                        {a.status}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        user {a.targetUserId.slice(-8)} · admin {a.adminId.slice(-8)}
                      </span>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {new Date(a.requestedAt).toLocaleString()}
                      {a.committedAt && ` · committed ${new Date(a.committedAt).toLocaleString()}`}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {selected && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              Selected audit
              <Badge variant="secondary" className={`text-[10px] ${statusBadgeClass(selected.status)}`}>
                {selected.status}
              </Badge>
            </CardTitle>
            <CardDescription>
              <code className="text-xs">{selected._id}</code>
            </CardDescription>
          </CardHeader>
          <CardContent>
            <DryRunResultPanel audit={selected} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
