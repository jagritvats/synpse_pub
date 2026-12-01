/**
 * KafkaEventBus — Distributed event bus using KafkaJS.
 *
 * Manages a single Kafka Producer and multiple Consumers (one per consumer group).
 * Provides auto-reconnection, health checks, and manual offset commits
 * for at-least-once delivery guarantees.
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
import type {
  Kafka as KafkaClient,
  KafkaProducer,
  KafkaConsumer,
  KafkaAdmin,
  KafkaMessage,
  EachMessagePayload,
  logLevel as LogLevel,
} from "kafkajs";

const logger = loggerFactory.getLogger("KafkaEventBus");

// KafkaJS constructor — assigned dynamically on initialize()
let KafkaConstructor: typeof KafkaClient | null = null;
let kafkaLogLevel: typeof LogLevel | null = null;

export interface KafkaEventBusConfig {
  brokers: string[];
  clientId?: string;
  connectionTimeout?: number;
  requestTimeout?: number;
  ssl?: boolean;
  sasl?: {
    mechanism: string;
    username: string;
    password: string;
  };
}

interface ConsumerEntry {
  consumer: KafkaConsumer;
  groupId: string;
  topic: string;
}

export class KafkaEventBus implements IEventBus {
  private kafka: KafkaClient | null = null;
  private producer: KafkaProducer | null = null;
  private consumers: ConsumerEntry[] = [];
  private connected = false;
  private consecutiveFailures = 0;
  private static readonly MAX_FAILURES = 3;

  constructor(private config: KafkaEventBusConfig) {}

  /**
   * Initialize Kafka client and producer.
   * Must be called before publish/subscribe.
   * Returns false if kafkajs is not installed or connection fails.
   */
  async initialize(): Promise<boolean> {
    try {
      // Dynamic import so the system doesn't crash if kafkajs isn't installed
      const kafkajs = await import("kafkajs");
      KafkaConstructor = kafkajs.Kafka as unknown as typeof KafkaClient;
      kafkaLogLevel = kafkajs.logLevel as unknown as typeof LogLevel;
    } catch {
      logger.warn(
        "kafkajs package not found — Kafka features unavailable. Install with: npm install kafkajs"
      );
      return false;
    }

    try {
      this.kafka = new (KafkaConstructor as any)({
        clientId: this.config.clientId || "synapse-server",
        brokers: this.config.brokers,
        connectionTimeout: this.config.connectionTimeout || 10000,
        requestTimeout: this.config.requestTimeout || 30000,
        retry: {
          initialRetryTime: 300,
          retries: 10,
          maxRetryTime: 30000,
        },
        ssl: this.config.ssl || undefined,
        sasl: this.config.sasl
          ? {
              mechanism: this.config.sasl.mechanism as any,
              username: this.config.sasl.username,
              password: this.config.sasl.password,
            }
          : undefined,
        logLevel: (kafkaLogLevel as any).WARN,
      });

      this.producer = this.kafka!.producer({
        allowAutoTopicCreation: false,
        idempotent: true,
      } as any);

      await this.producer!.connect();
      this.connected = true;
      this.consecutiveFailures = 0;
      logger.info(
        `Connected to Kafka brokers: ${this.config.brokers.join(", ")}`
      );
      return true;
    } catch (error) {
      logger.error(
        `Failed to connect to Kafka: ${error instanceof Error ? error.message : String(error)}`
      );
      this.connected = false;
      return false;
    }
  }

  async publish<K extends keyof TopicPayloadMap>(
    topic: K | string,
    key: string,
    payload: unknown,
    options?: PublishOptions
  ): Promise<void> {
    if (!this.connected || !this.producer) {
      throw new Error("KafkaEventBus is not connected");
    }

    const headers: Record<string, string> = {
      ...(options?.headers || {}),
      "x-timestamp": new Date().toISOString(),
    };

    if (options?.idempotencyKey) {
      headers["x-idempotency-key"] = options.idempotencyKey;
    }

    try {
      await this.producer.send({
        topic: topic as string,
        messages: [
          {
            key,
            value: JSON.stringify(payload),
            headers: Object.fromEntries(
              Object.entries(headers).map(([k, v]) => [k, Buffer.from(v)])
            ),
          },
        ],
      });
      this.consecutiveFailures = 0;
    } catch (error) {
      this.consecutiveFailures++;
      if (this.consecutiveFailures >= KafkaEventBus.MAX_FAILURES) {
        logger.error(
          `${this.consecutiveFailures} consecutive publish failures — marking as unhealthy`
        );
        this.connected = false;
      }
      throw error;
    }
  }

  async subscribe(
    topic: string,
    groupId: string,
    handler: EventHandler,
    options?: SubscribeOptions
  ): Promise<void> {
    if (!this.kafka) {
      throw new Error("KafkaEventBus is not initialized");
    }

    const consumer = this.kafka.consumer({
      groupId,
      sessionTimeout: 30000,
      heartbeatInterval: 3000,
    } as any);

    await consumer.connect();
    await consumer.subscribe({
      topic,
      fromBeginning: options?.fromBeginning ?? false,
    });

    await consumer.run({
      autoCommit: false,
      eachMessage: async ({ topic: msgTopic, partition, message }: EachMessagePayload) => {
        // Parse headers (Buffer → string)
        const headers: Record<string, string> = {};
        if (message.headers) {
          for (const [k, v] of Object.entries(message.headers)) {
            headers[k] = v ? v.toString("utf-8") : "";
          }
        }

        // Parse value with poison pill protection
        let parsedValue: unknown = null;
        if (message.value) {
          try {
            parsedValue = JSON.parse(message.value.toString("utf-8"));
          } catch (parseError) {
            logger.error(
              `Corrupt message (invalid JSON) in topic=${msgTopic} partition=${partition} offset=${message.offset} — skipping`
            );
            // Commit offset to skip poison pill — don't retry forever
            await consumer.commitOffsets([
              {
                topic: msgTopic,
                partition,
                offset: (BigInt(message.offset) + 1n).toString(),
              },
            ]);
            return;
          }
        }

        const eventMessage: EventMessage = {
          key: message.key ? message.key.toString("utf-8") : "",
          value: parsedValue,
          headers,
          topic: msgTopic,
          partition,
          offset: message.offset,
          timestamp: message.timestamp || new Date().toISOString(),
        };

        try {
          await handler(eventMessage);
          // Commit offset after successful processing (at-least-once)
          await consumer.commitOffsets([
            {
              topic: msgTopic,
              partition,
              offset: (BigInt(message.offset) + 1n).toString(),
            },
          ]);
        } catch (error) {
          logger.error(
            `Consumer error [${groupId}] topic=${msgTopic} partition=${partition} offset=${message.offset}: ${error instanceof Error ? error.message : String(error)}`
          );
          // Don't commit — message will be retried on next poll
          throw error;
        }
      },
    });

    this.consumers.push({ consumer, groupId, topic });
    logger.info(`Consumer [${groupId}] subscribed to topic ${topic}`);
  }

  isHealthy(): boolean {
    return this.connected;
  }

  /**
   * Check cluster health via admin API.
   * Used by EventBusFactory for periodic health checks.
   */
  async checkClusterHealth(): Promise<boolean> {
    if (!this.kafka) return false;
    const admin = this.kafka.admin();
    try {
      await admin.connect();
      await admin.describeCluster();
      this.connected = true;
      this.consecutiveFailures = 0;
      return true;
    } catch {
      return false;
    } finally {
      try {
        await admin.disconnect();
      } catch {
        // Ignore disconnect errors — connection will be GC'd
      }
    }
  }

  async shutdown(): Promise<void> {
    logger.info("Shutting down KafkaEventBus...");

    // Disconnect consumers first
    for (const { consumer, groupId } of this.consumers) {
      try {
        await consumer.disconnect();
        logger.info(`Consumer [${groupId}] disconnected`);
      } catch (error) {
        logger.error(
          `Error disconnecting consumer [${groupId}]: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    this.consumers = [];

    // Disconnect producer
    if (this.producer) {
      try {
        await this.producer.disconnect();
        logger.info("Producer disconnected");
      } catch (error) {
        logger.error(
          `Error disconnecting producer: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    this.connected = false;
    logger.info("KafkaEventBus shut down complete");
  }
}
