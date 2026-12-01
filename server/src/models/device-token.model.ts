import mongoose, { Schema, Document } from "mongoose";

export interface IDeviceToken extends Document {
  userId: string;
  token: string;
  platform: "android" | "ios";
  createdAt: Date;
  updatedAt: Date;
}

const DeviceTokenSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    token: { type: String, required: true, unique: true },
    platform: {
      type: String,
      enum: ["android", "ios"],
      required: true,
    },
  },
  { timestamps: true }
);

export default mongoose.model<IDeviceToken>("DeviceToken", DeviceTokenSchema);
