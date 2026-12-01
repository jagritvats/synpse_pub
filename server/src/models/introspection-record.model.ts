import mongoose, { Schema, Document } from "mongoose";

/**
 * What kicked off an introspection run.
 * - "ai":       the companion demanded it in-band via the introspect_memory action
 * - "thinking": the background thinking loop auto-triggered it on an open question
 * - "admin":    an admin dry-ran it from the dashboard (read-only)
 */
export type IntrospectionTrigger = "ai" | "thinking" | "admin";

/** The dimensions an introspection sub-query can target. */
export type IntrospectionDimension =
  | "memory"
  | "concepts"
  | "people"
  | "places"
  | "time"
  | "journals";

/** A single planned sub-query. */
export interface IIntrospectionQuery {
  dimension: IntrospectionDimension;
  query?: string;
  startDate?: Date;
  endDate?: Date;
}

/** A normalized finding surfaced by a dimension executor. */
export interface IIntrospectionFinding {
  id?: string;
  text: string;
  score?: number;
  meta?: Record<string, any>;
}

/** Per-dimension result block (summarized for storage). */
export interface IIntrospectionDimensionResult {
  dimension: IntrospectionDimension;
  query?: string;
  count: number;
  items: IIntrospectionFinding[];
  error?: string;
}

export interface IIntrospectionRecord extends Document {
  userId: string;
  sessionId?: string;
  trigger: IntrospectionTrigger;
  purpose: string;
  plan: IIntrospectionQuery[];
  dimensions: IIntrospectionDimensionResult[];
  summary: string;
  keyFindings: string[];
  relevantMemoryIds: string[];
  confidence: number; // 0-1
  status: "completed" | "errored";
  errorMessage?: string;
  createdAt: Date;
  updatedAt: Date;
  metadata?: Record<string, any>;
}

const IntrospectionQuerySchema = new Schema<IIntrospectionQuery>(
  {
    dimension: {
      type: String,
      enum: ["memory", "concepts", "people", "places", "time", "journals"],
      required: true,
    },
    query: String,
    startDate: Date,
    endDate: Date,
  },
  { _id: false }
);

const IntrospectionFindingSchema = new Schema<IIntrospectionFinding>(
  {
    id: String,
    text: String,
    score: Number,
    meta: { type: Schema.Types.Mixed },
  },
  { _id: false }
);

const IntrospectionDimensionResultSchema =
  new Schema<IIntrospectionDimensionResult>(
    {
      dimension: { type: String, required: true },
      query: String,
      count: { type: Number, default: 0 },
      items: { type: [IntrospectionFindingSchema], default: [] },
      error: String,
    },
    { _id: false }
  );

const IntrospectionRecordSchema = new Schema<IIntrospectionRecord>(
  {
    userId: { type: String, required: true, index: true },
    sessionId: { type: String, index: true },
    trigger: {
      type: String,
      enum: ["ai", "thinking", "admin"],
      required: true,
    },
    purpose: { type: String, required: true },
    plan: { type: [IntrospectionQuerySchema], default: [] },
    dimensions: { type: [IntrospectionDimensionResultSchema], default: [] },
    summary: { type: String, default: "" },
    keyFindings: { type: [String], default: [] },
    relevantMemoryIds: { type: [String], default: [] },
    confidence: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ["completed", "errored"],
      default: "completed",
    },
    errorMessage: String,
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

IntrospectionRecordSchema.index({ userId: 1, createdAt: -1 });
IntrospectionRecordSchema.index({ sessionId: 1, createdAt: -1 });

export const IntrospectionRecord = mongoose.model<IIntrospectionRecord>(
  "IntrospectionRecord",
  IntrospectionRecordSchema
);

export default IntrospectionRecord;
