'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Loader2, CalendarClock, Search, ChevronRight, MessageSquare, FileText } from 'lucide-react';
import {
  fetchDigests,
  drillDownDigests,
  type DigestArtifact,
  type DigestLevel,
  type DrillDownResult,
} from '@/lib/settings-api';

const LEVELS: { level: DigestLevel; label: string }[] = [
  { level: 'year', label: 'Years' },
  { level: 'month', label: 'Months' },
  { level: 'week', label: 'Weeks' },
  { level: 'day', label: 'Days' },
];

function DigestCard({ digest }: { digest: DigestArtifact }) {
  const key = digest.metadata?.periodKey || digest.createdAt.slice(0, 10);
  return (
    <div className="border-b border-gray-100 pb-3 last:border-0 last:pb-0">
      <div className="flex items-center gap-2 flex-wrap">
        <Badge variant="secondary" className="text-[10px]">{key}</Badge>
        <span className="font-medium text-sm">{digest.title}</span>
        {typeof digest.metadata?.sourceCount === 'number' && (
          <span className="text-xs text-gray-400">
            {digest.metadata.sourceCount} source(s)
          </span>
        )}
      </div>
      <p className="text-xs text-gray-600 mt-1 line-clamp-3">{digest.content}</p>
    </div>
  );
}

export function MemoryTimelineView() {
  const [digests, setDigests] = useState<DigestArtifact[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [isDrilling, setIsDrilling] = useState(false);
  const [result, setResult] = useState<DrillDownResult | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      setDigests(await fetchDigests());
    } catch {
      setDigests([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const byLevel = useMemo(() => {
    const m = new Map<DigestLevel, DigestArtifact[]>();
    for (const d of digests) {
      const lvl = d.metadata?.periodLevel;
      if (!lvl) continue;
      const list = m.get(lvl) || [];
      list.push(d);
      m.set(lvl, list);
    }
    return m;
  }, [digests]);

  const runDrillDown = useCallback(async () => {
    if (!query.trim()) return;
    setIsDrilling(true);
    try {
      setResult(await drillDownDigests(query.trim()));
    } catch {
      setResult(null);
    } finally {
      setIsDrilling(false);
    }
  }, [query]);

  return (
    <div className="space-y-6">
      {/* Drill-down search */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Search className="h-4 w-4" /> Drill down
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input
              placeholder="Ask broadly, e.g. 'how was my year' or 'work stress'"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && runDrillDown()}
            />
            <Button onClick={runDrillDown} disabled={isDrilling || !query.trim()}>
              {isDrilling ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Search'}
            </Button>
          </div>

          {result && (
            <div className="space-y-3">
              {result.path.length === 0 ? (
                <p className="text-xs text-gray-400">
                  No matching summaries yet — keep chatting and summaries will build up over time.
                </p>
              ) : (
                <>
                  {/* generic → specific path */}
                  <div className="flex items-center gap-1 flex-wrap text-xs">
                    {result.path.map((d, i) => (
                      <React.Fragment key={d._id}>
                        {i > 0 && <ChevronRight className="h-3 w-3 text-gray-300" />}
                        <span className="bg-gray-100 rounded px-1.5 py-0.5 text-gray-600">
                          {d.metadata?.periodLevel}: {d.metadata?.periodKey}
                        </span>
                      </React.Fragment>
                    ))}
                  </div>
                  {result.path.map((d) => (
                    <DigestCard key={`path-${d._id}`} digest={d} />
                  ))}
                  {result.leaves.artifacts.length > 0 && (
                    <div className="text-xs text-gray-600 space-y-1">
                      <div className="flex items-center gap-1 text-gray-400">
                        <FileText className="h-3 w-3" /> Source entries
                      </div>
                      {result.leaves.artifacts.map((a) => (
                        <div key={`leaf-art-${a._id}`} className="pl-4">• {a.title}</div>
                      ))}
                    </div>
                  )}
                  {result.leaves.messages.length > 0 && (
                    <div className="text-xs text-gray-600 space-y-1">
                      <div className="flex items-center gap-1 text-gray-400">
                        <MessageSquare className="h-3 w-3" /> {result.leaves.messages.length} message(s) from that period
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Hierarchical digest list */}
      {isLoading ? (
        <div className="flex items-center justify-center py-12 text-gray-500">
          <Loader2 className="h-6 w-6 animate-spin mr-2" /> Loading timeline...
        </div>
      ) : digests.length === 0 ? (
        <div className="text-center py-12">
          <CalendarClock className="h-12 w-12 text-gray-300 mx-auto mb-3" />
          <p className="text-sm text-gray-500 mb-1">No summaries yet.</p>
          <p className="text-xs text-gray-400">
            Daily reflections roll up into weekly, monthly and yearly summaries as you use Synapse.
          </p>
        </div>
      ) : (
        LEVELS.filter((l) => byLevel.has(l.level)).map(({ level, label }) => (
          <Card key={level}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarClock className="h-4 w-4" /> {label}
                <span className="text-xs font-normal text-gray-400">
                  ({byLevel.get(level)!.length})
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {byLevel.get(level)!.map((d) => (
                <DigestCard key={d._id} digest={d} />
              ))}
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}
