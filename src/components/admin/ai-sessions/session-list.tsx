"use client";

import { useEffect, useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader2, MessageSquare, AlertCircle } from "lucide-react";
import { adminApi, type AISessionSummary } from "@/lib/admin-api";
import { cn } from "@/lib/utils";

function timeAgo(iso?: string): string {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

interface Props {
  days: number;
  selectedSessionId: string | null;
  onSelect: (sessionId: string) => void;
}

export function SessionList({ days, selectedSessionId, onSelect }: Props) {
  const [sessions, setSessions] = useState<AISessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr(null);
    adminApi.aiSessions
      .listSessions({ days })
      .then((res) => {
        if (cancelled) return;
        setSessions(res.sessions || []);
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

  return (
    <Card className="h-full">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <MessageSquare className="h-4 w-4" /> Sessions (last {days}d)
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
        ) : sessions.length === 0 ? (
          <div className="px-3 py-6 text-sm text-muted-foreground text-center">
            No traced sessions yet. Send a chat message and refresh.
          </div>
        ) : (
          <ScrollArea className="h-[60vh]">
            <ul className="divide-y">
              {sessions.map((s) => (
                <li key={s.sessionId}>
                  <button
                    onClick={() => onSelect(s.sessionId)}
                    className={cn(
                      "w-full text-left px-3 py-2 hover:bg-muted/40 transition-colors",
                      selectedSessionId === s.sessionId &&
                        "bg-amber-50 hover:bg-amber-50"
                    )}
                  >
                    <div className="text-sm font-medium truncate">
                      {s.sessionTitle}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                      <span>{s.turnCount} turns</span>
                      <span>·</span>
                      <span>{s.totalTokens.toLocaleString()} tok</span>
                      <span>·</span>
                      <span>{timeAgo(s.lastTraceAt)}</span>
                      {s.errorCount > 0 && (
                        <>
                          <span>·</span>
                          <span className="text-red-700">
                            {s.errorCount} err
                          </span>
                        </>
                      )}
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
