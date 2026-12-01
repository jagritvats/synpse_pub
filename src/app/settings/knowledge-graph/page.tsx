import React from 'react';
import { KnowledgeGraphView } from '@/components/settings/knowledge-graph-view';

export default function KnowledgeGraphPage() {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">Knowledge Graph</h3>
        <p className="text-sm text-gray-500">
          A graph of the people, concepts, ideas and journals your companion has
          picked up from your conversations, and how they connect.
        </p>
      </div>
      <KnowledgeGraphView />
    </div>
  );
}
