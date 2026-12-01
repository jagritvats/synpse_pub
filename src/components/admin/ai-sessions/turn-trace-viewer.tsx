"use client";

import { useEffect, useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Loader2,
  AlertCircle,
  Eye,
  EyeOff,
  Check,
  X,
  Cpu,
  Brain,
  Layers,
  Hash,
  Code2,
  Clock,
  MessageSquare,
  Zap,
} from "lucide-react";
import { adminApi, type AITurnBundle, type AITrace } from "@/lib/admin-api";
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

/** Absolute wall-clock time including milliseconds, e.g. 14:03:21.482 */
function fmtClock(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  const ms = String(d.getMilliseconds()).padStart(3, "0");
  return `${d.toLocaleTimeString([], { hour12: false })}.${ms}`;
}

/** Signed offset from the turn anchor, e.g. "+0ms", "+1.2s". */
function fmtOffset(fromMs: number, toIso?: string | null): string {
  if (!toIso) return "—";
  const t = new Date(toIso).getTime();
  if (isNaN(t)) return "—";
  const delta = t - fromMs;
  const sign = delta < 0 ? "-" : "+";
  return `${sign}${fmtMs(Math.abs(delta))}`;
}

interface Props {
  turnId: string | null;
  open: boolean;
  onClose: () => void;
}

