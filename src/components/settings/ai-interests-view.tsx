'use client';

import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { RefreshCw, Pin, PinOff, Trash2, Save } from 'lucide-react';
import { fetchAIInterests, updateAIInterests } from '@/lib/settings-api';

interface AIInterest {
  topic: string;
  level: number;
  pinned?: boolean;
}

export function AIInterestsView() {
  const [interests, setInterests] = useState<AIInterest[]>([]);
  const [isFetching, setIsFetching] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadInterests = async () => {
    setIsFetching(true);
    setError(null);
    try {
      const fetched = await fetchAIInterests();
      setInterests(Array.isArray(fetched) ? fetched : []);
    } catch (err) {
      console.error("Failed to fetch AI interests:", err);
      setError("Failed to load AI interests.");
      toast.error("Failed to load AI interests.");
      setInterests([]);
    } finally {
      setIsFetching(false);
    }
  };

  useEffect(() => {
    loadInterests();
  }, []);

  const handleLevelChange = (index: number, newLevel: number) => {
    setInterests((prev) =>
      prev.map((item, i) =>
        i === index ? { ...item, level: Math.max(1, Math.min(10, newLevel)) } : item
      )
    );
  };

  const handleTogglePin = (index: number) => {
    setInterests((prev) =>
      prev.map((item, i) =>
        i === index ? { ...item, pinned: !item.pinned } : item
      )
    );
  };

  const handleRemove = (index: number) => {
    setInterests((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await updateAIInterests(interests);
      toast.success("AI interests updated!");
      setIsEditing(false);
    } catch {
      toast.error("Failed to save interests.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card className="bg-white shadow-sm">
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-xl font-semibold text-gray-800">AI Interests</CardTitle>
            <CardDescription className="text-gray-600">
              Topics your AI companion has developed interest in through your conversations.
              {isEditing && " Pin interests to prevent the AI from removing them."}
            </CardDescription>
          </div>
          <div className="flex gap-2">
            {isEditing ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => { setIsEditing(false); loadInterests(); }}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  className="bg-amber-600 text-white hover:bg-amber-700"
                  onClick={handleSave}
                  disabled={isSaving}
                >
                  {isSaving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4 mr-1" />}
                  Save
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsEditing(true)}
                  disabled={isFetching || interests.length === 0}
                >
                  Edit
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={loadInterests}
                  disabled={isFetching}
                >
                  <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
                </Button>
              </>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {isFetching ? (
          <p className="text-gray-600">Loading AI interests...</p>
        ) : error ? (
          <div className="p-3 rounded border border-amber-200 bg-amber-50 text-amber-800 flex justify-between items-center">
            <p className="text-sm">{error}</p>
            <Button variant="outline" size="sm" onClick={loadInterests}>
              <RefreshCw className="h-4 w-4 mr-1" /> Retry
            </Button>
          </div>
        ) : interests.length > 0 ? (
          <div className="space-y-2">
            {interests.map((interest, index) => (
              <div key={index} className="flex items-center gap-3 p-3 border rounded bg-gray-50 border-gray-200">
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  {interest.pinned && (
                    <Pin className="h-3 w-3 text-amber-600 shrink-0" />
                  )}
                  <span className="text-sm font-medium text-gray-700 truncate">{interest.topic}</span>
                </div>

                {isEditing ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="range"
                      min={1}
                      max={10}
                      value={interest.level}
                      onChange={(e) => handleLevelChange(index, parseInt(e.target.value))}
                      className="w-20 accent-amber-600"
                    />
                    <span className="text-xs text-gray-600 font-mono w-4 text-center">{interest.level}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleTogglePin(index)}
                      className={`h-7 w-7 p-0 ${interest.pinned ? 'text-amber-600' : 'text-gray-400'}`}
                      title={interest.pinned ? "Unpin" : "Pin (prevents AI removal)"}
                    >
                      {interest.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemove(index)}
                      className="h-7 w-7 p-0 text-gray-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="h-1.5 w-24 bg-gray-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-amber-500 rounded-full"
                        style={{ width: `${Math.min((interest.level / 10) * 100, 100)}%` }}
                      />
                    </div>
                    <span className="text-xs text-gray-600 font-medium bg-gray-200 px-2 py-1 rounded">
                      {interest.level}
                    </span>
                  </div>
                )}
              </div>
            ))}
            <p className="text-xs text-gray-500 mt-4">
              These interests evolve based on your interactions. Pin interests you want to keep permanently.
            </p>
          </div>
        ) : (
          <p className="text-sm text-gray-500">No AI interests found yet. They will develop as you interact with your companion.</p>
        )}
      </CardContent>
    </Card>
  );
}
