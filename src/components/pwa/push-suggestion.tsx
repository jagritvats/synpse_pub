'use client';

import { useState } from 'react';
import { usePushNotifications } from '@/hooks/use-push-notifications';
import { Bell, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function PushSuggestion({ messageCount }: { messageCount: number }) {
  const { permission, isSubscribed, subscribe } = usePushNotifications();
  const [dismissed, setDismissed] = useState(false);

  // Show after 3 messages, if not already subscribed or dismissed
  const shouldShow =
    messageCount >= 3 &&
    !isSubscribed &&
    permission === 'default' &&
    !dismissed &&
    typeof window !== 'undefined' &&
    !localStorage.getItem('push-suggestion-dismissed');

  if (!shouldShow) return null;

  const handleDismiss = () => {
    setDismissed(true);
    localStorage.setItem('push-suggestion-dismissed', 'true');
  };

  const handleEnable = async () => {
    await subscribe();
    setDismissed(true);
  };

  return (
    <div className="mx-4 mb-2 p-3 bg-amber-50 border border-amber-100 rounded-lg flex items-center gap-3 animate-in fade-in slide-in-from-bottom-2">
      <Bell className="h-4 w-4 text-amber-700 shrink-0" />
      <p className="text-xs text-amber-800 flex-1">
        Get notified when your companion has something to share
      </p>
      <Button
        size="sm"
        variant="ghost"
        className="text-amber-800 text-xs h-7"
        onClick={handleEnable}
      >
        Enable
      </Button>
      <button
        onClick={handleDismiss}
        className="text-amber-400 hover:text-amber-600"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}
