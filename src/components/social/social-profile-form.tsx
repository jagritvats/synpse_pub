'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import { Save, Loader2, Plus, X, ToggleLeft, ToggleRight, Check } from 'lucide-react';
import {
    fetchSocialProfile,
    updateSocialProfile,
    updateMatchingSettings,
    type SocialProfile,
    type MatchingSettings,
} from '@/lib/social-api';

export function SocialProfileForm() {
    const [profile, setProfile] = useState<SocialProfile | null>(null);
    const [isFetching, setIsFetching] = useState(true);
    const [isSaving, setIsSaving] = useState(false);

    // Form fields
    const [name, setName] = useState('');
    const [bio, setBio] = useState('');
    const [interests, setInterests] = useState<string[]>([]);
    const [newInterest, setNewInterest] = useState('');
    const [traits, setTraits] = useState<string[]>([]);
    const [newTrait, setNewTrait] = useState('');

    // Matching
    const [matchingEnabled, setMatchingEnabled] = useState(false);
    const [lookingFor, setLookingFor] = useState<string[]>([]);
    const [newLookingFor, setNewLookingFor] = useState('');
    const [matchingSaveState, setMatchingSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
    const lastSavedLookingForRef = useRef<string>('');

    const load = useCallback(async () => {
        setIsFetching(true);
        try {
            const p = await fetchSocialProfile();
            if (p) {
                setProfile(p);
                setName(p.name || '');
                setBio(p.bio || '');
                setInterests(p.interests || []);
                setTraits(p.personalityTraits || []);
                setMatchingEnabled(p.matching?.enabled || false);
                const loadedLookingFor = p.matching?.lookingFor || [];
                setLookingFor(loadedLookingFor);
                lastSavedLookingForRef.current = JSON.stringify(loadedLookingFor);
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to load social profile.';
            toast.error(msg);
        } finally {
            setIsFetching(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const handleSaveProfile = async () => {
        if (!name.trim()) { toast.error('Name is required.'); return; }
        setIsSaving(true);
        try {
            const updated = await updateSocialProfile({
                name: name.trim(),
                bio: bio.trim() || undefined,
                interests,
                personalityTraits: traits,
            });
            setProfile(updated);
            toast.success('Social profile updated!');
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to save profile.';
            toast.error(msg);
        } finally {
            setIsSaving(false);
        }
    };

    const handleToggleMatching = async () => {
        const newEnabled = !matchingEnabled;
        try {
            await updateMatchingSettings({
                enabled: newEnabled,
                lookingFor,
                availableForMatching: newEnabled,
            });
            setMatchingEnabled(newEnabled);
            lastSavedLookingForRef.current = JSON.stringify(lookingFor);
            toast.success(newEnabled ? 'Matchmaking enabled!' : 'Matchmaking disabled.');
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to update matching settings.';
            toast.error(msg);
        }
    };

    // Auto-persist lookingFor edits while matchmaking is enabled. Debounced so
    // rapid add/remove sequences coalesce into one PUT.
    useEffect(() => {
        if (isFetching) return;
        if (!matchingEnabled) return;
        const serialized = JSON.stringify(lookingFor);
        if (serialized === lastSavedLookingForRef.current) return;

        setMatchingSaveState('saving');
        const handle = setTimeout(async () => {
            try {
                await updateMatchingSettings({
                    enabled: true,
                    lookingFor,
                    availableForMatching: true,
                });
                lastSavedLookingForRef.current = serialized;
                setMatchingSaveState('saved');
                setTimeout(() => setMatchingSaveState('idle'), 1500);
            } catch (err: unknown) {
                setMatchingSaveState('idle');
                const msg = err instanceof Error ? err.message : 'Failed to save preferences.';
                toast.error(msg);
            }
        }, 500);
        return () => clearTimeout(handle);
    }, [lookingFor, matchingEnabled, isFetching]);

    const addTag = (list: string[], setList: (v: string[]) => void, value: string, setInput: (v: string) => void) => {
        const v = value.trim();
        if (v && !list.includes(v)) {
            setList([...list, v]);
        }
        setInput('');
    };

    const removeTag = (list: string[], setList: (v: string[]) => void, index: number) => {
        setList(list.filter((_, i) => i !== index));
    };

    if (isFetching) {
        return (
            <div className="flex items-center justify-center py-20 text-gray-500">
                <Loader2 className="h-6 w-6 animate-spin mr-2" /> Loading social profile…
            </div>
        );
    }

    return (
        <div className="space-y-6">
            {/* Profile Info */}
            <Card className="bg-white shadow-sm">
                <CardHeader>
                    <CardTitle className="text-xl font-semibold text-gray-800">Social Profile</CardTitle>
                    <CardDescription className="text-gray-600">
                        Your public identity in the social network. This data is independent of your account settings.
                    </CardDescription>
                    {(() => {
                        const checks = [
                            !!name.trim(),
                            !!bio.trim(),
                            interests.length >= 3,
                            traits.length >= 2,
                            matchingEnabled,
                        ];
                        const done = checks.filter(Boolean).length;
                        const total = checks.length;
                        const pct = Math.round((done / total) * 100);
                        const tone =
                            pct >= 80
                                ? "bg-green-500"
                                : pct >= 50
                                  ? "bg-amber-500"
                                  : "bg-gray-400";
                        return (
                            <div className="mt-3">
                                <div className="flex items-center justify-between text-xs text-gray-600 mb-1">
                                    <span>Profile completeness</span>
                                    <span className="font-mono">{done}/{total} · {pct}%</span>
                                </div>
                                <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                                    <div
                                        className={`h-full ${tone} transition-all duration-300`}
                                        style={{ width: `${pct}%` }}
                                    />
                                </div>
                            </div>
                        );
                    })()}
                </CardHeader>
                <CardContent className="space-y-5">
                    <div className="space-y-1.5">
                        <Label htmlFor="social-name" className="text-sm font-medium text-gray-700">Display Name *</Label>
                        <Input
                            id="social-name"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="How others see you"
                            className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                            disabled={isSaving}
                        />
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="social-bio" className="text-sm font-medium text-gray-700">Bio</Label>
                        <textarea
                            id="social-bio"
                            value={bio}
                            onChange={(e) => setBio(e.target.value)}
                            placeholder="Tell others about yourself…"
                            rows={3}
                            className="w-full px-3 py-2 text-sm border border-gray-300 rounded-md bg-white focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 resize-none"
                            disabled={isSaving}
                        />
                    </div>

                    {/* Interests tags */}
                    <div className="space-y-1.5">
                        <Label className="text-sm font-medium text-gray-700">Interests</Label>
                        <div className="flex flex-wrap gap-2 mb-2">
                            {interests.map((t, i) => (
                                <span key={i} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-100 text-amber-800">
                                    {t}
                                    <button onClick={() => removeTag(interests, setInterests, i)} className="hover:text-amber-950">
                                        <X className="h-3 w-3" />
                                    </button>
                                </span>
                            ))}
                        </div>
                        <div className="flex gap-2">
                            <Input
                                value={newInterest}
                                onChange={(e) => setNewInterest(e.target.value)}
                                placeholder="Add an interest"
                                className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500 text-sm"
                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(interests, setInterests, newInterest, setNewInterest); } }}
                            />
                            <Button size="sm" variant="outline" onClick={() => addTag(interests, setInterests, newInterest, setNewInterest)}>
                                <Plus className="h-4 w-4" />
                            </Button>
                        </div>
                    </div>

                    {/* Personality traits tags */}
                    <div className="space-y-1.5">
                        <Label className="text-sm font-medium text-gray-700">Personality Traits</Label>
                        <div className="flex flex-wrap gap-2 mb-2">
                            {traits.map((t, i) => (
                                <span key={i} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-blue-100 text-blue-800">
                                    {t}
                                    <button onClick={() => removeTag(traits, setTraits, i)} className="hover:text-blue-950">
                                        <X className="h-3 w-3" />
                                    </button>
                                </span>
                            ))}
                        </div>
                        <div className="flex gap-2">
                            <Input
                                value={newTrait}
                                onChange={(e) => setNewTrait(e.target.value)}
                                placeholder="e.g. Creative, Analytical"
                                className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500 text-sm"
                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(traits, setTraits, newTrait, setNewTrait); } }}
                            />
                            <Button size="sm" variant="outline" onClick={() => addTag(traits, setTraits, newTrait, setNewTrait)}>
                                <Plus className="h-4 w-4" />
                            </Button>
                        </div>
                    </div>
                </CardContent>
                <CardFooter className="border-t border-gray-200 px-6 py-4 bg-gray-50 rounded-b-lg">
                    <Button onClick={handleSaveProfile} disabled={isSaving || !name.trim()} className="bg-amber-600 text-white hover:bg-amber-700">
                        {isSaving ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving…</> : <><Save className="h-4 w-4 mr-2" />Save Profile</>}
                    </Button>
                </CardFooter>
            </Card>

            {/* Matchmaking */}
            <Card className="bg-white shadow-sm">
                <CardHeader>
                    <div className="flex items-center justify-between">
                        <div>
                            <CardTitle className="text-xl font-semibold text-gray-800">Matchmaking</CardTitle>
                            <CardDescription className="text-gray-600 mt-1">
                                Toggle matchmaking to be discovered by others with similar interests.
                            </CardDescription>
                        </div>
                        <button onClick={handleToggleMatching} className="text-amber-600 hover:text-amber-700 transition-colors">
                            {matchingEnabled
                                ? <ToggleRight className="h-10 w-10" />
                                : <ToggleLeft className="h-10 w-10 text-gray-400" />}
                        </button>
                    </div>
                </CardHeader>
                {matchingEnabled && (
                    <CardContent className="space-y-4">
                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                                <Label className="text-sm font-medium text-gray-700">Looking For</Label>
                                {matchingSaveState === 'saving' && (
                                    <span className="text-[11px] text-gray-500 flex items-center gap-1">
                                        <Loader2 className="h-3 w-3 animate-spin" /> Saving…
                                    </span>
                                )}
                                {matchingSaveState === 'saved' && (
                                    <span className="text-[11px] text-green-700 flex items-center gap-1">
                                        <Check className="h-3 w-3" /> Saved
                                    </span>
                                )}
                            </div>
                            <div className="flex flex-wrap gap-2 mb-2">
                                {lookingFor.map((t, i) => (
                                    <span key={i} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800">
                                        {t}
                                        <button onClick={() => removeTag(lookingFor, setLookingFor, i)} className="hover:text-green-950">
                                            <X className="h-3 w-3" />
                                        </button>
                                    </span>
                                ))}
                            </div>
                            <div className="flex gap-2">
                                <Input
                                    value={newLookingFor}
                                    onChange={(e) => setNewLookingFor(e.target.value)}
                                    placeholder="e.g. Study partner, Collaborator"
                                    className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500 text-sm"
                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(lookingFor, setLookingFor, newLookingFor, setNewLookingFor); } }}
                                />
                                <Button size="sm" variant="outline" onClick={() => addTag(lookingFor, setLookingFor, newLookingFor, setNewLookingFor)}>
                                    <Plus className="h-4 w-4" />
                                </Button>
                            </div>
                        </div>
                    </CardContent>
                )}
            </Card>
        </div>
    );
}
