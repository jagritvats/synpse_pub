import mongoose from "mongoose";

const SocialConnectionSchema = new mongoose.Schema({
  userA: { type: String, required: true },
  userB: { type: String, required: true },
  status: {
    type: String,
    enum: ["pending", "connected", "rejected", "blocked"],
    default: "pending",
  },
  initiatedBy: { type: String, required: true },
  connectionStrength: { type: Number, default: 0 },
  lastInteraction: { type: Date },
  interactionCount: { type: Number, default: 0 },
  sharedInterests: [String],
  createdAt: { type: Date, default: Date.now },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
});

SocialConnectionSchema.index({ userA: 1, userB: 1 }, { unique: true });
SocialConnectionSchema.index({ userA: 1, status: 1 });
SocialConnectionSchema.index({ userB: 1, status: 1 });

export const SocialConnection = mongoose.model(
  "SocialConnection",
  SocialConnectionSchema
);
