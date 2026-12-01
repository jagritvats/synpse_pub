import { apiClient } from "./api-client";
import { cacheSet, cacheGet } from "./offline-cache";
import { IUserState, IUserInterest, IIntegration, IUserGoal, IGoal, ICompanionPersona, ICommunicationProfile, IJournalingPrefs } from "@/types/shared";

// --- User State API ---
// These functions manage the user state including interests and integrations

/**
 * Fetches the entire user state object
 */
export const fetchUserState = async (): Promise<IUserState> => {
  try {
    const data = await apiClient<IUserState>("/user-state", { targetBackend: "express" });
    await cacheSet("user-state", "fullState", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<IUserState>("user-state", "fullState");
    if (cached) return cached;
    throw e;
  }
};

/**
 * Fetches just the user interests array
 */
export const fetchUserInterests = async (): Promise<IUserInterest[]> => {
  try {
    const data = await apiClient<IUserInterest[]>("/user-state/interests", { targetBackend: "express" });
    await cacheSet("user-state", "interests", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<IUserInterest[]>("user-state", "interests");
    if (cached) return cached;
    throw e;
  }
};

/**
 * Updates the user interests array
 */
export const updateUserInterests = async (
  interests: IUserInterest[]
): Promise<IUserInterest[]> => {
  try {
    console.log("Updating interests:", interests);

    // Validate that interests have the correct structure
    interests.forEach((interest) => {
      if (
        !interest.topic ||
        typeof interest.level !== "number" ||
        !interest.addedAt
      ) {
        console.error("Invalid interest structure:", interest);
        throw new Error(
          "Each interest must have topic, level, and addedAt properties"
        );
      }
    });

    const response = await apiClient("/user-state/interests", {
      method: "PUT",
      body: { interests },
      targetBackend: "express",
    });

    console.log("Interests update response:", response);
    return response;
  } catch (error) {
    console.error("Failed to update interests:", error);
    throw error;
  }
};

/**
 * Fetches the user integrations array
 */
export const fetchUserIntegrations = async (): Promise<IIntegration[]> => {
  try {
    const data = await apiClient<IIntegration[]>("/user-state/integrations", { targetBackend: "express" });
    await cacheSet("user-state", "integrations", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<IIntegration[]>("user-state", "integrations");
    if (cached) return cached;
    throw e;
  }
};

/**
 * Updates the user integrations array
 */
export const updateUserIntegrations = async (
  integrations: IIntegration[]
): Promise<IIntegration[]> => {
  return apiClient("/user-state/integrations", {
    method: "PUT",
    body: { integrations },
    targetBackend: "express",
  });
};

// --- Companion State API (for Settings) ---
// These functions manage the companion state including goals and interests

/**
 * Fetches user-defined goals
 */
export const fetchUserDefinedGoals = async (): Promise<IUserGoal[]> => {
  try {
    let data: IUserGoal[];
    try {
      data = await apiClient("/user-state/user-goals", { targetBackend: "express" });
    } catch {
      data = await apiClient("/companion-state/user-goals", { targetBackend: "express" });
    }
    await cacheSet("user-state", "userGoals", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<IUserGoal[]>("user-state", "userGoals");
    if (cached) return cached;
    throw e;
  }
};

/**
 * Updates user-defined goals
 */
export const updateUserDefinedGoals = async (
  goals: Partial<IUserGoal>[]
): Promise<IUserGoal[]> => {
  try {
    // Use the new user-state endpoint
    return await apiClient("/user-state/user-goals", {
      method: "PUT",
      body: { goals },
      targetBackend: "express",
    });
  } catch (error) {
    console.warn(
      "Failed to update via /user-state/user-goals, trying fallback..."
    );
    // Fallback to the companion-state endpoint for backward compatibility
    return await apiClient("/companion-state/user-goals", {
      method: "PUT",
      body: { goals },
      targetBackend: "express",
    });
  }
};

/**
 * Fetches AI's internal interests
 * These are read-only system-generated interests
 */
export const fetchAIInterests = async (): Promise<any[]> => {
  try {
    const data = await apiClient<any[]>("/companion-state/ai/interests", { targetBackend: "express" });
    await cacheSet("companion-state", "aiInterests", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<any[]>("companion-state", "aiInterests");
    if (cached) return cached;
    throw e;
  }
};

/**
 * Updates AI's internal interests (admin or system use only)
 */
export const updateAIInterests = async (interests: any[]): Promise<any[]> => {
  return apiClient("/companion-state/ai/interests", {
    method: "PUT",
    body: { interests },
    targetBackend: "express",
  });
};

/**
 * Fetches AI's internal goals
 * These are read-only system-generated goals
 */
export const fetchAIGoals = async (): Promise<any[]> => {
  try {
    const data = await apiClient<any[]>("/companion-state/ai/goals", { targetBackend: "express" });
    await cacheSet("companion-state", "aiGoals", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<any[]>("companion-state", "aiGoals");
    if (cached) return cached;
    throw e;
  }
};

/**
 * Updates AI's internal goals (admin or system use only)
 */
export const updateAIGoals = async (goals: any[]): Promise<any[]> => {
  return apiClient("/companion-state/ai/goals", {
    method: "PUT",
    body: { goals },
    targetBackend: "express",
  });
};

// --- Companion Persona API ---

export const fetchCompanionPersona = async (): Promise<ICompanionPersona> => {
  try {
    const data = await apiClient<ICompanionPersona>("/companion-state/persona", { targetBackend: "express" });
    await cacheSet("companion-state", "persona", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<ICompanionPersona>("companion-state", "persona");
    if (cached) return cached;
    throw e;
  }
};

export const updateCompanionPersona = async (
  persona: Partial<ICompanionPersona>
): Promise<ICompanionPersona> => {
  return apiClient("/companion-state/persona", {
    method: "PUT",
    body: persona,
    targetBackend: "express",
  });
};

export const resetCompanionPersona = async (): Promise<ICompanionPersona> => {
  return apiClient("/companion-state/persona/reset", {
    method: "POST",
    targetBackend: "express",
  });
};

// --- Personality Archetype API ---

export const fetchArchetype = async (): Promise<{ archetype: string }> => {
  try {
    const data = await apiClient<{ archetype: string }>("/companion-state/archetype", { targetBackend: "express" });
    await cacheSet("companion-state", "archetype", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<{ archetype: string }>("companion-state", "archetype");
    if (cached) return cached;
    throw e;
  }
};

export const updateArchetype = async (archetype: string): Promise<{ archetype: string }> => {
  const data = await apiClient<{ archetype: string }>("/companion-state/archetype", {
    method: "PUT",
    body: { archetype },
    targetBackend: "express",
  });
  await cacheSet("companion-state", "archetype", data);
  return data;
};

// --- User Global Prompt API ---
// These functions manage the user's global prompt for the AI

/**
 * Fetches the user's global prompt
 */
export const fetchGlobalPrompt = async (): Promise<{ prompt: string }> => {
  try {
    const data = await apiClient<{ prompt: string }>("/user-state/global-prompt", { targetBackend: "express" });
    await cacheSet("user-state", "globalPrompt", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<{ prompt: string }>("user-state", "globalPrompt");
    if (cached) return cached;
    throw e;
  }
};

/**
 * Updates the user's global prompt
 */
export const updateGlobalPrompt = async (
  prompt: string
): Promise<{ prompt: string }> => {
  // PUT /api/user-state/global-prompt
  return apiClient("/user-state/global-prompt", {
    method: "PUT",
    body: { prompt },
    targetBackend: "express",
  });
};

// --- AI Timeline API ---
// These functions manage the AI timeline events

/**
 * Fetches timeline events with an optional limit
 */
export const fetchTimelineEvents = async (
  limit: number = 20,
  before?: string
): Promise<{ events: any[]; hasMore: boolean; oldestTimestamp: string | null }> => {
  try {
    const params = new URLSearchParams();
    params.set('limit', String(limit));
    if (before) params.set('before', before);
    const data = await apiClient<any>(`/timeline?${params.toString()}`, { targetBackend: "express" });
    const result = {
      events: data.events || [],
      hasMore: data.hasMore ?? false,
      oldestTimestamp: data.oldestTimestamp ?? null,
    };
    if (!before) await cacheSet("companion-state", "timeline", result.events);
    return result;
  } catch (e) {
    if (!before) {
      const cached = await cacheGet<any[]>("companion-state", "timeline");
      if (cached) return { events: cached, hasMore: false, oldestTimestamp: null };
    }
    throw e;
  }
};

// --- AI Insights API ---

export interface InsightData {
  text: string;
  type: string;
  category: string;
  importance: number;
  createdAt: string;
  metadata?: Record<string, any>;
}

export interface InsightsResponse {
  insights: InsightData[];
  total: number;
  page: number;
  limit: number;
  stats: Record<string, number>;
}

export const fetchInsights = async (
  page: number = 1,
  limit: number = 20,
  insightType?: string
): Promise<InsightsResponse> => {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (insightType) params.set("insightType", insightType);

  const res = await apiClient<{ success: boolean; data: InsightsResponse }>(
    `/memories/insights?${params}`,
    { targetBackend: "express" }
  );
  return (res as any).data ?? res;
};

// --- User Profile API ---
// These functions manage the user profile

/**
 * Interface for user profile data
 */
export interface UserProfile {
  id: string;
  name: string;
  email: string;
  preferences?: Record<string, any>;
  interests?: string[];
  socialConnections?: Array<{
    platform: string;
    username: string;
    connected: boolean;
    lastSynced?: string;
  }>;
}

/**
 * Fetches the user profile
 */
export const fetchUserProfile = async (): Promise<UserProfile> => {
  try {
    const data = await apiClient<UserProfile>("/users/profile", { targetBackend: "express" });
    await cacheSet("user-state", "profile", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<UserProfile>("user-state", "profile");
    if (cached) return cached;
    throw e;
  }
};

/**
 * Updates the user profile
 */
export const updateUserProfile = async (
  profileData: Partial<UserProfile>
): Promise<UserProfile> => {
  return apiClient("/users/profile", {
    method: "PUT",
    body: profileData,
    targetBackend: "express",
  });
};

// --- Companion Desires API ---
// Manages what the user expects/wants from the companion

/**
 * Fetches the user's stated desires about the companion
 */
export const fetchCompanionDesires = async (): Promise<{
  success: boolean;
  data: { statement: string | null };
}> => {
  try {
    const data = await apiClient<{ success: boolean; data: { statement: string | null } }>("/user-state/companion-desires", { targetBackend: "express" });
    await cacheSet("user-state", "companionDesires", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<{ success: boolean; data: { statement: string | null } }>("user-state", "companionDesires");
    if (cached) return cached;
    throw e;
  }
};

/**
 * Updates the user's stated desires about the companion
 */
export const updateCompanionDesires = async (
  desireStatement: string
): Promise<{ success: boolean; message: string }> => {
  return apiClient("/user-state/companion-desires", {
    method: "POST",
    body: { desireStatement },
    targetBackend: "express",
  });
};

// --- User Mood API ---

export interface UserMood {
  emoji: string;
  description: string;
}

export const fetchUserMood = async (): Promise<{ mood: UserMood | null }> => {
  try {
    const data = await apiClient<{ mood: UserMood | null }>("/user-state/mood", { targetBackend: "express" });
    await cacheSet("user-state", "moodResponse", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<{ mood: UserMood | null }>("user-state", "moodResponse");
    if (cached) return cached;
    throw e;
  }
};

export const updateUserMood = async (
  mood: UserMood
): Promise<{ mood: UserMood }> => {
  return apiClient("/user-state/mood", {
    method: "PUT",
    body: mood,
    targetBackend: "express",
  });
};

// --- User Journal API ---

export const fetchUserJournal = async (): Promise<{ journal: string }> => {
  try {
    const data = await apiClient<{ journal: string }>("/user-state/journal", { targetBackend: "express" });
    await cacheSet("user-state", "journalResponse", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<{ journal: string }>("user-state", "journalResponse");
    if (cached) return cached;
    throw e;
  }
};

export const updateUserJournal = async (
  text: string
): Promise<{ journal: string }> => {
  return apiClient("/user-state/journal", {
    method: "PUT",
    body: { text },
    targetBackend: "express",
  });
};

// --- Companion Thoughts API ---

export interface CompanionThought {
  thought: string;
  timestamp: string;
  category: string;
  priority: number;
}

export const fetchRecentThought =
  async (): Promise<CompanionThought | null> => {
    try {
      const thoughts = await apiClient<CompanionThought[]>(
        "/companion-state/thoughts?limit=1&meaningful=true",
        { targetBackend: "express" }
      );
      const thought = Array.isArray(thoughts) && thoughts.length > 0
        ? thoughts[0]
        : null;
      if (thought) await cacheSet("companion-state", "recentThoughtResponse", thought);
      return thought;
    } catch {
      const cached = await cacheGet<CompanionThought>("companion-state", "recentThoughtResponse");
      return cached;
    }
  };

// --- Social Graph API ---

export interface SocialGraphPerson {
  _id: string;
  userId: string;
  name: string;
  aliases: string[];
  relationship: string;
  sentiment: string;
  sentimentScore: number;
  sentimentFromPerson?: number;
  lastMentioned: string;
  firstMentioned: string;
  mentionCount: number;
  keyFacts: string[];
  recentEvents?: Array<{
    summary: string;
    date: string;
    sentiment?: number;
  }>;
  trajectory?: "improving" | "stable" | "declining" | "unknown";
  companionOpinion?: string;
  aiSummary: string;
  isConfirmedByUser: boolean;
  isHidden: boolean;
}

export const fetchSocialGraph = async (): Promise<SocialGraphPerson[]> => {
  try {
    const data = await apiClient<SocialGraphPerson[]>("/social-graph", { targetBackend: "express" });
    await cacheSet("user-state", "socialGraph", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<SocialGraphPerson[]>("user-state", "socialGraph");
    if (cached) return cached;
    throw e;
  }
};

export const updateSocialGraphEntry = async (
  entryId: string,
  updates: {
    name?: string;
    relationship?: string;
    sentiment?: string;
    keyFacts?: string[];
    isConfirmedByUser?: boolean;
  }
): Promise<SocialGraphPerson> => {
  return apiClient(`/social-graph/${entryId}`, {
    method: "PUT",
    body: updates,
    targetBackend: "express",
  });
};

export const deleteSocialGraphEntry = async (
  entryId: string
): Promise<{ success: boolean }> => {
  return apiClient(`/social-graph/${entryId}`, {
    method: "DELETE",
    targetBackend: "express",
  });
};

export const regenerateGraphSummary = async (
  entryId: string
): Promise<{ summary: string }> => {
  return apiClient(`/social-graph/${entryId}/regenerate-summary`, {
    method: "POST",
    targetBackend: "express",
  });
};

// --- Knowledge Graph API ---
// A general graph of nodes (people/concepts/ideas/journals/topics) and the
// edges (with descriptions + tags) connecting them. Read-only in the UI.

export type KnowledgeNodeType =
  | "person"
  | "concept"
  | "idea"
  | "journal"
  | "topic";

export interface KnowledgeNode {
  _id: string;
  userId: string;
  type: KnowledgeNodeType;
  label: string;
  description: string;
  tags: string[];
  mentionCount: number;
  firstSeen: string;
  lastSeen: string;
  isHidden: boolean;
  socialGraphEntryId?: string;
  artifactId?: string;
}

export interface KnowledgeEdge {
  _id: string;
  userId: string;
  sourceNodeId: string;
  targetNodeId: string;
  relationType?: string;
  description: string;
  tags: string[];
  strength: number;
  mentionCount: number;
}

export interface KnowledgeGraphData {
  nodes: KnowledgeNode[];
  edges: KnowledgeEdge[];
}

export const fetchKnowledgeGraph = async (
  type?: KnowledgeNodeType
): Promise<KnowledgeGraphData> => {
  const qs = type ? `?type=${encodeURIComponent(type)}` : "";
  try {
    const data = await apiClient<KnowledgeGraphData>(`/knowledge-graph${qs}`, {
      targetBackend: "express",
    });
    if (!type) await cacheSet("user-state", "knowledgeGraph", data);
    return data;
  } catch (e) {
    if (!type) {
      const cached = await cacheGet<KnowledgeGraphData>(
        "user-state",
        "knowledgeGraph"
      );
      if (cached) return cached;
    }
    throw e;
  }
};

export const updateKnowledgeNode = async (
  nodeId: string,
  updates: { label?: string; description?: string; tags?: string[] }
): Promise<KnowledgeNode> => {
  return apiClient(`/knowledge-graph/${nodeId}`, {
    method: "PUT",
    body: updates,
    targetBackend: "express",
  });
};

export const hideKnowledgeNode = async (
  nodeId: string
): Promise<{ success: boolean }> => {
  return apiClient(`/knowledge-graph/${nodeId}`, {
    method: "DELETE",
    targetBackend: "express",
  });
};

// --- Hierarchical digests (memory timeline) ---

export type DigestLevel = "day" | "week" | "month" | "year";

export interface DigestArtifact {
  _id: string;
  type: string;
  title: string;
  content: string;
  mood?: string;
  createdAt: string;
  metadata?: {
    periodLevel?: DigestLevel;
    periodKey?: string;
    periodStart?: string;
    periodEnd?: string;
    childArtifactIds?: string[];
    sourceCount?: number;
    [key: string]: any;
  };
}

export interface DrillDownResult {
  path: DigestArtifact[];
  leaves: {
    messages: Array<{ role: string; content: string; timestamp: string }>;
    artifacts: DigestArtifact[];
  };
  matchedDigests: Array<{ artifactId: string; level: string; score: number }>;
}

export const fetchDigests = async (
  level?: DigestLevel
): Promise<DigestArtifact[]> => {
  const qs = level ? `?level=${encodeURIComponent(level)}` : "";
  const data = await apiClient<{ digests: DigestArtifact[] }>(
    `/artifacts/digests${qs}`,
    { targetBackend: "express" }
  );
  return data.digests || [];
};

export const drillDownDigests = async (
  query: string,
  startLevel?: DigestLevel
): Promise<DrillDownResult> => {
  const params = new URLSearchParams({ q: query });
  if (startLevel) params.set("startLevel", startLevel);
  return apiClient(`/artifacts/digests/drill-down?${params.toString()}`, {
    targetBackend: "express",
  });
};

// --- User Preferences ---

export const fetchUserPreferences = async (): Promise<Record<string, any>> => {
  const state = await fetchUserState();
  return state.preferences || {};
};

export const updateIncludeNameInPrompt = async (enabled: boolean) => {
  return apiClient("/users/preferences", {
    method: "PUT",
    body: { includeNameInPrompt: enabled },
    targetBackend: "express",
  });
};

// --- AI Social Involvement Preference ---

export const updateAISocialInvolvement = async (
  level: "off" | "passive" | "active"
): Promise<Record<string, unknown>> => {
  return apiClient("/users/preferences", {
    method: "PUT",
    body: { aiSocialInvolvement: level },
    targetBackend: "express",
  });
};

// --- Communication Profile (Personality Survey) ---

export const fetchCommunicationProfile = async (): Promise<ICommunicationProfile | null> => {
  const data = await apiClient<{ profile: ICommunicationProfile | null }>(
    "/user-state/communication-profile",
    { targetBackend: "express" }
  );
  return data.profile;
};

export const updateCommunicationProfile = async (
  profile: ICommunicationProfile
): Promise<ICommunicationProfile> => {
  const data = await apiClient<{ profile: ICommunicationProfile }>(
    "/user-state/communication-profile",
    {
      method: "PUT",
      body: { profile },
      targetBackend: "express",
    }
  );
  return data.profile;
};

// --- Journaling Suite Preferences ---

export const fetchJournalingPrefs = async (): Promise<IJournalingPrefs> => {
  try {
    const data = await apiClient<{ journalingPrefs: IJournalingPrefs }>(
      "/user-state/journaling-prefs",
      { targetBackend: "express" }
    );
    await cacheSet("user-state", "journalingPrefs", data.journalingPrefs);
    return data.journalingPrefs;
  } catch (e) {
    const cached = await cacheGet<IJournalingPrefs>(
      "user-state",
      "journalingPrefs"
    );
    if (cached) return cached;
    throw e;
  }
};

export const updateJournalingPrefs = async (
  updates: Partial<IJournalingPrefs>
): Promise<IJournalingPrefs> => {
  const data = await apiClient<{ journalingPrefs: IJournalingPrefs }>(
    "/user-state/journaling-prefs",
    { method: "PUT", body: updates, targetBackend: "express" }
  );
  await cacheSet("user-state", "journalingPrefs", data.journalingPrefs);
  return data.journalingPrefs;
};
