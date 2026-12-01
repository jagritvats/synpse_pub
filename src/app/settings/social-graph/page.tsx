import React from 'react';
import { SocialGraphView } from '@/components/settings/social-graph-view';

export default function SocialGraphPage() {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">People & Social</h3>
        <p className="text-sm text-gray-500">
          People your AI companion has identified from your conversations, and how it uses social awareness.
        </p>
      </div>
      <SocialGraphView />
    </div>
  );
}
