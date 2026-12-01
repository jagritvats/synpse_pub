/**
 * One-time migration script to re-embed existing VectorDocuments with real embeddings.
 * Run: npx ts-node src/scripts/migrate-embeddings.ts
 */
import dotenv from "dotenv";
dotenv.config();

import mongoose from "mongoose";
import { VectorDocument } from "../models/vector-document.model";
import { embeddingService } from "../services/embedding.service";

const BATCH_SIZE = 20;
const BATCH_DELAY_MS = 1000; // Delay between batches to respect API rate limits

async function migrate() {
  const mongoUri =
    process.env.MONGODB_URI || "mongodb://localhost:27017/synapse";
  console.log(`Connecting to MongoDB: ${mongoUri}`);
  await mongoose.connect(mongoUri);

  // Find documents without embeddingProvider (i.e., old random embeddings)
  const total = await VectorDocument.countDocuments({
    embeddingProvider: { $exists: false },
  });
  console.log(`Found ${total} documents to migrate`);

  if (total === 0) {
    console.log("Nothing to migrate.");
    await mongoose.disconnect();
    return;
  }

  if (!embeddingService.isAvailable()) {
    console.error(
      "No embedding provider available. Set GOOGLE_API_KEY or OLLAMA_BASE_URL."
    );
    await mongoose.disconnect();
    process.exit(1);
  }

  let migrated = 0;
  let failed = 0;

  const cursor = VectorDocument.find({
    embeddingProvider: { $exists: false },
  }).cursor();

  let batch: any[] = [];

  for await (const doc of cursor) {
    batch.push(doc);

    if (batch.length >= BATCH_SIZE) {
      const result = await processBatch(batch);
      migrated += result.success;
      failed += result.failed;
      console.log(
        `Progress: ${migrated + failed}/${total} (${migrated} migrated, ${failed} failed)`
      );
      batch = [];
      await delay(BATCH_DELAY_MS);
    }
  }

  // Process remaining batch
  if (batch.length > 0) {
    const result = await processBatch(batch);
    migrated += result.success;
    failed += result.failed;
  }

  console.log(`\nMigration complete: ${migrated} migrated, ${failed} failed out of ${total}`);
  await mongoose.disconnect();
}

async function processBatch(
  docs: any[]
): Promise<{ success: number; failed: number }> {
  const texts = docs.map((d) => d.text);
  const embeddings = await embeddingService.embedTexts(texts);

  let success = 0;
  let failed = 0;

  for (let i = 0; i < docs.length; i++) {
    const embedding = embeddings[i];
    if (embedding) {
      docs[i].embedding = embedding;
      docs[i].embeddingDimension = embedding.length;
      docs[i].embeddingProvider = embeddingService.getProviderName();
      await docs[i].save();
      success++;
    } else {
      failed++;
    }
  }

  return { success, failed };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

migrate().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
