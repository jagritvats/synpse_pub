/**
 * One-time migration script to copy V1 Memory documents to V2 MemoryV2 collection.
 * Also migrates existing relatedMemories[] entries to MemoryAssociation collection.
 *
 * Non-destructive: V1 Memory collection is NOT modified.
 *
 * Run: npx ts-node src/scripts/migrate-memories-v2.ts
 */
import dotenv from "dotenv";
dotenv.config();

import mongoose from "mongoose";
import { Memory, IMemory } from "../models/memory.model";
import {
  MemoryV2,
  v1ToV2,
  AssociationRelationType,
} from "../models/memory-v2.model";
import { MemoryAssociation } from "../models/memory-association.model";

const BATCH_SIZE = 100;

async function migrate() {
  const mongoUri =
    process.env.MONGODB_URI || "mongodb://localhost:27017/synapse";
  console.log(`Connecting to MongoDB: ${mongoUri}`);
  await mongoose.connect(mongoUri);

  // --- Phase 1: Migrate Memory → MemoryV2 ---
  const totalMemories = await Memory.countDocuments({});
  const alreadyMigrated = await MemoryV2.countDocuments({});
  console.log(
    `\nFound ${totalMemories} V1 memories, ${alreadyMigrated} already in V2`
  );

  let processed = 0;
  let created = 0;
  let skipped = 0;
  let errors = 0;

  // Process in batches using cursor for memory efficiency
  const cursor = Memory.find({}).lean().cursor({ batchSize: BATCH_SIZE });

  for await (const v1Memory of cursor) {
    processed++;

    try {
      // Check if already migrated (by _id)
      const existing = await MemoryV2.findById(v1Memory._id).lean().exec();
      if (existing) {
        skipped++;
        continue;
      }

      const v2Data = v1ToV2(v1Memory as IMemory);

      const v2Doc = new MemoryV2({
        ...v2Data,
        _id: v1Memory._id, // Preserve original _id
        createdAt: v1Memory.createdAt || new Date(),
      });

      await v2Doc.save();
      created++;
    } catch (error: any) {
      if (error?.code === 11000) {
        skipped++; // Duplicate key = already exists
      } else {
        errors++;
        console.error(
          `Error migrating memory ${v1Memory._id}: ${error.message}`
        );
      }
    }

    if (processed % 100 === 0) {
      console.log(
        `  Progress: ${processed}/${totalMemories} (created: ${created}, skipped: ${skipped}, errors: ${errors})`
      );
    }
  }

  console.log(
    `\nMemory migration complete: ${created} created, ${skipped} skipped, ${errors} errors out of ${processed} total`
  );

  // --- Phase 2: Migrate relatedMemories[] → MemoryAssociation ---
  console.log(`\nMigrating relatedMemories[] to MemoryAssociation collection...`);

  const memoriesWithRelations = await Memory.find({
    relatedMemories: { $exists: true, $ne: [] },
  })
    .lean()
    .exec();

  console.log(
    `Found ${memoriesWithRelations.length} memories with relatedMemories[]`
  );

  let assocCreated = 0;
  let assocSkipped = 0;
  let assocErrors = 0;

  for (const memory of memoriesWithRelations) {
    const sourceId = (memory._id as any).toString();

    for (const targetId of memory.relatedMemories || []) {
      try {
        // Check if association already exists
        const existing = await MemoryAssociation.findOne({
          sourceMemoryId: sourceId,
          targetMemoryId: targetId,
          relationType: AssociationRelationType.SIMILAR_TO,
        })
          .lean()
          .exec();

        if (existing) {
          assocSkipped++;
          continue;
        }

        await MemoryAssociation.createBidirectional(
          memory.userId,
          sourceId,
          targetId,
          AssociationRelationType.SIMILAR_TO,
          0.5 // Unknown original score, use default
        );
        assocCreated++;
      } catch (error: any) {
        if (error?.code === 11000) {
          assocSkipped++;
        } else {
          assocErrors++;
          console.error(
            `Error creating association ${sourceId} → ${targetId}: ${error.message}`
          );
        }
      }
    }
  }

  console.log(
    `\nAssociation migration complete: ${assocCreated} created, ${assocSkipped} skipped, ${assocErrors} errors`
  );

  // --- Summary ---
  const finalV2Count = await MemoryV2.countDocuments({});
  const finalAssocCount = await MemoryAssociation.countDocuments({});
  console.log(`\n=== Migration Summary ===`);
  console.log(`V1 Memory count: ${totalMemories}`);
  console.log(`V2 MemoryV2 count: ${finalV2Count}`);
  console.log(`MemoryAssociation count: ${finalAssocCount}`);

  await mongoose.disconnect();
  console.log("\nDone.");
}

migrate().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
