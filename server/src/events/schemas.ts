/**
 * TypeScript interfaces for all Kafka event payloads.
 * These define the contract between producers and consumers.
 */

// ── Chat Pipeline ────────────────────────────────────────────────

export interface ChatResponseCompletedEvent {
  userId: string;
  sessionId: string;
  userMessageId: string;
  assistantMessageId: string;
  userMessageText: string;
  assistantMessageText: string;
  model: string;
  provider: string;
  tokenUsage?: {
    prompt?: number;
    completion?: number;
    total?: number;
  };
  activityId?: string;
  activityType?: string;
  timestamp: string;
}

export interface SessionTitleEvent {
  userId: string;
  sessionId: string;
  /** First few messages to derive a title from */
  messagesContent: string[];
}

// ── Async AI Analysis ────────────────────────────────────────────

export interface ThinkingCompletedEvent {
  userId: string;
  sessionId: string;
  thinkingRecordId: string;
  analysis: string;
  subconscious?: string;
  strategy?: string;
  goalUpdates?: Array<{ goal: string; priority: number; progress: number }>;
  topics?: string[];
  sentiment?: "positive" | "negative" | "neutral";
  timestamp: string;
}

// ── Memory Operations ────────────────────────────────────────────

export interface MemoryCreateEvent {
  userId: string;
  text: string;
  type: string;
  source: string;
  metadata?: Record<string, any>;
  importance?: number;
  category?: string;
  idempotencyKey: string;
}

export interface MemoryLinkEvent {
  userId: string;
  memoryId: string;
  text: string;
}

export interface MemoryAccessEvent {
  memoryIds: string[];
}

export interface EmbeddingRequestEvent {
  requestId: string;
  userId: string;
  text: string;
  sourceType: "memory" | "document";
  sourceId: string;
}

// ── State Management ─────────────────────────────────────────────

export interface CompanionStateUpdateEvent {
  userId: string;
  updateType: "emotion" | "thought" | "thoughtLoop" | "goal" | "focusArea";
  payload: Record<string, any>;
  timestamp: string;
}

// ── Social & Activity ────────────────────────────────────────────

export interface SocialMatchmakingTriggerEvent {
  triggeredAt: string;
  triggerType: "scheduled" | "manual";
}

export interface SocialConnectionEvent {
  eventType: "request" | "accept" | "reject" | "block";
  userA: string;
  userB: string;
  connectionId?: string;
  timestamp: string;
}

export interface SocialMessageSentEvent {
  senderId: string;
  recipientId: string;
  messageId: string;
  conversationId: string;
  contentPreview: string;
  timestamp: string;
}

export interface ActivityEvent {
  eventType: "start" | "end" | "message" | "softLeave";
  userId: string;
  sessionId: string;
  activityId: string;
  activityType?: string;
  metadata?: Record<string, any>;
  timestamp: string;
}

// ── Telegram ─────────────────────────────────────────────────────

export interface TelegramScheduledSendEvent {
  userId: string;
  chatId: string;
  messageType: string;
  scheduledAt: string;
  content?: string;
  metadata?: Record<string, any>;
  idempotencyKey: string;
}

export interface TelegramOutboundEvent {
  userId: string;
  chatId: string;
  message: string;
  replyToMessageId?: number;
  metadata?: Record<string, any>;
}

// ── Observability & Billing ──────────────────────────────────────

export interface TokenUsageEvent {
  userId: string;
  sessionId?: string;
  model: string;
  provider: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens: number;
  endpoint: string;
  timestamp: string;
}

// ── Scheduled Tasks ──────────────────────────────────────────────

export type ScheduledTaskType =
  | "matchmaking"
  | "connectionStrength"
  | "archiveThoughts"
  | "summaryCacheCleanup"
  | "thinkingCacheCleanup"
  | "sseCleanup"
  | "telegramScheduledCheck"
  | "memoryPruning";

export interface ScheduledTriggerEvent {
  taskType: ScheduledTaskType;
  scheduledAt: string;
  /** Unique ID to prevent duplicate execution */
  executionId: string;
}
