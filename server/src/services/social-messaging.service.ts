import { SocialMessage, getConversationId } from "../models/social-message.model";
import { socialService } from "./social.service";
import { notificationService } from "./notification.service";
import { userService } from "./user.service";
import { socialMessageBus } from "./social-message-bus";

class SocialMessagingService {
  /**
   * Send a message between connected users
   */
  async sendMessage(
    senderId: string,
    recipientId: string,
    content: string
  ): Promise<any> {
    if (senderId === recipientId) {
      throw new Error("Cannot send a message to yourself");
    }

    // Verify users are connected
    const isConnected = await socialService.areUsersConnected(senderId, recipientId, "connected");
    if (!isConnected) {
      throw new Error("You must be connected to send messages");
    }

    const conversationId = getConversationId(senderId, recipientId);

    const message = new SocialMessage({
      conversationId,
      senderId,
      recipientId,
      content,
    });

    await message.save();

    // Publish to real-time bus for both participants
    socialMessageBus.publish(recipientId, { type: "message:new", message });
    socialMessageBus.publish(senderId, { type: "message:sent", message });

    // Record as social interaction
    await socialService.recordInteraction(senderId, recipientId, "message", {
      messageId: message._id,
    });

    // Send push notification to recipient
    const [senderProfile, senderUser] = await Promise.all([
      socialService.getSocialProfile(senderId),
      userService.findUserById(senderId),
    ]);
    const senderName = senderProfile?.name || senderUser?.name || "Someone";
    const senderUsername = senderUser?.username;
    const notificationUrl = senderUsername
      ? `/social/algo-chat?user=${encodeURIComponent(senderUsername)}`
      : "/social/algo-chat";
    notificationService
      .sendToUser(recipientId, {
        title: `Message from ${senderName}`,
        body: content.length > 100 ? content.substring(0, 97) + "..." : content,
        url: notificationUrl,
        tag: `social-message-${conversationId}`,
      })
      .catch((err) =>
        console.warn("Failed to send message notification:", err)
      );

    return message;
  }

  /**
   * Get conversation history between two users with cursor pagination
   */
  async getConversation(
    userId: string,
    otherUserId: string,
    limit: number = 50,
    before?: string
  ): Promise<any[]> {
    const conversationId = getConversationId(userId, otherUserId);

    const query: any = { conversationId };
    if (before) {
      query.createdAt = { $lt: new Date(before) };
    }

    // Verify user is a participant
    const messages = await SocialMessage.find(query)
      .sort({ createdAt: -1 })
      .limit(limit)
      .exec();

    // Filter to only messages involving this user
    return messages.filter(
      (msg) => msg.senderId === userId || msg.recipientId === userId
    );
  }

  /**
   * Get all conversations for a user with last message and unread count
   */
  async getConversations(userId: string): Promise<any[]> {
    const conversations = await SocialMessage.aggregate([
      {
        $match: {
          $or: [{ senderId: userId }, { recipientId: userId }],
        },
      },
      {
        $sort: { createdAt: -1 },
      },
      {
        $group: {
          _id: "$conversationId",
          lastMessage: { $first: "$$ROOT" },
          unreadCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$recipientId", userId] },
                    { $eq: ["$readAt", null] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      {
        $sort: { "lastMessage.createdAt": -1 },
      },
      {
        $limit: 50,
      },
    ]).exec();

    // Enrich with user profile data — return username instead of raw MongoDB _id
    const enriched = await Promise.all(
      conversations.map(async (conv) => {
        const lastMsg = conv.lastMessage;
        const otherUserId =
          lastMsg.senderId === userId
            ? lastMsg.recipientId
            : lastMsg.senderId;

        const [profile, otherUser] = await Promise.all([
          socialService.getSocialProfile(otherUserId),
          userService.findUserById(otherUserId),
        ]);

        const otherUsername = otherUser?.username || "unknown";

        return {
          otherUsername,
          otherUserName: profile?.name || otherUser?.name || otherUsername,
          lastMessage: lastMsg,
          unreadCount: conv.unreadCount,
        };
      })
    );

    return enriched;
  }

  /**
   * Poll for new messages after a given timestamp
   */
  async getNewMessages(
    userId: string,
    otherUserId: string,
    after: string
  ): Promise<any[]> {
    const conversationId = getConversationId(userId, otherUserId);

    return SocialMessage.find({
      conversationId,
      createdAt: { $gt: new Date(after) },
    })
      .sort({ createdAt: 1 })
      .exec();
  }

  /**
   * Mark all messages from otherUser as read
   */
  async markAsRead(userId: string, otherUserId: string): Promise<number> {
    const conversationId = getConversationId(userId, otherUserId);

    const result = await SocialMessage.updateMany(
      {
        conversationId,
        recipientId: userId,
        readAt: null,
      },
      { $set: { readAt: new Date() } }
    ).exec();

    return result.modifiedCount;
  }

  /**
   * Get total unread message count for a user
   */
  async getUnreadCount(userId: string): Promise<number> {
    return SocialMessage.countDocuments({
      recipientId: userId,
      readAt: null,
    }).exec();
  }
}

export const socialMessagingService = new SocialMessagingService();
