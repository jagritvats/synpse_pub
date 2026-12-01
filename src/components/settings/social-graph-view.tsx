'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import {
  Loader2, Users, RefreshCw, EyeOff, Check, Sparkles,
  Heart, Briefcase, GraduationCap, User, UserCheck, HelpCircle,
} from 'lucide-react';
import {
  fetchSocialGraph,
  updateSocialGraphEntry,
  deleteSocialGraphEntry,
  regenerateGraphSummary,
  updateAISocialInvolvement,
  type SocialGraphPerson,
} from '@/lib/settings-api';
import { fetchUserState } from '@/lib/settings-api';

const RELATIONSHIP_CONFIG: Record<string, { label: string; color: string; icon: React.ElementType }> = {
  friend: { label: 'Friend', color: 'bg-blue-100 text-blue-700', icon: UserCheck },
  family: { label: 'Family', color: 'bg-pink-100 text-pink-700', icon: Heart },
  colleague: { label: 'Colleague', color: 'bg-green-100 text-green-700', icon: Briefcase },
  partner: { label: 'Partner', color: 'bg-rose-100 text-rose-700', icon: Heart },
  acquaintance: { label: 'Acquaintance', color: 'bg-gray-100 text-gray-600', icon: User },
  mentor: { label: 'Mentor', color: 'bg-purple-100 text-purple-700', icon: GraduationCap },
  other: { label: 'Other', color: 'bg-gray-100 text-gray-600', icon: HelpCircle },
};

const SENTIMENT_DOT: Record<string, string> = {
  positive: 'bg-green-500',
  negative: 'bg-red-500',
  neutral: 'bg-gray-400',
  mixed: 'bg-amber-500',
};

const INVOLVEMENT_LEVELS = [
  { value: 'off' as const, label: 'Off', desc: 'AI tracks people but doesn\'t use it in conversations' },
  { value: 'passive' as const, label: 'Passive', desc: 'AI has social awareness and shows insights' },
  { value: 'active' as const, label: 'Active', desc: 'AI proactively suggests and advises on relationships' },
];

