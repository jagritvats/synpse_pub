import mongoose, { Document, Schema } from "mongoose";

export type DeletionRequestStatus =
  | "pending_verification"
  | "verified"
  | "approved"
  | "completed"
  | "rejected";

export interface IAccountDeletionRequest extends Document {
  _id: string;
  userId: string;
  email: string;
  reason?: string;
  status: DeletionRequestStatus;
  verifyToken: string;
  verifyTokenExpiry: Date;
  processedBy?: string;
  processedAt?: Date;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const AccountDeletionRequestSchema = new Schema<IAccountDeletionRequest>(
  {
    _id: {
      type: String,
      required: true,
      default: () => new mongoose.Types.ObjectId().toString(),
    },
    userId: {
      type: String,
      required: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    reason: {
      type: String,
      trim: true,
      maxlength: 2000,
    },
    status: {
      type: String,
      enum: [
        "pending_verification",
        "verified",
        "approved",
        "completed",
        "rejected",
      ],
      default: "pending_verification",
    },
    verifyToken: {
      type: String,
      required: true,
    },
    verifyTokenExpiry: {
      type: Date,
      required: true,
    },
    processedBy: { type: String },
    processedAt: { type: Date },
    completedAt: { type: Date },
  },
  {
    timestamps: true,
  }
);

AccountDeletionRequestSchema.index({ status: 1, createdAt: -1 });
AccountDeletionRequestSchema.index({ verifyToken: 1 });
AccountDeletionRequestSchema.index({ email: 1, createdAt: -1 });

export const AccountDeletionRequest = mongoose.model<IAccountDeletionRequest>(
  "AccountDeletionRequest",
  AccountDeletionRequestSchema
);

export default AccountDeletionRequest;
