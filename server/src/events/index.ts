/**
 * EventBus singleton — the single entry point for all event publishing and subscribing.
 *
 * Usage:
 *   import { eventBus, initializeEventBus } from "./events";
 *
 *   // At startup (after MongoDB connect):
 *   await initializeEventBus();
 *
 *   // Publishing:
 *   await eventBus.publish(TOPICS.CHAT_RESPONSE_COMPLETED, userId, payload);
 *
 *   // Subscribing (at startup):
 *   await eventBus.subscribe(TOPICS.CHAT_RESPONSE_COMPLETED, "synapse-thinking", handler);
 */

import { EventBusFactory } from "./event-bus-factory";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("EventBus");

// Create factory with config from environment
function createEventBus(): EventBusFactory {
  const kafkaEnabled = process.env.KAFKA_ENABLED === "true";
  const brokers = (process.env.KAFKA_BROKERS || "localhost:9092")
    .split(",")
    .map((b) => b.trim());

  const config = kafkaEnabled
    ? {
        enabled: true,
        brokers,
        clientId: "synapse-server",
        connectionTimeout: 10000,
        requestTimeout: 30000,
        ssl: process.env.KAFKA_SSL === "true",
        sasl:
          process.env.KAFKA_SASL_MECHANISM &&
          process.env.KAFKA_SASL_USERNAME &&
          process.env.KAFKA_SASL_PASSWORD
            ? {
                mechanism: process.env.KAFKA_SASL_MECHANISM,
                username: process.env.KAFKA_SASL_USERNAME,
                password: process.env.KAFKA_SASL_PASSWORD,
              }
            : undefined,
      }
    : { enabled: false, brokers: [] as string[] };

  return new EventBusFactory(config);
}

/** Singleton EventBus instance */
export const eventBus = createEventBus();

/**
 * Initialize the EventBus. Call once at server startup after MongoDB connects.
 * This attempts Kafka connection if enabled, falling back to sync mode on failure.
 */
export async function initializeEventBus(): Promise<void> {
  logger.info("Initializing EventBus...");
  await eventBus.initialize();
  logger.info(
    `EventBus ready (mode: ${eventBus.getMode()}, status: ${eventBus.getStatus()})`
  );
}

/**
 * Gracefully shut down the EventBus. Call during server shutdown.
 */
export async function shutdownEventBus(): Promise<void> {
  logger.info("Shutting down EventBus...");
  await eventBus.shutdown();
}

// Re-export types and constants for convenience
export { TOPICS } from "./topics";
export type { TopicName } from "./topics";
export type {
  IEventBus,
  EventHandler,
  EventMessage,
  PublishOptions,
  SubscribeOptions,
  RetryConfig,
  ConsumerConfig,
  TopicPayloadMap,
} from "./event-bus.interface";
export type * from "./schemas";
