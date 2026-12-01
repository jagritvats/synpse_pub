import mongoose, { Document, Schema } from "mongoose";

export type FeedbackType = "bug" | "feedback" | "feature-request" | "contact";
export type FeedbackStatus = "open" | "reviewed" | "closed";

export interface IFeedback extends Document {
  _id: string;
  userId: string;
  email: string;
  type: FeedbackType;
  subject: string;
  description: string;
  status: FeedbackStatus;
  createdAt: Date;
  updatedAt: Date;
}

const FeedbackSchema = new Schema<IFeedback>(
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
    type: {
      type: String,
      enum: ["bug", "feedback", "feature-request", "contact"],
      required: true,
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 5000,
    },
    status: {
      type: String,
      enum: ["open", "reviewed", "closed"],
      default: "open",
    },
  },
  {
    timestamps: true,
  }
);

FeedbackSchema.index({ userId: 1, createdAt: -1 });
FeedbackSchema.index({ status: 1, createdAt: -1 });

export const Feedback = mongoose.model<IFeedback>("Feedback", FeedbackSchema);

export default Feedback;
