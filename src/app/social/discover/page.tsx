'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import { Loader2, Sparkles, RefreshCw, Lightbulb, Search, UserPlus, Users, MessageCircle, Clock, Network } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/auth-context';
import {
    fetchSuggestions,
    generateSuggestions,
    fetchCrossContextConnections,
    readCachedCrossContext,
    searchUsers,
    discoverUsers,
    discoverSimilar,
    sendConnectionRequest,
    fetchGraphPeople,
    fetchKeepInTouch,
    runMatchmakingNow,
    type SerendipitySuggestion,
    type UserSearchResult,
    type GraphPerson,
    type KeepInTouchEntry,
    type CrossContextItem,
} from '@/lib/social-api';
import { SuggestionCard } from '@/components/social/suggestion-card';
import { CrossContextInsightsList } from '@/components/social/cross-context-insights-list';

function formatRelativeTime(timestamp: number): string {
    const diffMs = Date.now() - timestamp;
    const minutes = Math.floor(diffMs / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
}

export default function DiscoverPage() {
    const router = useRouter();
    const { isAuthenticated, isLoading: isAuthLoading } = useAuth();

    useEffect(() => {
        if (!isAuthLoading && !isAuthenticated) {
            router.push('/login');
        }
    }, [isAuthLoading, isAuthenticated, router]);

    const [suggestions, setSuggestions] = useState<SerendipitySuggestion[]>([]);
    const [crossCtx, setCrossCtx] = useState<CrossContextItem[]>([]);
    const [crossCtxCachedAt, setCrossCtxCachedAt] = useState<number | null>(null);
    const [crossCtxRefreshing, setCrossCtxRefreshing] = useState(false);
    const [graphPeople, setGraphPeople] = useState<GraphPerson[]>([]);
    const [keepInTouch, setKeepInTouch] = useState<KeepInTouchEntry[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isGenerating, setIsGenerating] = useState(false);
    const [isRefreshingMatches, setIsRefreshingMatches] = useState(false);

    // People search state
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState<UserSearchResult[]>([]);
    const [discoveredUsers, setDiscoveredUsers] = useState<UserSearchResult[]>([]);
    const [similarUsers, setSimilarUsers] = useState<UserSearchResult[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const [connectingUsername, setConnectingUsername] = useState<string | null>(null);

    const load = useCallback(async () => {
        setIsLoading(true);

        // Show cached cross-context immediately so the section doesn't blink/disappear
        // on every reload while we wait for the (potentially slow) AI regeneration.
        readCachedCrossContext().then((cached) => {
            if (cached) {
                setCrossCtx(cached.items);
                setCrossCtxCachedAt(cached.cachedAt);
            }
        });

        try {
            const [sugs, discovered, similar, people, stale] = await Promise.all([
                fetchSuggestions({ limit: 20 }),
                discoverUsers(10).catch(() => []),
                discoverSimilar(8).catch(() => []),
                fetchGraphPeople(12),
                fetchKeepInTouch(14),
            ]);
            setSuggestions(Array.isArray(sugs) ? sugs : []);
            setDiscoveredUsers(Array.isArray(discovered) ? discovered : []);
            setSimilarUsers(Array.isArray(similar) ? similar : []);
            setGraphPeople(people);
            setKeepInTouch(stale);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to load suggestions.';
            toast.error(msg);
        } finally {
            setIsLoading(false);
        }

        // Cross-context: cache-first under the hood (≤1h fresh = no network).
        // Runs after the main load so the page paints fast.
        fetchCrossContextConnections()
            .then((items) => {
                setCrossCtx(items);
                if (items.length > 0) setCrossCtxCachedAt(Date.now());
            })
            .catch(() => { /* stale cache fallback already handled in the API */ });
    }, []);

    const handleRefreshCrossContext = useCallback(async () => {
        setCrossCtxRefreshing(true);
        try {
            const items = await fetchCrossContextConnections({ forceRefresh: true });
            setCrossCtx(items);
            setCrossCtxCachedAt(Date.now());
            toast.success(`Generated ${items.length} insight${items.length === 1 ? '' : 's'}.`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to refresh insights.';
            toast.error(msg);
        } finally {
            setCrossCtxRefreshing(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const handleRefreshMatches = async () => {
        setIsRefreshingMatches(true);
        try {
            const result = await runMatchmakingNow();
            if (result.count > 0) {
                toast.success(`Found ${result.count} potential match${result.count === 1 ? '' : 'es'}.`);
            } else {
                toast.info('No new matches yet. Try expanding your interests.');
            }
            await load();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to refresh matches.';
            toast.error(msg);
        } finally {
            setIsRefreshingMatches(false);
        }
    };

    const handleSearch = async () => {
        if (!searchQuery.trim() || searchQuery.trim().length < 2) {
            toast.error('Search query must be at least 2 characters.');
            return;
        }
        setIsSearching(true);
        try {
            const results = await searchUsers(searchQuery.trim());
            setSearchResults(Array.isArray(results) ? results : []);
            if (!results?.length) {
                toast.info('No users found.');
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Search failed.';
            toast.error(msg);
        } finally {
            setIsSearching(false);
        }
    };

    const handleConnect = async (targetUsername: string) => {
        setConnectingUsername(targetUsername);
        try {
            await sendConnectionRequest(targetUsername);
            toast.success('Connection request sent!');
            // Update the status in local state
            setSearchResults((prev) =>
                prev.map((u) =>
                    u.username === targetUsername
                        ? { ...u, connectionStatus: 'pending' }
                        : u
                )
            );
            setDiscoveredUsers((prev) =>
                prev.map((u) =>
                    u.username === targetUsername
                        ? { ...u, connectionStatus: 'pending' }
                        : u
                )
            );
            setSimilarUsers((prev) =>
                prev.map((u) =>
                    u.username === targetUsername
                        ? { ...u, connectionStatus: 'pending' }
                        : u
                )
            );
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to connect.';
            toast.error(msg);
        } finally {
            setConnectingUsername(null);
        }
    };

    const handleGenerate = async () => {
        setIsGenerating(true);
        try {
            const newSugs = await generateSuggestions({ maxSuggestions: 5, creativity: 0.8 });
            toast.success(`Generated ${Array.isArray(newSugs) ? newSugs.length : 0} suggestions!`);
            await load();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to generate suggestions.';
            toast.error(msg);
        } finally {
            setIsGenerating(false);
        }
    };

    const renderUserCard = (user: UserSearchResult) => {
        const matchPct = user.matchScore ? Math.round(user.matchScore * 100) : null;
        const isConnecting = connectingUsername === user.username;
        const hasConnection = !!user.connectionStatus;

        return (
            <div
                key={user.username}
                className="flex items-center gap-3 p-3 rounded-lg border border-gray-200 bg-white hover:border-amber-200 hover:shadow-sm transition-all"
            >
                <div className="h-10 w-10 rounded-full bg-gradient-to-br from-amber-200 to-amber-400 flex items-center justify-center text-amber-900 font-bold text-sm shrink-0">
                    {user.name.charAt(0).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                        <span className="font-medium text-gray-900 text-sm truncate">{user.name}</span>
                        {matchPct !== null && (
                            <span className="text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded font-mono">
                                {matchPct}% match
                            </span>
                        )}
                        {user.connectionStatus && (
                            <span className="text-[10px] bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded capitalize">
                                {user.connectionStatus}
                            </span>
                        )}
                    </div>
                    {user.bio && (
                        <p className="text-xs text-gray-500 truncate">{user.bio}</p>
                    )}
                    {user.interests && user.interests.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                            {user.interests.slice(0, 4).map((interest) => (
                                <span key={interest} className="text-[10px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded">
                                    {interest}
                                </span>
                            ))}
                            {user.interests.length > 4 && (
                                <span className="text-[10px] text-gray-400">+{user.interests.length - 4}</span>
                            )}
                        </div>
                    )}
                </div>
                {!hasConnection && (
                    <Button
                        size="sm"
                        onClick={() => handleConnect(user.username)}
                        disabled={isConnecting}
                        className="bg-amber-600 text-white hover:bg-amber-700 text-xs shrink-0"
                    >
                        {isConnecting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                            <><UserPlus className="h-3.5 w-3.5 mr-1" /> Connect</>
                        )}
                    </Button>
                )}
            </div>
        );
    };

    if (isLoading) {
        return (
            <div className="flex items-center justify-center py-20 text-gray-500">
                <Loader2 className="h-6 w-6 animate-spin mr-2" /> Loading discoveries…
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                    <h2 className="text-2xl font-bold tracking-tight text-gray-900">Discover</h2>
                    <p className="text-sm text-gray-500 mt-1">
                        Find people, get AI-generated insights, and discover serendipitous connections.
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <Button
                        onClick={handleRefreshMatches}
                        disabled={isRefreshingMatches}
                        variant="outline"
                        className="border-amber-300 text-amber-700 hover:bg-amber-50"
                    >
                        {isRefreshingMatches
                            ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Refreshing…</>
                            : <><RefreshCw className="h-4 w-4 mr-2" />Refresh matches</>}
                    </Button>
                    <Button onClick={handleGenerate} disabled={isGenerating} className="bg-amber-600 text-white hover:bg-amber-700">
                        {isGenerating
                            ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Generating…</>
                            : <><Sparkles className="h-4 w-4 mr-2" />Generate New</>}
                    </Button>
                </div>
            </div>

            {/* Find People */}
            <Card className="bg-white shadow-sm">
                <CardHeader>
                    <CardTitle className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                        <Search className="h-5 w-5 text-amber-600" /> Find People
                    </CardTitle>
                    <CardDescription className="text-gray-600">
                        Search by name or interests to find people to connect with.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="flex gap-2">
                        <Input
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                            placeholder="Search by name or interest…"
                            className="bg-white border-gray-300 focus:border-amber-500 focus:ring-amber-500"
                            disabled={isSearching}
                        />
                        <Button onClick={handleSearch} disabled={isSearching || searchQuery.trim().length < 2} variant="outline" className="border-amber-300 text-amber-700 hover:bg-amber-50">
                            {isSearching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                        </Button>
                    </div>

                    {searchQuery.length === 1 && (
                        <p className="text-[11px] text-gray-500">Type at least 2 characters to search.</p>
                    )}

                    {searchResults.length > 0 && (
                        <div className="space-y-2">
                            <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Search Results</p>
                            {searchResults.map(renderUserCard)}
                        </div>
                    )}
                </CardContent>
            </Card>

            {/* Keep in touch — stale relationships from social graph */}
            {keepInTouch.length > 0 && (
                <Card className="bg-white shadow-sm border-amber-100">
                    <CardHeader>
                        <CardTitle className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                            <Clock className="h-5 w-5 text-amber-600" /> Keep in touch
                        </CardTitle>
                        <CardDescription className="text-gray-600">
                            People you used to talk about but haven't in a while.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-2">
                        {keepInTouch.slice(0, 3).map((p) => {
                            const days = Math.floor(
                                (Date.now() - new Date(p.lastMentioned).getTime()) / (1000 * 60 * 60 * 24)
                            );
                            return (
                                <div
                                    key={p._id}
                                    className="flex items-center gap-3 p-3 rounded-lg border border-amber-100 bg-amber-50/40"
                                >
                                    <div className="h-9 w-9 rounded-full bg-gradient-to-br from-amber-200 to-amber-400 flex items-center justify-center text-amber-900 font-bold text-sm shrink-0">
                                        {p.name.charAt(0).toUpperCase()}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2">
                                            <span className="font-medium text-gray-900 text-sm truncate">{p.name}</span>
                                            <span className="text-[10px] text-gray-500">Last mentioned {days}d ago</span>
                                        </div>
                                        {p.aiSummary && (
                                            <p className="text-xs text-gray-600 truncate">{p.aiSummary}</p>
                                        )}
                                    </div>
                                    {p.linkedUser && (
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => router.push(`/social/algo-chat?user=${encodeURIComponent(p.linkedUser!.username)}`)}
                                            className="text-xs border-amber-300 text-amber-700 hover:bg-amber-100"
                                        >
                                            <MessageCircle className="h-3.5 w-3.5 mr-1" /> Message
                                        </Button>
                                    )}
                                </div>
                            );
                        })}
                    </CardContent>
                </Card>
            )}

            {/* People in your life — social graph entries with optional user link */}
            {graphPeople.length > 0 && (
                <Card className="bg-white shadow-sm">
                    <CardHeader>
                        <CardTitle className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                            <Network className="h-5 w-5 text-purple-600" /> People in your life
                        </CardTitle>
                        <CardDescription className="text-gray-600">
                            People you've talked about in chat. Some may already be on Synpse.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-2">
                        {graphPeople.map((p) => {
                            const linked = p.linkedUser;
                            const isConnecting = !!linked && connectingUsername === linked.username;
                            return (
                                <div
                                    key={p._id}
                                    className="flex items-center gap-3 p-3 rounded-lg border border-gray-200 bg-white hover:border-purple-200 transition-colors"
                                >
                                    <div className="h-10 w-10 rounded-full bg-gradient-to-br from-purple-200 to-purple-400 flex items-center justify-center text-purple-900 font-bold text-sm shrink-0">
                                        {p.name.charAt(0).toUpperCase()}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <span className="font-medium text-gray-900 text-sm truncate">{p.name}</span>
                                            {p.relationship && (
                                                <span className="text-[10px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded capitalize">
                                                    {p.relationship}
                                                </span>
                                            )}
                                            <span className="text-[10px] text-gray-400">
                                                {p.mentionCount} mention{p.mentionCount === 1 ? '' : 's'}
                                            </span>
                                            {!linked && (
                                                <span className="text-[10px] bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded">
                                                    Not on Synpse
                                                </span>
                                            )}
                                        </div>
                                        {p.aiSummary && (
                                            <p className="text-xs text-gray-500 truncate mt-0.5">{p.aiSummary}</p>
                                        )}
                                    </div>
                                    {linked && (
                                        <Button
                                            size="sm"
                                            onClick={() => handleConnect(linked.username)}
                                            disabled={isConnecting}
                                            className="bg-purple-600 text-white hover:bg-purple-700 text-xs shrink-0"
                                        >
                                            {isConnecting ? (
                                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                            ) : (
                                                <><UserPlus className="h-3.5 w-3.5 mr-1" /> Connect</>
                                            )}
                                        </Button>
                                    )}
                                </div>
                            );
                        })}
                    </CardContent>
                </Card>
            )}

            {/* People like you — semantic (embedding) similarity */}
            {similarUsers.length > 0 && (
                <Card className="bg-white shadow-sm border-amber-100">
                    <CardHeader>
                        <CardTitle className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                            <Sparkles className="h-5 w-5 text-amber-600" /> People like you
                        </CardTitle>
                        <CardDescription className="text-gray-600">
                            Profiles semantically similar to yours — based on your bio, interests, and what you're looking for.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-2">
                        {similarUsers.map(renderUserCard)}
                    </CardContent>
                </Card>
            )}

            {/* Discover People (matchable profiles) */}
            {discoveredUsers.length > 0 && (
                <Card className="bg-white shadow-sm">
                    <CardHeader>
                        <CardTitle className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                            <Users className="h-5 w-5 text-green-600" /> Suggested People
                        </CardTitle>
                        <CardDescription className="text-gray-600">
                            People available for matching, ranked by compatibility.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-2">
                        {discoveredUsers.map(renderUserCard)}
                    </CardContent>
                </Card>
            )}

            {/* Cross-context connections */}
            <Card className="bg-white shadow-sm border-amber-100">
                <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                            <CardTitle className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                                <Lightbulb className="h-5 w-5 text-amber-600" /> Cross-Context Insights
                            </CardTitle>
                            <CardDescription className="text-gray-600 mt-1">
                                Surprising connections AI found between different areas of your data.
                                {crossCtxCachedAt && (
                                    <span className="ml-2 text-[11px] text-gray-400">
                                        · Updated {formatRelativeTime(crossCtxCachedAt)}
                                    </span>
                                )}
                            </CardDescription>
                        </div>
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={handleRefreshCrossContext}
                            disabled={crossCtxRefreshing}
                            className="border-amber-300 text-amber-700 hover:bg-amber-50 shrink-0"
                        >
                            {crossCtxRefreshing ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                                <RefreshCw className="h-3.5 w-3.5" />
                            )}
                        </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    {crossCtxRefreshing && crossCtx.length === 0 ? (
                        <div className="space-y-2">
                            {[0, 1].map((i) => (
                                <div
                                    key={i}
                                    className="h-16 bg-gray-100 rounded-lg animate-pulse"
                                    style={{ width: `${95 - i * 5}%` }}
                                />
                            ))}
                        </div>
                    ) : crossCtx.length > 0 ? (
                        <CrossContextInsightsList items={crossCtx} />
                    ) : (
                        <div className="text-center py-6">
                            <p className="text-sm text-gray-500 mb-3">
                                No insights generated yet.
                            </p>
                            <Button
                                size="sm"
                                onClick={handleRefreshCrossContext}
                                disabled={crossCtxRefreshing}
                                className="bg-amber-600 text-white hover:bg-amber-700"
                            >
                                <Sparkles className="h-3.5 w-3.5 mr-1.5" /> Generate insights
                            </Button>
                        </div>
                    )}
                </CardContent>
            </Card>

            {/* Suggestions list */}
            {suggestions.length === 0 ? (
                <Card className="bg-white shadow-sm">
                    <CardContent className="py-16">
                        <div className="text-center">
                            <Sparkles className="h-12 w-12 text-gray-300 mx-auto mb-3" />
                            <p className="text-sm text-gray-500 mb-4">No suggestions yet. Generate some to get started!</p>
                            <Button onClick={handleGenerate} disabled={isGenerating} variant="outline" className="border-amber-300 text-amber-700 hover:bg-amber-50">
                                <RefreshCw className="h-4 w-4 mr-2" /> Generate Suggestions
                            </Button>
                        </div>
                    </CardContent>
                </Card>
            ) : (
                <div className="space-y-4">
                    {suggestions.map((sug) => (
                        <SuggestionCard key={sug.id} suggestion={sug} onUpdate={load} />
                    ))}
                </div>
            )}
        </div>
    );
}
