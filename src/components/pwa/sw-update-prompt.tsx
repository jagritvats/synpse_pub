'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { RefreshCw } from 'lucide-react';

export function SwUpdatePrompt() {
  const [showUpdate, setShowUpdate] = useState(false);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    const handler = () => setShowUpdate(true);
    navigator.serviceWorker.addEventListener('controllerchange', handler);
    return () => navigator.serviceWorker.removeEventListener('controllerchange', handler);
  }, []);

  if (!showUpdate) return null;

  return (
    <div className="fixed top-4 left-4 right-4 z-50 bg-amber-50 border border-amber-200 rounded-lg shadow-lg p-3 flex items-center justify-between md:left-auto md:right-4 md:w-80">
      <div className="flex items-center gap-2">
        <RefreshCw className="h-4 w-4 text-amber-700" />
        <p className="text-sm text-amber-800">New version available</p>
      </div>
      <Button
        size="sm"
        className="bg-amber-200 text-amber-800 hover:bg-amber-300"
        onClick={() => window.location.reload()}
      >
        Update
      </Button>
    </div>
  );
}
