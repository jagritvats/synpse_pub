/**
 * Kafka topic constants.
 * All topics use dot-notation namespacing: synapse.<domain>.<event>
 */

export const TOPICS = {
  // ── Chat Pipeline ──────────────────────────────────────────────
  /** Fan-out trigger after a chat response is generated and saved */
  CHAT_RESPONSE_COMPLETED: "synapse.chat.response.completed",
  /** Session title generation request */
  CHAT_SESSION_TITLE: "synapse.chat.session.title",

  // ── Async AI Analysis ──────────────────────────────────────────
  /** Emitted after thinking loop completes (psychology + goals + strategy) */
  THINKING_COMPLETED: "synapse.thinking.completed",

  // ── Memory Operations ──────────────────────────────────────────
  /** Request to create a new memory */
  MEMORY_CREATE: "synapse.memory.create",
  /** Request to link related memories via vector similarity */
  MEMORY_LINK: "synapse.memory.link",
  /** Batch record memory access (lastAccessed, accessCount) */
  MEMORY_ACCESS: "synapse.memory.access",
  /** Request to generate an embedding vector */
  EMBEDDING_REQUEST: "synapse.embedding.request",

  // ── State Management ───────────────────────────────────────────
  /** Companion state update (emotion, thought, goal, focusArea) */
  COMPANION_STATE_UPDATE: "synapse.companion.state.update",

  // ── Social & Activity ──────────────────────────────────────────
  /** Trigger matchmaking algorithm */
  SOCIAL_MATCHMAKING_TRIGGER: "synapse.social.matchmaking.trigger",
  /** Social connection event (request, accept, reject, block) */
  SOCIAL_CONNECTION_EVENT: "synapse.social.connection.event",
  /** Social message sent between connected users */
  SOCIAL_MESSAGE_SENT: "synapse.social.message.sent",
  /** Activity lifecycle event (start, end, message, softLeave) */
  ACTIVITY_EVENT: "synapse.activity.event",

  // ── Telegram ───────────────────────────────────────────────────
  /** Scheduled proactive message to send via Telegram */
  TELEGRAM_SCHEDULED_SEND: "synapse.telegram.scheduled.send",
  /** General outbound Telegram message */
  TELEGRAM_OUTBOUND: "synapse.telegram.outbound",

  // ── Observability & Billing ────────────────────────────────────
  /** Token usage recording */
  USAGE_TOKEN: "synapse.usage.token",

  // ── Scheduled Tasks ────────────────────────────────────────────
  /** Cron-driven scheduled task trigger (replaces all setInterval calls) */
  SCHEDULED_TRIGGER: "synapse.scheduled.trigger",
} as const;

export type TopicName = (typeof TOPICS)[keyof typeof TOPICS];

/**
 * DLQ topic name for a given topic.
 */
export function dlqTopic(topic: string): string {
  return `synapse.dlq.${topic.replace(/^synapse\./, "")}`;
}

/**
 * Topic configuration for the Kafka setup script.
 * Defines partition counts and retention per topic.
 */
export interface TopicConfig {
  topic: string;
  numPartitions: number;
  /** Retention in milliseconds */
  retentionMs: number;
}

const DAY = 24 * 60 * 60 * 1000;

export const TOPIC_CONFIGS: TopicConfig[] = [
  // Chat Pipeline
  { topic: TOPICS.CHAT_RESPONSE_COMPLETED, numPartitions: 6, retentionMs: 3 * DAY },
  { topic: TOPICS.CHAT_SESSION_TITLE, numPartitions: 3, retentionMs: 1 * DAY },

  // Async AI Analysis
  { topic: TOPICS.THINKING_COMPLETED, numPartitions: 3, retentionMs: 1 * DAY },

  // Memory Operations
  { topic: TOPICS.MEMORY_CREATE, numPartitions: 6, retentionMs: 7 * DAY },
  { topic: TOPICS.MEMORY_LINK, numPartitions: 3, retentionMs: 3 * DAY },
  { topic: TOPICS.MEMORY_ACCESS, numPartitions: 3, retentionMs: 1 * DAY },
  { topic: TOPICS.EMBEDDING_REQUEST, numPartitions: 4, retentionMs: 1 * DAY },

  // State Management
  { topic: TOPICS.COMPANION_STATE_UPDATE, numPartitions: 4, retentionMs: 3 * DAY },

  // Social & Activity
  { topic: TOPICS.SOCIAL_MATCHMAKING_TRIGGER, numPartitions: 1, retentionMs: 1 * DAY },
  { topic: TOPICS.SOCIAL_CONNECTION_EVENT, numPartitions: 3, retentionMs: 7 * DAY },
  { topic: TOPICS.SOCIAL_MESSAGE_SENT, numPartitions: 3, retentionMs: 3 * DAY },
  { topic: TOPICS.ACTIVITY_EVENT, numPartitions: 4, retentionMs: 3 * DAY },

  // Telegram
  { topic: TOPICS.TELEGRAM_SCHEDULED_SEND, numPartitions: 3, retentionMs: 3 * DAY },
  { topic: TOPICS.TELEGRAM_OUTBOUND, numPartitions: 3, retentionMs: 1 * DAY },

  // Observability & Billing
  { topic: TOPICS.USAGE_TOKEN, numPartitions: 4, retentionMs: 30 * DAY },

  // Scheduled Tasks
  { topic: TOPICS.SCHEDULED_TRIGGER, numPartitions: 1, retentionMs: 1 * DAY },
];
