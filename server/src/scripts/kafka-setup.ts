/**
 * Kafka topic creation script.
 * Creates all topics with correct partition counts and retention policies.
 * Idempotent — safe to re-run.
 *
 * Usage:
 *   npx ts-node src/scripts/kafka-setup.ts
 */

import dotenv from "dotenv";
dotenv.config();

async function main() {
  const brokers = (process.env.KAFKA_BROKERS || "localhost:9092")
    .split(",")
    .map((b) => b.trim());

  let Kafka: any;
  try {
    const kafkajs = await import("kafkajs");
    Kafka = kafkajs.Kafka;
  } catch {
    console.error(
      "kafkajs is not installed. Run: npm install kafkajs"
    );
    process.exit(1);
  }

  // Import topic configs
  const { TOPIC_CONFIGS, dlqTopic } = await import("../events/topics");

  const kafka = new Kafka({
    clientId: "synapse-topic-setup",
    brokers,
  });

  const admin = kafka.admin();
  await admin.connect();
  console.log(`Connected to Kafka at ${brokers.join(", ")}`);

  // Get existing topics
  const existingTopics = await admin.listTopics();
  console.log(`Existing topics: ${existingTopics.length}`);

  // Build list of topics to create (including DLQs)
  const topicsToCreate: Array<{
    topic: string;
    numPartitions: number;
    replicationFactor: number;
    configEntries: Array<{ name: string; value: string }>;
  }> = [];

  for (const config of TOPIC_CONFIGS) {
    // Main topic
    if (!existingTopics.includes(config.topic)) {
      topicsToCreate.push({
        topic: config.topic,
        numPartitions: config.numPartitions,
        replicationFactor: 1, // Single broker for dev
        configEntries: [
          {
            name: "retention.ms",
            value: config.retentionMs.toString(),
          },
          {
            name: "cleanup.policy",
            value: "delete",
          },
        ],
      });
    }

    // DLQ topic (1 partition, 30d retention)
    const dlq = dlqTopic(config.topic);
    if (!existingTopics.includes(dlq)) {
      topicsToCreate.push({
        topic: dlq,
        numPartitions: 1,
        replicationFactor: 1,
        configEntries: [
          {
            name: "retention.ms",
            value: (30 * 24 * 60 * 60 * 1000).toString(), // 30 days
          },
          {
            name: "cleanup.policy",
            value: "delete",
          },
        ],
      });
    }
  }

  if (topicsToCreate.length === 0) {
    console.log("All topics already exist. Nothing to create.");
  } else {
    console.log(`Creating ${topicsToCreate.length} topics...`);
    await admin.createTopics({ topics: topicsToCreate });

    for (const t of topicsToCreate) {
      console.log(
        `  ✓ ${t.topic} (${t.numPartitions} partitions)`
      );
    }
    console.log("Topic creation complete.");
  }

  await admin.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error("Topic setup failed:", err);
  process.exit(1);
});
