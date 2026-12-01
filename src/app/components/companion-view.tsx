'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronUp, ChevronDown, Smile, Save, BrainCircuit, Loader2, BookOpen, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { toast } from "sonner";
import { fetchCompanionDesires, updateCompanionDesires, updateUserMood, updateUserJournal, fetchRecentThought } from '@/lib/settings-api';
import { fetchCrossContextConnections, readCachedCrossContext, type CrossContextItem } from '@/lib/social-api';
import { CrossContextInsightsList } from '@/components/social/cross-context-insights-list';
import type { Mood } from '../../types/types';

// --- Typed API responses ---

interface ThinkingStatusResponse {
  success: boolean;
  data: { enabled: boolean };
}

interface ThinkingToggleResponse {
  success: boolean;
  data: { enabled: boolean };
  message: string;
}

// --- Props ---

interface CompanionSpaceProps {
  userMood: Mood;
  setUserMood: (mood: Mood) => void;
  connectionLevel: number;
  companionThought: string;
  journal: string;
  setJournal: (journal: string) => void;
  empathicResponses: string[];
  userPlan: string;
}

const MOOD_OPTIONS: Mood[] = [
  { emoji: '😊', description: 'Content' },
  { emoji: '😄', description: 'Happy' },
  { emoji: '😔', description: 'Sad' },
  { emoji: '😠', description: 'Angry' },
  { emoji: '😴', description: 'Tired' },
];

