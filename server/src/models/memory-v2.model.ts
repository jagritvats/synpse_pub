import mongoose, { Document, Schema } from "mongoose";
import {
  IMemory,
  MemoryType,
  MemoryCategory,
} from "./memory.model";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

/**
 * Cognitive memory types — what the memory IS (orthogonal to storage duration).
 * Inspired by neuroscience: episodic, semantic, emotional, procedural, working.
 */
export enum CognitiveType {
  EPISODIC = "episodic", // Life events with temporal/spatial/emotional context
  SEMANTIC = "semantic", // Facts, preferences, beliefs (decontextualized)
  EMOTIONAL = "emotional", // Affect-tagged memories with emotional encoding
  PROCEDURAL = "procedural", // Behavioral patterns, communication preferences
  WORKING = "working", // Active processing context (per-conversation)
}

/**
 * Storage tiers — how long the memory persists (orthogonal to cognitive type).
 */
export enum StorageTier {
  BUFFER = "buffer", // ~1 hour, raw message intake
  CONSOLIDATED = "consolidated", // Weeks, survived consolidation cycle
  CRYSTALLIZED = "crystallized", // Indefinite, NEVER forgotten
}

/**
 * Typed relationships between memories (replaces flat relatedMemories[]).
 */
export enum AssociationRelationType {
  CAUSED_BY = "caused_by",
  LEADS_TO = "leads_to",
  SIMILAR_TO = "similar_to",
  CONTRADICTS = "contradicts",
  PART_OF = "part_of",
  ELABORATES = "elaborates",
  TEMPORAL_NEAR = "temporal_near",
  PERSON_LINK = "person_link",
  TOPIC_LINK = "topic_link",
}

// ---------------------------------------------------------------------------
// Sub-interfaces
// ---------------------------------------------------------------------------

export interface IEpisodicContext {
  when?: Date;
  where?: string;
  who?: string[]; // People involved (names or SocialGraphEntry IDs)
  what: string; // Brief event description
  emotionalValence?: number; // -1 (negative) to +1 (positive)
  emotionalIntensity?: number; // 0 to 1
  significance?: number; // 1-10, how life-changing
}

export interface IEmotionalTag {
  emotion: string; // e.g. "happy", "anxious" — matches CompanionState emotions
  intensity: number; // 1-10
  source: "user" | "companion" | "inferred";
  encodedAt: Date;
}

// ---------------------------------------------------------------------------
// Main interface
// ---------------------------------------------------------------------------

export interface IMemoryV2 extends Document {
  userId: string;
  text: string;

  // New type system
  cognitiveType: CognitiveType;
  storageTier: StorageTier;

  // Legacy compatibility
  legacyType?: string;
  legacyCategory?: string;

  // Who said/generated this memory
  originRole?: "user" | "companion" | "system";

  // Core fields (preserved from V1)
  source: string;
  importance: number; // 1-10
  embedding?: number[];

  // Episodic context (null for non-episodic)
  episodicContext?: IEpisodicContext;

  // Emotional tagging
  emotionalTags: IEmotionalTag[];

  // Activation/strength mechanics
  activationLevel: number; // 0-1, current activation (decays over time)
  baseStrength: number; // 0-1, long-term strength (grows with rehearsal)
  accessCount: number;
  lastAccessed?: Date;
  lastConsolidated?: Date;

  // Consolidation tracking
  consolidationCount: number;
  sourceMemoryIds?: string[]; // If this was synthesized from other memories

  // Tags (user-facing classification)
  tags: string[];

  // Folder scoping
  folderId?: string | null;

  // Lifecycle
  createdAt: Date;
  isDeleted: boolean;

  metadata?: Record<string, any>;
}

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const EpisodicContextSchema = new Schema(
  {
    when: Date,
    where: String,
    who: [String],
    what: { type: String, required: true },
    emotionalValence: { type: Number, min: -1, max: 1 },
    emotionalIntensity: { type: Number, min: 0, max: 1 },
    significance: { type: Number, min: 1, max: 10 },
  },
  { _id: false }
);

const EmotionalTagSchema = new Schema(
  {
    emotion: { type: String, required: true },
    intensity: { type: Number, required: true, min: 1, max: 10 },
    source: {
      type: String,
      required: true,
      enum: ["user", "companion", "inferred"],
    },
    encodedAt: { type: Date, required: true, default: Date.now },
  },
  { _id: false }
);

