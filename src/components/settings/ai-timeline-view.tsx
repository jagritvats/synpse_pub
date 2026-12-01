'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import { fetchTimelineEvents } from '@/lib/settings-api';
import { ScrollArea } from "@/components/ui/scroll-area";
import { Loader2 } from 'lucide-react';

interface TimelineEvent {
  id: string;
  timestamp: string | Date;
  type: string;
  description: string;
  metadata?: Record<string, any>;
}

export function AITimelineView() {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [isFetching, setIsFetching] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [oldestTimestamp, setOldestTimestamp] = useState<string | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  useEffect(() => {
    const loadEvents = async () => {
      setIsFetching(true);
      try {
        const result = await fetchTimelineEvents(20);
        setEvents(Array.isArray(result.events) ? result.events : []);
        setHasMore(result.hasMore);
        setOldestTimestamp(result.oldestTimestamp);
      } catch (error) {
        console.error("Failed to fetch timeline events:", error);
        toast.error("Failed to load AI timeline.");
        setEvents([]);
      } finally {
        setIsFetching(false);
      }
    };
    loadEvents();
  }, []);

  const loadMore = useCallback(async () => {
    if (!oldestTimestamp || isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    try {
      const result = await fetchTimelineEvents(20, oldestTimestamp);
      setEvents(prev => [...prev, ...result.events]);
      setHasMore(result.hasMore);
      setOldestTimestamp(result.oldestTimestamp);
    } catch (error) {
      console.error("Failed to load more timeline events:", error);
    } finally {
      setIsLoadingMore(false);
    }
  }, [oldestTimestamp, isLoadingMore, hasMore]);

  // Helper to format timestamp
  const formatTimestamp = (ts: string | Date) => {
    try {
      return new Date(ts).toLocaleString();
    } catch {
      return String(ts); // Fallback
    }
  };

  return (
    <Card className="bg-white shadow-sm">
      <CardHeader>
        <CardTitle className="text-xl font-semibold text-gray-800">AI Timeline</CardTitle>
        <CardDescription className="text-gray-600">
          A recent log of the AI companion's internal events and actions.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isFetching ? (
          <p className="text-gray-600">Loading timeline...</p>
        ) : (
          <ScrollArea className="h-[400px] pr-4"> {/* Limit height and add scroll */} 
            {events.length > 0 ? (
              <>
                <ul className="space-y-3">
                  {events.map((event) => (
                    <li key={event.id} className="p-3 border-l-4 border-amber-400 bg-gray-50 rounded-r">
                      <div className="flex justify-between items-center mb-1">
                        <span className="text-sm font-semibold text-amber-800">
                          {event.type?.toUpperCase() || 'EVENT'}
                        </span>
                        <span className="text-xs text-gray-500">
                          {formatTimestamp(event.timestamp)}
                        </span>
                      </div>
                      <p className="text-sm text-gray-700">
                        {event.description}
                      </p>
                      {event.metadata && Object.keys(event.metadata).length > 0 && (
                        <pre className="mt-2 text-xs text-gray-500 bg-gray-100 p-2 rounded overflow-x-auto">
                          {JSON.stringify(event.metadata, null, 2)}
                        </pre>
                      )}
                    </li>
                  ))}
                </ul>
                {hasMore && (
                  <button
                    onClick={loadMore}
                    disabled={isLoadingMore}
                    className="w-full text-sm text-amber-600 hover:text-amber-800 py-3 text-center disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {isLoadingMore ? <><Loader2 className="h-3 w-3 animate-spin" /> Loading...</> : 'Load more events'}
                  </button>
                )}
              </>
            ) : (
              <p className="text-sm text-gray-500">No timeline events found or unable to load.</p>
            )}
          </ScrollArea>
        )}
      </CardContent>
    </Card>
  );
}