export function TurnTraceViewer({ turnId, open, onClose }: Props) {
  const [bundle, setBundle] = useState<AITurnBundle | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!turnId || !open) {
      setBundle(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErr(null);
    adminApi.aiSessions
      .getTurn(turnId)
      .then((res) => {
        if (cancelled) return;
        setBundle(res.bundle);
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
  }, [turnId, open]);

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full sm:max-w-3xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Turn trace</SheetTitle>
          <SheetDescription className="text-xs font-mono break-all">
            {turnId}
          </SheetDescription>
        </SheetHeader>

        {loading && (
          <div className="flex items-center justify-center py-12 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        )}
        {err && (
          <div className="mt-4 text-sm text-red-700 flex items-center gap-2">
            <AlertCircle className="h-4 w-4" /> {err}
          </div>
        )}
        {bundle && (
          <div className="mt-4">
            <div className="rounded-md border bg-muted/30 p-3 mb-3">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                User message
              </div>
              <div className="text-sm mt-1 whitespace-pre-wrap">
                {bundle.userMessage || "(empty)"}
              </div>
            </div>

            <Tabs defaultValue="timeline" className="w-full">
              <TabsList className="w-full justify-start overflow-x-auto">
                <TabsTrigger value="timeline" className="text-xs">
                  <Clock className="h-3 w-3 mr-1" /> Timeline
                </TabsTrigger>
                <TabsTrigger value="pipeline" className="text-xs">
                  <Cpu className="h-3 w-3 mr-1" /> Pipeline
                </TabsTrigger>
                <TabsTrigger value="prompt" className="text-xs">
                  <Code2 className="h-3 w-3 mr-1" /> System Prompt
                </TabsTrigger>
                <TabsTrigger value="layers" className="text-xs">
                  <Layers className="h-3 w-3 mr-1" /> Context Layers
                </TabsTrigger>
                <TabsTrigger value="async" className="text-xs">
                  <Brain className="h-3 w-3 mr-1" /> Async Detail
                </TabsTrigger>
                <TabsTrigger value="raw" className="text-xs">
                  <Hash className="h-3 w-3 mr-1" /> Raw JSON
                </TabsTrigger>
              </TabsList>

              <TabsContent value="timeline" className="pt-4">
                <TimelineTab bundle={bundle} />
              </TabsContent>
              <TabsContent value="pipeline" className="pt-4">
                <PipelineTab bundle={bundle} />
              </TabsContent>
              <TabsContent value="prompt" className="pt-4">
                <PromptTab trace={bundle.foreground} />
              </TabsContent>
              <TabsContent value="layers" className="pt-4">
                <LayersTab trace={bundle.foreground} />
              </TabsContent>
              <TabsContent value="async" className="pt-4">
                <AsyncTab bundle={bundle} />
              </TabsContent>
              <TabsContent value="raw" className="pt-4">
                <RawJson value={bundle} />
              </TabsContent>
            </Tabs>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function TraceRow({ trace, label }: { trace: AITrace; label?: string }) {
  return (
    <div className="rounded-md border p-3 bg-muted/20">
      <div className="flex items-center gap-2 flex-wrap">
        {label && (
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
            {label}
          </span>
        )}
        <Badge
          variant="outline"
          className={cn("text-[10px]", workflowTone[trace.workflow])}
        >
          {trace.workflow}
        </Badge>
        <Badge variant="outline" className="text-[10px]">
          {trace.feature}
        </Badge>
        {trace.async && (
          <Badge variant="outline" className="text-[10px] bg-purple-50 text-purple-700">
            async
          </Badge>
        )}
        <Badge
          variant="outline"
          className={cn("text-[10px] ml-auto", statusTone[trace.status])}
        >
          {trace.status}
        </Badge>
      </div>
      <div className="mt-2 grid grid-cols-2 md:grid-cols-4 gap-1.5 text-xs">
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
            model
          </div>
          <div className="truncate">
            {trace.provider}/{trace.model}
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
            duration
          </div>
          <div>{fmtMs(trace.durationMs)}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
            tokens
          </div>
          <div>
            {trace.tokens?.prompt || 0} / {trace.tokens?.completion || 0} (
            {trace.tokens?.total || 0})
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
            history
          </div>
          <div>{trace.historyLength ?? "—"}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
            started
          </div>
          <div className="font-mono tabular-nums">{fmtClock(trace.startedAt)}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
            ended
          </div>
          <div className="font-mono tabular-nums">{fmtClock(trace.endedAt)}</div>
        </div>
      </div>
      {trace.error && (
        <div className="mt-2 text-xs text-red-700 bg-red-50 rounded p-2 whitespace-pre-wrap">
          {trace.error}
        </div>
      )}
    </div>
  );
}

interface TimelineEvent {
  key: string;
  at: string; // ISO
  kind: "message" | "trace" | "thinking" | "action";
  label: string;
  detail?: string;
  durationMs?: number | null;
  async?: boolean;
  status?: string;
  tone: string;
  icon: React.ReactNode;
}

const kindTone: Record<TimelineEvent["kind"], string> = {
  message: "bg-blue-100 text-blue-700 border-blue-200",
  trace: "bg-slate-100 text-slate-700 border-slate-200",
  thinking: "bg-purple-100 text-purple-700 border-purple-200",
  action: "bg-amber-100 text-amber-700 border-amber-200",
};

/**
 * Merge every dated event for the turn — the user message, each AI trace
 * (foreground + async tails), thinking records, and action logs — into one
 * chronological sequence so an admin can read the turn as it actually unfolded:
 * message sent → context build/generation → async thinking → actions.
 */
function buildTimeline(bundle: AITurnBundle): {
  anchorMs: number;
  events: TimelineEvent[];
} {
  const events: TimelineEvent[] = [];

  // Anchor: when the user message was sent (fall back to foreground start).
  const anchorIso =
    bundle.messageTimestamp || bundle.foreground?.startedAt || null;

  if (anchorIso) {
    events.push({
      key: "msg",
      at: anchorIso,
      kind: "message",
      label: "Message sent",
      detail: bundle.userMessage
        ? bundle.userMessage.length > 80
          ? `${bundle.userMessage.slice(0, 80)}…`
          : bundle.userMessage
        : undefined,
      tone: kindTone.message,
      icon: <MessageSquare className="h-3.5 w-3.5" />,
    });
  }

  const allTraces = [bundle.foreground, ...bundle.tails].filter(Boolean);
  for (const t of allTraces) {
    if (!t?.startedAt) continue;
    const isFg = t === bundle.foreground;
    events.push({
      key: `trace-${String((t as any)._id)}`,
      at: t.startedAt,
      kind: "trace",
      label: `${isFg ? "Generate response" : "Async"} · ${t.feature}`,
      detail: `${t.provider || "?"}/${t.model || "?"}${
        t.tokens?.total ? ` · ${t.tokens.total} tok` : ""
      }`,
      durationMs: t.durationMs,
      async: t.async,
      status: t.status,
      tone: isFg ? kindTone.trace : kindTone.thinking,
      icon: isFg ? (
        <Cpu className="h-3.5 w-3.5" />
      ) : (
        <Brain className="h-3.5 w-3.5" />
      ),
    });
  }

  for (const tr of bundle.thinkingRecords || []) {
    if (!tr.timestamp) continue;
    events.push({
      key: `think-${tr._id}`,
      at: tr.timestamp,
      kind: "thinking",
      label: "Thinking record stored",
      detail: tr.analysis
        ? tr.analysis.length > 80
          ? `${tr.analysis.slice(0, 80)}…`
          : tr.analysis
        : tr.topics?.join(", "),
      tone: kindTone.thinking,
      icon: <Brain className="h-3.5 w-3.5" />,
    });
  }

  for (const a of bundle.actionLogs || []) {
    if (!a.executedAt) continue;
    events.push({
      key: `action-${a._id}`,
      at: a.executedAt,
      kind: "action",
      label: `Action · ${a.actionName}`,
      detail: a.error || undefined,
      status: a.status,
      tone: kindTone.action,
      icon: <Zap className="h-3.5 w-3.5" />,
    });
  }

  events.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  const anchorMs = anchorIso
    ? new Date(anchorIso).getTime()
    : events.length
      ? new Date(events[0].at).getTime()
      : Date.now();

  return { anchorMs, events };
}

function TimelineTab({ bundle }: { bundle: AITurnBundle }) {
  const { anchorMs, events } = buildTimeline(bundle);

  if (events.length === 0) {
    return (
      <div className="text-sm text-muted-foreground py-6 text-center">
        No dated events captured for this turn.
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="text-[11px] text-muted-foreground mb-2">
        Offsets are relative to when the message was sent. Times are wall-clock
        (HH:MM:SS.mmm).
      </div>
      <ol className="relative border-l-2 border-muted ml-3">
        {events.map((e) => (
          <li key={e.key} className="ml-4 pb-3 relative">
            <span
              className={cn(
                "absolute -left-[1.4rem] flex h-6 w-6 items-center justify-center rounded-full border bg-background",
                e.tone
              )}
            >
              {e.icon}
            </span>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-medium">{e.label}</span>
              {e.async && (
                <Badge
                  variant="outline"
                  className="text-[10px] bg-purple-50 text-purple-700"
                >
                  async
                </Badge>
              )}
              {e.status && (
                <Badge
                  variant="outline"
                  className={cn("text-[10px]", statusTone[e.status])}
                >
                  {e.status}
                </Badge>
              )}
              {e.durationMs != null && (
                <span className="text-[11px] text-muted-foreground">
                  took {fmtMs(e.durationMs)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="font-mono text-[11px] tabular-nums text-foreground/70">
                {fmtOffset(anchorMs, e.at)}
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {fmtClock(e.at)}
              </span>
            </div>
            {e.detail && (
              <div className="text-xs text-muted-foreground mt-1 whitespace-pre-wrap">
                {e.detail}
              </div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function PipelineTab({ bundle }: { bundle: AITurnBundle }) {
  return (
    <div className="space-y-3">
      <TraceRow trace={bundle.foreground} label="foreground" />
      {bundle.tails.length === 0 ? (
        <div className="text-xs text-muted-foreground italic pl-3">
          No async tail traces captured yet — thinking may still be running.
        </div>
      ) : (
        <div className="pl-3 border-l-2 border-purple-200 space-y-2">
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
            Async tails ({bundle.tails.length})
          </div>
          {bundle.tails.map((t) => (
            <TraceRow key={String((t as any)._id)} trace={t} />
          ))}
        </div>
      )}
    </div>
  );
}

function PromptTab({ trace }: { trace: AITrace }) {
  if (!trace.systemPrompt) {
    return (
      <div className="text-sm text-muted-foreground py-6 text-center">
        No system prompt captured.
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {trace.systemPromptTruncated && (
        <div className="text-xs text-amber-700 bg-amber-50 rounded p-2">
          Prompt truncated to 16KB for storage. View Raw JSON for the captured
          excerpt.
        </div>
      )}
      <ScrollArea className="h-[55vh] rounded-md border bg-muted/30">
        <pre className="text-[11px] font-mono p-3 whitespace-pre-wrap break-words">
          {trace.systemPrompt}
        </pre>
      </ScrollArea>
      {trace.responseText && (
        <details className="border rounded-md">
          <summary className="cursor-pointer px-3 py-2 text-xs font-medium bg-muted/30">
            Response ({trace.tokens?.completion || 0} tokens)
          </summary>
          <pre className="text-[11px] font-mono p-3 whitespace-pre-wrap break-words max-h-80 overflow-y-auto">
            {trace.responseText}
          </pre>
        </details>
      )}
    </div>
  );
}

function LayersTab({ trace }: { trace: AITrace }) {
  const decisions = trace.layerDecisions || [];
  if (decisions.length === 0) {
    return (
      <div className="text-sm text-muted-foreground py-6 text-center">
        No context-layer decisions captured (only chat-workflow traces produce them).
      </div>
    );
  }
  const included = decisions.filter((d) => d.included);
  const skipped = decisions.filter((d) => !d.included);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-md border bg-green-50 p-2">
          <div className="text-[10px] uppercase tracking-wide text-green-700">
            Included
          </div>
          <div className="text-lg font-semibold text-green-700">
            {included.length}
          </div>
        </div>
        <div className="rounded-md border bg-gray-50 p-2">
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
            Skipped
          </div>
          <div className="text-lg font-semibold text-muted-foreground">
            {skipped.length}
          </div>
        </div>
      </div>
      <div className="rounded-md border overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="text-left px-3 py-2">Layer</th>
              <th className="text-center px-2 py-2">In</th>
              <th className="text-right px-3 py-2">Tokens</th>
              <th className="text-left px-3 py-2">Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {decisions.map((d) => (
              <tr
                key={d.name}
                className={cn(!d.included && "bg-gray-50/50 text-muted-foreground")}
              >
                <td className="px-3 py-1.5 font-medium">{d.name}</td>
                <td className="text-center px-2 py-1.5">
                  {d.included ? (
                    <Check className="h-3.5 w-3.5 text-green-700 inline" />
                  ) : (
                    <X className="h-3.5 w-3.5 text-gray-400 inline" />
                  )}
                </td>
                <td className="text-right px-3 py-1.5 text-xs">
                  {d.tokens ? d.tokens.toLocaleString() : "—"}
                </td>
                <td className="px-3 py-1.5 text-xs italic">{d.reason || ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AsyncTab({ bundle }: { bundle: AITurnBundle }) {
  return (
    <div className="space-y-3">
      <div>
        <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
          Thinking records ({bundle.thinkingRecords.length})
        </div>
        {bundle.thinkingRecords.length === 0 ? (
          <div className="text-xs text-muted-foreground italic">
            No thinking record linked to this turn.
          </div>
        ) : (
          <div className="space-y-2">
            {bundle.thinkingRecords.map((tr) => (
              <div key={tr._id} className="rounded-md border p-2 bg-muted/20">
                {tr.analysis && (
                  <div className="text-sm">
                    <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                      analysis
                    </span>
                    <div className="mt-0.5">{tr.analysis}</div>
                  </div>
                )}
                {tr.strategy && (
                  <div className="text-sm mt-2">
                    <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                      strategy
                    </span>
                    <div className="mt-0.5">{tr.strategy}</div>
                  </div>
                )}
                {tr.topics && tr.topics.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {tr.topics.map((t) => (
                      <Badge
                        key={t}
                        variant="outline"
                        className="text-[10px] px-1.5 py-0"
                      >
                        {t}
                      </Badge>
                    ))}
                  </div>
                )}
                {tr.sentiment && (
                  <div className="mt-1 text-xs text-muted-foreground">
                    sentiment: {tr.sentiment}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
          Action logs ({bundle.actionLogs.length})
        </div>
        {bundle.actionLogs.length === 0 ? (
          <div className="text-xs text-muted-foreground italic">
            No actions logged for this turn.
          </div>
        ) : (
          <ul className="text-xs space-y-1">
            {bundle.actionLogs.map((a) => (
              <li
                key={a._id}
                className="rounded border px-2 py-1 flex items-center gap-2"
              >
                <Badge
                  variant="outline"
                  className={cn(
                    "text-[10px]",
                    a.status === "success"
                      ? "bg-green-100 text-green-700"
                      : a.status === "failed"
                        ? "bg-red-100 text-red-700"
                        : ""
                  )}
                >
                  {a.status}
                </Badge>
                <span className="font-medium">{a.actionName}</span>
                {a.error && (
                  <span className="text-red-700 italic">— {a.error}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function RawJson({ value }: { value: unknown }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Button
        variant="ghost"
        size="sm"
        className="text-xs"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <EyeOff className="h-3 w-3 mr-1" /> : <Eye className="h-3 w-3 mr-1" />}
        {open ? "Hide" : "Show"} raw bundle
      </Button>
      {open && (
        <ScrollArea className="mt-2 h-[55vh] rounded-md border bg-muted/40">
          <pre className="text-[11px] font-mono p-3 whitespace-pre-wrap break-words">
            {JSON.stringify(value, null, 2)}
          </pre>
        </ScrollArea>
      )}
    </div>
  );
}
