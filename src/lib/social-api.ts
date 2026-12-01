import { apiClient } from "./api-client";
import { cacheGet, cacheSet } from "./offline-cache";

// ─── Types ──────────────────────────────────────────────────────────────────

export interface SocialProfile {
    userId: string;
    name: string;
    bio?: string;
    interests?: string[];
    personalityTraits?: string[];
    preferences?: Record<string, unknown>;
    matching?: MatchingSettings;
    connections?: string[];
    metadata?: Record<string, unknown>;
}

export interface MatchingSettings {
    enabled?: boolean;
    lookingFor?: string[];
    matchCriteria?: Record<string, unknown>;
    availableForMatching?: boolean;
}

export interface SocialConnection {
    _id?: string;
    userA: string;
    userB: string;
    status: "pending" | "connected" | "rejected" | "blocked";
    initiatedBy: string;
    message?: string;
    connectionStrength?: number;
    interactionCount?: number;
    lastInteraction?: string;
    sharedInterests?: string[];
    interactions?: Array<{
        type: string;
        timestamp: string;
        metadata?: Record<string, unknown>;
    }>;
    otherUser?: { username: string; name: string; bio?: string };
    metadata?: Record<string, unknown>;
    connectedAt?: string;
    createdAt?: string;
}

export interface UserSearchResult {
    username: string;
    name: string;
    bio?: string;
    interests?: string[];
    personalityTraits?: string[];
    connectionStatus?: string | null;
    matchScore?: number;
    sharedInterests?: string[];
    alreadyConnected?: boolean;
}

export interface SocialMessage {
    _id: string;
    conversationId: string;
    senderId: string;
    recipientId: string;
    content: string;
    readAt?: string | null;
    createdAt: string;
    metadata?: Record<string, unknown>;
}

export interface Conversation {
    otherUsername: string;
    otherUserName: string;
    lastMessage: SocialMessage;
    unreadCount: number;
}

export interface SerendipitySuggestion {
    id: string;
    userId: string;
    content: string;
    type: string;
    relevanceScore: number;
    reasoning: string;
    createdAt: string;
    expiresAt: string;
    seen: boolean;
    actedOn: boolean;
    metadata: Record<string, unknown>;
}

export interface SocialContextData {
    recentInteractions: number;
    connectionCount: number;
    pendingConnectionRequests?: number;
    topConnections?: Array<{
        name: string;
        connectionStrength: number;
        lastInteractionDays: number;
    }>;
    matches?: Array<{
        username?: string;
        name: string;
        matchScore: number;
        interests: string[];
        sharedInterests?: string[];
        reason?: string;
        mutual?: boolean;
        fofCount?: number;
    }>;
}

export interface SuggestionFeedback {
    rating: number;
    comment?: string;
    actedOn: boolean;
}

// ─── Social Profile API ─────────────────────────────────────────────────────

export async function fetchSocialProfile(): Promise<SocialProfile | null> {
    try {
        return await apiClient("/social/profile");
    } catch {
        return null;
    }
}

export async function updateSocialProfile(
    data: Partial<SocialProfile>
): Promise<SocialProfile> {
    return apiClient("/social/profile", { method: "PUT", body: data });
}

export async function updateMatchingSettings(
    settings: MatchingSettings & { enabled: boolean }
): Promise<{ matching: MatchingSettings; success: boolean }> {
    return apiClient("/social/matching", { method: "PUT", body: settings });
}

// ─── Connections API ────────────────────────────────────────────────────────

export async function fetchConnections(
    status?: string
): Promise<SocialConnection[]> {
    const qs = status ? `?status=${status}` : "";
    return apiClient(`/social/connections${qs}`);
}

export async function fetchPendingRequests(): Promise<SocialConnection[]> {
    return apiClient("/social/pending-requests");
}

export async function sendConnectionRequest(
    targetUsername: string,
    message?: string
): Promise<SocialConnection> {
    return apiClient("/social/connect", {
        method: "POST",
        body: { targetUsername, message },
    });
}

export async function acceptConnection(
    connectionUsername: string
): Promise<{ success: boolean }> {
    return apiClient(`/social/accept-connection/${encodeURIComponent(connectionUsername)}`, {
        method: "POST",
    });
}

export async function recordInteraction(
    targetUsername: string,
    interactionType: string,
    metadata?: Record<string, unknown>
): Promise<{ success: boolean }> {
    return apiClient("/social/interactions", {
        method: "POST",
        body: { targetUsername, interactionType, metadata },
    });
}

export async function rejectConnection(
    connectionUsername: string
): Promise<{ success: boolean }> {
    return apiClient(`/social/reject-connection/${encodeURIComponent(connectionUsername)}`, {
        method: "POST",
    });
}

export async function blockConnection(
    connectionUsername: string
): Promise<{ success: boolean }> {
    return apiClient(`/social/block-connection/${encodeURIComponent(connectionUsername)}`, {
        method: "POST",
    });
}

