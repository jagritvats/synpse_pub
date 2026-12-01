import mongoose from "mongoose";

const SocialMessageSchema = new mongoose.Schema({
  conversationId: { type: String, required: true, index: true },
  senderId: { type: String, required: true },
  recipientId: { type: String, required: true },
  content: { type: String, required: true },
  readAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
});

SocialMessageSchema.index({ conversationId: 1, createdAt: -1 });
SocialMessageSchema.index({ recipientId: 1, readAt: 1 });

export const SocialMessage = mongoose.model(
  "SocialMessage",
  SocialMessageSchema
);

/**
 * Generate a consistent conversation ID from two user IDs
 */
export function getConversationId(userA: string, userB: string): string {
  return [userA, userB].sort().join("_");
}
