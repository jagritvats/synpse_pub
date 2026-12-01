import mongoose, { Document, Schema } from "mongoose";
import { UserPlan } from "./user.model";

export type SubscriptionProvider = "razorpay" | "google-play";

export type SubscriptionRecordStatus =
  | "created"
  | "authenticated"
  | "active"
  | "pending"
  | "cancel_requested"
  | "cancelled"
  | "completed"
  | "expired"
  | "halted"
  | "failed";

export interface ISubscriptionRecord extends Document {
  userId: mongoose.Types.ObjectId;
  plan: Extract<UserPlan, "pro" | "max">;
  provider: SubscriptionProvider;
  /** ISO 4217 code. INR/USD for Razorpay; Google Play returns user-region code. */
  currency: string;
  providerCustomerId?: string | null;
  providerSubscriptionId: string;
  latestPaymentId?: string | null;
  status: SubscriptionRecordStatus;
  cancelAtCycleEnd: boolean;
  currentStart?: Date | null;
  currentEnd?: Date | null;
  rawTimestamps?: Record<string, number | null | undefined>;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const SubscriptionRecordSchema = new Schema<ISubscriptionRecord>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    plan: {
      type: String,
      enum: ["pro", "max"],
      required: true,
    },
    provider: {
      type: String,
      enum: ["razorpay", "google-play"],
      required: true,
      default: "razorpay",
    },
    currency: {
      type: String,
      required: true,
    },
    providerCustomerId: {
      type: String,
      default: null,
    },
    providerSubscriptionId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    latestPaymentId: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: [
        "created",
        "authenticated",
        "active",
        "pending",
        "cancel_requested",
        "cancelled",
        "completed",
        "expired",
        "halted",
        "failed",
      ],
      required: true,
      default: "created",
    },
    cancelAtCycleEnd: {
      type: Boolean,
      default: false,
    },
    currentStart: {
      type: Date,
      default: null,
    },
    currentEnd: {
      type: Date,
      default: null,
    },
    rawTimestamps: {
      type: Schema.Types.Mixed,
      default: {},
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true }
);

SubscriptionRecordSchema.index({ userId: 1, provider: 1, status: 1 });
SubscriptionRecordSchema.index({ userId: 1, updatedAt: -1 });

export const SubscriptionRecord = mongoose.model<ISubscriptionRecord>(
  "SubscriptionRecord",
  SubscriptionRecordSchema
);

export default SubscriptionRecord;
