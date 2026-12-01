"use client";

import React, { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  ArrowRight,
  ChevronRight,
  Network,
  Sparkles,
  Calendar,
  MessageSquare,
  Brain,
  Eye,
  EyeOff,
} from "lucide-react";
import type { DryRunAuditRecord } from "@/lib/admin-api";

// ─── Shared: collapsible raw JSON viewer ───────────────────────────

function RawJson({ value, label = "Raw JSON" }: { value: any; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3">
      <button
        type="button"
        className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
        {open ? `Hide ${label}` : `Show ${label}`}
      </button>
      {open && (
        <pre className="mt-2 max-h-72 overflow-auto rounded-md bg-muted/40 p-2 text-[11px] font-mono whitespace-pre-wrap break-words">
          {JSON.stringify(value, null, 2)}
        </pre>
      )}
    </div>
  );
}

function ActionBadge({ action }: { action: string }) {
  const variant: Record<string, string> = {
    create: "bg-green-100 text-green-700",
    update: "bg-amber-100 text-amber-700",
    strengthen: "bg-blue-100 text-blue-700",
    skip: "bg-gray-100 text-gray-600",
  };
  return (
    <span
      className={`text-[10px] rounded px-1.5 py-0.5 ${variant[action] || "bg-gray-100 text-gray-600"}`}
    >
      {action}
    </span>
  );
}

// ─── People extraction panel ───────────────────────────────────────