export function SocialGraphView() {
  const [people, setPeople] = useState<SocialGraphPerson[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editData, setEditData] = useState<Partial<SocialGraphPerson>>({});
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [involvementLevel, setInvolvementLevel] = useState<'off' | 'passive' | 'active'>('passive');
  const [isSavingLevel, setIsSavingLevel] = useState(false);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const [graph, userState] = await Promise.all([
        fetchSocialGraph(),
        fetchUserState().catch(() => null),
      ]);
      setPeople(Array.isArray(graph) ? graph : []);
      if (userState?.preferences?.aiSocialInvolvement) {
        setInvolvementLevel(userState.preferences.aiSocialInvolvement);
      }
    } catch {
      toast.error('Failed to load social graph.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleEdit = (person: SocialGraphPerson) => {
    setEditingId(person._id);
    setEditData({
      name: person.name,
      relationship: person.relationship,
      sentiment: person.sentiment,
    });
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    try {
      await updateSocialGraphEntry(editingId, {
        ...editData,
        isConfirmedByUser: true,
      });
      toast.success('Updated!');
      setEditingId(null);
      await load();
    } catch {
      toast.error('Failed to update.');
    }
  };

  const handleHide = async (entryId: string) => {
    try {
      await deleteSocialGraphEntry(entryId);
      toast.success('Person hidden from graph.');
      setPeople((prev) => prev.filter((p) => p._id !== entryId));
    } catch {
      toast.error('Failed to hide.');
    }
  };

  const handleRegenerate = async (entryId: string) => {
    setRegeneratingId(entryId);
    try {
      const result = await regenerateGraphSummary(entryId);
      setPeople((prev) =>
        prev.map((p) =>
          p._id === entryId ? { ...p, aiSummary: result.summary } : p
        )
      );
      toast.success('Summary regenerated!');
    } catch {
      toast.error('Failed to regenerate summary.');
    } finally {
      setRegeneratingId(null);
    }
  };

  const handleInvolvementChange = async (level: 'off' | 'passive' | 'active') => {
    setIsSavingLevel(true);
    try {
      await updateAISocialInvolvement(level);
      setInvolvementLevel(level);
      toast.success(`AI social involvement set to ${level}.`);
    } catch {
      toast.error('Failed to update preference.');
    } finally {
      setIsSavingLevel(false);
    }
  };

  // Group people by relationship
  const grouped = people.reduce<Record<string, SocialGraphPerson[]>>((acc, person) => {
    const rel = person.relationship || 'other';
    if (!acc[rel]) acc[rel] = [];
    acc[rel].push(person);
    return acc;
  }, {});

  const daysSince = (dateStr: string) => {
    const d = Math.round((Date.now() - new Date(dateStr).getTime()) / (1000 * 60 * 60 * 24));
    if (d === 0) return 'today';
    if (d === 1) return 'yesterday';
    return `${d}d ago`;
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20 text-gray-500">
        <Loader2 className="h-6 w-6 animate-spin mr-2" /> Loading social graph...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* AI Involvement Level */}
      <Card className="bg-white shadow-sm">
        <CardHeader>
          <CardTitle className="text-lg font-semibold text-gray-800 flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-amber-600" /> AI Social Awareness
          </CardTitle>
          <CardDescription className="text-gray-600">
            Control how your AI companion uses knowledge about people in your life.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col sm:flex-row gap-2">
            {INVOLVEMENT_LEVELS.map(({ value, label, desc }) => (
              <button
                key={value}
                onClick={() => handleInvolvementChange(value)}
                disabled={isSavingLevel}
                className={`flex-1 p-3 rounded-lg border-2 text-left transition-all ${involvementLevel === value
                  ? 'border-amber-500 bg-amber-50'
                  : 'border-gray-200 hover:border-gray-300 bg-white'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className={`text-sm font-semibold ${involvementLevel === value ? 'text-amber-800' : 'text-gray-700'}`}>
                    {label}
                  </span>
                  {involvementLevel === value && (
                    <Check className="h-4 w-4 text-amber-600" />
                  )}
                </div>
                <p className="text-xs text-gray-500 mt-1">{desc}</p>
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* People Graph */}
      <Card className="bg-white shadow-sm">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                <Users className="h-5 w-5 text-green-600" /> People in Your Life
              </CardTitle>
              <CardDescription className="text-gray-600">
                People your AI companion has identified from your conversations.
                {people.length > 0 && ` ${people.length} people tracked.`}
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={load} disabled={isLoading}>
              <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {people.length === 0 ? (
            <div className="text-center py-12">
              <Users className="h-12 w-12 text-gray-300 mx-auto mb-3" />
              <p className="text-sm text-gray-500 mb-1">No people identified yet.</p>
              <p className="text-xs text-gray-400">Keep chatting — your AI companion will learn who matters to you.</p>
            </div>
          ) : (
            <div className="space-y-6">
              {Object.entries(grouped).map(([relationship, group]) => {
                const config = RELATIONSHIP_CONFIG[relationship] || RELATIONSHIP_CONFIG.other;
                const Icon = config.icon;
                return (
                  <div key={relationship}>
                    <div className="flex items-center gap-2 mb-3">
                      <Icon className="h-4 w-4 text-gray-500" />
                      <span className="text-sm font-semibold text-gray-700 uppercase tracking-wider">
                        {config.label}
                      </span>
                      <span className="text-xs text-gray-400">({group.length})</span>
                    </div>
                    <div className="space-y-2">
                      {group.map((person) => {
                        const isEditing = editingId === person._id;
                        const sentimentDot = SENTIMENT_DOT[person.sentiment] || SENTIMENT_DOT.neutral;
                        const relConfig = RELATIONSHIP_CONFIG[person.relationship] || RELATIONSHIP_CONFIG.other;

                        return (
                          <div
                            key={person._id}
                            className="p-4 rounded-lg border border-gray-200 bg-gray-50 hover:border-amber-200 transition-all"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 mb-1">
                                  {/* Sentiment dot */}
                                  <div className={`h-2.5 w-2.5 rounded-full shrink-0 ${sentimentDot}`} title={`Sentiment: ${person.sentiment}`} />

                                  {isEditing ? (
                                    <Input
                                      value={editData.name || ''}
                                      onChange={(e) => setEditData({ ...editData, name: e.target.value })}
                                      className="h-7 text-sm font-medium w-40"
                                    />
                                  ) : (
                                    <span className="text-sm font-medium text-gray-900">{person.name}</span>
                                  )}

                                  {isEditing ? (
                                    <select
                                      value={editData.relationship || 'other'}
                                      onChange={(e) => setEditData({ ...editData, relationship: e.target.value })}
                                      className="text-[10px] rounded border border-gray-300 px-1 py-0.5"
                                    >
                                      {Object.entries(RELATIONSHIP_CONFIG).map(([key, cfg]) => (
                                        <option key={key} value={key}>{cfg.label}</option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${relConfig.color}`}>
                                      {relConfig.label}
                                    </span>
                                  )}

                                  {person.isConfirmedByUser && (
                                    <span title="Confirmed by you">
                                      <Check className="h-3 w-3 text-green-600" />
                                    </span>
                                  )}
                                </div>

                                {/* Stats */}
                                <div className="flex items-center gap-3 text-xs text-gray-500 mb-1">
                                  <span>Mentioned {person.mentionCount}x</span>
                                  <span>Last {daysSince(person.lastMentioned)}</span>
                                </div>

                                {/* Key facts */}
                                {person.keyFacts.length > 0 && (
                                  <div className="flex flex-wrap gap-1 mb-1">
                                    {person.keyFacts.map((fact, i) => (
                                      <span key={i} className="text-[10px] bg-white border border-gray-200 text-gray-600 px-1.5 py-0.5 rounded">
                                        {fact}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {/* AI Summary */}
                                {person.aiSummary && (
                                  <p className="text-xs text-gray-600 italic mt-1">{person.aiSummary}</p>
                                )}
                              </div>

                              {/* Actions */}
                              <div className="flex items-center gap-1 shrink-0">
                                {isEditing ? (
                                  <>
                                    <Button size="sm" variant="outline" onClick={() => setEditingId(null)} className="h-7 text-xs">
                                      Cancel
                                    </Button>
                                    <Button size="sm" onClick={handleSaveEdit} className="h-7 text-xs bg-amber-600 text-white hover:bg-amber-700">
                                      Save
                                    </Button>
                                  </>
                                ) : (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => handleRegenerate(person._id)}
                                      disabled={regeneratingId === person._id}
                                      className="h-7 w-7 p-0 text-gray-400 hover:text-amber-600"
                                      title="Regenerate AI summary"
                                    >
                                      {regeneratingId === person._id ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Sparkles className="h-3.5 w-3.5" />
                                      )}
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => handleEdit(person)}
                                      className="h-7 text-xs text-gray-500 hover:text-gray-700"
                                    >
                                      Edit
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => handleHide(person._id)}
                                      className="h-7 w-7 p-0 text-gray-400 hover:text-red-600"
                                      title="Hide from graph"
                                    >
                                      <EyeOff className="h-3.5 w-3.5" />
                                    </Button>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
