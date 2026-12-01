import mongoose, { Document, Schema } from "mongoose";

// ---------------------------------------------------------------------------
// InteractionSignal — collected after every message exchange, TTL 30 days
// ---------------------------------------------------------------------------

export interface IInteractionSignal extends Document {
  userId: string;
  sessionId: string;
  timestamp: Date;
  userMessageLength: number;
  assistantMessageLength: number;
  userResponseLatencyMs: number | null;
  encodingDepth: "shallow" | "moderate" | "deep";
  sentiment: "positive" | "negative" | "neutral";
  topicsDiscussed: string[];
  emotionalTags: Array<{ emotion: string; intensity: number }>;
  hourOfDay: number;
  dayOfWeek: number;
  isFirstMessageOfDay: boolean;
  conversationTurnNumber: number;
  engagementScore: number;
  metadata?: Record<string, any>;
}

const InteractionSignalSchema = new Schema<IInteractionSignal>(
  {
    userId: { type: String, required: true, index: true },
    sessionId: { type: String, required: true },
    timestamp: { type: Date, required: true, default: Date.now },
    userMessageLength: { type: Number, required: true },
    assistantMessageLength: { type: Number, required: true },
    userResponseLatencyMs: { type: Number, default: null },
    encodingDepth: {
      type: String,
      enum: ["shallow", "moderate", "deep"],
      default: "shallow",
    },
    sentiment: {
      type: String,
      enum: ["positive", "negative", "neutral"],
      default: "neutral",
    },
    topicsDiscussed: { type: [String], default: [] },
    emotionalTags: {
      type: [{ emotion: String, intensity: Number }],
      default: [],
    },
    hourOfDay: { type: Number, min: 0, max: 23 },
    dayOfWeek: { type: Number, min: 0, max: 6 },
    isFirstMessageOfDay: { type: Boolean, default: false },
    conversationTurnNumber: { type: Number, default: 0 },
    engagementScore: { type: Number, min: 0, max: 1, default: 0.5 },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: false }
);

// TTL: auto-delete after 30 days
InteractionSignalSchema.index({ timestamp: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });
InteractionSignalSchema.index({ userId: 1, timestamp: -1 });
InteractionSignalSchema.index({ userId: 1, sessionId: 1 });

export const InteractionSignal = mongoose.model<IInteractionSignal>(
  "InteractionSignal",
  InteractionSignalSchema
);

// ---------------------------------------------------------------------------
// ProceduralPattern — persistent learned behavioral patterns
// ---------------------------------------------------------------------------

export type PatternType =
  | "communication_style"
  | "emotional_coping"
  | "topic_engagement"
  | "temporal_preference"
  | "conversation_rhythm"
  | "humor_receptiveness"
  | "formality_preference"
  | "proactive_response"
  | "emotional_vocabulary";

export interface IProceduralPattern extends Document {
  userId: string;
  patternType: PatternType;
  observation: string; // human-phrased, LLM-generated ONCE
  rawData: Record<string, any>; // statistical evidence
  strength: number; // 0-1
  sampleCount: number;
  firstDetected: Date;
  lastUpdated: Date;
  isActive: boolean;
}

const ProceduralPatternSchema = new Schema<IProceduralPattern>(
  {
    userId: { type: String, required: true, index: true },
    patternType: {
      type: String,
      required: true,
      enum: [
        "communication_style",
        "emotional_coping",
        "topic_engagement",
        "temporal_preference",
        "conversation_rhythm",
        "humor_receptiveness",
        "formality_preference",
        "proactive_response",
        "emotional_vocabulary",
      ],
    },
    observation: { type: String, required: true },
    rawData: { type: Schema.Types.Mixed, default: {} },
    strength: { type: Number, min: 0, max: 1, default: 0.3 },
    sampleCount: { type: Number, default: 0 },
    firstDetected: { type: Date, default: Date.now },
    lastUpdated: { type: Date, default: Date.now },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

// One active pattern per type per user
ProceduralPatternSchema.index(
  { userId: 1, patternType: 1, isActive: 1 },
  { unique: false }
);
ProceduralPatternSchema.index({ userId: 1, isActive: 1, strength: -1 });

export const ProceduralPattern = mongoose.model<IProceduralPattern>(
  "ProceduralPattern",
  ProceduralPatternSchema
);
