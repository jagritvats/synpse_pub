import mongoose, { Schema, Document } from "mongoose";

export interface IWaitlist extends Document {
  userId: mongoose.Types.ObjectId;
  email: string;
  plan: "pro" | "max";
  createdAt: Date;
  updatedAt: Date;
}

const WaitlistSchema: Schema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    plan: {
      type: String,
      enum: ["pro", "max"],
      required: true,
    },
  },
  { timestamps: true }
);

WaitlistSchema.index({ plan: 1 });
WaitlistSchema.index({ userId: 1, plan: 1 }, { unique: true });

export const Waitlist = mongoose.model<IWaitlist>("Waitlist", WaitlistSchema);

export default Waitlist;