export default function CompanionSpace({
  userMood,
  setUserMood,
  connectionLevel,
  companionThought: initialThought,
  journal,
  setJournal,
  empathicResponses,
  userPlan
}: CompanionSpaceProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [companionThought, setCompanionThought] = useState(initialThought);
  const [desireStatement, setDesireStatement] = useState("");
  const [savedDesire, setSavedDesire] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [companionThinking, setCompanionThinking] = useState(true);
  const [isToggling, setIsToggling] = useState(false);
  const [inspirationMessage, setInspirationMessage] = useState<string | null>(null);
  const [crossContext, setCrossContext] = useState<CrossContextItem[]>([]);
  const [crossContextRefreshing, setCrossContextRefreshing] = useState(false);
  const journalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync with parent prop when it changes
  useEffect(() => { if (initialThought) setCompanionThought(initialThought); }, [initialThought]);

  const canUseThinking = userPlan !== 'free';

  // Persist mood on change
  const handleMoodChange = useCallback((mood: Mood) => {
    setUserMood(mood);
    updateUserMood(mood).catch(() => {});
  }, [setUserMood]);

  // Auto-save journal with 2s debounce
  const handleJournalChange = useCallback((text: string) => {
    setJournal(text);
    if (journalTimerRef.current) clearTimeout(journalTimerRef.current);
    journalTimerRef.current = setTimeout(() => {
      updateUserJournal(text).catch(() => {});
    }, 2000);
  }, [setJournal]);

  // Cross-context insights: cache-only on mount (never auto-regenerate here —
  // companion drawer is opened often; we don't want to hammer the AI every open).
  // User explicitly refreshes via the button.
  useEffect(() => {
    readCachedCrossContext().then((cached) => {
      if (cached) setCrossContext(cached.items);
    });
  }, []);

  const handleRefreshCrossContext = useCallback(async () => {
    setCrossContextRefreshing(true);
    try {
      const items = await fetchCrossContextConnections({ forceRefresh: true });
      setCrossContext(items);
      toast.success(`Generated ${items.length} insight${items.length === 1 ? '' : 's'}.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to generate insights.';
      toast.error(msg);
    } finally {
      setCrossContextRefreshing(false);
    }
  }, []);

  // Fetch saved desire statement
  useEffect(() => {
    const load = async () => {
      try {
        const response = await fetchCompanionDesires();
        const statement = response?.data?.statement || '';
        setDesireStatement(statement);
        setSavedDesire(statement);
      } catch {
        // Non-critical — silently fail
      }
    };
    load();
  }, []);

  // Fetch companion thinking status (only if plan supports it)
  useEffect(() => {
    if (!canUseThinking) return;
    const load = async () => {
      try {
        const { apiClient } = await import('@/lib/api-client');
        const response = await apiClient<ThinkingStatusResponse>('/api/dev/companion-thinking/status', {
          method: 'GET',
          targetBackend: 'express'
        });
        if (response?.data && typeof response.data.enabled === 'boolean') {
          setCompanionThinking(response.data.enabled);
        }
      } catch {
        // Non-critical
      }
    };
    load();
  }, [canUseThinking]);

  const saveDesireStatement = useCallback(async () => {
    if (!desireStatement.trim()) {
      toast.error("Please enter what you want from your companion.");
      return;
    }
    setIsSubmitting(true);
    try {
      await updateCompanionDesires(desireStatement.trim());
      setSavedDesire(desireStatement.trim());
      toast.success("Your companion now understands what you expect.");
    } catch {
      toast.error("Failed to save preferences. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }, [desireStatement]);

  const toggleCompanionThinking = useCallback(async () => {
    setIsToggling(true);
    try {
      const { apiClient } = await import('@/lib/api-client');
      await apiClient<ThinkingToggleResponse>('/api/dev/companion-thinking/toggle', {
        method: 'POST',
        body: { enabled: !companionThinking },
        targetBackend: 'express'
      });
      setCompanionThinking(prev => !prev);
      toast.success(companionThinking ? "AI mind disabled" : "AI mind enabled");
    } catch {
      toast.error("Failed to update companion mind.");
    } finally {
      setIsToggling(false);
    }
  }, [companionThinking]);

  const showInspiration = useCallback(() => {
    const msg = empathicResponses[Math.floor(Math.random() * empathicResponses.length)];
    setInspirationMessage(msg);
  }, [empathicResponses]);

  const connectionMessage = connectionLevel < 30
    ? "I'm here whenever you need me."
    : connectionLevel < 60
    ? "We're building a great connection."
    : connectionLevel < 90
    ? "I feel like we really understand each other."
    : "Our connection is truly special.";

  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen} className="border-t border-amber-100">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" className="w-full flex justify-center items-center h-10 text-amber-800">
          {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          <span className="text-xs ml-2">{isOpen ? "Close" : "Companion Space"}</span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Tabs defaultValue="mood" className="p-3 sm:p-4 bg-white" onValueChange={(tab) => {
          if (tab === "companion") {
            fetchRecentThought().then(thought => {
              if (thought?.thought) setCompanionThought(thought.thought);
            }).catch(() => {});
          }
        }}>
          <TabsList className="grid w-full grid-cols-4 bg-amber-50 h-10">
            <TabsTrigger value="mood" className="data-[state=active]:bg-amber-100 data-[state=active]:text-amber-900 text-xs sm:text-sm">
              Mood
            </TabsTrigger>
            <TabsTrigger value="journal" className="data-[state=active]:bg-amber-100 data-[state=active]:text-amber-900 text-xs sm:text-sm">
              Journal
            </TabsTrigger>
            <TabsTrigger value="companion" className="data-[state=active]:bg-amber-100 data-[state=active]:text-amber-900 text-xs sm:text-sm">
              Insights
            </TabsTrigger>
            <TabsTrigger value="desires" className="data-[state=active]:bg-amber-100 data-[state=active]:text-amber-900 text-xs sm:text-sm">
              Expects
            </TabsTrigger>
          </TabsList>

          {/* Fixed min-height container to prevent content shift */}
          <div className="min-h-[280px]">
            {/* Mood Tab */}
            <TabsContent value="mood">
              <Card className="border-none shadow-none">
                <CardHeader className="px-0 pt-4 pb-2">
                  <CardTitle className="text-amber-800 text-lg">Mood & Connection</CardTitle>
                  <CardDescription>How are you feeling today?</CardDescription>
                </CardHeader>
                <CardContent className="px-0 space-y-4">
                  <div className="bg-[#FFFDF7] p-4 rounded-lg">
                    <h3 className="text-sm font-medium mb-3 text-amber-800">Your Mood</h3>
                    <div className="flex items-center space-x-3 mb-3">
                      <span className="text-3xl">{userMood.emoji}</span>
                      <span className="text-sm text-gray-600">{userMood.description}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {MOOD_OPTIONS.map((mood) => (
                        <Button
                          key={mood.emoji}
                          variant="outline"
                          className={`bg-white border-amber-100 hover:bg-amber-50 ${
                            userMood.emoji === mood.emoji ? 'ring-2 ring-amber-300' : ''
                          }`}
                          onClick={() => handleMoodChange(mood)}
                        >
                          {mood.emoji}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div className="bg-[#FFFDF7] p-4 rounded-lg">
                    <h3 className="text-sm font-medium mb-3 text-amber-800">Connection</h3>
                    <div className="w-full bg-amber-50 rounded-full h-1.5 mb-2">
                      <div
                        className="bg-amber-400 h-1.5 rounded-full transition-all duration-500 ease-in-out"
                        style={{ width: `${connectionLevel}%` }}
                      />
                    </div>
                    <p className="text-xs text-gray-500">{connectionMessage}</p>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Journal Tab */}
            <TabsContent value="journal">
              <Card className="border-none shadow-none">
                <CardHeader className="px-0 pt-4 pb-2">
                  <CardTitle className="text-amber-800 text-lg">Reflection Journal</CardTitle>
                  <CardDescription>A private space for your thoughts</CardDescription>
                </CardHeader>
                <CardContent className="px-0">
                  <Textarea
                    value={journal}
                    onChange={(e) => handleJournalChange(e.target.value)}
                    placeholder="Write your reflections here..."
                    className="min-h-[180px] bg-[#FFFDF7] border-amber-100 focus-visible:ring-amber-200"
                  />
                  {/* Entry point to the full Journal (entries, companion reflections, prompts) */}
                  <Link
                    href="/journal"
                    className="mt-3 flex items-center justify-between rounded-lg border border-amber-100 bg-[#FFFDF7] px-3 py-2.5 hover:bg-amber-50 transition-colors group"
                  >
                    <span className="flex items-center gap-2 text-sm font-medium text-amber-800">
                      <BookOpen className="h-4 w-4 text-amber-600" />
                      Open your full Journal
                    </span>
                    <ChevronRight className="h-4 w-4 text-amber-400 group-hover:text-amber-600" />
                  </Link>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Insights Tab */}
            <TabsContent value="companion">
              <Card className="border-none shadow-none">
                <CardHeader className="px-0 pt-4 pb-2">
                  <CardTitle className="text-amber-800 text-lg">Companion Insights</CardTitle>
                  <CardDescription>Thoughts to support your journey</CardDescription>
                </CardHeader>
                <CardContent className="px-0 space-y-3">
                  <div className="bg-[#FFFDF7] p-4 rounded-lg">
                    <h3 className="text-sm font-medium mb-2 text-amber-800">Reflection</h3>
                    <p className="text-sm italic text-gray-600">{companionThought || "Thinking..."}</p>
                  </div>

                  {/* Cross-context insights — cached so the drawer paints instantly */}
                  <div className="bg-[#FFFDF7] p-4 rounded-lg">
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="text-sm font-medium text-amber-800">Cross-Context Insights</h3>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleRefreshCrossContext}
                        disabled={crossContextRefreshing}
                        className="h-7 px-2 text-amber-700 hover:bg-amber-100"
                      >
                        {crossContextRefreshing ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <span className="text-xs font-medium">Refresh</span>
                        )}
                      </Button>
                    </div>
                    {crossContext.length > 0 ? (
                      <CrossContextInsightsList items={crossContext} compact />
                    ) : crossContextRefreshing ? (
                      <div className="space-y-2">
                        {[0, 1].map((i) => (
                          <div
                            key={i}
                            className="h-12 bg-white/80 rounded-lg animate-pulse"
                            style={{ width: `${94 - i * 6}%` }}
                          />
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs italic text-gray-500">
                        No insights yet. Tap Refresh to surface connections across your data.
                      </p>
                    )}
                  </div>

                  <div className="bg-[#FFFDF7] p-4 rounded-lg">
                    <h3 className="text-sm font-medium mb-3 text-amber-800">Daily Inspiration</h3>
                    {inspirationMessage ? (
                      <div className="mb-3 p-3 bg-white rounded border border-amber-100">
                        <p className="text-sm italic text-amber-800">"{inspirationMessage}"</p>
                      </div>
                    ) : null}
                    <Button
                      variant="outline"
                      className="w-full bg-white border-amber-100 hover:bg-amber-50 text-amber-800"
                      onClick={showInspiration}
                    >
                      <Smile className="mr-2 h-4 w-4" />
                      <span className="text-sm">Get a Thoughtful Message</span>
                    </Button>
                  </div>
                  <div className="bg-[#FFFDF7] p-4 rounded-lg">
                    <h3 className="text-sm font-medium mb-3 text-amber-800">AI Mind</h3>
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-gray-600">Psychological analysis</span>
                      {canUseThinking ? (
                        <Button
                          variant="outline"
                          className={`${
                            companionThinking
                              ? 'bg-amber-100 hover:bg-amber-200 text-amber-800'
                              : 'bg-gray-100 hover:bg-gray-200 text-gray-600'
                          } border-amber-100`}
                          onClick={toggleCompanionThinking}
                          disabled={isToggling}
                          size="sm"
                        >
                          {isToggling ? (
                            <Loader2 className="mr-2 h-3 w-3 animate-spin" />
                          ) : (
                            <BrainCircuit className="mr-2 h-3 w-3" />
                          )}
                          <span className="text-xs">{companionThinking ? 'Enabled' : 'Disabled'}</span>
                        </Button>
                      ) : (
                        <span className="text-xs text-gray-400 bg-gray-100 px-2 py-1 rounded">Pro plan required</span>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* Expectations Tab */}
            <TabsContent value="desires">
              <Card className="border-none shadow-none">
                <CardHeader className="px-0 pt-4 pb-2">
                  <CardTitle className="text-amber-800 text-lg">Your Expectations</CardTitle>
                  <CardDescription>What do you want from your companion?</CardDescription>
                </CardHeader>
                <CardContent className="px-0 space-y-3">
                  <div className="bg-[#FFFDF7] p-4 rounded-lg">
                    <Textarea
                      value={desireStatement}
                      onChange={(e) => setDesireStatement(e.target.value)}
                      placeholder="e.g., I want a companion who helps me learn, challenges my thinking, and encourages productivity."
                      className="min-h-[100px] bg-white border-amber-100 focus-visible:ring-amber-200 mb-3"
                    />
                    <Button
                      variant="outline"
                      className="w-full bg-white border-amber-100 hover:bg-amber-50 text-amber-800"
                      onClick={saveDesireStatement}
                      disabled={isSubmitting || desireStatement === savedDesire}
                    >
                      {isSubmitting ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <Save className="mr-2 h-4 w-4" />
                      )}
                      <span className="text-sm">
                        {isSubmitting ? "Saving..." : "Save Preferences"}
                      </span>
                    </Button>
                  </div>
                  {savedDesire && (
                    <div className="bg-[#FFFDF7] p-4 rounded-lg">
                      <h3 className="text-sm font-medium mb-2 text-amber-800">Current Understanding</h3>
                      <p className="text-sm italic text-gray-600">"{savedDesire}"</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </div>
        </Tabs>
      </CollapsibleContent>
    </Collapsible>
  );
}
