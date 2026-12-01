import React from 'react';
import { MemoryTimelineView } from '@/components/settings/memory-timeline-view';

export default function MemoryTimelinePage() {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">Memory Timeline</h3>
        <p className="text-sm text-gray-500">
          Daily reflections roll up into weekly, monthly and yearly summaries.
          Search broadly to drill from a general summary down to the specific
          moments behind it.
        </p>
      </div>
      <MemoryTimelineView />
    </div>
  );
}
