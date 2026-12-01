import mongoose, { Schema, Document } from "mongoose";

export interface IPushSubscription extends Document {
  userId: string;
  subscription: {
    endpoint: string;
    keys: {
      p256dh: string;
      auth: string;
    };
  };
  userAgent: string;
  createdAt: Date;
  updatedAt: Date;
}

const PushSubscriptionSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    subscription: {
      endpoint: { type: String, required: true, unique: true },
      keys: {
        p256dh: { type: String, required: true },
        auth: { type: String, required: true },
      },
    },
    userAgent: { type: String, default: "" },
  },
  { timestamps: true }
);

export default mongoose.model<IPushSubscription>(
  "PushSubscription",
  PushSubscriptionSchema
);
