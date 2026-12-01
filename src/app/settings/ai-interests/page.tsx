import React from 'react';
import { AIInterestsView } from '@/components/settings/ai-interests-view';

export default function AIInterestsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-medium">AI Interests</h3>
        <p className="text-sm text-gray-500">
          Explore the topics your AI companion has developed interest in based on your conversations.
        </p>
      </div>
      <AIInterestsView />
    </div>
  );
}
