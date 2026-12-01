import mongoose, { Document, Schema } from "mongoose";

export type WebhookProvider = "razorpay" | "google-play";

export interface IWebhookEvent extends Document {
  provider: WebhookProvider;
  eventId: string;
  eventType: string;
  payload: Record<string, unknown>;
  status: "received" | "processed" | "failed";
  error?: string | null;
  receivedAt: Date;
  processedAt?: Date | null;
}

const WebhookEventSchema = new Schema<IWebhookEvent>(
  {
    provider: {
      type: String,
      enum: ["razorpay", "google-play"],
      required: true,
      index: true,
    },
    eventId: {
      type: String,
      required: true,
    },
    eventType: {
      type: String,
      required: true,
      index: true,
    },
    payload: {
      type: Schema.Types.Mixed,
      default: {},
    },
    status: {
      type: String,
      enum: ["received", "processed", "failed"],
      default: "received",
    },
    error: {
      type: String,
      default: null,
    },
    receivedAt: {
      type: Date,
      default: () => new Date(),
    },
    processedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: false }
);

WebhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });
WebhookEventSchema.index({ receivedAt: -1 });

export const WebhookEvent = mongoose.model<IWebhookEvent>(
  "WebhookEvent",
  WebhookEventSchema
);

export default WebhookEvent;
