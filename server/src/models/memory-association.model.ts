import mongoose, { Document, Schema } from "mongoose";
import { AssociationRelationType } from "./memory-v2.model";

/**
 * Represents a typed, weighted, bidirectional association between two memories.
 * Stored in a separate collection for efficient graph traversal.
 */
export interface IMemoryAssociation extends Document {
  userId: string;
  sourceMemoryId: string;
  targetMemoryId: string;
  relationType: AssociationRelationType;
  strength: number; // 0-1
  activationCount: number; // Times co-activated during retrieval
  lastActivated?: Date;
  createdAt: Date;
  metadata?: Record<string, any>;
}

const MemoryAssociationSchema = new Schema<IMemoryAssociation>(
  {
    userId: { type: String, required: true, index: true },
    sourceMemoryId: { type: String, required: true },
    targetMemoryId: { type: String, required: true },
    relationType: {
      type: String,
      required: true,
      enum: Object.values(AssociationRelationType),
    },
    strength: { type: Number, required: true, min: 0, max: 1, default: 0.5 },
    activationCount: { type: Number, default: 0 },
    lastActivated: Date,
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

// ---------------------------------------------------------------------------
// Indexes for efficient bidirectional graph traversal
// ---------------------------------------------------------------------------

MemoryAssociationSchema.index({ userId: 1, sourceMemoryId: 1 });
MemoryAssociationSchema.index({ userId: 1, targetMemoryId: 1 });
MemoryAssociationSchema.index({
  userId: 1,
  sourceMemoryId: 1,
  relationType: 1,
});
MemoryAssociationSchema.index({ userId: 1, relationType: 1 });
// Compound for dedup check
MemoryAssociationSchema.index(
  { sourceMemoryId: 1, targetMemoryId: 1, relationType: 1 },
  { unique: true }
);

// ---------------------------------------------------------------------------
// Static helpers
// ---------------------------------------------------------------------------

/**
 * Find all associations for a given memory (both directions).
 */
MemoryAssociationSchema.statics.findAssociationsFor = async function (
  userId: string,
  memoryId: string
): Promise<IMemoryAssociation[]> {
  return this.find({
    userId,
    $or: [{ sourceMemoryId: memoryId }, { targetMemoryId: memoryId }],
  })
    .sort({ strength: -1 })
    .lean()
    .exec();
};

/**
 * Create a bidirectional association between two memories.
 * Creates two documents (A→B and B→A) with the same relationship type.
 * Uses upsert to avoid duplicates.
 */
MemoryAssociationSchema.statics.createBidirectional = async function (
  userId: string,
  sourceId: string,
  targetId: string,
  relationType: AssociationRelationType,
  strength: number = 0.5
): Promise<void> {
  const now = new Date();

  // Forward: source → target
  await this.findOneAndUpdate(
    {
      sourceMemoryId: sourceId,
      targetMemoryId: targetId,
      relationType,
    },
    {
      $setOnInsert: {
        userId,
        sourceMemoryId: sourceId,
        targetMemoryId: targetId,
        relationType,
        createdAt: now,
      },
      $set: { strength, lastActivated: now },
      $inc: { activationCount: 1 },
    },
    { upsert: true }
  ).exec();

  // Reverse: target → source
  await this.findOneAndUpdate(
    {
      sourceMemoryId: targetId,
      targetMemoryId: sourceId,
      relationType,
    },
    {
      $setOnInsert: {
        userId,
        sourceMemoryId: targetId,
        targetMemoryId: sourceId,
        relationType,
        createdAt: now,
      },
      $set: { strength, lastActivated: now },
      $inc: { activationCount: 1 },
    },
    { upsert: true }
  ).exec();
};

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

export interface IMemoryAssociationModel
  extends mongoose.Model<IMemoryAssociation> {
  findAssociationsFor(
    userId: string,
    memoryId: string
  ): Promise<IMemoryAssociation[]>;
  createBidirectional(
    userId: string,
    sourceId: string,
    targetId: string,
    relationType: AssociationRelationType,
    strength?: number
  ): Promise<void>;
}

export const MemoryAssociation = mongoose.model<
  IMemoryAssociation,
  IMemoryAssociationModel
>("MemoryAssociation", MemoryAssociationSchema);

export default MemoryAssociation;
