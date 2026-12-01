import mongoose, { Document, Schema } from "mongoose";

export type RefreshSessionClientType = "web" | "mobile";

export interface IRefreshSession extends Document {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt?: Date;
  replacedBy?: string;
  lastUsedAt?: Date;
  createdByIp?: string;
  createdByUserAgent?: string;
  lastUsedIp?: string;
  lastUsedUserAgent?: string;
  clientType: RefreshSessionClientType;
}

const RefreshSessionSchema = new Schema<IRefreshSession>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    replacedBy: {
      type: String,
      default: null,
    },
    lastUsedAt: {
      type: Date,
      default: null,
    },
    createdByIp: {
      type: String,
      default: null,
    },
    createdByUserAgent: {
      type: String,
      default: null,
    },
    lastUsedIp: {
      type: String,
      default: null,
    },
    lastUsedUserAgent: {
      type: String,
      default: null,
    },
    clientType: {
      type: String,
      enum: ["web", "mobile"],
      required: true,
    },
  },
  { timestamps: true }
);

RefreshSessionSchema.index({ userId: 1, clientType: 1, expiresAt: 1 });

const RefreshSession = mongoose.model<IRefreshSession>(
  "RefreshSession",
  RefreshSessionSchema
);

export default RefreshSession;
