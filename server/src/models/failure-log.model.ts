import mongoose, { Document, Schema } from "mongoose";

export type FailureType =
  | "message_send"
  | "message_receive"
  | "journal_save"
  | "artifact_save"
  | "api_5xx"
  | "other";

export type FailureSeverity = "low" | "medium" | "high";

export interface IFailureLog extends Document {
  _id: string;
  userId?: string;
  failureType: FailureType;
  route?: string;
  method?: string;
  statusCode?: number;
  context: string;
  errorMessage: string;
  errorStack?: string;
  severity: FailureSeverity;
  sessionId?: string;
  occurrences: number;
  metadata?: Record<string, any>;
  resolved: boolean;
  resolvedBy?: string;
  resolvedAt?: Date;
  notes?: string;
  occurredAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

// Persisted record of "breaking" failures (a message that fails to send/receive,
// a journal save that errors, an unhandled 5xx). Deliberately NOT a sink for
// transient noise like SSE disconnects — see failure-log.service.ts for what is
// and isn't logged. Auto-expires after 30 days via the occurredAt TTL index.
const FailureLogSchema = new Schema<IFailureLog>(
  {
    _id: {
      type: String,
      required: true,
      default: () => new mongoose.Types.ObjectId().toString(),
    },
    userId: {
      type: String,
      index: true,
    },
    failureType: {
      type: String,
      enum: [
        "message_send",
        "message_receive",
        "journal_save",
        "artifact_save",
        "api_5xx",
        "other",
      ],
      required: true,
      index: true,
    },
    route: { type: String },
    method: { type: String },
    statusCode: { type: Number },
    context: {
      type: String,
      required: true,
    },
    errorMessage: {
      type: String,
      required: true,
    },
    errorStack: { type: String },
    severity: {
      type: String,
      enum: ["low", "medium", "high"],
      default: "medium",
      index: true,
    },
    sessionId: { type: String },
    occurrences: {
      type: Number,
      default: 1,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
    resolved: {
      type: Boolean,
      default: false,
      index: true,
    },
    resolvedBy: { type: String },
    resolvedAt: { type: Date },
    notes: { type: String },
    occurredAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

FailureLogSchema.index({ failureType: 1, occurredAt: -1 });
FailureLogSchema.index({ resolved: 1, occurredAt: -1 });
FailureLogSchema.index({ userId: 1, occurredAt: -1 });
// Retain failures for 30 days, then auto-purge. The ascending index also
// serves "recent first" queries (Mongo can walk it in reverse).
FailureLogSchema.index(
  { occurredAt: 1 },
  { expireAfterSeconds: 30 * 24 * 60 * 60 }
);

export const FailureLog = mongoose.model<IFailureLog>(
  "FailureLog",
  FailureLogSchema
);

export default FailureLog;
