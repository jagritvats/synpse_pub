import mongoose, { Document, Schema } from "mongoose";

/**
 * A directed edge between two knowledge-graph nodes. Unlike memory
 * associations (which are bidirectional), edges here are single-doc and
 * directed because source→target semantics matter (e.g. an idea relates-to
 * a person). The edge carries a free-text description and simple tags.
 */
export interface IKnowledgeEdge extends Document {
  userId: string;
  sourceNodeId: string;
  targetNodeId: string;
  /** Optional short relation type (free string, e.g. "works_with", "inspired_by"). */
  relationType?: string;
  /** Required free-text label describing the relationship. */
  description: string;
  tags: string[];
  strength: number; // 0-1
  mentionCount: number;
  createdAt: Date;
  metadata?: Record<string, any>;
}

const KnowledgeEdgeSchema = new Schema<IKnowledgeEdge>(
  {
    userId: { type: String, required: true, index: true },
    sourceNodeId: { type: String, required: true },
    targetNodeId: { type: String, required: true },
    relationType: { type: String },
    description: { type: String, required: true },
    tags: { type: [String], default: [] },
    strength: { type: Number, min: 0, max: 1, default: 0.5 },
    mentionCount: { type: Number, default: 1 },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

KnowledgeEdgeSchema.index({ userId: 1, sourceNodeId: 1 });
KnowledgeEdgeSchema.index({ userId: 1, targetNodeId: 1 });
// One edge per directed pair (dedup via upsert)
KnowledgeEdgeSchema.index(
  { userId: 1, sourceNodeId: 1, targetNodeId: 1 },
  { unique: true }
);

/**
 * Create the edge or, if it already exists, refresh its description/tags and
 * bump mentionCount. Upsert keyed on the unique (userId, source, target) index.
 */
KnowledgeEdgeSchema.statics.createOrStrengthen = async function (
  userId: string,
  sourceNodeId: string,
  targetNodeId: string,
  description: string,
  tags: string[] = [],
  relationType?: string
): Promise<void> {
  const now = new Date();
  await this.findOneAndUpdate(
    { userId, sourceNodeId, targetNodeId },
    {
      $setOnInsert: {
        userId,
        sourceNodeId,
        targetNodeId,
        createdAt: now,
      },
      $set: {
        description,
        ...(relationType ? { relationType } : {}),
      },
      $addToSet: { tags: { $each: tags } },
      $inc: { mentionCount: 1 },
    },
    { upsert: true }
  ).exec();
};

export interface IKnowledgeEdgeModel extends mongoose.Model<IKnowledgeEdge> {
  createOrStrengthen(
    userId: string,
    sourceNodeId: string,
    targetNodeId: string,
    description: string,
    tags?: string[],
    relationType?: string
  ): Promise<void>;
}

export const KnowledgeEdge = mongoose.model<IKnowledgeEdge, IKnowledgeEdgeModel>(
  "KnowledgeEdge",
  KnowledgeEdgeSchema
);

export default KnowledgeEdge;
