'use client';

import { WifiOff } from 'lucide-react';

export function OfflineBanner() {
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-md p-3 flex items-center gap-2 mb-4">
      <WifiOff className="h-4 w-4 text-amber-600 shrink-0" />
      <p className="text-xs text-amber-700">
        You&apos;re offline — showing cached data. Some information may be outdated.
      </p>
    </div>
  );
}