export async function disconnectConnection(
    connectionUsername: string
): Promise<{ success: boolean }> {
    return apiClient(`/social/disconnect/${encodeURIComponent(connectionUsername)}`, {
        method: "POST",
    });
}

export async function cancelConnectionRequest(
    connectionUsername: string
): Promise<{ success: boolean }> {
    return apiClient(`/social/cancel-connection/${encodeURIComponent(connectionUsername)}`, {
        method: "DELETE",
    });
}

// ─── User Search & Discovery API ───────────────────────────────────────────

export async function searchUsers(
    query: string,
    limit?: number
): Promise<UserSearchResult[]> {
    const params = new URLSearchParams({ q: query });
    if (limit) params.set("limit", String(limit));
    return apiClient(`/social/search?${params}`);
}

export async function discoverUsers(
    limit?: number
): Promise<UserSearchResult[]> {
    const qs = limit ? `?limit=${limit}` : "";
    return apiClient(`/social/discover-users${qs}`);
}

/** Semantic "people like you" — embedding similarity over matchable profiles. */
export async function discoverSimilar(
    limit?: number
): Promise<UserSearchResult[]> {
    try {
        const qs = limit ? `?limit=${limit}` : "";
        const data = await apiClient<UserSearchResult[]>(
            `/social/discover-similar${qs}`
        );
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

// ─── Messaging API ─────────────────────────────────────────────────────────

export async function sendSocialMessage(
    otherUsername: string,
    content: string
): Promise<SocialMessage> {
    return apiClient(`/social/messages/${encodeURIComponent(otherUsername)}`, {
        method: "POST",
        body: { content },
    });
}

export async function fetchConversation(
    otherUsername: string,
    limit?: number,
    before?: string
): Promise<SocialMessage[]> {
    const params = new URLSearchParams();
    if (limit) params.set("limit", String(limit));
    if (before) params.set("before", before);
    const qs = params.toString() ? `?${params}` : "";
    return apiClient(`/social/messages/${encodeURIComponent(otherUsername)}${qs}`);
}

export async function pollNewMessages(
    otherUsername: string,
    after: string
): Promise<SocialMessage[]> {
    return apiClient(
        `/social/messages/${encodeURIComponent(otherUsername)}/new?after=${encodeURIComponent(after)}`
    );
}

export async function markMessagesRead(
    otherUsername: string
): Promise<{ success: boolean }> {
    return apiClient(`/social/messages/${encodeURIComponent(otherUsername)}/read`, {
        method: "PUT",
    });
}

export async function fetchConversations(): Promise<Conversation[]> {
    return apiClient("/social/conversations");
}

export async function fetchUnreadCount(): Promise<{ count: number }> {
    return apiClient("/social/unread-count");
}

export async function fetchIcebreakers(
    otherUsername: string
): Promise<string[]> {
    const res = await apiClient<{ icebreakers: string[] }>(
        `/social/icebreaker/${encodeURIComponent(otherUsername)}`,
        { method: "POST", body: {} }
    );
    return Array.isArray(res?.icebreakers) ? res.icebreakers : [];
}

export interface GraphPerson {
    _id: string;
    name: string;
    aliases?: string[];
    relationship?: string;
    sentiment?: string;
    sentimentScore?: number;
    mentionCount: number;
    lastMentioned: string;
    keyFacts?: string[];
    aiSummary?: string;
    linkedUser: { username: string; name: string } | null;
}

export interface KeepInTouchEntry {
    _id: string;
    name: string;
    relationship?: string;
    mentionCount: number;
    lastMentioned: string;
    aiSummary?: string;
    linkedUser: { username: string; name: string } | null;
}

export async function fetchGraphPeople(limit?: number): Promise<GraphPerson[]> {
    try {
        const qs = limit ? `?limit=${limit}` : "";
        const data = await apiClient<GraphPerson[]>(`/social/graph-people${qs}`);
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

export async function fetchKeepInTouch(days?: number): Promise<KeepInTouchEntry[]> {
    try {
        const qs = days ? `?days=${days}` : "";
        const data = await apiClient<KeepInTouchEntry[]>(`/social/keep-in-touch${qs}`);
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

export interface ManualMatchmakingResult {
    matches: Array<{
        userId: string;
        username?: string;
        name: string;
        matchScore: number;
        interests: string[];
        sharedInterests?: string[];
    }>;
    count: number;
}

export async function runMatchmakingNow(): Promise<ManualMatchmakingResult> {
    return apiClient<ManualMatchmakingResult>("/social/matchmaking/run", {
        method: "POST",
        body: {},
    });
}

export async function skipMatch(
    targetUsername: string
): Promise<{ success: boolean }> {
    return apiClient<{ success: boolean }>("/social/matchmaking/skip", {
        method: "POST",
        body: { targetUsername },
    });
}

// ─── Social Context API ─────────────────────────────────────────────────────

export async function fetchSocialContext(): Promise<SocialContextData | null> {
    try {
        return await apiClient("/social/context-data");
    } catch {
        return null;
    }
}

// ─── Serendipity API ────────────────────────────────────────────────────────

export async function fetchSuggestions(opts?: {
    onlyUnseen?: boolean;
    types?: string[];
    limit?: number;
}): Promise<SerendipitySuggestion[]> {
    const params = new URLSearchParams();
    if (opts?.onlyUnseen) params.set("onlyUnseen", "true");
    if (opts?.types?.length) params.set("types", opts.types.join(","));
    if (opts?.limit) params.set("limit", String(opts.limit));
    const qs = params.toString() ? `?${params}` : "";
    return apiClient(`/serendipity/suggestions${qs}`);
}

export async function generateSuggestions(params?: {
    maxSuggestions?: number;
    creativity?: number;
    priorityTypes?: string[];
    minRelevanceScore?: number;
}): Promise<SerendipitySuggestion[]> {
    return apiClient("/serendipity/suggestions/generate", {
        method: "POST",
        body: params ?? {},
    });
}

export async function markSuggestionSeen(
    suggestionId: string
): Promise<{ success: boolean }> {
    return apiClient(`/serendipity/suggestions/${suggestionId}/seen`, {
        method: "PUT",
    });
}

export async function markSuggestionActedOn(
    suggestionId: string
): Promise<{ success: boolean }> {
    return apiClient(`/serendipity/suggestions/${suggestionId}/acted`, {
        method: "PUT",
    });
}

export async function recordSuggestionFeedback(
    suggestionId: string,
    feedback: SuggestionFeedback
): Promise<{ success: boolean }> {
    return apiClient(`/serendipity/suggestions/${suggestionId}/feedback`, {
        method: "POST",
        body: feedback,
    });
}

export async function deleteSuggestion(
    suggestionId: string
): Promise<{ success: boolean }> {
    return apiClient(`/serendipity/suggestions/${suggestionId}`, {
        method: "DELETE",
    });
}

export interface CrossContextItem {
    title: string;
    description: string;
    type: 'insight' | 'suggestion' | 'connection' | string;
}

const CROSS_CONTEXT_CACHE_KEY = "cross-context-insights";
const CROSS_CONTEXT_FRESH_MS = 60 * 60 * 1000; // 1 hour

interface CachedCrossContext {
    items: CrossContextItem[];
    cachedAt: number;
}

function normalizeCrossContextItem(raw: unknown): CrossContextItem | null {
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (!trimmed) return null;
        return { title: trimmed.slice(0, 80), description: trimmed, type: 'insight' };
    }
    if (raw && typeof raw === 'object') {
        const obj = raw as Record<string, unknown>;
        const title = typeof obj.title === 'string' ? obj.title : '';
        const description = typeof obj.description === 'string' ? obj.description : '';
        const type = typeof obj.type === 'string' ? obj.type : 'insight';
        if (title || description) {
            return {
                title: title || description.slice(0, 80),
                description,
                type,
            };
        }
    }
    return null;
}

/** Read the locally-cached cross-context items synchronously-ish (no network). */
export async function readCachedCrossContext(): Promise<{
    items: CrossContextItem[];
    cachedAt: number;
} | null> {
    return cacheGet<CachedCrossContext>("user-state", CROSS_CONTEXT_CACHE_KEY);
}

/**
 * Fetch cross-context insights. Cache-first:
 *  - If cache exists and is < 1h old → return cached, don't hit network.
 *  - If cache is stale or missing → hit network; cache the result.
 *  - If network fails AND we have ANY cache (even stale) → return stale cache.
 *  - Pass `forceRefresh: true` to skip cache and force a fresh AI generation.
 */
export async function fetchCrossContextConnections(opts?: {
    forceRefresh?: boolean;
}): Promise<CrossContextItem[]> {
    if (!opts?.forceRefresh) {
        const cached = await readCachedCrossContext();
        if (cached && Date.now() - cached.cachedAt < CROSS_CONTEXT_FRESH_MS) {
            return cached.items;
        }
    }
    try {
        const raw = await apiClient<unknown[]>("/serendipity/cross-context");
        const items = (Array.isArray(raw) ? raw : [])
            .map(normalizeCrossContextItem)
            .filter((x): x is CrossContextItem => x !== null);
        await cacheSet("user-state", CROSS_CONTEXT_CACHE_KEY, {
            items,
            cachedAt: Date.now(),
        } satisfies CachedCrossContext);
        return items;
    } catch {
        // Network/server fail — fall back to whatever's cached (even if stale)
        const cached = await readCachedCrossContext();
        if (cached) return cached.items;
        return [];
    }
}
