"use client";

import { RefreshCw, WifiOff } from "lucide-react";

export type SSEConnectionStatus = "connected" | "reconnecting" | "disconnected";

export function SSEConnectionBanner({ status }: { status: SSEConnectionStatus }) {
  if (status === "connected") return null;

  const isReconnecting = status === "reconnecting";

  return (
    <div
      className={`${
        isReconnecting
          ? "bg-amber-100 text-amber-800"
          : "bg-red-100 text-red-800"
      } text-xs px-3 py-1.5 text-center flex items-center justify-center gap-1.5`}
    >
      {isReconnecting ? (
        <>
          <RefreshCw className="h-3 w-3 animate-spin" />
          <span>Reconnecting to real-time updates&hellip;</span>
        </>
      ) : (
        <>
          <WifiOff className="h-3 w-3" />
          <span>Connection lost. Please refresh the page.</span>
        </>
      )}
    </div>
  );
}
