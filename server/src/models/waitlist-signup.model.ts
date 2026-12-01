import mongoose, { Schema, Document } from "mongoose";

export interface IWaitlistSignup extends Document {
  email: string;
  createdAt: Date;
}

const WaitlistSignupSchema: Schema = new Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
  },
  { timestamps: true }
);

export const WaitlistSignup = mongoose.model<IWaitlistSignup>(
  "WaitlistSignup",
  WaitlistSignupSchema
);

export default WaitlistSignup;
