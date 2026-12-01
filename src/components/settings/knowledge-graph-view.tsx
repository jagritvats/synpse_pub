'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Loader2, Network, User, Lightbulb, BookOpen, Hash, Tag, ArrowRight,
} from 'lucide-react';
import {
  fetchKnowledgeGraph,
  type KnowledgeNode,
  type KnowledgeEdge,
  type KnowledgeNodeType,
} from '@/lib/settings-api';

const TYPE_CONFIG: Record<
  KnowledgeNodeType,
  { label: string; icon: React.ElementType; color: string }
> = {
  person: { label: 'People', icon: User, color: 'bg-blue-100 text-blue-700' },
  concept: { label: 'Concepts', icon: Network, color: 'bg-purple-100 text-purple-700' },
  idea: { label: 'Ideas', icon: Lightbulb, color: 'bg-amber-100 text-amber-700' },
  journal: { label: 'Journals', icon: BookOpen, color: 'bg-green-100 text-green-700' },
  topic: { label: 'Topics', icon: Hash, color: 'bg-gray-100 text-gray-600' },
};

const TYPE_ORDER: KnowledgeNodeType[] = ['concept', 'idea', 'topic', 'person', 'journal'];

export function KnowledgeGraphView() {
  const [nodes, setNodes] = useState<KnowledgeNode[]>([]);
  const [edges, setEdges] = useState<KnowledgeEdge[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await fetchKnowledgeGraph();
      setNodes(Array.isArray(data?.nodes) ? data.nodes : []);
      setEdges(Array.isArray(data?.edges) ? data.edges : []);
    } catch {
      setNodes([]);
      setEdges([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const nodeById = useMemo(() => {
    const m = new Map<string, KnowledgeNode>();
    for (const n of nodes) m.set(n._id, n);
    return m;
  }, [nodes]);

  const edgesBySource = useMemo(() => {
    const m = new Map<string, KnowledgeEdge[]>();
    for (const e of edges) {
      const list = m.get(e.sourceNodeId) || [];
      list.push(e);
      m.set(e.sourceNodeId, list);
    }
    return m;
  }, [edges]);

  const grouped = useMemo(() => {
    const g = new Map<KnowledgeNodeType, KnowledgeNode[]>();
    for (const n of nodes) {
      const list = g.get(n.type) || [];
      list.push(n);
      g.set(n.type, list);
    }
    return g;
  }, [nodes]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12 text-gray-500">
        <Loader2 className="h-6 w-6 animate-spin mr-2" /> Loading knowledge graph...
      </div>
    );
  }

  if (nodes.length === 0) {
    return (
      <div className="text-center py-12">
        <Network className="h-12 w-12 text-gray-300 mx-auto mb-3" />
        <p className="text-sm text-gray-500 mb-1">Nothing in your graph yet.</p>
        <p className="text-xs text-gray-400">
          Keep chatting — concepts, ideas and people you discuss will be linked here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {TYPE_ORDER.filter((t) => grouped.has(t)).map((type) => {
        const cfg = TYPE_CONFIG[type];
        const Icon = cfg.icon;
        const list = grouped.get(type)!;
        return (
          <Card key={type}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Icon className="h-4 w-4" /> {cfg.label}
                <span className="text-xs font-normal text-gray-400">({list.length})</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {list.map((node) => {
                const outgoing = edgesBySource.get(node._id) || [];
                return (
                  <div key={node._id} className="border-b border-gray-100 pb-3 last:border-0 last:pb-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm">{node.label}</span>
                      <Badge variant="secondary" className={`text-[10px] ${cfg.color}`}>
                        {type}
                      </Badge>
                      <span className="text-xs text-gray-400">
                        mentioned {node.mentionCount}x
                      </span>
                    </div>
                    {node.description && (
                      <p className="text-xs text-gray-600 mt-1">{node.description}</p>
                    )}
                    {node.tags.length > 0 && (
                      <div className="flex items-center gap-1 mt-1 flex-wrap">
                        <Tag className="h-3 w-3 text-gray-300" />
                        {node.tags.map((tag) => (
                          <span
                            key={tag}
                            className="text-[10px] bg-gray-100 text-gray-500 rounded px-1.5 py-0.5"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                    {outgoing.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {outgoing.map((edge) => {
                          const target = nodeById.get(edge.targetNodeId);
                          return (
                            <div
                              key={edge._id}
                              className="flex items-center gap-1.5 text-xs text-gray-500"
                            >
                              <ArrowRight className="h-3 w-3 text-gray-300 shrink-0" />
                              <span className="text-gray-400">{edge.description}</span>
                              {target && (
                                <span className="font-medium text-gray-600">
                                  {target.label}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
