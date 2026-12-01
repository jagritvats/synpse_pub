import mongoose from "mongoose";

const SocialGraphEntrySchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  name: { type: String, required: true },
  aliases: { type: [String], default: [] },
  relationship: {
    type: String,
    enum: [
      "friend",
      "family",
      "colleague",
      "partner",
      "acquaintance",
      "mentor",
      "other",
    ],
    default: "other",
  },
  sentiment: {
    type: String,
    enum: ["positive", "negative", "neutral", "mixed"],
    default: "neutral",
  },
  sentimentScore: { type: Number, default: 5, min: 1, max: 10 },
  sentimentFromPerson: { type: Number, default: 5, min: 1, max: 10 },
  lastMentioned: { type: Date, default: Date.now },
  firstMentioned: { type: Date, default: Date.now },
  mentionCount: { type: Number, default: 1 },
  keyFacts: { type: [String], default: [] },
  recentEvents: {
    type: [
      {
        summary: { type: String, required: true },
        date: { type: Date, default: Date.now },
        sentiment: { type: Number, min: -1, max: 1, default: 0 },
      },
    ],
    default: [],
  },
  trajectory: {
    type: String,
    enum: ["improving", "stable", "declining", "unknown"],
    default: "unknown",
  },
  companionOpinion: { type: String, default: "" },
  aiSummary: { type: String, default: "" },
  isConfirmedByUser: { type: Boolean, default: false },
  isHidden: { type: Boolean, default: false },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
});

SocialGraphEntrySchema.index({ userId: 1, name: 1 }, { unique: true });
SocialGraphEntrySchema.index({ userId: 1, mentionCount: -1 });

export const SocialGraphEntry = mongoose.model(
  "SocialGraphEntry",
  SocialGraphEntrySchema
);
