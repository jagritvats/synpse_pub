import mongoose, { Schema, Document } from "mongoose";

export type LimitBlockType = "message" | "token";

export interface ILimitBlockDailyFields {
  userId: string;
  day: string;
  dayStart: Date;
  plan: string;
  messageBlocks: number;
  tokenBlocks: number;
  lastBlockedAt: Date;
  updatedAt: Date;
}

export type ILimitBlockDaily = ILimitBlockDailyFields & Document;

// Per-user-per-day count of rate-limit denials, mirroring the TokenUsageDaily
// aggregate pattern. A free user can be blocked many times in a day, so we
// store counts (not one row per block) to keep volume bounded.
const LimitBlockDailySchema: Schema = new Schema({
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
  plan: {
    type: String,
    default: "free",
  },
  messageBlocks: {
    type: Number,
    required: true,
    default: 0,
  },
  tokenBlocks: {
    type: Number,
    required: true,
    default: 0,
  },
  lastBlockedAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

LimitBlockDailySchema.index({ userId: 1, day: 1 }, { unique: true });
LimitBlockDailySchema.index({ day: 1 });
LimitBlockDailySchema.index(
  { dayStart: 1 },
  { expireAfterSeconds: 90 * 24 * 60 * 60 }
);

export const LimitBlockDaily = mongoose.model<ILimitBlockDaily>(
  "LimitBlockDaily",
  LimitBlockDailySchema
);

export default LimitBlockDaily;
