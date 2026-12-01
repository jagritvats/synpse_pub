/**
 * SyncEventBus — In-process event bus fallback.
 *
 * When Kafka is unavailable or disabled (KAFKA_ENABLED=false), this provides
 * identical behavior to the current codebase: handlers execute in-process,
 * fire-and-forget, with errors caught and logged.
 *
 * This is NOT a degradation — it's how the system works today.
 */

import {
  IEventBus,
  EventHandler,
  EventMessage,
  PublishOptions,
  SubscribeOptions,
  TopicPayloadMap,
} from "./event-bus.interface";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("SyncEventBus");

export class SyncEventBus implements IEventBus {
  private handlers: Map<string, Set<EventHandler>> = new Map();
  private running = true;

  async publish<K extends keyof TopicPayloadMap>(
    topic: K | string,
    key: string,
    payload: unknown,
    options?: PublishOptions
  ): Promise<void> {
    if (!this.running) {
      logger.warn(`Publish to ${String(topic)} rejected — SyncEventBus is shut down`);
      return;
    }

    const topicStr = topic as string;
    const handlers = this.handlers.get(topicStr);
    if (!handlers || handlers.size === 0) {
      // No subscribers — silently discard (same as current setTimeout with no handler)
      return;
    }

    const message: EventMessage = {
      key,
      value: payload,
      headers: options?.headers || {},
      topic: topicStr,
      partition: 0,
      offset: "-1",
      timestamp: new Date().toISOString(),
    };

    // Fire-and-forget: invoke all handlers without awaiting.
    // This matches the current setTimeout(..., 0) behavior exactly.
    for (const handler of handlers) {
      setImmediate(async () => {
        try {
          // Guard against post-shutdown execution
          if (!this.running) return;
          await handler(message);
        } catch (error) {
          logger.error(
            `Handler error for topic ${topicStr}: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      });
    }
  }

  async subscribe(
    topic: string,
    groupId: string,
    handler: EventHandler,
    _options?: SubscribeOptions
  ): Promise<void> {
    // In sync mode, groupId is ignored — all handlers receive all messages.
    // This is fine because in single-process mode there's no consumer group concept.
    if (!this.handlers.has(topic)) {
      this.handlers.set(topic, new Set());
    }
    this.handlers.get(topic)!.add(handler);
    logger.info(`Subscribed handler to topic ${topic} (group: ${groupId})`);
  }

  isHealthy(): boolean {
    // SyncEventBus is always "healthy" — it's in-process
    return this.running;
  }

  async shutdown(): Promise<void> {
    this.running = false;
    this.handlers.clear();
    logger.info("SyncEventBus shut down");
  }
}
