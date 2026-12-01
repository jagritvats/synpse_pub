import mongoose, { Schema, Document } from "mongoose";

export type TokenUsageFamily = "chat" | "thinking" | "auxiliary";
export type TokenUsageSource = "actual" | "estimated";

export interface ITokenUsageFields {
  userId: string;
  sessionId?: string;
  messageId?: string;
  activityId?: string;
  model: string;
  provider: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  family: TokenUsageFamily;
  feature: string;
  usageSource: TokenUsageSource;
  sourceService?: string;
  metadata?: Record<string, unknown>;
  timestamp: Date;
}

export type ITokenUsage = ITokenUsageFields & Document;

const TokenUsageSchema: Schema = new Schema({
  userId: {
    type: String,
    required: true,
    index: true,
  },
  sessionId: {
    type: String,
  },
  messageId: {
    type: String,
  },
  activityId: {
    type: String,
  },
  model: {
    type: String,
    required: true,
  },
  provider: {
    type: String,
    required: true,
  },
  promptTokens: {
    type: Number,
    required: true,
    default: 0,
  },
  completionTokens: {
    type: Number,
    required: true,
    default: 0,
  },
  totalTokens: {
    type: Number,
    required: true,
    default: 0,
  },
  family: {
    type: String,
    enum: ["chat", "auxiliary", "thinking"],
    required: true,
    index: true,
  },
  feature: {
    type: String,
    required: true,
    index: true,
  },
  usageSource: {
    type: String,
    enum: ["actual", "estimated"],
    required: true,
    default: "estimated",
  },
  sourceService: {
    type: String,
  },
  metadata: {
    type: Schema.Types.Mixed,
    default: {},
  },
  timestamp: {
    type: Date,
    default: Date.now,
  },
});

TokenUsageSchema.index({ userId: 1, timestamp: -1 });
TokenUsageSchema.index({ family: 1, timestamp: -1 });
TokenUsageSchema.index({ feature: 1, timestamp: -1 });
TokenUsageSchema.index({ model: 1, provider: 1, timestamp: -1 });
TokenUsageSchema.index({ timestamp: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 }); // 90 days TTL

export const TokenUsage = mongoose.model<ITokenUsage>(
  "TokenUsage",
  TokenUsageSchema
);

export default TokenUsage;
