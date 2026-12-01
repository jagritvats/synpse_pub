"use client";

import { useEffect, useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Loader2, ChevronRight, AlertCircle, Clock } from "lucide-react";
import { adminApi, type AITurnSummary } from "@/lib/admin-api";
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

interface Props {
  sessionId: string | null;
  selectedTurnId: string | null;
  onSelect: (turnId: string) => void;
}

export function TurnList({ sessionId, selectedTurnId, onSelect }: Props) {
  const [turns, setTurns] = useState<AITurnSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId) {
      setTurns([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErr(null);
    adminApi.aiSessions
      .listTurns(sessionId)
      .then((res) => {
        if (cancelled) return;
        setTurns(res.turns || []);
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
  }, [sessionId]);

  if (!sessionId) {
    return (
      <Card className="h-full">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Turn timeline</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground py-8 text-center">
          Pick a session on the left to see its turns.
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="h-full">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <Clock className="h-4 w-4" /> Turn timeline
          <span className="text-xs text-muted-foreground font-normal">
            ({turns.length})
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : err ? (
          <div className="px-3 py-4 text-sm text-red-700 flex items-center gap-2">
            <AlertCircle className="h-4 w-4" /> {err}
          </div>
        ) : turns.length === 0 ? (
          <div className="px-3 py-6 text-sm text-muted-foreground text-center">
            No traced turns in this session yet.
          </div>
        ) : (
          <ScrollArea className="h-[60vh]">
            <ul className="divide-y">
              {turns.map((t) => (
                <li key={t.turnId}>
                  <button
                    onClick={() => onSelect(t.turnId)}
                    className={cn(
                      "w-full text-left px-3 py-2 hover:bg-muted/40 transition-colors group",
                      selectedTurnId === t.turnId && "bg-amber-50 hover:bg-amber-50"
                    )}
                  >
                    <div className="flex items-start gap-2">
                      <div className="flex-1 min-w-0">
                        <div className="text-sm line-clamp-2">
                          {t.userMessage || "(no user message)"}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                          <Badge
                            variant="outline"
                            className={cn("text-[10px] px-1.5 py-0", workflowTone[t.foreground.workflow])}
                          >
                            {t.foreground.feature}
                          </Badge>
                          {t.tailWorkflows.slice(0, 3).map((tw) => (
                            <Badge
                              key={tw}
                              variant="outline"
                              className="text-[10px] px-1.5 py-0 bg-purple-50 text-purple-700"
                            >
                              {tw}
                            </Badge>
                          ))}
                          {t.tailWorkflows.length > 3 && (
                            <span className="text-[10px] text-muted-foreground">
                              +{t.tailWorkflows.length - 3}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                          <span>{fmtMs(t.foreground.durationMs)}</span>
                          <span>·</span>
                          <span>{t.totalTokens.toLocaleString()} tok</span>
                          <Badge
                            variant="outline"
                            className={cn("text-[10px] px-1.5 py-0 ml-auto", statusTone[t.foreground.status] || "")}
                          >
                            {t.foreground.status}
                          </Badge>
                          {t.hasError && (
                            <Badge
                              variant="outline"
                              className="text-[10px] px-1.5 py-0 bg-red-100 text-red-700"
                            >
                              tail-err
                            </Badge>
                          )}
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0 mt-1 group-hover:text-foreground" />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </ScrollArea>
        )}
      </CardContent>
    </Card>
  );
}
