'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import { Loader2, MessageCircle, Users, Zap, Send, Check, AlertCircle, X, Sparkles, ChevronDown, Search } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/context/auth-context';
import {
    fetchConversations,
    fetchConversation,
    sendSocialMessage,
    pollNewMessages,
    markMessagesRead,
    fetchSocialContext,
    sendConnectionRequest,
    fetchIcebreakers,
    skipMatch,
    type SocialMessage,
    type Conversation,
    type SocialContextData,
} from '@/lib/social-api';
import { openSocialStream } from '@/lib/social-realtime';
import { SSEConnectionBanner, type SSEConnectionStatus } from '@/components/pwa/sse-connection-status';

type LocalMessage = SocialMessage & {
    clientTempId?: string;
    status?: 'sending' | 'sent' | 'failed';
};

const OPTIMISTIC_MATCH_WINDOW_MS = 10_000;
const MESSAGE_PAGE_SIZE = 50;

function makeTempId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `tmp_${crypto.randomUUID()}`;
    }
    return `tmp_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

// Chat messages support lightweight markdown (bold, italic, links, lists, code).
// react-markdown does NOT render raw HTML by default, so this is XSS-safe.
// Colors inherit from the bubble (currentColor) so the same config works on the
// filled amber (own) and gray (incoming) bubbles. Single newlines are converted
// to markdown hard breaks at render time so human-typed line breaks survive.
const markdownComponents: Components = {
    a: (props) => (
        <a {...props} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2" />
    ),
    p: (props) => <p {...props} className="m-0 whitespace-pre-wrap break-words" />,
    ul: (props) => <ul {...props} className="my-1 list-disc pl-4" />,
    ol: (props) => <ol {...props} className="my-1 list-decimal pl-4" />,
    li: (props) => <li {...props} className="my-0.5" />,
    strong: (props) => <strong {...props} className="font-semibold" />,
    code: (props) => (
        <code {...props} className="rounded bg-black/10 px-1 py-0.5 font-mono text-[0.85em]" />
    ),
    pre: (props) => (
        <pre
            {...props}
            className="my-1 overflow-x-auto rounded bg-black/10 p-2 text-[0.85em] [&>code]:bg-transparent [&>code]:p-0"
        />
    ),
};

function toChatMarkdown(text: string): string {
    // Preserve human-typed single newlines as hard breaks; leave blank-line
    // paragraph breaks intact.
    return text.replace(/(?<!\n)\n(?!\n)/g, '  \n');
}

export default function AlgoChatPage() {
    const router = useRouter();
    const { isAuthenticated, isLoading: isAuthLoading, user } = useAuth();

    useEffect(() => {
        if (!isAuthLoading && !isAuthenticated) {
            router.push('/login');
        }
    }, [isAuthLoading, isAuthenticated, router]);

    const searchParams = useSearchParams();
    const selectedUsername = searchParams.get('user');
    const currentUserId = user?.id || '';

    const [conversations, setConversations] = useState<Conversation[]>([]);
    const [socialCtx, setSocialCtx] = useState<SocialContextData | null>(null);
    const [messages, setMessages] = useState<LocalMessage[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isLoadingMessages, setIsLoadingMessages] = useState(false);
    const [message, setMessage] = useState('');
    const [pendingMatchRequests, setPendingMatchRequests] = useState<Set<string>>(new Set());
    const [connectingMatch, setConnectingMatch] = useState<string | null>(null);
    const [skippedMatches, setSkippedMatches] = useState<Set<string>>(new Set());
    const [isAtBottom, setIsAtBottom] = useState(true);
    const [unseenBelow, setUnseenBelow] = useState(0);
    const [connStatus, setConnStatus] = useState<SSEConnectionStatus>('connected');
    const [hasMoreMessages, setHasMoreMessages] = useState(false);
    const [loadingOlder, setLoadingOlder] = useState(false);
    const [convSearch, setConvSearch] = useState('');
    const loadingOlderRef = useRef(false);
    const messagesScrollRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const [icebreakers, setIcebreakers] = useState<string[]>([]);
    const [icebreakersLoading, setIcebreakersLoading] = useState(false);
    const icebreakersCacheRef = useRef<Map<string, string[]>>(new Map());
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const lastMessageTimeRef = useRef<string>('');
    const selectedUsernameRef = useRef<string | null>(null);

    useEffect(() => {
        selectedUsernameRef.current = selectedUsername;
    }, [selectedUsername]);

    // Load conversations list and social context
    const loadSidebar = useCallback(async () => {
        try {
            const [convs, ctx] = await Promise.all([
                fetchConversations().catch(() => []),
                fetchSocialContext(),
            ]);
            setConversations(Array.isArray(convs) ? convs : []);
            setSocialCtx(ctx);
        } catch {
            // Silent fail for sidebar
        }
    }, []);

    // Load conversation messages
    const loadMessages = useCallback(async (otherUserId: string) => {
        setIsLoadingMessages(true);
        setHasMoreMessages(false);
        try {
            const msgs = await fetchConversation(otherUserId, MESSAGE_PAGE_SIZE);
            const list = Array.isArray(msgs) ? msgs : [];
            const sorted = [...list].sort(
                (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
            );
            setMessages(sorted);
            // A full page back implies there may be older history to page through.
            setHasMoreMessages(list.length >= MESSAGE_PAGE_SIZE);
            if (sorted.length > 0) {
                lastMessageTimeRef.current = sorted[sorted.length - 1].createdAt;
            }
            // Mark as read
            await markMessagesRead(otherUserId).catch(() => {});
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to load messages.';
            toast.error(msg);
        } finally {
            setIsLoadingMessages(false);
        }
    }, []);

    // Load an older page of history and prepend it, preserving the visual scroll
    // position so the viewport doesn't jump when earlier messages are inserted.
    const loadOlderMessages = useCallback(async (otherUserId: string) => {
        if (loadingOlderRef.current) return;
        const oldest = messages[0];
        if (!oldest) return;
        loadingOlderRef.current = true;
        setLoadingOlder(true);
        const el = messagesScrollRef.current;
        const prevScrollHeight = el?.scrollHeight ?? 0;
        const prevScrollTop = el?.scrollTop ?? 0;
        try {
            const older = await fetchConversation(otherUserId, MESSAGE_PAGE_SIZE, oldest.createdAt);
            const list = Array.isArray(older) ? older : [];
            if (list.length < MESSAGE_PAGE_SIZE) setHasMoreMessages(false);
            if (list.length === 0) return;
            setMessages((prev) => {
                const existingIds = new Set(prev.map((m) => m._id));
                const merged = [...list.filter((m) => !existingIds.has(m._id)), ...prev];
                merged.sort(
                    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
                );
                return merged;
            });
            // Restore scroll position after the prepend paints.
            requestAnimationFrame(() => {
                const node = messagesScrollRef.current;
                if (!node) return;
                node.scrollTop = node.scrollHeight - prevScrollHeight + prevScrollTop;
            });
        } catch {
            // Silent — paging is a progressive enhancement
        } finally {
            loadingOlderRef.current = false;
            setLoadingOlder(false);
        }
    }, [messages]);

    // Initial load
    useEffect(() => {
        setIsLoading(true);
        loadSidebar().finally(() => setIsLoading(false));
    }, [loadSidebar]);

    // Load messages when user is selected
    useEffect(() => {
        if (selectedUsername) {
            loadMessages(selectedUsername);
        } else {
            setMessages([]);
            setIcebreakers([]);
        }
    }, [selectedUsername, loadMessages]);

    // Load icebreakers when an empty conversation opens
    useEffect(() => {
        if (!selectedUsername || isLoadingMessages) return;
        if (messages.length > 0) {
            setIcebreakers([]);
            return;
        }
        const cached = icebreakersCacheRef.current.get(selectedUsername);
        if (cached) {
            setIcebreakers(cached);
            return;
        }
        setIcebreakersLoading(true);
        fetchIcebreakers(selectedUsername)
            .then((lines) => {
                if (selectedUsernameRef.current !== selectedUsername) return;
                icebreakersCacheRef.current.set(selectedUsername, lines);
                setIcebreakers(lines);
            })
            .catch(() => {
                if (selectedUsernameRef.current !== selectedUsername) return;
                setIcebreakers([]);
            })
            .finally(() => {
                if (selectedUsernameRef.current === selectedUsername) {
                    setIcebreakersLoading(false);
                }
            });
    }, [selectedUsername, isLoadingMessages, messages.length]);

    // Merge a batch of fresh messages into local state with optimistic reconciliation.
    // Used by both SSE handler and the polling safety-net.
    const mergeIncoming = useCallback(
        async (incoming: SocialMessage[], otherUsername: string) => {
            if (!Array.isArray(incoming) || incoming.length === 0) return;
            let added = false;
            setMessages((prev) => {
                const next = [...prev];
                for (const polled of incoming) {
                    const existingIdx = next.findIndex((m) => m._id === polled._id);
                    if (existingIdx !== -1) continue;
                    const polledTime = new Date(polled.createdAt).getTime();
                    const optimisticIdx = next.findIndex(
                        (m) =>
                            m.status === 'sending' &&
                            m.senderId === polled.senderId &&
                            m.content === polled.content &&
                            Math.abs(new Date(m.createdAt).getTime() - polledTime) <
                                OPTIMISTIC_MATCH_WINDOW_MS
                    );
                    if (optimisticIdx !== -1) {
                        const tempId = next[optimisticIdx].clientTempId;
                        next[optimisticIdx] = { ...polled, clientTempId: tempId, status: 'sent' };
                        continue;
                    }
                    next.push(polled);
                    added = true;
                }
                next.sort(
                    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
                );
                lastMessageTimeRef.current = next[next.length - 1].createdAt;
                return next;
            });
            if (added) {
                await markMessagesRead(otherUsername).catch(() => {});
                loadSidebar();
            }
        },
        [loadSidebar]
    );

    // Real-time delivery via SSE. Receives all messages for this user; we filter
    // to the currently-selected conversation and trigger a targeted refetch.
    useEffect(() => {
        if (isAuthLoading || !isAuthenticated) return;

        const disconnect = openSocialStream({
            onOpen: () => setConnStatus('connected'),
            // The stream auto-reconnects with backoff; surface that as a transient
            // banner rather than a hard failure, since the 15s poll keeps data fresh.
            onError: () => setConnStatus((prev) => (prev === 'connected' ? 'reconnecting' : prev)),
            onMessage: (incoming) => {
                // Always refresh sidebar so unread counts and last-message preview update
                loadSidebar();

                const sel = selectedUsernameRef.current;
                if (!sel) return;
                // We don't know `sel`'s userId reliably here; refetch new-since-last
                // from the server to pick up just this conversation's deltas.
                if (!lastMessageTimeRef.current) return;
                void pollNewMessages(sel, lastMessageTimeRef.current)
                    .then((msgs) => mergeIncoming(msgs, sel))
                    .catch(() => {});
            },
            onSent: (incoming) => {
                // Sent-by-me events arrive from other tabs; mirror them here.
                const sel = selectedUsernameRef.current;
                if (sel && lastMessageTimeRef.current) {
                    void pollNewMessages(sel, lastMessageTimeRef.current)
                        .then((msgs) => mergeIncoming(msgs, sel))
                        .catch(() => {});
                }
                loadSidebar();
            },
        });

        return () => {
            disconnect();
        };
    }, [isAuthLoading, isAuthenticated, loadSidebar, mergeIncoming]);

    // Slow polling safety-net (kicks in if SSE drops or is blocked by a proxy).
    useEffect(() => {
        if (!selectedUsername) return;
        pollingRef.current = setInterval(async () => {
            if (!lastMessageTimeRef.current) return;
            try {
                const newMsgs = await pollNewMessages(selectedUsername, lastMessageTimeRef.current);
                await mergeIncoming(newMsgs, selectedUsername);
            } catch {
                // Silent polling errors
            }
        }, 15000);

        return () => {
            if (pollingRef.current) {
                clearInterval(pollingRef.current);
                pollingRef.current = null;
            }
        };
    }, [selectedUsername, mergeIncoming]);

    // Container-scoped scroll: scrollIntoView cascades to ancestor scrollables
    // and jumps the whole page, so we drive the container's scrollTop directly.
    const scrollMessagesToBottom = useCallback((smooth: boolean) => {
        const el = messagesScrollRef.current;
        if (!el) return;
        el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    }, []);

    // Track whether the user is near the bottom; suppress auto-scroll if not.
    // Also page in older history when the user scrolls near the top.
    const handleMessagesScroll = useCallback(() => {
        const el = messagesScrollRef.current;
        if (!el) return;
        const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
        const nearBottom = distance < 80;
        setIsAtBottom(nearBottom);
        if (nearBottom) setUnseenBelow(0);

        if (el.scrollTop < 80 && hasMoreMessages && !loadingOlderRef.current) {
            const sel = selectedUsernameRef.current;
            if (sel) void loadOlderMessages(sel);
        }
    }, [hasMoreMessages, loadOlderMessages]);

    // Track the last message identity so we react only to appended messages
    // (new arrivals at the bottom) and ignore prepended history pages.
    const prevMessagesLenRef = useRef(0);
    const prevLastIdRef = useRef<string | null>(null);
    useEffect(() => {
        const prevLen = prevMessagesLenRef.current;
        const prevLastId = prevLastIdRef.current;
        const currLen = messages.length;
        const currLastId =
            currLen > 0 ? messages[currLen - 1].clientTempId ?? messages[currLen - 1]._id : null;
        prevMessagesLenRef.current = currLen;
        prevLastIdRef.current = currLastId;

        if (currLen === 0) {
            setUnseenBelow(0);
            return;
        }

        // First batch of messages after opening a conversation: snap instantly to bottom
        if (prevLen === 0) {
            // Wait for DOM paint so scrollHeight is accurate
            requestAnimationFrame(() => scrollMessagesToBottom(false));
            setIsAtBottom(true);
            setUnseenBelow(0);
            return;
        }

        // A new message was appended at the bottom (last id changed). Prepended
        // history leaves the last id unchanged and is ignored here.
        if (currLastId !== prevLastId) {
            const newCount = Math.max(1, currLen - prevLen);
            const newest = messages[currLen - 1];
            const isOwn = newest.senderId === currentUserId;
            // Always follow own messages to bottom; for incoming, only auto-scroll
            // if user was already near the bottom (don't interrupt reading history)
            if (isOwn || isAtBottom) {
                requestAnimationFrame(() => scrollMessagesToBottom(true));
            } else {
                setUnseenBelow((n) => n + newCount);
            }
        }
    }, [messages, currentUserId, isAtBottom, scrollMessagesToBottom]);

    // Autofocus the input when opening a conversation
    useEffect(() => {
        if (!selectedUsername || isLoadingMessages) return;
        const t = setTimeout(() => inputRef.current?.focus(), 100);
        return () => clearTimeout(t);
    }, [selectedUsername, isLoadingMessages]);

    // Reset textarea height when cleared (e.g. after send) — onInput doesn't
    // fire for programmatic value changes.
    useEffect(() => {
        const el = inputRef.current;
        if (el && !message) el.style.height = 'auto';
    }, [message]);

    const sendWithOptimistic = useCallback(
        async (targetUsername: string, text: string, existingTempId?: string) => {
            const tempId = existingTempId ?? makeTempId();
            const now = new Date().toISOString();

            if (!existingTempId) {
                const optimistic: LocalMessage = {
                    _id: tempId,
                    clientTempId: tempId,
                    conversationId: '',
                    senderId: currentUserId,
                    recipientId: '',
                    content: text,
                    createdAt: now,
                    status: 'sending',
                };
                setMessages((prev) => [...prev, optimistic]);
            } else {
                setMessages((prev) =>
                    prev.map((m) =>
                        m.clientTempId === tempId
                            ? { ...m, status: 'sending', createdAt: now }
                            : m
                    )
                );
            }

            try {
                const sent = await sendSocialMessage(targetUsername, text);
                if (selectedUsernameRef.current !== targetUsername) return;
                setMessages((prev) => {
                    const next = prev.map((m) =>
                        m.clientTempId === tempId
                            ? { ...sent, clientTempId: tempId, status: 'sent' as const }
                            : m
                    );
                    const sentTime = new Date(sent.createdAt).getTime();
                    if (
                        !lastMessageTimeRef.current ||
                        sentTime > new Date(lastMessageTimeRef.current).getTime()
                    ) {
                        lastMessageTimeRef.current = sent.createdAt;
                    }
                    return next;
                });
                loadSidebar();
            } catch (err: unknown) {
                if (selectedUsernameRef.current !== targetUsername) return;
                setMessages((prev) =>
                    prev.map((m) =>
                        m.clientTempId === tempId ? { ...m, status: 'failed' as const } : m
                    )
                );
                const msg = err instanceof Error ? err.message : 'Failed to send message.';
                toast.error(msg);
            }
        },
        [currentUserId, loadSidebar]
    );

    const handleSendMessage = () => {
        if (!selectedUsername) return;
        const text = message.trim();
        if (!text) return;
        setMessage('');
        void sendWithOptimistic(selectedUsername, text);
    };

    const handleRetry = (failed: LocalMessage) => {
        if (!selectedUsername || !failed.clientTempId) return;
        void sendWithOptimistic(selectedUsername, failed.content, failed.clientTempId);
    };

    const handleConnectMatch = useCallback(
        async (matchUsername: string) => {
            setConnectingMatch(matchUsername);
            try {
                await sendConnectionRequest(matchUsername);
                setPendingMatchRequests((prev) => {
                    const next = new Set(prev);
                    next.add(matchUsername);
                    return next;
                });
                toast.success('Connection request sent.');
            } catch (err: unknown) {
                const msg = err instanceof Error ? err.message : 'Failed to send request.';
                toast.error(msg);
            } finally {
                setConnectingMatch(null);
            }
        },
        []
    );

    const handleOpenMatch = useCallback(
        (matchUsername: string) => {
            router.push(`/social/algo-chat?user=${encodeURIComponent(matchUsername)}`);
        },
        [router]
    );

    const handleSkipMatch = useCallback(async (matchUsername: string) => {
        // Optimistic — hide locally immediately
        setSkippedMatches((prev) => {
            const next = new Set(prev);
            next.add(matchUsername);
            return next;
        });
        try {
            await skipMatch(matchUsername);
        } catch (err: unknown) {
            // Revert on failure
            setSkippedMatches((prev) => {
                const next = new Set(prev);
                next.delete(matchUsername);
                return next;
            });
            const msg = err instanceof Error ? err.message : 'Failed to skip match.';
            toast.error(msg);
        }
    }, []);

    // Find display name for selected user
    const selectedConv = conversations.find((c) => c.otherUsername === selectedUsername);
    const selectedName = selectedConv?.otherUserName || selectedUsername || '';

    const filteredConversations = useMemo(() => {
        const q = convSearch.trim().toLowerCase();
        if (!q) return conversations;
        return conversations.filter(
            (c) =>
                c.otherUserName.toLowerCase().includes(q) ||
                c.otherUsername.toLowerCase().includes(q)
        );
    }, [conversations, convSearch]);

    // Index of the most recent OWN message the recipient has read.
    // Used to render a single "Seen" caption instead of cluttering every bubble.
    const lastSeenOwnIndex = useMemo(() => {
        for (let i = messages.length - 1; i >= 0; i--) {
            const m = messages[i];
            if (m.senderId === currentUserId && m.readAt) return i;
        }
        return -1;
    }, [messages, currentUserId]);

    if (isLoading) {
        return (
            <div className="flex items-center justify-center py-20 text-gray-500">
                <Loader2 className="h-6 w-6 animate-spin mr-2" /> Loading…
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-2xl font-bold tracking-tight text-gray-900">Messages</h2>
                <p className="text-sm text-gray-500 mt-1">
                    Chat with your connections.
                </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                {/* Sidebar — sticky on lg+ so it stays visible while the chat scrolls */}
                <div className="space-y-4 lg:col-span-1 lg:sticky lg:top-4 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:pr-1">
                    {/* Social context summary */}
                    {socialCtx && (
                        <Card className="bg-gradient-to-br from-amber-50 to-orange-50 border-amber-200 shadow-sm">
                            <CardHeader className="pb-3">
                                <CardTitle className="text-sm font-semibold text-amber-900 flex items-center gap-2">
                                    <Zap className="h-4 w-4 text-amber-600" /> Social Insights
                                </CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-2 text-xs">
                                <div className="flex justify-between text-amber-800">
                                    <span>Connections</span>
                                    <strong>{socialCtx.connectionCount}</strong>
                                </div>
                                <div className="flex justify-between text-amber-800">
                                    <span>Recent Interactions</span>
                                    <strong>{socialCtx.recentInteractions}</strong>
                                </div>
                                {socialCtx.pendingConnectionRequests !== undefined && socialCtx.pendingConnectionRequests > 0 && (
                                    <div className="flex justify-between text-amber-800">
                                        <span>Pending Requests</span>
                                        <strong>{socialCtx.pendingConnectionRequests}</strong>
                                    </div>
                                )}
                                {socialCtx.topConnections && socialCtx.topConnections.length > 0 && (
                                    <div className="pt-2 border-t border-amber-200">
                                        <p className="font-semibold text-amber-900 mb-1">Top Connections</p>
                                        {socialCtx.topConnections.map((tc, i) => (
                                            <div key={i} className="flex justify-between text-amber-700">
                                                <span>{tc.name}</span>
                                                <span className="font-mono">{Math.round(tc.connectionStrength * 100)}%</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    )}

                    {/* Suggested Conversations — algo-driven match starters */}
                    {socialCtx?.matches && socialCtx.matches.filter((m) => !m.username || !skippedMatches.has(m.username)).length > 0 && (
                        <Card className="bg-white shadow-sm border-amber-100">
                            <CardHeader className="pb-3">
                                <CardTitle className="text-sm font-semibold text-gray-800 flex items-center gap-2">
                                    <Zap className="h-4 w-4 text-amber-600" /> Suggested Conversations
                                </CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-2">
                                {socialCtx.matches
                                    .filter((m) => !m.username || !skippedMatches.has(m.username))
                                    .slice(0, 3)
                                    .map((m, i) => {
                                    const hasConvo =
                                        !!m.username &&
                                        conversations.some((c) => c.otherUsername === m.username);
                                    const isPending =
                                        !!m.username && pendingMatchRequests.has(m.username);
                                    const isBusy = connectingMatch === m.username;
                                    const shared = m.sharedInterests && m.sharedInterests.length > 0
                                        ? m.sharedInterests
                                        : (m.interests || []).slice(0, 3);
                                    return (
                                        <div
                                            key={m.username ?? `${m.name}-${i}`}
                                            className="flex items-start gap-2 p-2 rounded-lg border border-amber-100 hover:border-amber-200 hover:bg-amber-50/50 transition-colors"
                                        >
                                            <div className="h-8 w-8 rounded-full bg-gradient-to-br from-amber-200 to-amber-400 flex items-center justify-center text-amber-900 font-bold text-xs shrink-0">
                                                {m.name.charAt(0).toUpperCase()}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="flex items-center gap-1.5 min-w-0">
                                                        <span className="text-sm font-medium text-gray-900 truncate">{m.name}</span>
                                                        {m.mutual && (
                                                            <span className="text-[9px] bg-green-100 text-green-700 px-1 py-0.5 rounded font-semibold uppercase tracking-wide">
                                                                Mutual
                                                            </span>
                                                        )}
                                                        {!!m.fofCount && m.fofCount > 0 && (
                                                            <span className="text-[9px] bg-purple-100 text-purple-700 px-1 py-0.5 rounded font-semibold">
                                                                {m.fofCount} mutual{m.fofCount === 1 ? '' : 's'}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="flex items-center gap-1 shrink-0">
                                                        <span className="text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded font-mono">
                                                            {Math.round(m.matchScore * 100)}%
                                                        </span>
                                                        {m.username && (
                                                            <button
                                                                onClick={() => handleSkipMatch(m.username!)}
                                                                className="p-0.5 rounded text-gray-400 hover:text-gray-600 hover:bg-gray-100"
                                                                title="Not interested"
                                                            >
                                                                <X className="h-3 w-3" />
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                                {m.reason && (
                                                    <p className="text-[11px] text-gray-600 italic mt-1 flex items-start gap-1">
                                                        <Sparkles className="h-2.5 w-2.5 text-amber-500 mt-0.5 shrink-0" />
                                                        <span className="line-clamp-2">{m.reason}</span>
                                                    </p>
                                                )}
                                                {shared.length > 0 && (
                                                    <div className="flex flex-wrap gap-1 mt-1">
                                                        {shared.slice(0, 3).map((tag) => (
                                                            <span key={tag} className="text-[10px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded">
                                                                {tag}
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}
                                                <div className="mt-2">
                                                    {!m.username ? (
                                                        <span className="text-[10px] text-gray-400">Profile pending</span>
                                                    ) : hasConvo ? (
                                                        <Button
                                                            size="sm"
                                                            variant="outline"
                                                            onClick={() => handleOpenMatch(m.username!)}
                                                            className="h-7 px-2 text-xs border-amber-300 text-amber-700 hover:bg-amber-50"
                                                        >
                                                            <MessageCircle className="h-3 w-3 mr-1" /> Open chat
                                                        </Button>
                                                    ) : isPending ? (
                                                        <span className="text-[10px] text-gray-500 italic">Request sent</span>
                                                    ) : (
                                                        <Button
                                                            size="sm"
                                                            onClick={() => handleConnectMatch(m.username!)}
                                                            disabled={isBusy}
                                                            className="h-7 px-2 text-xs bg-amber-600 text-white hover:bg-amber-700"
                                                        >
                                                            {isBusy ? (
                                                                <Loader2 className="h-3 w-3 animate-spin" />
                                                            ) : (
                                                                <>Say hi</>
                                                            )}
                                                        </Button>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </CardContent>
                        </Card>
                    )}

                    {/* Conversations list */}
                    <Card className="bg-white shadow-sm">
                        <CardHeader className="pb-3">
                            <CardTitle className="text-sm font-semibold text-gray-800 flex items-center gap-2">
                                <Users className="h-4 w-4 text-green-600" /> Conversations
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            {conversations.length === 0 ? (
                                <div className="py-4 text-center space-y-2">
                                    <p className="text-xs text-gray-500">No conversations yet.</p>
                                    <button
                                        onClick={() => router.push('/social/connections')}
                                        className="text-xs font-medium text-amber-700 hover:text-amber-800 underline-offset-2 hover:underline"
                                    >
                                        Send your first connection request →
                                    </button>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    {conversations.length > 5 && (
                                        <div className="relative">
                                            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
                                            <Input
                                                value={convSearch}
                                                onChange={(e) => setConvSearch(e.target.value)}
                                                placeholder="Search conversations…"
                                                className="h-8 bg-white border-gray-200 pl-8 text-xs focus:border-amber-500 focus:ring-amber-500"
                                            />
                                        </div>
                                    )}
                                    {filteredConversations.length === 0 ? (
                                        <p className="py-3 text-center text-xs text-gray-400">
                                            No conversations match “{convSearch.trim()}”.
                                        </p>
                                    ) : (
                                    <div className="space-y-1">
                                    {filteredConversations.map((conv) => {
                                        const isSelected = conv.otherUsername === selectedUsername;
                                        return (
                                            <button
                                                key={conv.otherUsername}
                                                onClick={() => router.push(`/social/algo-chat?user=${conv.otherUsername}`)}
                                                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors duration-150 ${isSelected
                                                    ? 'bg-amber-100 border border-amber-300'
                                                    : 'hover:bg-gray-100 border border-transparent'
                                                }`}
                                            >
                                                <div className="h-8 w-8 rounded-full bg-gradient-to-br from-amber-200 to-amber-400 flex items-center justify-center text-amber-900 font-bold text-xs shrink-0">
                                                    {conv.otherUserName.charAt(0).toUpperCase()}
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <div className="flex items-center justify-between">
                                                        <span className="text-sm font-medium text-gray-900 truncate">{conv.otherUserName}</span>
                                                        {conv.unreadCount > 0 && (
                                                            <span className="bg-amber-600 text-white text-[10px] font-bold rounded-full h-5 min-w-[20px] flex items-center justify-center px-1">
                                                                {conv.unreadCount}
                                                            </span>
                                                        )}
                                                    </div>
                                                    {conv.lastMessage && (
                                                        <p className="text-xs text-gray-500 truncate mt-0.5">
                                                            {conv.lastMessage.senderId === currentUserId ? 'You: ' : ''}
                                                            {conv.lastMessage.content}
                                                        </p>
                                                    )}
                                                </div>
                                            </button>
                                        );
                                    })}
                                    </div>
                                    )}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </div>

                {/* Chat Area */}
                <div className="lg:col-span-2">
                    <Card
                        className="bg-white shadow-sm flex flex-col overflow-hidden relative min-h-[480px] h-[65vh] sm:h-[70vh] lg:h-[calc(100vh-9rem)]"
                    >
                        {!selectedUsername ? (
                            <CardContent className="flex-1 flex items-center justify-center py-20">
                                <div className="text-center">
                                    <MessageCircle className="h-12 w-12 text-gray-300 mx-auto mb-3" />
                                    <p className="text-sm text-gray-500">Select a conversation to start chatting</p>
                                </div>
                            </CardContent>
                        ) : (
                            <>
                                <SSEConnectionBanner status={connStatus} />
                                {/* Chat header */}
                                <CardHeader className="pb-3 border-b border-gray-100">
                                    <CardTitle className="text-sm font-semibold text-gray-800 flex items-center gap-2">
                                        <div className="h-7 w-7 rounded-full bg-gradient-to-br from-amber-200 to-amber-400 flex items-center justify-center text-amber-900 font-bold text-xs">
                                            {selectedName.charAt(0).toUpperCase()}
                                        </div>
                                        {selectedName}
                                    </CardTitle>
                                </CardHeader>

                                {/* Messages */}
                                <CardContent
                                    ref={messagesScrollRef}
                                    onScroll={handleMessagesScroll}
                                    className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3"
                                >
                                    {loadingOlder && (
                                        <div className="flex items-center justify-center py-2 text-gray-400">
                                            <Loader2 className="h-4 w-4 animate-spin mr-2" />
                                            <span className="text-xs">Loading earlier messages…</span>
                                        </div>
                                    )}
                                    {isLoadingMessages ? (
                                        <div className="flex items-center justify-center py-10 text-gray-400">
                                            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading messages…
                                        </div>
                                    ) : messages.length === 0 ? (
                                        <div className="py-10 px-4 flex flex-col items-center gap-4 text-gray-500">
                                            <p className="text-sm text-gray-400">No messages yet. Say hello!</p>
                                            {icebreakersLoading ? (
                                                <div className="w-full max-w-md space-y-2">
                                                    <div className="flex items-center gap-2 text-xs text-gray-400 justify-center">
                                                        <Loader2 className="h-3 w-3 animate-spin" />
                                                        Coming up with openers…
                                                    </div>
                                                    <div className="space-y-1.5">
                                                        {[0, 1, 2].map((i) => (
                                                            <div
                                                                key={i}
                                                                className="h-9 bg-amber-50 border border-amber-100 rounded-lg animate-pulse"
                                                                style={{ width: `${85 - i * 8}%` }}
                                                            />
                                                        ))}
                                                    </div>
                                                </div>
                                            ) : icebreakers.length > 0 ? (
                                                <div className="w-full max-w-md space-y-2">
                                                    <p className="text-[10px] uppercase tracking-wider text-amber-700 font-semibold text-center">
                                                        Suggested openers
                                                    </p>
                                                    <div className="space-y-1.5">
                                                        {icebreakers.map((ib, i) => (
                                                            <button
                                                                key={i}
                                                                onClick={() => {
                                                                    if (!selectedUsername) return;
                                                                    void sendWithOptimistic(selectedUsername, ib);
                                                                }}
                                                                className="w-full text-left text-sm bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 rounded-lg px-3 py-2 transition-colors"
                                                            >
                                                                {ib}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            ) : null}
                                        </div>
                                    ) : (
                                        messages.map((msg, idx) => {
                                            const isOwn = msg.senderId === currentUserId;
                                            const msgDate = new Date(msg.createdAt);
                                            const prevDate = idx > 0 ? new Date(messages[idx - 1].createdAt) : null;
                                            const showDateSep = !prevDate || msgDate.toDateString() !== prevDate.toDateString();

                                            const dateLabel = (() => {
                                                const today = new Date();
                                                const yesterday = new Date(today);
                                                yesterday.setDate(yesterday.getDate() - 1);
                                                if (msgDate.toDateString() === today.toDateString()) return 'Today';
                                                if (msgDate.toDateString() === yesterday.toDateString()) return 'Yesterday';
                                                return msgDate.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
                                            })();

                                            const isFailed = isOwn && msg.status === 'failed';
                                            const isSending = isOwn && msg.status === 'sending';
                                            const showSeen = idx === lastSeenOwnIndex && !!msg.readAt;
                                            const seenTime = msg.readAt
                                                ? new Date(msg.readAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                                : '';
                                            return (
                                                <React.Fragment key={msg.clientTempId ?? msg._id}>
                                                    {showDateSep && (
                                                        <div className="flex items-center gap-3 py-2">
                                                            <div className="flex-1 h-px bg-gray-200" />
                                                            <span className="text-[10px] text-gray-400 font-medium uppercase tracking-wider">{dateLabel}</span>
                                                            <div className="flex-1 h-px bg-gray-200" />
                                                        </div>
                                                    )}
                                                    <div className={`flex ${isOwn ? 'justify-end' : 'justify-start'}`}>
                                                        <div
                                                            onClick={isFailed ? () => handleRetry(msg) : undefined}
                                                            title={isFailed ? 'Tap to retry' : undefined}
                                                            className={`max-w-[75%] rounded-2xl px-4 py-2 text-sm transition-opacity break-words ${isOwn
                                                                ? 'bg-amber-600 text-white rounded-br-sm'
                                                                : 'bg-gray-100 text-gray-900 rounded-bl-sm'
                                                            } ${isSending ? 'opacity-70' : ''} ${isFailed ? 'opacity-80 cursor-pointer ring-1 ring-red-300' : ''}`}
                                                        >
                                                            <div className="break-words [&_a]:font-medium [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
                                                                <ReactMarkdown components={markdownComponents}>
                                                                    {toChatMarkdown(msg.content)}
                                                                </ReactMarkdown>
                                                            </div>
                                                            <p className={`text-[10px] mt-1 flex items-center gap-1 ${isOwn ? 'text-amber-100/90' : 'text-gray-400'} ${isOwn ? 'justify-end' : ''}`}>
                                                                <span>{msgDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                                                {isSending && <Loader2 className="h-3 w-3 animate-spin" />}
                                                                {isOwn && msg.status === 'sent' && <Check className="h-3 w-3" />}
                                                                {isFailed && (
                                                                    <span className="flex items-center gap-1 text-red-100">
                                                                        <AlertCircle className="h-3 w-3" />
                                                                        <span className="text-[10px]">Tap to retry</span>
                                                                    </span>
                                                                )}
                                                            </p>
                                                        </div>
                                                    </div>
                                                    {showSeen && (
                                                        <div className="flex justify-end pr-1">
                                                            <span className="text-[10px] text-gray-400">Seen at {seenTime}</span>
                                                        </div>
                                                    )}
                                                </React.Fragment>
                                            );
                                        })
                                    )}
                                    <div ref={messagesEndRef} />
                                </CardContent>

                                {/* Jump-to-latest pill — only when scrolled up */}
                                {!isAtBottom && (
                                    <div className="absolute left-1/2 -translate-x-1/2 bottom-24 z-10">
                                        <button
                                            onClick={() => {
                                                scrollMessagesToBottom(true);
                                                setUnseenBelow(0);
                                            }}
                                            className="flex items-center gap-1.5 bg-amber-600 text-white rounded-full px-3 py-1.5 text-xs font-medium shadow-lg hover:bg-amber-700 transition-colors"
                                        >
                                            {unseenBelow > 0 && (
                                                <span className="bg-white text-amber-700 rounded-full h-4 min-w-[16px] px-1 flex items-center justify-center text-[10px] font-bold">
                                                    {unseenBelow > 99 ? '99+' : unseenBelow}
                                                </span>
                                            )}
                                            <span>{unseenBelow > 0 ? 'New messages' : 'Jump to latest'}</span>
                                            <ChevronDown className="h-3.5 w-3.5" />
                                        </button>
                                    </div>
                                )}

                                {/* Input */}
                                <div className="p-3 border-t border-gray-100 shrink-0">
                                    <div className="flex items-end gap-2">
                                        <textarea
                                            ref={inputRef}
                                            value={message}
                                            onChange={(e) => setMessage(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' && !e.shiftKey) {
                                                    e.preventDefault();
                                                    handleSendMessage();
                                                }
                                            }}
                                            placeholder="Type a message…  (Enter to send, Shift+Enter for new line)"
                                            rows={1}
                                            className="flex-1 resize-none rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500 max-h-40 overflow-y-auto"
                                            style={{
                                                // Auto-grow: ~1.5rem line height; cap via max-h-40 above
                                                minHeight: '38px',
                                                height: 'auto',
                                            }}
                                            onInput={(e) => {
                                                const el = e.currentTarget;
                                                el.style.height = 'auto';
                                                el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
                                            }}
                                        />
                                        <Button
                                            onClick={handleSendMessage}
                                            disabled={!message.trim()}
                                            className="bg-amber-600 text-white hover:bg-amber-700 shrink-0 h-[38px]"
                                        >
                                            <Send className="h-4 w-4" />
                                        </Button>
                                    </div>
                                </div>
                            </>
                        )}
                    </Card>
                </div>
            </div>
        </div>
    );
}