function PeoplePanel({ audit }: { audit: DryRunAuditRecord }) {
  const preview = audit.preview || {};
  const perPerson: any[] = preview.perPerson || [];
  if (!perPerson.length) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Sparkles className="h-4 w-4" /> People extraction
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          The LLM didn't surface any people from this scope.
          <RawJson value={preview} />
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <Sparkles className="h-4 w-4" /> People extraction
          <Badge variant="secondary" className="text-[10px]">
            {perPerson.length} planned
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {perPerson.map((p, i) => (
          <div key={i} className="border-b border-muted pb-3 last:border-0 last:pb-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-medium text-sm">{p.incoming.name}</span>
              <ActionBadge action={p.plannedAction} />
              <Badge variant="secondary" className="text-[10px]">
                {p.incoming.relationship}
              </Badge>
              <Badge variant="secondary" className="text-[10px]">
                {p.incoming.sentiment}
              </Badge>
            </div>
            {p.existing && (
              <p className="text-xs text-muted-foreground mt-1">
                Existing: mentions {p.diff.mentionCount.from} →{" "}
                {p.diff.mentionCount.to}
                {p.diff.relationship &&
                  ` · relationship ${p.diff.relationship.from} → ${p.diff.relationship.to}`}
                {p.diff.sentiment &&
                  ` · sentiment ${p.diff.sentiment.from} → ${p.diff.sentiment.to}`}
              </p>
            )}
            {p.diff.addedKeyFacts?.length > 0 && (
              <div className="mt-1 flex items-center gap-1 flex-wrap">
                <span className="text-xs text-muted-foreground">+ facts:</span>
                {p.diff.addedKeyFacts.map((f: string, j: number) => (
                  <span
                    key={j}
                    className="text-[10px] bg-green-50 text-green-700 rounded px-1.5 py-0.5"
                  >
                    {f}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
        <RawJson value={preview.llmRawResponse} label="LLM raw response" />
        <RawJson value={preview} label="full preview" />
      </CardContent>
    </Card>
  );
}

// ─── Knowledge-graph panel ─────────────────────────────────────────

function KnowledgeGraphPanel({ audit }: { audit: DryRunAuditRecord }) {
  const preview = audit.preview || {};
  const perNode: any[] = preview.perNode || [];
  const perEdge: any[] = preview.perEdge || [];
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Network className="h-4 w-4" /> Nodes
            <Badge variant="secondary" className="text-[10px]">
              {perNode.length}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {perNode.length === 0 && (
            <div className="text-sm text-muted-foreground">
              No nodes parsed from the LLM response.
            </div>
          )}
          {perNode.map((n, i) => (
            <div key={i} className="border-b border-muted pb-3 last:border-0 last:pb-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium text-sm">{n.incoming.label}</span>
                <Badge variant="secondary" className="text-[10px]">
                  {n.incoming.type}
                </Badge>
                <ActionBadge action={n.plannedAction} />
              </div>
              {n.incoming.description && (
                <p className="text-xs text-muted-foreground mt-1">
                  {n.incoming.description}
                </p>
              )}
              {n.diff.descriptionChange && (
                <p className="text-xs text-amber-700 mt-1">
                  Description will change.
                </p>
              )}
              {n.diff.addedTags?.length > 0 && (
                <div className="mt-1 flex items-center gap-1 flex-wrap">
                  <span className="text-xs text-muted-foreground">+ tags:</span>
                  {n.diff.addedTags.map((t: string, j: number) => (
                    <span
                      key={j}
                      className="text-[10px] bg-green-50 text-green-700 rounded px-1.5 py-0.5"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
              {n.semanticNeighbors?.length > 0 && (
                <div className="mt-2">
                  <div className="text-xs text-muted-foreground">
                    Existing semantic neighbors (watch for near-dupes):
                  </div>
                  {n.semanticNeighbors
                    .slice(0, 5)
                    .map((nb: any, j: number) => (
                      <div
                        key={j}
                        className="flex items-center gap-2 text-xs text-muted-foreground"
                      >
                        <ChevronRight className="h-3 w-3" />
                        <span>{nb.label}</span>
                        <span className="text-[10px] text-muted-foreground/70">
                          (score {(nb.score || 0).toFixed(2)})
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <ArrowRight className="h-4 w-4" /> Edges
            <Badge variant="secondary" className="text-[10px]">
              {perEdge.length}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {perEdge.length === 0 && (
            <div className="text-sm text-muted-foreground">No edges parsed.</div>
          )}
          {perEdge.map((e, i) => (
            <div key={i} className="border-b border-muted pb-2 last:border-0 last:pb-0">
              <div className="flex items-center gap-2 flex-wrap text-sm">
                <span className="font-medium">{e.incoming.source}</span>
                <Badge
                  variant="secondary"
                  className={`text-[10px] ${e.source.resolution === "unresolved" ? "bg-yellow-100 text-yellow-700" : ""}`}
                >
                  {e.source.resolution}
                </Badge>
                <ArrowRight className="h-3 w-3 text-muted-foreground" />
                <span className="font-medium">{e.incoming.target}</span>
                <Badge
                  variant="secondary"
                  className={`text-[10px] ${e.target.resolution === "unresolved" ? "bg-yellow-100 text-yellow-700" : ""}`}
                >
                  {e.target.resolution}
                </Badge>
                <ActionBadge action={e.plannedAction} />
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {e.incoming.description}
              </p>
            </div>
          ))}
        </CardContent>
      </Card>

      <RawJson value={preview.llmRawResponse} label="LLM raw response" />
      <RawJson value={preview} label="full preview" />
    </div>
  );
}

// ─── Digest panel ──────────────────────────────────────────────────

function DigestPanel({ audit }: { audit: DryRunAuditRecord }) {
  const preview = audit.preview || {};
  if (preview.skip) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Calendar className="h-4 w-4" /> Digest skipped
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          {preview.reason || "No signal in the chosen window."}
          <RawJson value={preview} />
        </CardContent>
      </Card>
    );
  }
  const payload = preview.payload || {};
  const meta = payload.metadata || {};
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Calendar className="h-4 w-4" /> {payload.title || "(untitled)"}
            <Badge variant="secondary" className="text-[10px]">
              {preview.level} digest
            </Badge>
            {meta.periodKey && (
              <Badge variant="secondary" className="text-[10px]">
                {meta.periodKey}
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground mb-2">
            {meta.sourceCount ?? 0} source(s) ·{" "}
            {preview.childArtifactIds?.length ?? 0} child digest(s)
          </p>
          <ScrollArea className="max-h-72 rounded-md border bg-muted/30 p-3 text-sm whitespace-pre-wrap">
            {preview.llmRawText || payload.content}
          </ScrollArea>
        </CardContent>
      </Card>
      {preview.childArtifactsSnapshot?.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Rolled-up children</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {preview.childArtifactsSnapshot.map((c: any, i: number) => (
              <div
                key={i}
                className="text-xs border-b border-muted pb-2 last:border-0 last:pb-0"
              >
                <div className="font-medium">{c.title}</div>
                <div className="text-muted-foreground mt-0.5">
                  {c.contentExcerpt}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      <RawJson value={preview.prompt} label="LLM prompt" />
      <RawJson value={preview} label="full preview" />
    </div>
  );
}

// ─── Drill-down panel ──────────────────────────────────────────────

function DrillDownPanel({ audit }: { audit: DryRunAuditRecord }) {
  const preview = audit.preview || {};
  const result = preview.result || { path: [], leaves: { messages: [], artifacts: [] } };
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Brain className="h-4 w-4" /> Drill-down for &quot;{preview.query}&quot;
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-1 flex-wrap text-xs">
            {result.path.map((d: any, i: number) => (
              <React.Fragment key={d._id || i}>
                {i > 0 && <ChevronRight className="h-3 w-3 text-muted-foreground" />}
                <span className="bg-muted/50 rounded px-1.5 py-0.5">
                  {d.metadata?.periodLevel || "?"}: {d.metadata?.periodKey || "?"}
                </span>
              </React.Fragment>
            ))}
            {result.path.length === 0 && (
              <span className="text-muted-foreground">
                No matching digests yet — keep chatting.
              </span>
            )}
          </div>
          {result.path.map((d: any, i: number) => (
            <div key={i} className="border-b border-muted pb-2 last:border-0 last:pb-0">
              <div className="text-sm font-medium">{d.title}</div>
              <div className="text-xs text-muted-foreground line-clamp-3">
                {d.content}
              </div>
            </div>
          ))}
          {result.leaves?.messages?.length > 0 && (
            <div className="text-xs text-muted-foreground flex items-center gap-1">
              <MessageSquare className="h-3 w-3" /> {result.leaves.messages.length} message(s)
              from the leaf period
            </div>
          )}
        </CardContent>
      </Card>
      <RawJson value={preview} label="full preview" />
    </div>
  );
}

// ─── Consolidation panel ───────────────────────────────────────────

function ConsolidationPanel({ audit }: { audit: DryRunAuditRecord }) {
  const preview = audit.preview || {};
  if (preview.notImplemented) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Brain className="h-4 w-4" /> Memory consolidation
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          {preview.message || "Consolidation preview unavailable."}
        </CardContent>
      </Card>
    );
  }
  const s = preview.summary || {};
  const scoredBuffers: any[] = preview.scoredBuffers || [];
  const crystallize: any[] = preview.crystallizeCandidates || [];
  const decay: any[] = preview.decaySample || [];
  const forget: any[] = preview.forgetCandidates || [];
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Brain className="h-4 w-4" /> Consolidation plan summary
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <Stat label="Buffers reviewed" value={s.buffersReviewed ?? 0} />
            <Stat label="Would promote" value={s.wouldPromote ?? 0} tone="green" />
            <Stat label="Would clean up" value={s.wouldCleanupBuffer ?? 0} tone="gray" />
            <Stat label="Consolidated total" value={s.consolidatedTotal ?? 0} />
            <Stat
              label="Reconsolidation"
              value={s.reconsolidationWouldRun ? "would run" : "skipped"}
              tone={s.reconsolidationWouldRun ? "amber" : "gray"}
            />
            <Stat label="Would crystallize" value={s.wouldCrystallize ?? 0} tone="blue" />
            <Stat label="Forget candidates" value={s.forgetCandidates ?? 0} tone="red" />
            <Stat label="Episodic→distill ready" value={s.episodicReadyToDistill ?? 0} />
          </div>
          <p className="text-xs text-muted-foreground mt-3">{preview.note}</p>
        </CardContent>
      </Card>

      <Tabs defaultValue="promote" className="w-full">
        <div className="overflow-x-auto">
          <TabsListLite>
            <TabPill name="promote" label={`Promote (${scoredBuffers.length})`} />
            <TabPill name="crystallize" label={`Crystallize (${crystallize.length})`} />
            <TabPill name="decay" label={`Decay (${decay.length})`} />
            <TabPill name="forget" label={`Forget (${forget.length})`} />
          </TabsListLite>
        </div>

        <TabPanel name="promote">
          {scoredBuffers.length === 0 ? (
            <EmptyHint text="No buffer memories ready for scoring." />
          ) : (
            <MemoryRows
              rows={scoredBuffers.map((b) => ({
                id: b.memoryId,
                primary: `${b.text || "(no text)"}`,
                secondary: `score ${(b.score || 0).toFixed(2)} · importance ${b.importance} · access ${b.accessCount}`,
                badge: b.willPromote ? "promote" : "cleanup",
                badgeTone: b.willPromote ? "green" : "gray",
              }))}
            />
          )}
        </TabPanel>

        <TabPanel name="crystallize">
          {crystallize.length === 0 ? (
            <EmptyHint text="No memories meet the crystallize threshold yet." />
          ) : (
            <MemoryRows
              rows={crystallize.map((c) => ({
                id: c.memoryId,
                primary: c.text,
                secondary: `baseStrength ${(c.baseStrength || 0).toFixed(2)} · access ${c.accessCount}`,
                badge: "crystallize",
                badgeTone: "blue",
              }))}
            />
          )}
        </TabPanel>

        <TabPanel name="decay">
          {decay.length === 0 ? (
            <EmptyHint text="No active memories to decay." />
          ) : (
            <MemoryRows
              rows={decay.map((d) => ({
                id: d.memoryId,
                primary: d.text,
                secondary: `activation ${(d.activationFrom || 0).toFixed(3)} → ${(d.activationTo || 0).toFixed(3)}`,
                badge: "decay",
                badgeTone: "amber",
              }))}
            />
          )}
        </TabPanel>

        <TabPanel name="forget">
          {forget.length === 0 ? (
            <EmptyHint text="No forget candidates in this snapshot." />
          ) : (
            <MemoryRows
              rows={forget.map((f) => ({
                id: f.memoryId,
                primary: f.text,
                secondary: `activation ${(f.activationLevel || 0).toFixed(3)} · importance ${f.importance} · ${f.reason}`,
                badge: "forget",
                badgeTone: "red",
              }))}
            />
          )}
        </TabPanel>
      </Tabs>

      <RawJson value={preview} label="full preview" />
    </div>
  );
}

// ─── Helper components for ConsolidationPanel ─────────────────────

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number | string;
  tone?: "green" | "amber" | "red" | "blue" | "gray";
}) {
  const colorMap = {
    green: "text-green-700",
    amber: "text-amber-700",
    red: "text-red-700",
    blue: "text-blue-700",
    gray: "text-muted-foreground",
  } as const;
  return (
    <div className="rounded-md border bg-muted/30 p-2">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className={`text-base font-semibold ${tone ? colorMap[tone] : ""}`}>
        {value}
      </div>
    </div>
  );
}

function EmptyHint({ text }: { text: string }) {
  return (
    <div className="text-sm text-muted-foreground py-6 text-center">{text}</div>
  );
}

function MemoryRows({
  rows,
}: {
  rows: Array<{
    id: string;
    primary: string;
    secondary: string;
    badge: string;
    badgeTone: "green" | "amber" | "red" | "blue" | "gray";
  }>;
}) {
  const toneMap = {
    green: "bg-green-100 text-green-700",
    amber: "bg-amber-100 text-amber-700",
    red: "bg-red-100 text-red-700",
    blue: "bg-blue-100 text-blue-700",
    gray: "bg-gray-100 text-gray-600",
  } as const;
  return (
    <div className="space-y-2 mt-2 max-h-80 overflow-y-auto">
      {rows.map((r) => (
        <div
          key={r.id}
          className="border rounded-md p-2 bg-muted/20 flex items-start gap-2"
        >
          <span
            className={`text-[10px] rounded px-1.5 py-0.5 shrink-0 ${toneMap[r.badgeTone]}`}
          >
            {r.badge}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm line-clamp-2">{r.primary}</div>
            <div className="text-xs text-muted-foreground mt-0.5">
              {r.secondary}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// Lightweight tabs wrappers so the consolidation panel reads naturally.
function TabsListLite({ children }: { children: React.ReactNode }) {
  return <TabsList className="w-full justify-start">{children}</TabsList>;
}

function TabPill({ name, label }: { name: string; label: string }) {
  return (
    <TabsTrigger value={name} className="text-xs">
      {label}
    </TabsTrigger>
  );
}

function TabPanel({
  name,
  children,
}: {
  name: string;
  children: React.ReactNode;
}) {
  return <TabsContent value={name}>{children}</TabsContent>;
}

// ─── Dispatch ──────────────────────────────────────────────────────

// ─── Introspection panel ───────────────────────────────────────────

function IntrospectionPanel({ audit }: { audit: DryRunAuditRecord }) {
  const preview = audit.preview || {};
  const result = preview.result || {
    purpose: preview.purpose,
    plan: [],
    dimensions: [],
    summary: "",
    keyFindings: [],
    confidence: 0,
  };
  const confidencePct = Math.round((result.confidence || 0) * 100);
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Brain className="h-4 w-4" /> Introspection: &quot;
            {result.purpose || preview.purpose}&quot;
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <div className="text-xs font-medium text-muted-foreground mb-1">
              Synthesis ({confidencePct}% confidence)
            </div>
            <p className="text-sm whitespace-pre-wrap">
              {result.summary || "No synthesis produced."}
            </p>
          </div>

          {Array.isArray(result.keyFindings) && result.keyFindings.length > 0 && (
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">
                Key findings
              </div>
              <ul className="text-sm list-disc pl-5 space-y-0.5">
                {result.keyFindings.map((f: string, i: number) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>
          )}

          {Array.isArray(result.plan) && result.plan.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap text-xs">
              {result.plan.map((q: any, i: number) => (
                <span
                  key={i}
                  className="bg-muted/50 rounded px-1.5 py-0.5"
                >
                  {q.dimension}
                  {q.query ? `: ${q.query}` : ""}
                </span>
              ))}
            </div>
          )}

          {Array.isArray(result.dimensions) &&
            result.dimensions.map((d: any, i: number) => (
              <div
                key={i}
                className="border-b border-muted pb-2 last:border-0 last:pb-0"
              >
                <div className="text-sm font-medium flex items-center gap-2">
                  {d.dimension}
                  <Badge variant="secondary" className="text-[10px]">
                    {d.count}
                  </Badge>
                  {d.error && (
                    <span className="text-[10px] text-red-600">{d.error}</span>
                  )}
                </div>
                {Array.isArray(d.items) &&
                  d.items.slice(0, 5).map((it: any, j: number) => (
                    <div
                      key={j}
                      className="text-xs text-muted-foreground line-clamp-2"
                    >
                      • {it.text}
                    </div>
                  ))}
              </div>
            ))}
        </CardContent>
      </Card>
      <RawJson value={preview} label="full preview" />
    </div>
  );
}

export function DryRunResultPanel({ audit }: { audit: DryRunAuditRecord }) {
  switch (audit.operation) {
    case "people":
      return <PeoplePanel audit={audit} />;
    case "knowledge_graph":
      return <KnowledgeGraphPanel audit={audit} />;
    case "digest_day":
    case "digest_week":
    case "digest_month":
    case "digest_year":
      return <DigestPanel audit={audit} />;
    case "drill_down":
      return <DrillDownPanel audit={audit} />;
    case "consolidation":
      return <ConsolidationPanel audit={audit} />;
    case "introspection":
      return <IntrospectionPanel audit={audit} />;
    default:
      return (
        <Card>
          <CardContent className="text-sm text-muted-foreground">
            Unknown operation: {audit.operation}
          </CardContent>
        </Card>
      );
  }
}
