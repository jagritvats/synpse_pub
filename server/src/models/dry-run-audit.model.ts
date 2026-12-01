import mongoose, { Document, Schema } from "mongoose";

/**
 * Every step of the AI-extraction pipeline that an admin can dry-run.
 * `drill_down` is read-only (its preview IS its execution) but still gets an
 * audit row for the history trail.
 */
export type DryRunOperation =
  | "people"
  | "knowledge_graph"
  | "digest_day"
  | "digest_week"
  | "digest_month"
  | "digest_year"
  | "drill_down"
  | "consolidation"
  | "introspection";

export type DryRunStatus =
  | "preview"
  | "committed_live"
  | "committed_sandbox"
  | "errored"
  | "discarded";

export interface IDryRunSource {
  kind: "session" | "window" | "custom_message" | "user_wide";
  sessionId?: string;
  messageId?: string;
  customMessage?: string;
  startDate?: Date;
  endDate?: Date;
  /** Snapshot of messages actually fed to the pipeline. */
  capturedMessageIds?: string[];
  /** Drill-down query / extra knobs per operation. */
  options?: Record<string, any>;
}

export interface IDryRunAudit extends Document {
  adminId: string;
  targetUserId: string;
  operation: DryRunOperation;
  source: IDryRunSource;
  /** Operation-specific payload — see dry-run.service.ts for shapes. */
  preview: Record<string, any>;
  status: DryRunStatus;
  requestedAt: Date;
  committedAt?: Date;
  /** Ids of docs created/updated on a live apply. */
  appliedResult?: Record<string, any>;
  errorMessage?: string;
  /** Truncation guard so audits stay queryable. */
  previewTruncated?: boolean;
}

const DryRunSourceSchema = new Schema<IDryRunSource>(
  {
    kind: {
      type: String,
      required: true,
      enum: ["session", "window", "custom_message", "user_wide"],
    },
    sessionId: String,
    messageId: String,
    customMessage: String,
    startDate: Date,
    endDate: Date,
    capturedMessageIds: { type: [String], default: [] },
    options: { type: Schema.Types.Mixed, default: {} },
  },
  { _id: false }
);

const DryRunAuditSchema = new Schema<IDryRunAudit>(
  {
    adminId: { type: String, required: true, index: true },
    targetUserId: { type: String, required: true, index: true },
    operation: {
      type: String,
      required: true,
      enum: [
        "people",
        "knowledge_graph",
        "digest_day",
        "digest_week",
        "digest_month",
        "digest_year",
        "drill_down",
        "consolidation",
        "introspection",
      ],
    },
    source: { type: DryRunSourceSchema, required: true },
    preview: { type: Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      required: true,
      enum: [
        "preview",
        "committed_live",
        "committed_sandbox",
        "errored",
        "discarded",
      ],
      default: "preview",
    },
    requestedAt: { type: Date, default: Date.now, index: true },
    committedAt: Date,
    appliedResult: { type: Schema.Types.Mixed },
    errorMessage: String,
    previewTruncated: { type: Boolean, default: false },
  },
  { timestamps: true }
);

DryRunAuditSchema.index({ targetUserId: 1, requestedAt: -1 });
DryRunAuditSchema.index({ adminId: 1, requestedAt: -1 });
DryRunAuditSchema.index({ status: 1, requestedAt: -1 });
DryRunAuditSchema.index({ operation: 1, requestedAt: -1 });

export const DryRunAudit = mongoose.model<IDryRunAudit>(
  "DryRunAudit",
  DryRunAuditSchema
);

export default DryRunAudit;
