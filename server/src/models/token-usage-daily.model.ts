import mongoose, { Schema, Document } from "mongoose";

export interface ITokenUsageDailyFields {
  userId: string;
  day: string;
  dayStart: Date;
  messagesCount: number;
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  byFamily: Record<string, number>;
  byFeature: Record<string, number>;
  isHydrated: boolean;
  updatedAt: Date;
}

export type ITokenUsageDaily = ITokenUsageDailyFields & Document;

const TokenUsageDailySchema: Schema = new Schema({
  userId: {
    type: String,
    required: true,
    index: true,
  },
  day: {
    type: String,
    required: true,
  },
  dayStart: {
    type: Date,
    required: true,
  },
  messagesCount: {
    type: Number,
    required: true,
    default: 0,
  },
  totalTokens: {
    type: Number,
    required: true,
    default: 0,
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
  byFamily: {
    type: Schema.Types.Mixed,
    default: {},
  },
  byFeature: {
    type: Schema.Types.Mixed,
    default: {},
  },
  isHydrated: {
    type: Boolean,
    required: true,
    default: false,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

TokenUsageDailySchema.index({ userId: 1, day: 1 }, { unique: true });
TokenUsageDailySchema.index(
  { dayStart: 1 },
  { expireAfterSeconds: 90 * 24 * 60 * 60 }
);

export const TokenUsageDaily = mongoose.model<ITokenUsageDaily>(
  "TokenUsageDaily",
  TokenUsageDailySchema
);

export default TokenUsageDaily;
