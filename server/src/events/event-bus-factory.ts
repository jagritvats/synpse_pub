/**
 * EventBusFactory — Creates and manages the active EventBus instance.
 *
 * Handles:
 * - Selecting KafkaEventBus or SyncEventBus based on config and health
 * - Health checking Kafka every 30s
 * - Automatic switchover to SyncEventBus on Kafka failure
 * - Buffering events during Kafka downtime for replay on recovery
 * - Transparent fallback: callers never know which bus is active
 */

import {
  IEventBus,
  EventHandler,
  PublishOptions,
  SubscribeOptions,
  TopicPayloadMap,
} from "./event-bus.interface";
import { SyncEventBus } from "./sync-event-bus";
import { KafkaEventBus, KafkaEventBusConfig } from "./kafka-event-bus";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("EventBusFactory");

interface BufferedEvent {
  topic: string;
  key: string;
  payload: unknown;
  options?: PublishOptions;
  bufferedAt: number;
}

interface SubscriptionRecord {
  topic: string;
  groupId: string;
  handler: EventHandler;
  options?: SubscribeOptions;
}

export class EventBusFactory implements IEventBus {
  private syncBus: SyncEventBus;
  private kafkaBus: KafkaEventBus | null = null;
  private activeBus: IEventBus;
  private healthCheckInterval: ReturnType<typeof setInterval> | null = null;
  private kafkaEnabled: boolean;

  /** Bounded buffer for events produced while Kafka is down */
  private buffer: BufferedEvent[] = [];
  private static readonly MAX_BUFFER_SIZE = 10000;

  /** Track subscriptions so they can be registered on both buses */
  private subscriptions: SubscriptionRecord[] = [];

  /** Health check state */
  private consecutiveHealthyChecks = 0;
  private static readonly HEALTHY_THRESHOLD = 3;
  private static readonly HEALTH_CHECK_INTERVAL_MS = 30000;

  /** Shutdown and switchover guards */
  private shuttingDown = false;
  private switching = false;

  constructor(kafkaConfig?: KafkaEventBusConfig & { enabled?: boolean }) {
    this.syncBus = new SyncEventBus();
    this.kafkaEnabled = kafkaConfig?.enabled ?? false;

    if (this.kafkaEnabled && kafkaConfig) {
      this.kafkaBus = new KafkaEventBus(kafkaConfig);
    }

    // Start with SyncEventBus — Kafka will be promoted after successful init
    this.activeBus = this.syncBus;
  }

