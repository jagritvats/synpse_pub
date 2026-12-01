import { apiClient } from "./api-client";
import type {
  AdminMobileNotificationTestRequest,
  AdminMobileNotificationTestResponse,
} from "@/types/types";

export interface AdminUser {
  _id: string;
  id?: string;
  username: string;
  email: string;
  name?: string;
  role: "admin" | "user";
  status: "pending" | "approved" | "rejected" | "suspended";
  plan: "free" | "pro" | "max";
  approvedAt?: string;
  approvedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserListResponse {
  users: AdminUser[];
  total: number;
  page: number;
  pages: number;
}

export interface UserStats {
  total: number;
  byStatus: Record<string, number>;
  byPlan: Record<string, number>;
  activeToday: number;
  pendingApproval: number;
}

export interface UsageDailyRow {
  _id: string;
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  messagesCount: number;
  activeUsers?: number;
}

export interface UsageBreakdownRow {
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  totalMessages?: number;
}

export interface UsageStats {
  filtersApplied?: Record<string, unknown>;
  totals?: {
    totalTokens: number;
    promptTokens: number;
    completionTokens: number;
    totalMessages: number;
    activeUsers: number;
    entryCount: number;
  };
  daily: UsageDailyRow[];
  totalTokens: number;
  totalMessages: number;
  promptTokens?: number;
  completionTokens?: number;
  breakdownByFamily?: Array<UsageBreakdownRow & { family: string }>;
  breakdownByFeature?: Array<UsageBreakdownRow & { feature: string; family: string }>;
}

export interface UsageExplorerResponse {
  filtersApplied: Record<string, unknown>;
  totals: {
    totalTokens: number;
    promptTokens: number;
    completionTokens: number;
    totalMessages: number;
    activeUsers: number;
    entryCount: number;
  };
  daily: UsageDailyRow[];
  breakdownByFamily: Array<UsageBreakdownRow & { family: string }>;
  breakdownByFeature: Array<UsageBreakdownRow & { feature: string; family: string }>;
  breakdownByProvider: Array<{
    provider: string;
    model: string;
    totalTokens: number;
    promptTokens: number;
    completionTokens: number;
    entries: number;
  }>;
  users: Array<{
    userId: string;
    username: string;
    email: string;
    plan: string;
    totalTokens: number;
    promptTokens: number;
    completionTokens: number;
    totalMessages: number;
    lastSeenAt: string;
  }>;
  entries: Array<{
    id: string;
    timestamp: string;
    userId: string;
    username: string;
    email: string;
    plan: string;
    sessionId?: string;
    messageId?: string;
    activityId?: string;
    family: string;
    feature: string;
    provider: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    usageSource: string;
    sourceService?: string;
  }>;
  pagination: {
    page: number;
    limit: number;
    total: number;
    pages: number;
  };
}

export interface PlanConfig {
  _id: string;
  plan: "free" | "pro" | "max";
  displayName: string;
  price: number;
  messagesPerDay: number;
  tokensPerDay: number;
  maxTokensPerMessage: number;
  features: {
    thinking: boolean;
    activities: boolean;
    telegram: boolean;
    social: boolean;
    imageGeneration: boolean;
    voiceNotes: boolean;
    chat?: boolean;
    journalAI?: boolean;
  };
  billing: {
    web: {
      availability: "disabled" | "waitlist" | "active";
      currencies: {
        INR: {
          amount: number;
          razorpayPlanId?: string;
        };
        USD: {
          amount: number;
          razorpayPlanId?: string;
        };
      };
    };
    android: {
      availability: "disabled" | "active";
      productId?: string;
    };
  };
}

export interface AnalyticsData {
  period: number;
  summary: {
    totalTokens: number;
    promptTokens: number;
    completionTokens: number;
    totalMessages: number;
    activeUsers: number;
    totalUsers: number;
  };
  usageByPlan: Array<{
    plan: string;
    totalTokens: number;
    totalMessages: number;
    userCount: number;
  }>;
  topUsers: Array<{
    userId: string;
    username: string;
    email: string;
    plan: string;
    totalTokens: number;
    promptTokens: number;
    completionTokens: number;
    totalMessages: number;
    lastSeenAt?: string;
  }>;
  daily: UsageDailyRow[];
  breakdownByFamily: Array<UsageBreakdownRow & { family: string }>;
  breakdownByFeature: Array<UsageBreakdownRow & { feature: string; family: string }>;
  breakdownByProvider: UsageExplorerResponse["breakdownByProvider"];
}

export type WinbackChannel = "webPush" | "mobilePush" | "telegram";

export interface InactivityPauseSettings {
  enabled: boolean;
  consolidationDays: number;
  reflectionDays: number;
  consolidationJournalDays: number;
  autoJournalDigestDays: number;
}

export interface WinbackSettings {
  enabled: boolean;
  minInactiveDays: number;
  maxInactiveDays: number;
  intervalDays: number;
  maxAttempts: number;
  sendHourLocal: number;
  channels: WinbackChannel[];
  saveAsArtifact: boolean;
}

export interface WinbackLongTermSettings {
  enabled: boolean;
  startInactiveDays: number;
  intervalDays: number;
  durationDays: number;
  sendHourLocal: number;
  channels: WinbackChannel[];
  saveAsArtifact: boolean;
}

export interface IntrospectionSettings {
  enabled: boolean;
  thinkingTriggerEnabled: boolean;
  thinkingTriggerEveryNCycles: number;
  maxSubQueries: number;
  perDimensionLimit: number;
}

export interface AppSettings {
  _id: string;
  requireApproval: boolean;
  paymentsWaitlistMode?: boolean;
  journalImageUploadEnabled?: boolean;
  maintenance?: {
    enabled: boolean;
    title: string;
    message: string;
  };
  announcements?: Array<{
    id: string;
    title: string;
    message: string;
    enabled: boolean;
    createdAt?: string;
    updatedAt?: string;
  }>;
  inactivityPause?: InactivityPauseSettings;
  winback?: WinbackSettings;
  winbackLongTerm?: WinbackLongTermSettings;
  introspection?: IntrospectionSettings;
}

export type WinbackTier = "short_term" | "long_term";

export interface WinbackAnalytics {
  range: { from: string; to: string; days: number };
  totals: {
    attempts: number;
    delivered: number;
    clicked: number;
    replied: number;
    gaveUp: number;
  };
  byTier: Record<
    WinbackTier,
    { attempts: number; clicked: number; replied: number }
  >;
  byChannel: Record<
    WinbackChannel,
    { attempts: number; clicked: number; ctr: number }
  >;
  byAttemptNumber: Array<{
    n: number;
    attempts: number;
    clicked: number;
    replied: number;
  }>;
  recent: Array<{
    _id: string;
    userId: string;
    sentAt: string;
    tier: WinbackTier;
    attemptNumber: number;
    channels: { webPush: boolean; mobilePush: boolean; telegram: boolean };
    clicked: boolean;
    clickedAt: string | null;
    replied: boolean;
    repliedAt: string | null;
    daysSinceLastMessage: number;
  }>;
}

export interface AnnouncementAnalytics {
  total: number;
  active: number;
  announcements: Array<{
    id: string;
    title: string;
    enabled: boolean;
    viewedUsers: number;
    dismissedUsers: number;
    createdAt?: string;
    updatedAt?: string;
  }>;
}

export interface AdminFeedback {
  _id: string;
  userId: string;
  email: string;
  type: "bug" | "feedback" | "feature-request" | "contact";
  subject: string;
  description: string;
  status: "open" | "reviewed" | "closed";
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackListResponse {
  feedbacks: AdminFeedback[];
  total: number;
  page: number;
  pages: number;
}

export interface FeedbackStats {
  total: number;
  byStatus: Record<string, number>;
  byType: Record<string, number>;
}

export type AdminSubscriptionStatus =
  | "created"
  | "authenticated"
  | "active"
  | "pending"
  | "cancel_requested"
  | "cancelled"
  | "completed"
  | "expired"
  | "halted"
  | "failed";

export interface AdminSubscription {
  _id: string;
  userId: string;
  user: {
    id: string;
    username: string;
    email: string;
    plan: string;
  } | null;
  plan: "pro" | "max";
  provider: "razorpay" | "google-play";
  currency: string;
  providerCustomerId?: string | null;
  providerSubscriptionId: string;
  latestPaymentId?: string | null;
  status: AdminSubscriptionStatus;
  cancelAtCycleEnd: boolean;
  currentStart?: string | null;
  currentEnd?: string | null;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionListResponse {
  subscriptions: AdminSubscription[];
  total: number;
  page: number;
  pages: number;
}

export interface SubscriptionStats {
  total: number;
  activePaid: number;
  byStatus: Record<string, number>;
  byPlan: Record<string, number>;
  byCurrency: Record<string, number>;
}

// ── Stale accounts ──────────────────────────────────────────────────────────

export interface StaleUserFilters {
  inactiveDays: number;
  maxMessages: number;
  statuses?: string[];
  plan?: string;
}

export interface StaleUserResult {
  _id: string;
  username: string;
  email: string;
  plan: string;
  status: string;
  createdAt: string;
  lastLoginAt?: string | null;
  lifetimeMessages: number;
  lastMessageAt: string | null;
  daysSinceActive: number;
}

export interface StaleUsersResponse {
  users: StaleUserResult[];
  total: number;
  page: number;
  pages: number;
}

export interface BulkStaleActionResult {
  message: string;
  suspended?: number;
  deleted?: number;
  errors?: number;
  userIds?: string[];
}

export interface AdminDeletionRequest {
  _id: string;
  userId: string;
  email: string;
  reason?: string;
  status: "pending_verification" | "verified" | "approved" | "completed" | "rejected";
  processedBy?: string;
  processedAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeletionRequestListResponse {
  requests: AdminDeletionRequest[];
  total: number;
  page: number;
  pages: number;
}

// --- Monitoring: usage/limit health ---
export interface UsageHealthBucket {
  range: string;
  count: number;
}

export interface NearLimitUser {
  userId: string;
  email: string;
  plan: string;
  messagesUsed: number;
  messagesLimit: number;
  messagesPercent: number;
  tokensUsed: number;
  tokensLimit: number;
  tokensPercent: number;
  effectivePercent: number;
}

export interface UsageHealth {
  activeUsersToday: number;
  nearLimitCount: number;
  atLimitCount: number;
  buckets: UsageHealthBucket[];
  nearLimit: NearLimitUser[];
  byPlan: Array<{ plan: string; activeUsers: number; avgPercent: number }>;
  blocks: {
    today: {
      usersBlocked: number;
      totalBlocks: number;
      messageBlocks: number;
      tokenBlocks: number;
    };
    trend: Array<{ day: string; usersBlocked: number; totalBlocks: number }>;
  };
}

// --- Monitoring: onboarding funnel ---
export interface OnboardingFunnel {
  totalUsers: number;
  completed: number;
  skipped: number;
  droppedOff: number;
  notStartedFresh: number;
  notStartedAbandoned: number;
  completionRate: number;
  skipRate: number;
  medianTimeToCompleteMinutes: number | null;
}

// --- Monitoring: failure log ---
export interface FailureLogEntry {
  _id: string;
  userId?: string;
  failureType: string;
  route?: string;
  method?: string;
  statusCode?: number;
  context: string;
  errorMessage: string;
  errorStack?: string;
  severity: "low" | "medium" | "high";
  sessionId?: string;
  occurrences: number;
  metadata?: Record<string, unknown>;
  resolved: boolean;
  resolvedBy?: string;
  resolvedAt?: string;
  notes?: string;
  occurredAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface FailureListResponse {
  failures: FailureLogEntry[];
  total: number;
  page: number;
  pages: number;
}

export interface FailureSummary {
  totalFailures: number;
  unresolved: number;
  last24h: number;
  byType: Array<{ type: string; count: number }>;
  bySeverity: Array<{ severity: string; count: number }>;
  trend: Array<{ day: string; count: number }>;
}

function buildQuery(params?: Record<string, string | number | undefined>) {
  const searchParams = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== "") {
      searchParams.set(key, String(value));
    }
  });
  const qs = searchParams.toString();
  return qs ? `?${qs}` : "";
}

export const adminApi = {
  getUsers(params?: {
    status?: string;
    role?: string;
    plan?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<UserListResponse> {
    return apiClient(`/admin/users${buildQuery(params)}`);
  },

  approveUser(userId: string): Promise<{ message: string; user: AdminUser }> {
    return apiClient(`/admin/users/${userId}/approve`, { method: "POST" });
  },

  rejectUser(userId: string): Promise<{ message: string; user: AdminUser }> {
    return apiClient(`/admin/users/${userId}/reject`, { method: "POST" });
  },

  suspendUser(userId: string): Promise<{ message: string; user: AdminUser }> {
    return apiClient(`/admin/users/${userId}/suspend`, { method: "POST" });
  },

  changeUserPlan(
    userId: string,
    plan: string
  ): Promise<{ message: string; user: AdminUser }> {
    return apiClient(`/admin/users/${userId}/plan`, {
      method: "PATCH",
      body: { plan },
    });
  },

  changeUserRole(
    userId: string,
    role: string
  ): Promise<{ message: string; user: AdminUser }> {
    return apiClient(`/admin/users/${userId}/role`, {
      method: "PATCH",
      body: { role },
    });
  },

  getStats(): Promise<UserStats> {
    return apiClient("/admin/stats");
  },

  getAnalytics(days?: number): Promise<AnalyticsData> {
    return apiClient(`/admin/analytics${buildQuery({ days })}`);
  },

  async getUsageStats(days?: number): Promise<UsageStats> {
    const response = await apiClient<UsageExplorerResponse>(
      `/admin/usage${buildQuery({ days })}`
    );
    return {
      ...response,
      totalTokens: response.totals.totalTokens,
      totalMessages: response.totals.totalMessages,
      promptTokens: response.totals.promptTokens,
      completionTokens: response.totals.completionTokens,
      breakdownByFamily: response.breakdownByFamily,
      breakdownByFeature: response.breakdownByFeature,
    };
  },

  async getUserUsage(userId: string, days?: number): Promise<UsageStats> {
    const response = await apiClient<UsageExplorerResponse>(
      `/admin/users/${userId}/usage${buildQuery({ days })}`
    );
    return {
      ...response,
      totalTokens: response.totals.totalTokens,
      totalMessages: response.totals.totalMessages,
      promptTokens: response.totals.promptTokens,
      completionTokens: response.totals.completionTokens,
      breakdownByFamily: response.breakdownByFamily,
      breakdownByFeature: response.breakdownByFeature,
    };
  },

  getUsageExplorer(params?: {
    days?: number;
    startDate?: string;
    endDate?: string;
    family?: string;
    feature?: string;
    provider?: string;
    model?: string;
    userId?: string;
    email?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<UsageExplorerResponse> {
    return apiClient(`/admin/usage/explorer${buildQuery(params)}`);
  },

  getUsageUserDetail(params: {
    userId?: string;
    email?: string;
    days?: number;
  }): Promise<UsageExplorerResponse> {
    return apiClient(`/admin/usage/user-detail${buildQuery(params)}`);
  },

  getPlans(): Promise<PlanConfig[]> {
    return apiClient("/admin/plans");
  },

  updatePlan(
    planName: string,
    updates: Partial<PlanConfig>
  ): Promise<{ message: string; plan: PlanConfig }> {
    return apiClient(`/admin/plans/${planName}`, {
      method: "PATCH",
      body: updates,
    });
  },

  getSettings(): Promise<AppSettings> {
    return apiClient("/admin/settings");
  },

  updateSettings(
    updates: Partial<AppSettings>
  ): Promise<{ message: string; settings: AppSettings }> {
    return apiClient("/admin/settings", {
      method: "PATCH",
      body: updates,
    });
  },

  getAnnouncementAnalytics(): Promise<AnnouncementAnalytics> {
    return apiClient("/admin/announcement-analytics");
  },

  getWinbackAnalytics(days: number = 30): Promise<WinbackAnalytics> {
    return apiClient(`/admin/winback/analytics?days=${days}`);
  },

  sendTestMobileNotification(
    input: AdminMobileNotificationTestRequest
  ): Promise<AdminMobileNotificationTestResponse> {
    return apiClient("/admin/notifications/test-mobile", {
      method: "POST",
      body: input,
    });
  },

  // Feedback
  getFeedback(params?: {
    status?: string;
    type?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<FeedbackListResponse> {
    return apiClient(`/admin/feedback${buildQuery(params)}`);
  },

  getFeedbackStats(): Promise<FeedbackStats> {
    return apiClient("/admin/feedback/stats");
  },

  updateFeedbackStatus(
    id: string,
    status: "open" | "reviewed" | "closed"
  ): Promise<{ message: string; feedback: AdminFeedback }> {
    return apiClient(`/admin/feedback/${id}/status`, {
      method: "PATCH",
      body: { status },
    });
  },

  submitFeedback(data: {
    type: "bug" | "feedback" | "feature-request" | "contact";
    subject: string;
    description: string;
  }): Promise<{ message: string; feedback: AdminFeedback }> {
    return apiClient("/feedback", {
      method: "POST",
      body: data,
    });
  },

  // Subscriptions
  getSubscriptions(params?: {
    status?: string;
    plan?: string;
    provider?: string;
    currency?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<SubscriptionListResponse> {
    return apiClient(`/admin/subscriptions${buildQuery(params)}`);
  },

  getSubscriptionStats(): Promise<SubscriptionStats> {
    return apiClient("/admin/subscriptions/stats");
  },

  cancelSubscription(
    id: string
  ): Promise<{ message: string; subscription: AdminSubscription }> {
    return apiClient(`/admin/subscriptions/${id}/cancel`, { method: "POST" });
  },

  syncSubscription(
    id: string
  ): Promise<{ message: string; subscription: AdminSubscription }> {
    return apiClient(`/admin/subscriptions/${id}/sync`, { method: "POST" });
  },

  // Stale accounts
  getStaleUsers(params: {
    inactiveDays?: number;
    maxMessages?: number;
    statuses?: string;
    plan?: string;
    page?: number;
    limit?: number;
  }): Promise<StaleUsersResponse> {
    return apiClient(`/admin/stale-users${buildQuery(params)}`);
  },

  suspendStaleUsers(filters: StaleUserFilters): Promise<BulkStaleActionResult> {
    return apiClient("/admin/stale-users/suspend", {
      method: "POST",
      body: filters,
    });
  },

  deleteStaleUsers(filters: StaleUserFilters): Promise<BulkStaleActionResult> {
    return apiClient("/admin/stale-users/delete", {
      method: "POST",
      body: filters,
    });
  },

  // Account Deletion
  getDeletionRequests(params?: {
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<DeletionRequestListResponse> {
    return apiClient(`/account-deletion${buildQuery(params)}`);
  },

  getDeletionStats(): Promise<Record<string, number>> {
    return apiClient("/account-deletion/stats");
  },

  approveDeletion(id: string): Promise<{ success: boolean; message: string }> {
    return apiClient(`/account-deletion/${id}/approve`, { method: "POST" });
  },

  rejectDeletion(id: string): Promise<{ success: boolean; message: string }> {
    return apiClient(`/account-deletion/${id}/reject`, { method: "POST" });
  },

  // Monitoring
  getUsageHealth(days?: number): Promise<UsageHealth> {
    return apiClient(`/admin/usage-health${buildQuery({ days })}`);
  },

  getOnboardingFunnel(): Promise<OnboardingFunnel> {
    return apiClient("/admin/onboarding");
  },

  getFailures(params?: {
    failureType?: string;
    severity?: string;
    resolved?: string;
    userId?: string;
    page?: number;
    limit?: number;
  }): Promise<FailureListResponse> {
    return apiClient(`/admin/failures${buildQuery(params)}`);
  },

  getFailureSummary(days?: number): Promise<FailureSummary> {
    return apiClient(`/admin/failures/summary${buildQuery({ days })}`);
  },

  resolveFailure(
    id: string,
    notes?: string
  ): Promise<{ message: string; failure: FailureLogEntry }> {
    return apiClient(`/admin/failures/${id}/resolve`, {
      method: "PATCH",
      body: notes ? { notes } : {},
    });
  },

  // ── AI extraction dry-run tool ────────────────────────────────────
  aiExtraction: {
    runPreview(body: {
      targetUserId: string;
      operation: DryRunOperation;
      source: DryRunSourceInput;
    }): Promise<{ audit: DryRunAuditRecord }> {
      return apiClient("/admin/ai-extraction/preview", {
        method: "POST",
        body,
      });
    },
    apply(
      auditId: string,
      mode: "live" | "sandbox"
    ): Promise<{ audit: DryRunAuditRecord }> {
      return apiClient(`/admin/ai-extraction/${auditId}/apply`, {
        method: "POST",
        body: { mode },
      });
    },
    discard(auditId: string): Promise<{ audit: DryRunAuditRecord }> {
      return apiClient(`/admin/ai-extraction/${auditId}/discard`, {
        method: "POST",
      });
    },
    listAudits(params?: {
      adminId?: string;
      targetUserId?: string;
      operation?: DryRunOperation;
      status?: DryRunStatus;
      page?: number;
      limit?: number;
    }): Promise<{
      audits: DryRunAuditRecord[];
      total: number;
      page: number;
      pages: number;
    }> {
      return apiClient(`/admin/ai-extraction/audits${buildQuery(params)}`);
    },
    getAudit(auditId: string): Promise<{ audit: DryRunAuditRecord }> {
      return apiClient(`/admin/ai-extraction/audits/${auditId}`);
    },
    listUserSessions(
      userId: string,
      days?: number
    ): Promise<{
      sessions: Array<{
        _id: string;
        lastActivity: string;
        createdAt: string;
        messageCount: number;
      }>;
    }> {
      return apiClient(
        `/admin/ai-extraction/users/${userId}/sessions${buildQuery({ days })}`
      );
    },
    listUserMessages(
      userId: string,
      params?: { sessionId?: string; since?: string; until?: string; limit?: number }
    ): Promise<{
      messages: Array<{
        _id: string;
        role: string;
        content: string;
        timestamp: string;
        sessionId: string;
      }>;
    }> {
      return apiClient(
        `/admin/ai-extraction/users/${userId}/messages${buildQuery(params)}`
      );
    },
  },

  aiSessions: {
    listSessions(params?: {
      days?: number;
      workflow?: "chat" | "thinking" | "auxiliary";
    }): Promise<{ sessions: AISessionSummary[] }> {
      return apiClient(`/admin/ai-sessions/sessions${buildQuery(params)}`);
    },
    listTurns(sessionId: string): Promise<{ turns: AITurnSummary[] }> {
      return apiClient(
        `/admin/ai-sessions/sessions/${encodeURIComponent(sessionId)}/turns`
      );
    },
    getTurn(turnId: string): Promise<{ bundle: AITurnBundle }> {
      return apiClient(
        `/admin/ai-sessions/turns/${encodeURIComponent(turnId)}`
      );
    },
    listWorkflows(params?: {
      days?: number;
      workflow?: "chat" | "thinking" | "auxiliary";
      feature?: string;
      status?: "ok" | "error";
    }): Promise<{ traces: AITrace[] }> {
      return apiClient(`/admin/ai-sessions/workflows${buildQuery(params)}`);
    },
    getAnalytics(days?: number): Promise<AISessionAnalytics> {
      return apiClient(
        `/admin/ai-sessions/analytics${buildQuery({ days })}`
      );
    },
  },
};

// ─── Dry-run types (mirrors server/src/models/dry-run-audit.model.ts) ──

export type DryRunOperation =
  | "people"
  | "knowledge_graph"
  | "digest_day"
  | "digest_week"
  | "digest_month"
  | "digest_year"
  | "drill_down"
  | "consolidation"
  | "introspection";

export type DryRunStatus =
  | "preview"
  | "committed_live"
  | "committed_sandbox"
  | "errored"
  | "discarded";

export interface DryRunSourceInput {
  kind: "session" | "window" | "custom_message" | "user_wide";
  sessionId?: string;
  messageId?: string;
  customMessage?: string;
  startDate?: string;
  endDate?: string;
  capturedMessageIds?: string[];
  options?: Record<string, any>;
}

export interface DryRunAuditRecord {
  _id: string;
  adminId: string;
  targetUserId: string;
  operation: DryRunOperation;
  source: DryRunSourceInput;
  preview: Record<string, any>;
  status: DryRunStatus;
  requestedAt: string;
  committedAt?: string;
  appliedResult?: Record<string, any>;
  errorMessage?: string;
  previewTruncated?: boolean;
}

// ─── AI Session Inspector types ─────────────────────────────

export interface AILayerDecision {
  name: string;
  included: boolean;
  tokens?: number;
  reason?: string;
}

export interface AITrace {
  _id: string;
  turnId?: string | null;
  parentTraceId?: string | null;
  userId: string;
  sessionId?: string | null;
  messageId?: string | null;
  workflow: "chat" | "thinking" | "auxiliary";
  feature: string;
  sourceService?: string;
  startedAt: string;
  endedAt?: string | null;
  durationMs?: number | null;
  systemPrompt?: string;
  systemPromptTruncated?: boolean;
  userMessage?: string;
  historyLength?: number;
  responseText?: string;
  responseTextTruncated?: boolean;
  tokens?: { prompt: number; completion: number; total: number };
  model?: string;
  provider?: string;
  layerDecisions?: AILayerDecision[];
  async: boolean;
  status: "running" | "ok" | "error";
  error?: string | null;
  langchainRunId?: string;
  metadata?: Record<string, unknown>;
}

export interface AISessionSummary {
  sessionId: string;
  sessionTitle: string;
  turnCount: number;
  traceCount: number;
  totalTokens: number;
  errorCount: number;
  lastTraceAt: string;
}

export interface AITurnSummary {
  turnId: string;
  startedAt: string;
  userMessage: string;
  foreground: {
    workflow: AITrace["workflow"];
    feature: string;
    model?: string;
    provider?: string;
    durationMs?: number | null;
    tokens?: AITrace["tokens"];
    status: AITrace["status"];
  };
  tailCount: number;
  tailWorkflows: string[];
  totalTokens: number;
  hasError: boolean;
}

export interface AIThinkingRecordLite {
  _id: string;
  analysis?: string;
  subconscious?: string;
  topics?: string[];
  sentiment?: string;
  strategy?: string;
  goals?: Array<{ goal: string; priority?: number; progress?: number }>;
  timestamp: string;
}

export interface AIActionLogLite {
  _id: string;
  actionId: string;
  actionName: string;
  status: string;
  executedAt: string;
  parameters?: Record<string, unknown>;
  result?: unknown;
  error?: string;
}

export interface AITurnBundle {
  turnId: string;
  sessionId?: string | null;
  userMessage: string;
  /** When the user message was sent — the anchor for the turn timeline. */
  messageTimestamp?: string | null;
  foreground: AITrace;
  tails: AITrace[];
  thinkingRecords: AIThinkingRecordLite[];
  actionLogs: AIActionLogLite[];
}

export interface AISessionAnalytics {
  summary: {
    totalCalls: number;
    totalTokens: number;
    totalErrors: number;
    errorRate: number;
  };
  byFeature: Array<{
    workflow: AITrace["workflow"];
    feature: string;
    count: number;
    totalTokens: number;
    errors: number;
    errorRate: number;
    p50DurationMs: number;
    p95DurationMs: number;
  }>;
  days: number;
}
