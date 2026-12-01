import { apiClient } from './api-client';

// ─── Types ────────────────────────────────────────────────────────────────────

export type ActivityType = 'roleplay' | 'game' | 'brainstorm' | 'custom' | 'normal';

export interface ActivityTemplate {
    id: string;
    type: ActivityType;
    name: string;
    description?: string;
    /** Type-specific configuration fields */
    config: Record<string, any>;
    /** Optional goal injected into AI context */
    goal?: string;
    createdAt: string;
}

export interface IActivity {
    _id: string;
    userId: string;
    sessionId: string;
    type: ActivityType;
    name: string;
    isActive: boolean;
    goal?: string;
    startTime: string;
    endTime?: string;
    state: {
        type: string;
        data: Record<string, any>;
    };
    engagement?: {
        messageCount: number;
        userParticipationScore: number;
        consecutiveIrrelevantMessages: number;
        relevanceScores: number[];
    };
    metadata?: Record<string, any>;
    createdAt?: string;
    updatedAt?: string;
}

// ─── Template Storage (localStorage) ──────────────────────────────────────────

const TEMPLATES_KEY = 'synapse_activity_templates';

export function getTemplates(): ActivityTemplate[] {
    if (typeof window === 'undefined') return [];
    try {
        const raw = localStorage.getItem(TEMPLATES_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

export function saveTemplate(template: ActivityTemplate): void {
    const templates = getTemplates();
    const idx = templates.findIndex((t) => t.id === template.id);
    if (idx >= 0) {
        templates[idx] = template;
    } else {
        templates.unshift(template);
    }
    localStorage.setItem(TEMPLATES_KEY, JSON.stringify(templates));
}

export function deleteTemplate(id: string): void {
    const templates = getTemplates().filter((t) => t.id !== id);
    localStorage.setItem(TEMPLATES_KEY, JSON.stringify(templates));
}

export function getTemplateById(id: string): ActivityTemplate | undefined {
    return getTemplates().find((t) => t.id === id);
}

// ─── API Calls ─────────────────────────────────────────────────────────────────

export async function fetchActivities(params?: {
    active?: boolean;
    sessionId?: string;
    type?: ActivityType;
    limit?: number;
}): Promise<IActivity[]> {
    const query = new URLSearchParams();
    if (params?.active !== undefined) query.set('active', String(params.active));
    if (params?.sessionId) query.set('sessionId', params.sessionId);
    if (params?.type) query.set('type', params.type);
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString() ? `?${query.toString()}` : '';

    const res = await apiClient<{ activities: IActivity[] }>(`/activities${qs}`, {
        targetBackend: 'express',
    });
    return res.activities ?? [];
}

export async function fetchActiveActivity(sessionId: string): Promise<IActivity | null> {
    const res = await apiClient<{ active: boolean; activity?: IActivity }>(
        `/activities/active?sessionId=${encodeURIComponent(sessionId)}`,
        { targetBackend: 'express' }
    );
    return res.active ? (res.activity ?? null) : null;
}

export async function endActivity(activityId: string): Promise<void> {
    await apiClient(`/activities/${activityId}`, {
        method: 'DELETE',
        targetBackend: 'express',
    });
}

export async function startActivity(payload: {
    sessionId: string;
    type: ActivityType;
    name: string;
    initialState?: Record<string, any>;
    metadata?: Record<string, any>;
}): Promise<IActivity> {
    const res = await apiClient<{ activity: IActivity }>('/activities', {
        method: 'POST',
        body: payload,
        targetBackend: 'express',
    });
    return res.activity;
}

// ─── Template → chat command ───────────────────────────────────────────────────

/**
 * Convert a template to the chat command string that starts the activity.
 * e.g. "/roleplay Medieval Fantasy - A knight's quest"
 */
export function templateToCommand(template: ActivityTemplate): string {
    switch (template.type) {
        case 'roleplay': {
            const scenario = template.config.scenario || template.name;
            return `/roleplay ${scenario}`;
        }
        case 'game': {
            const gameType = template.config.gameType || 'game';
            return `/game ${gameType}`;
        }
        case 'brainstorm': {
            const topic = template.config.topic || template.name;
            return `/brainstorm ${topic}`;
        }
        case 'custom':
        default:
            return `/start ${template.name}`;
    }
}

/**
 * Format duration in seconds to "Xm Ys" or "Xh Ym"
 */
export function formatDuration(startTime: string, endTime?: string): string {
    const start = new Date(startTime).getTime();
    const end = endTime ? new Date(endTime).getTime() : Date.now();
    const seconds = Math.floor((end - start) / 1000);
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.floor(seconds / 60);
    if (mins < 60) return `${mins}m`;
    return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}
