"use client";

import { useState, useEffect } from "react";
import { getCachedThreads } from "@/lib/conversation-cache";
import { getQueueSize } from "@/lib/offline-queue";
import Link from "next/link";
import type { Thread } from "@/types/types";

export default function OfflinePage() {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [queueSize, setQueueSize] = useState(0);

  useEffect(() => {
    getCachedThreads()
      .then((t) => setThreads(t))
      .catch(() => {});
    getQueueSize()
      .then((n) => setQueueSize(n))
      .catch(() => {});
  }, []);

  return (
    <div className="min-h-screen bg-[#FFFDF7] p-6 max-w-lg mx-auto">
      <div className="w-14 h-14 rounded-full bg-amber-200 flex items-center justify-center mb-6">
        <span className="text-xl font-medium text-amber-800">S</span>
      </div>

      <h1 className="text-2xl font-medium text-amber-800 mb-2">
        You&apos;re offline
      </h1>
      <p className="text-gray-500 mb-6">
        Synpse is available offline with your cached data.
        {queueSize > 0 && (
          <span className="block mt-1 text-amber-700 font-medium">
            {queueSize} message{queueSize !== 1 ? "s" : ""} queued to send when
            you reconnect.
          </span>
        )}
      </p>

      {threads.length > 0 && (
        <div className="mb-8">
          <h2 className="text-sm font-medium text-amber-700 mb-3">
            Cached Conversations
          </h2>
          <div className="space-y-2">
            {threads.slice(0, 10).map((t) => (
              <Link
                key={t.id}
                href={`/chat?sessionId=${t.sessionId}`}
                className="block p-3 bg-white rounded-lg border border-amber-100 hover:bg-amber-50 transition-colors"
              >
                <span className="text-sm text-amber-800">
                  {t.title || t.sessionId}
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="flex gap-3">
        <Link
          href="/chat"
          className="bg-amber-100 text-amber-800 px-6 py-2 rounded-full hover:bg-amber-200 transition-colors text-sm"
        >
          Open Chat
        </Link>
        <button
          onClick={() => window.location.reload()}
          className="border border-amber-200 text-amber-800 px-6 py-2 rounded-full hover:bg-amber-50 transition-colors text-sm"
        >
          Retry Connection
        </button>
      </div>
    </div>
  );
}
