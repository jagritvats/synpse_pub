import mongoose, { Document, Schema } from "mongoose";

/**
 * Kinds of nodes in the user's knowledge graph.
 * PERSON nodes are projected from the social graph (they link back via
 * socialGraphEntryId); the rest are extracted from conversation.
 */
export enum KnowledgeNodeType {
  PERSON = "person",
  CONCEPT = "concept",
  IDEA = "idea",
  JOURNAL = "journal",
  TOPIC = "topic",
}

/** Provenance pointer back to whatever surfaced/created the node. */
export interface ISourceRef {
  kind: "message" | "artifact" | "thinking";
  id: string;
}

export interface IKnowledgeNode extends Document {
  userId: string;
  type: KnowledgeNodeType;
  label: string;
  /** label.trim().toLowerCase() — the dedup key, avoids case-insensitive regex */
  normalizedLabel: string;
  description: string;
  tags: string[];
  mentionCount: number;
  firstSeen: Date;
  lastSeen: Date;
  isHidden: boolean;
  /** Set only on PERSON nodes — links to the SocialGraphEntry source of truth. */
  socialGraphEntryId?: string;
  /** Set only on JOURNAL nodes — links to the backing artifact. */
  artifactId?: string;
  sourceRefs: ISourceRef[];
  metadata?: Record<string, any>;
}

const SourceRefSchema = new Schema<ISourceRef>(
  {
    kind: { type: String, enum: ["message", "artifact", "thinking"], required: true },
    id: { type: String, required: true },
  },
  { _id: false }
);

const KnowledgeNodeSchema = new Schema<IKnowledgeNode>(
  {
    userId: { type: String, required: true, index: true },
    type: {
      type: String,
      required: true,
      enum: Object.values(KnowledgeNodeType),
    },
    label: { type: String, required: true },
    normalizedLabel: { type: String, required: true },
    description: { type: String, default: "" },
    tags: { type: [String], default: [] },
    mentionCount: { type: Number, default: 1 },
    firstSeen: { type: Date, default: Date.now },
    lastSeen: { type: Date, default: Date.now },
    isHidden: { type: Boolean, default: false },
    socialGraphEntryId: { type: String },
    artifactId: { type: String },
    sourceRefs: { type: [SourceRefSchema], default: [] },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

// Dedup/upsert key: one node per (user, normalized label, type)
KnowledgeNodeSchema.index(
  { userId: 1, normalizedLabel: 1, type: 1 },
  { unique: true }
);
// List-by-type for the UI, most-mentioned first
KnowledgeNodeSchema.index({ userId: 1, type: 1, mentionCount: -1 });
// Reverse lookup when projecting people from the social graph
KnowledgeNodeSchema.index({ userId: 1, socialGraphEntryId: 1 });

export const KnowledgeNode = mongoose.model<IKnowledgeNode>(
  "KnowledgeNode",
  KnowledgeNodeSchema
);

export default KnowledgeNode;
