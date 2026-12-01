import mongoose, { Schema, Document } from "mongoose";

export type AITraceWorkflow = "chat" | "thinking" | "auxiliary";
export type AITraceStatus = "running" | "ok" | "error";

export interface ILayerDecision {
  name: string;
  included: boolean;
  tokens?: number;
  reason?: string;
}

export interface IAISessionTraceFields {
  turnId?: string | null;
  parentTraceId?: string | null;

  userId: string;
  sessionId?: string | null;
  messageId?: string | null;

  workflow: AITraceWorkflow;
  feature: string;
  sourceService?: string;

  startedAt: Date;
  endedAt?: Date | null;
  durationMs?: number | null;

  systemPrompt?: string;
  systemPromptTruncated?: boolean;
  userMessage?: string;
  historyLength?: number;

  responseText?: string;
  responseTextTruncated?: boolean;
  tokens?: {
    prompt: number;
    completion: number;
    total: number;
  };

  model?: string;
  provider?: string;

  layerDecisions?: ILayerDecision[];

  async: boolean;

  status: AITraceStatus;
  error?: string | null;

  langchainRunId?: string;
  metadata?: Record<string, unknown>;
}

export type IAISessionTrace = IAISessionTraceFields & Document;

const TRACE_TEXT_CAP_BYTES = 16 * 1024;
const TTL_DAYS = Number(process.env.AI_TRACE_TTL_DAYS || 7);

const LayerDecisionSchema = new Schema<ILayerDecision>(
  {
    name: { type: String, required: true },
    included: { type: Boolean, required: true },
    tokens: { type: Number },
    reason: { type: String },
  },
  { _id: false }
);

const AISessionTraceSchema: Schema = new Schema(
  {
    turnId: { type: String, default: null, index: true },
    parentTraceId: { type: String, default: null },

    userId: { type: String, required: true, index: true },
    sessionId: { type: String, default: null },
    messageId: { type: String, default: null },

    workflow: {
      type: String,
      enum: ["chat", "thinking", "auxiliary"],
      required: true,
      index: true,
    },
    feature: { type: String, required: true, index: true },
    sourceService: { type: String },

    startedAt: { type: Date, default: Date.now, index: true },
    endedAt: { type: Date, default: null },
    durationMs: { type: Number, default: null },

    systemPrompt: { type: String },
    systemPromptTruncated: { type: Boolean, default: false },
    userMessage: { type: String },
    historyLength: { type: Number },

    responseText: { type: String },
    responseTextTruncated: { type: Boolean, default: false },
    tokens: {
      prompt: { type: Number, default: 0 },
      completion: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },

    model: { type: String },
    provider: { type: String },

    layerDecisions: { type: [LayerDecisionSchema], default: undefined },

    async: { type: Boolean, default: false },

    status: {
      type: String,
      enum: ["running", "ok", "error"],
      required: true,
      default: "ok",
    },
    error: { type: String, default: null },

    langchainRunId: { type: String },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { versionKey: false }
);

AISessionTraceSchema.index({ userId: 1, startedAt: -1 });
AISessionTraceSchema.index({ sessionId: 1, startedAt: -1 });
AISessionTraceSchema.index({ workflow: 1, startedAt: -1 });
AISessionTraceSchema.index(
  { startedAt: 1 },
  { expireAfterSeconds: TTL_DAYS * 24 * 60 * 60 }
);

export function truncateForTrace(value: string | undefined | null): {
  text: string;
  truncated: boolean;
} {
  const s = typeof value === "string" ? value : "";
  if (Buffer.byteLength(s, "utf-8") <= TRACE_TEXT_CAP_BYTES) {
    return { text: s, truncated: false };
  }
  // Trim by bytes; safe to slice by chars first as an approximation.
  let out = s;
  while (Buffer.byteLength(out, "utf-8") > TRACE_TEXT_CAP_BYTES) {
    out = out.slice(0, Math.floor(out.length * 0.9));
  }
  return { text: out, truncated: true };
}

export const AISessionTrace = mongoose.model<IAISessionTrace>(
  "AISessionTrace",
  AISessionTraceSchema
);

export default AISessionTrace;