const MemoryV2Schema = new Schema<IMemoryV2>(
  {
    userId: { type: String, required: true, index: true },
    text: { type: String, required: true },

    cognitiveType: {
      type: String,
      required: true,
      enum: Object.values(CognitiveType),
      index: true,
    },
    storageTier: {
      type: String,
      required: true,
      enum: Object.values(StorageTier),
      index: true,
    },

    legacyType: String,
    legacyCategory: String,

    originRole: {
      type: String,
      enum: ["user", "companion", "system"],
      default: "user",
      index: true,
    },

    source: { type: String, required: true },
    importance: { type: Number, min: 1, max: 10, default: 5 },
    embedding: [Number],

    episodicContext: { type: EpisodicContextSchema, default: undefined },
    emotionalTags: { type: [EmotionalTagSchema], default: [] },

    activationLevel: { type: Number, min: 0, max: 1, default: 1.0 },
    baseStrength: { type: Number, min: 0, max: 1, default: 0.5 },
    accessCount: { type: Number, default: 0 },
    lastAccessed: Date,
    lastConsolidated: Date,

    consolidationCount: { type: Number, default: 0 },
    sourceMemoryIds: [String],

    tags: { type: [String], default: [] },

    folderId: { type: String, default: null, index: true },

    isDeleted: { type: Boolean, default: false, index: true },

    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

// ---------------------------------------------------------------------------
// Indexes
// ---------------------------------------------------------------------------

MemoryV2Schema.index({ userId: 1, cognitiveType: 1 });
MemoryV2Schema.index({ userId: 1, storageTier: 1 });
MemoryV2Schema.index({ userId: 1, cognitiveType: 1, storageTier: 1 });
MemoryV2Schema.index({ userId: 1, tags: 1 });
MemoryV2Schema.index({ userId: 1, baseStrength: -1 });
MemoryV2Schema.index({ userId: 1, "emotionalTags.emotion": 1 });
MemoryV2Schema.index({ userId: 1, createdAt: -1 });
MemoryV2Schema.index({ userId: 1, isDeleted: 1, storageTier: 1 });
MemoryV2Schema.index({ userId: 1, folderId: 1, importance: -1 });

// ---------------------------------------------------------------------------
// V1 ↔ V2 mapping helpers
// ---------------------------------------------------------------------------

/**
 * Map V1 MemoryType → V2 StorageTier
 */
export function mapTypeToTier(type: MemoryType | string): StorageTier {
  switch (type) {
    case MemoryType.SHORT_TERM:
      return StorageTier.BUFFER;
    case MemoryType.MEDIUM_TERM:
      return StorageTier.CONSOLIDATED;
    case MemoryType.LONG_TERM:
    case MemoryType.PERMANENT:
      return StorageTier.CRYSTALLIZED;
    default:
      return StorageTier.BUFFER;
  }
}

/**
 * Map V1 MemoryCategory → V2 CognitiveType
 */
export function mapCategoryToCognitive(
  category: MemoryCategory | string
): CognitiveType {
  switch (category) {
    case MemoryCategory.FACT:
    case MemoryCategory.PREFERENCE:
    case MemoryCategory.INTEREST:
    case MemoryCategory.GOAL:
    case MemoryCategory.TOPIC:
      return CognitiveType.SEMANTIC;
    case MemoryCategory.EVENT:
      return CognitiveType.EPISODIC;
    case MemoryCategory.BEHAVIOR:
      return CognitiveType.PROCEDURAL;
    case MemoryCategory.CONVERSATION:
    case MemoryCategory.INTERACTION:
      return CognitiveType.WORKING;
    case MemoryCategory.CUSTOM:
    default:
      return CognitiveType.SEMANTIC;
  }
}

/**
 * Map V2 StorageTier → V1 MemoryType (for backward compatibility)
 */
export function mapTierToType(tier: StorageTier): MemoryType {
  switch (tier) {
    case StorageTier.BUFFER:
      return MemoryType.SHORT_TERM;
    case StorageTier.CONSOLIDATED:
      return MemoryType.MEDIUM_TERM;
    case StorageTier.CRYSTALLIZED:
      return MemoryType.PERMANENT;
    default:
      return MemoryType.SHORT_TERM;
  }
}

/**
 * Convert a V1 Memory to V2 partial (for migration/dual-write).
 */
export function v1ToV2(memory: IMemory): Partial<IMemoryV2> {
  const type = (memory.type as string) || MemoryType.SHORT_TERM;
  const category = (memory.category as string) || MemoryCategory.FACT;

  const daysSinceAccess = memory.lastAccessed
    ? (Date.now() - memory.lastAccessed.getTime()) / (24 * 60 * 60 * 1000)
    : (Date.now() - (memory.createdAt?.getTime() ?? Date.now())) /
      (24 * 60 * 60 * 1000);

  return {
    userId: memory.userId,
    text: memory.text,
    cognitiveType: mapCategoryToCognitive(category),
    storageTier: mapTypeToTier(type),
    legacyType: type,
    legacyCategory: category,
    source: memory.source,
    originRole: memory.metadata?.originRole === "companion" ? "companion" : "user",
    importance: memory.importance ?? 5,
    embedding: memory.embedding,
    emotionalTags: (memory.metadata?.emotionalTags as IEmotionalTag[]) || [],
    activationLevel: Math.max(0.01, Math.exp(-daysSinceAccess * 0.05)),
    baseStrength: (memory.importance ?? 5) / 10,
    accessCount: memory.accessCount ?? 0,
    lastAccessed: memory.lastAccessed,
    consolidationCount: 0,
    tags: [],
    isDeleted: memory.isDeleted ?? false,
    metadata: memory.metadata ?? {},
  };
}

/**
 * Convert a V2 Memory back to V1 shape (for backward-compat reads).
 */
export function v2ToV1(memory: IMemoryV2): Partial<IMemory> {
  return {
    userId: memory.userId,
    text: memory.text,
    type: mapTierToType(memory.storageTier) as any,
    source: memory.source,
    importance: memory.importance,
    embedding: memory.embedding,
    category: (memory.legacyCategory as any) || MemoryCategory.FACT,
    accessCount: memory.accessCount,
    lastAccessed: memory.lastAccessed,
    isDeleted: memory.isDeleted,
    metadata: {
      ...memory.metadata,
      emotionalTags: memory.emotionalTags,
      cognitiveType: memory.cognitiveType,
      storageTier: memory.storageTier,
    },
    createdAt: memory.createdAt,
  };
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

export const MemoryV2 = mongoose.model<IMemoryV2>("MemoryV2", MemoryV2Schema);

export default MemoryV2;
