/**
 * EventBus abstraction for async event processing.
 * Two implementations: KafkaEventBus (distributed) and SyncEventBus (in-process fallback).
 */

import { TOPICS } from "./topics";
import type {
  ChatResponseCompletedEvent,
  SessionTitleEvent,
  ThinkingCompletedEvent,
  MemoryCreateEvent,
  MemoryLinkEvent,
  MemoryAccessEvent,
  EmbeddingRequestEvent,
  CompanionStateUpdateEvent,
  SocialMatchmakingTriggerEvent,
  SocialConnectionEvent,
  ActivityEvent,
  TelegramScheduledSendEvent,
  TelegramOutboundEvent,
  TokenUsageEvent,
  ScheduledTriggerEvent,
} from "./schemas";

// ── Topic → Payload type mapping ─────────────────────────────────

/**
 * Maps each topic constant to its strongly-typed event payload.
 * Used by publish() to enforce correct payloads at compile time.
 */
export interface TopicPayloadMap {
  [TOPICS.CHAT_RESPONSE_COMPLETED]: ChatResponseCompletedEvent;
  [TOPICS.CHAT_SESSION_TITLE]: SessionTitleEvent;
  [TOPICS.THINKING_COMPLETED]: ThinkingCompletedEvent;
  [TOPICS.MEMORY_CREATE]: MemoryCreateEvent;
  [TOPICS.MEMORY_LINK]: MemoryLinkEvent;
  [TOPICS.MEMORY_ACCESS]: MemoryAccessEvent;
  [TOPICS.EMBEDDING_REQUEST]: EmbeddingRequestEvent;
  [TOPICS.COMPANION_STATE_UPDATE]: CompanionStateUpdateEvent;
  [TOPICS.SOCIAL_MATCHMAKING_TRIGGER]: SocialMatchmakingTriggerEvent;
  [TOPICS.SOCIAL_CONNECTION_EVENT]: SocialConnectionEvent;
  [TOPICS.ACTIVITY_EVENT]: ActivityEvent;
  [TOPICS.TELEGRAM_SCHEDULED_SEND]: TelegramScheduledSendEvent;
  [TOPICS.TELEGRAM_OUTBOUND]: TelegramOutboundEvent;
  [TOPICS.USAGE_TOKEN]: TokenUsageEvent;
  [TOPICS.SCHEDULED_TRIGGER]: ScheduledTriggerEvent;
}

// ── Core types ───────────────────────────────────────────────────

export interface PublishOptions {
  /** Idempotency key to prevent duplicate processing */
  idempotencyKey?: string;
  /** Custom headers attached to the event */
  headers?: Record<string, string>;
}

export interface SubscribeOptions {
  /** Start consuming from the beginning of the topic (default: false, latest) */
  fromBeginning?: boolean;
  /** Number of messages to process in a batch (for batch consumers) */
  batchSize?: number;
  /** Max concurrent message handlers (default: 1) */
  concurrency?: number;
}

export interface EventMessage<T = unknown> {
  key: string;
  value: T;
  headers: Record<string, string>;
  topic: string;
  /** Kafka partition (0 for SyncEventBus) */
  partition: number;
  /** Kafka offset ("-1" for SyncEventBus) */
  offset: string;
  timestamp: string;
}

export type EventHandler = (message: EventMessage) => Promise<void>;

export interface RetryConfig {
  maxRetries: number;
  backoffType: "fixed" | "exponential";
  backoffMs: number;
  /** DLQ topic to publish to after max retries exhausted */
  dlqTopic?: string;
}

export interface ConsumerConfig {
  topic: string;
  groupId: string;
  handler: EventHandler;
  options?: SubscribeOptions;
  retry?: RetryConfig;
}

export interface IEventBus {
  /**
   * Publish a typed event to a known topic.
   * Enforces that the payload matches the topic's schema at compile time.
   */
  publish<K extends keyof TopicPayloadMap>(
    topic: K,
    key: string,
    payload: TopicPayloadMap[K],
    options?: PublishOptions
  ): Promise<void>;

  /**
   * Publish to a dynamic/unknown topic (e.g., DLQ topics).
   * Payload is typed as `unknown` — caller must ensure correctness.
   */
  publish(
    topic: string,
    key: string,
    payload: unknown,
    options?: PublishOptions
  ): Promise<void>;

  /**
   * Subscribe a handler to a topic.
   * In Kafka mode: creates a consumer in the given group.
   * In Sync mode: registers handler in-process.
   */
  subscribe(
    topic: string,
    groupId: string,
    handler: EventHandler,
    options?: SubscribeOptions
  ): Promise<void>;

  /** Whether the event bus is connected and healthy */
  isHealthy(): boolean;

  /** Gracefully shut down all producers and consumers */
  shutdown(): Promise<void>;
}
