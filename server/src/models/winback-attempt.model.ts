import mongoose, { Document, Schema } from "mongoose";

export type WinbackTier = "short_term" | "long_term";
export type WinbackClickChannel = "webPush" | "mobilePush" | "telegram" | "unknown";

export interface IWinbackAttempt extends Document {
  userId: string;
  sentAt: Date;
  attemptNumber: number;
  tier: WinbackTier;
  channels: {
    webPush: boolean;
    mobilePush: boolean;
    telegram: boolean;
  };
  artifactId?: string;
  trackingToken?: string;
  messagePreview: string;
  daysSinceLastMessage: number;
  userReplied: boolean;
  repliedAt?: Date;
  clickedAt?: Date;
  clickCount: number;
  clickChannel?: WinbackClickChannel;
  createdAt: Date;
  updatedAt: Date;
}

const WinbackAttemptSchema = new Schema<IWinbackAttempt>(
  {
    userId: { type: String, required: true, index: true },
    sentAt: { type: Date, required: true, default: Date.now, index: true },
    attemptNumber: { type: Number, required: true, min: 1 },
    tier: {
      type: String,
      enum: ["short_term", "long_term"],
      required: true,
      default: "short_term",
      index: true,
    },
    channels: {
      webPush: { type: Boolean, default: false },
      mobilePush: { type: Boolean, default: false },
      telegram: { type: Boolean, default: false },
    },
    artifactId: { type: String },
    trackingToken: { type: String, index: true, sparse: true, unique: true },
    messagePreview: { type: String, default: "" },
    daysSinceLastMessage: { type: Number, default: 0 },
    userReplied: { type: Boolean, default: false, index: true },
    repliedAt: { type: Date },
    clickedAt: { type: Date },
    clickCount: { type: Number, default: 0 },
    clickChannel: {
      type: String,
      enum: ["webPush", "mobilePush", "telegram", "unknown"],
    },
  },
  { timestamps: true }
);

WinbackAttemptSchema.index({ userId: 1, sentAt: -1 });

export const WinbackAttempt = mongoose.model<IWinbackAttempt>(
  "WinbackAttempt",
  WinbackAttemptSchema
);

export default WinbackAttempt;
