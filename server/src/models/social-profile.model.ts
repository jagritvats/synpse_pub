import mongoose from "mongoose";

const SocialProfileSchema = new mongoose.Schema({
  userId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  bio: { type: String },
  interests: [String],
  preferences: { type: mongoose.Schema.Types.Mixed, default: {} },
  connectionCount: { type: Number, default: 0 },
  recentInteractions: { type: Number, default: 0 },
  personalityTraits: [String],
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
  isActive: { type: Boolean, default: true },
  matching: {
    enabled: { type: Boolean, default: false },
    lookingFor: [String],
    matchCriteria: { type: mongoose.Schema.Types.Mixed, default: {} },
    availableForMatching: { type: Boolean, default: false },
    lastManualRunAt: { type: Date },
    // Cached embedding of bio + interests + lookingFor.
    // Recomputed when source fields change or after 7d.
    embedding: { type: [Number], default: undefined },
    embeddingComputedAt: { type: Date },
    embeddingSourceHash: { type: String },
    // userIds the user has dismissed; excluded from future matchmaking
    skipList: { type: [String], default: [] },
    // Last time we sent a push for a fresh match (rate-limit, 24h)
    lastMatchPushAt: { type: Date },
    recentMatches: [
      {
        userId: String,
        username: String,
        name: String,
        matchScore: Number,
        sharedInterests: [String],
        // Optional badges populated by the upgraded matchmaker
        reason: String,
        mutual: { type: Boolean, default: false },
        fofCount: { type: Number, default: 0 },
        timestamp: Date,
        interacted: { type: Boolean, default: false },
      },
    ],
  },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
});

SocialProfileSchema.index({ userId: 1 });
SocialProfileSchema.index({ "matching.availableForMatching": 1 });
SocialProfileSchema.index({ interests: 1 });

export const SocialProfile = mongoose.model(
  "SocialProfile",
  SocialProfileSchema
);