  /**
   * Initialize the EventBus. Attempts Kafka connection if enabled.
   * Always succeeds — falls back to SyncEventBus on Kafka failure.
   */
  async initialize(): Promise<void> {
    if (!this.kafkaEnabled || !this.kafkaBus) {
      logger.info("Kafka disabled — using SyncEventBus (in-process mode)");
      return;
    }

    logger.info("Attempting Kafka connection...");
    const connected = await this.kafkaBus.initialize();

    if (connected) {
      this.activeBus = this.kafkaBus;
      logger.info("Kafka connected — using KafkaEventBus");

      // Re-register all subscriptions on KafkaEventBus
      for (const sub of this.subscriptions) {
        try {
          await this.kafkaBus.subscribe(
            sub.topic,
            sub.groupId,
            sub.handler,
            sub.options
          );
        } catch (error) {
          logger.error(
            `Failed to register Kafka subscription for ${sub.topic}: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    } else {
      logger.warn(
        "Kafka connection failed — using SyncEventBus (will retry in background)"
      );
    }

    // Start health check loop
    this.startHealthCheck();
  }

  async publish<K extends keyof TopicPayloadMap>(
    topic: K | string,
    key: string,
    payload: unknown,
    options?: PublishOptions
  ): Promise<void> {
    // Guard: reject publishes during shutdown
    if (this.shuttingDown) {
      logger.warn(`Publish to ${String(topic)} rejected — EventBus is shutting down`);
      return;
    }

    // Guard: during switchover, route to sync + buffer to preserve ordering
    if (this.switching) {
      await this.syncBus.publish(topic as string, key, payload, options);
      this.bufferEvent(topic as string, key, payload, options);
      return;
    }

    // If using Kafka, try to publish; on failure, fall back to sync + buffer
    if (this.activeBus === this.kafkaBus) {
      try {
        await this.kafkaBus!.publish(topic, key, payload, options);
        return;
      } catch (error) {
        logger.warn(
          `Kafka publish failed for ${String(topic)}, falling back to sync: ${error instanceof Error ? error.message : String(error)}`
        );
        this.switchToSync();
        this.bufferEvent(topic as string, key, payload, options);
        // Still execute via SyncEventBus so the handler runs in-process
        await this.syncBus.publish(topic as string, key, payload, options);
        return;
      }
    }

    // Using SyncEventBus — execute in-process
    await this.syncBus.publish(topic as string, key, payload, options);

    // If Kafka is enabled but currently down, buffer for replay
    if (this.kafkaEnabled && this.kafkaBus && !this.kafkaBus.isHealthy()) {
      this.bufferEvent(topic as string, key, payload, options);
    }
  }

  async subscribe(
    topic: string,
    groupId: string,
    handler: EventHandler,
    options?: SubscribeOptions
  ): Promise<void> {
    // Deduplicate: same topic+groupId replaces existing subscription
    const existingIdx = this.subscriptions.findIndex(
      (s) => s.topic === topic && s.groupId === groupId
    );
    if (existingIdx >= 0) {
      this.subscriptions[existingIdx] = { topic, groupId, handler, options };
    } else {
      this.subscriptions.push({ topic, groupId, handler, options });
    }

    // Always register on SyncEventBus (fallback path)
    await this.syncBus.subscribe(topic, groupId, handler, options);

    // If Kafka is active, also register there
    if (this.activeBus === this.kafkaBus && this.kafkaBus) {
      try {
        await this.kafkaBus.subscribe(topic, groupId, handler, options);
      } catch (error) {
        logger.error(
          `Failed to subscribe to Kafka topic ${topic} (group ${groupId}): ${error instanceof Error ? error.message : String(error)}`
        );
        // SyncEventBus subscription is already in place as fallback
      }
    }
  }

  isHealthy(): boolean {
    if (this.activeBus === this.kafkaBus) {
      return this.kafkaBus?.isHealthy() ?? false;
    }
    return this.syncBus.isHealthy();
  }

  /**
   * Returns the current mode for health endpoint reporting.
   */
  getMode(): "kafka" | "sync-fallback" {
    return this.activeBus === this.kafkaBus ? "kafka" : "sync-fallback";
  }

  /**
   * Returns the Kafka connection status for health endpoint.
   */
  getStatus(): "connected" | "degraded" | "disconnected" {
    if (!this.kafkaEnabled) return "disconnected";
    if (this.activeBus === this.kafkaBus && this.kafkaBus?.isHealthy()) {
      return "connected";
    }
    if (this.kafkaBus && this.buffer.length > 0) return "degraded";
    return "disconnected";
  }

  getBufferSize(): number {
    return this.buffer.length;
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;

    // Stop health check
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = null;
    }

    // Shutdown both buses
    if (this.kafkaBus) {
      await this.kafkaBus.shutdown();
    }
    await this.syncBus.shutdown();

    logger.info(
      `EventBusFactory shut down (${this.buffer.length} buffered events discarded)`
    );
  }

  // ── Private Helpers ──────────────────────────────────────────────

  private switchToSync(): void {
    if (this.activeBus !== this.syncBus) {
      logger.warn("Switching to SyncEventBus (Kafka unavailable)");
      this.activeBus = this.syncBus;
      this.consecutiveHealthyChecks = 0;
    }
  }

  private bufferEvent(
    topic: string,
    key: string,
    payload: unknown,
    options?: PublishOptions
  ): void {
    if (this.buffer.length >= EventBusFactory.MAX_BUFFER_SIZE) {
      // Drop oldest event to make room (newest events are more valuable)
      this.buffer.shift();
      logger.warn(
        `Event buffer full (${EventBusFactory.MAX_BUFFER_SIZE}), dropping oldest event`
      );
    }
    this.buffer.push({
      topic,
      key,
      payload,
      options,
      bufferedAt: Date.now(),
    });
  }

  private startHealthCheck(): void {
    if (!this.kafkaEnabled || !this.kafkaBus) return;

    this.healthCheckInterval = setInterval(async () => {
      try {
        const healthy = await this.kafkaBus!.checkClusterHealth();

        if (healthy) {
          this.consecutiveHealthyChecks++;

          if (
            this.activeBus === this.syncBus &&
            this.consecutiveHealthyChecks >= EventBusFactory.HEALTHY_THRESHOLD
          ) {
            logger.info(
              `Kafka healthy for ${this.consecutiveHealthyChecks} consecutive checks — switching back`
            );
            await this.switchToKafka();
          }
        } else {
          this.consecutiveHealthyChecks = 0;
          if (this.activeBus === this.kafkaBus) {
            this.switchToSync();
          }
        }
      } catch (error) {
        this.consecutiveHealthyChecks = 0;
        logger.debug(
          `Health check error: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }, EventBusFactory.HEALTH_CHECK_INTERVAL_MS);
  }

  private async switchToKafka(): Promise<void> {
    if (!this.kafkaBus) return;

    // Lock: concurrent publishes go to sync + buffer during switchover
    this.switching = true;

    try {
      // Replay buffered events
      if (this.buffer.length > 0) {
        logger.info(
          `Replaying ${this.buffer.length} buffered events to Kafka...`
        );
        const eventsToReplay = [...this.buffer];
        this.buffer = [];

        let replayed = 0;
        let failed = 0;
        for (const event of eventsToReplay) {
          try {
            await this.kafkaBus.publish(
              event.topic,
              event.key,
              event.payload,
              event.options
            );
            replayed++;
          } catch {
            failed++;
            // Re-buffer failed events
            this.bufferEvent(
              event.topic,
              event.key,
              event.payload,
              event.options
            );
          }
        }
        logger.info(
          `Buffer replay complete: ${replayed} replayed, ${failed} re-buffered`
        );

        // If too many replays failed, stay on sync
        if (failed > replayed) {
          logger.warn(
            "Too many replay failures — staying on SyncEventBus"
          );
          return;
        }
      }

      // Re-register subscriptions on Kafka
      for (const sub of this.subscriptions) {
        try {
          await this.kafkaBus.subscribe(
            sub.topic,
            sub.groupId,
            sub.handler,
            sub.options
          );
        } catch (error) {
          logger.error(
            `Failed to re-register subscription ${sub.topic}: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }

      this.activeBus = this.kafkaBus;
      logger.info("Switched back to KafkaEventBus");
    } finally {
      this.switching = false;
    }
  }
}
