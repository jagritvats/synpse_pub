import express from "express";
import { socialService } from "../services/social.service";
import { socialMessagingService } from "../services/social-messaging.service";
import { socialGraphService } from "../services/social-graph.service";
import { aiService } from "../services/ai.service";

import { userService } from "../services/user.service";

const router = express.Router();

// Auth applied at mount level in index.ts

/**
 * Get the authenticated user's social profile
 * GET /api/social/profile
 */
router.get("/profile", async (req, res) => {
  try {
    const userId = req.user.id;
    const profile = await socialService.getSocialProfile(userId);

    if (!profile) {
      return res.status(404).json({ error: "Profile not found" });
    }

    res.json(profile);
  } catch (error) {
    console.error("Error getting social profile:", error);
    res.status(500).json({ error: "Failed to get social profile" });
  }
});

/**
 * Create or update the authenticated user's social profile
 * PUT /api/social/profile
 * Body: { name, bio?, interests?, personalityTraits?, matching? }
 */
router.put("/profile", async (req, res) => {
  try {
    const userId = req.user.id;
    const profileData = req.body;

    if (!profileData.name) {
      return res.status(400).json({ error: "Name is required" });
    }

    const profile = await socialService.updateSocialProfile(
      userId,
      profileData
    );
    res.json(profile);
  } catch (error) {
    console.error("Error updating social profile:", error);
    res.status(500).json({ error: "Failed to update social profile" });
  }
});

/**
 * Enable or disable matchmaking for the authenticated user
 * PUT /api/social/matching
 * Body: { enabled, lookingFor?, matchCriteria?, availableForMatching? }
 */
router.put("/matching", async (req, res) => {
  try {
    const userId = req.user.id;
    const { enabled, lookingFor, matchCriteria, availableForMatching } =
      req.body;

    if (typeof enabled !== "boolean") {
      return res.status(400).json({ error: "Enabled flag is required" });
    }

    const profile = await socialService.updateSocialProfile(userId, {
      name: "",
      matching: {
        enabled,
        lookingFor,
        matchCriteria,
        availableForMatching,
      },
    });

    res.json({
      matching: profile.matching,
      success: true,
    });
  } catch (error) {
    console.error("Error updating matching settings:", error);
    res.status(500).json({ error: "Failed to update matching settings" });
  }
});

/**
 * Get the authenticated user's connections
 * GET /api/social/connections?status=connected
 */
router.get("/connections", async (req, res) => {
  try {
    const userId = req.user.id;
    const status = req.query.status as string;

    const connections = await socialService.getUserConnections(userId, status);
    res.json(connections);
  } catch (error) {
    console.error("Error getting user connections:", error);
    res.status(500).json({ error: "Failed to get user connections" });
  }
});

/**
 * Get pending connection requests for the authenticated user
 * GET /api/social/pending-requests
 */
router.get("/pending-requests", async (req, res) => {
  try {
    const userId = req.user.id;

    const pendingRequests =
      await socialService.getPendingConnectionRequests(userId);
    res.json(pendingRequests);
  } catch (error) {
    console.error("Error getting pending requests:", error);
    res.status(500).json({ error: "Failed to get pending requests" });
  }
});

/**
 * Create a connection request from the authenticated user
 * POST /api/social/connect
 * Body: { targetUsername, message? }
 * Also accepts legacy { targetUserId } for backwards compatibility
 */
router.post("/connect", async (req, res) => {
  try {
    const userId = req.user.id;
    const { targetUsername, targetUserId: legacyTargetUserId, message } = req.body;

    // Resolve target user — prefer username, fall back to legacy userId
    let resolvedTargetUserId: string | null = null;

    if (targetUsername) {
      const targetUser = await userService.findUserByUsername(targetUsername);
      if (!targetUser) {
        return res.status(404).json({ error: "User not found" });
      }
      resolvedTargetUserId = String(targetUser._id);
    } else if (legacyTargetUserId) {
      resolvedTargetUserId = legacyTargetUserId;
    }

    if (!resolvedTargetUserId) {
      return res.status(400).json({ error: "Target username is required" });
    }

    const connection = await socialService.createConnectionRequest(
      userId,
      resolvedTargetUserId,
      message
    );
    res.status(201).json(connection);
  } catch (error: any) {
    console.error("Error creating connection request:", error);
    res.status(500).json({
      error: "Failed to create connection request",
      message: error?.message || "Unknown error",
    });
  }
});

/**
 * Resolve a username param to a MongoDB userId
 */
async function resolveUsername(username: string): Promise<string | null> {
  const user = await userService.findUserByUsername(username);
  return user ? String(user._id) : null;
}

/**
 * Accept a connection request for the authenticated user
 * POST /api/social/accept-connection/:connectionUsername
 */
router.post("/accept-connection/:connectionUsername", async (req, res) => {
  try {
    const userId = req.user.id;
    const connectionUserId = await resolveUsername(req.params.connectionUsername);

    if (!connectionUserId) {
      return res.status(404).json({ error: "User not found" });
    }

    const success = await socialService.acceptConnection(
      userId,
      connectionUserId
    );

    if (success) {
      res.json({ success: true });
    } else {
      res.status(400).json({
        error: "Failed to accept connection",
        message: "Connection request not found or invalid",
      });
    }
  } catch (error) {
    console.error("Error accepting connection:", error);
    res.status(500).json({ error: "Failed to accept connection" });
  }
});

/**
 * Record an interaction between users (requires authenticated user as userA)
 * POST /api/social/interactions
 * Body: { targetUsername, interactionType, metadata? }
 * Also accepts legacy { userB } for backwards compatibility
 */
router.post("/interactions", async (req, res) => {
  try {
    const userA = req.user.id;
    const { targetUsername, userB: legacyUserB, interactionType, metadata } = req.body;

    let resolvedUserB: string | null = null;
    if (targetUsername) {
      resolvedUserB = await resolveUsername(targetUsername);
      if (!resolvedUserB) {
        return res.status(404).json({ error: "User not found" });
      }
    } else if (legacyUserB) {
      resolvedUserB = legacyUserB;
    }

    if (!resolvedUserB || !interactionType) {
      return res.status(400).json({
        error: "Missing required fields",
        required: ["targetUsername", "interactionType"],
      });
    }

    const success = await socialService.recordInteraction(
      userA,
      resolvedUserB,
      interactionType,
      metadata
    );

    if (success) {
      res.json({ success: true });
    } else {
      res.status(400).json({
        error: "Failed to record interaction",
        message: "Users might not be connected or other issue",
      });
    }
  } catch (error) {
    console.error("Error recording interaction:", error);
    res.status(500).json({ error: "Failed to record interaction" });
  }
});

/**
 * Reject a connection request
 * POST /api/social/reject-connection/:connectionUsername
 */
router.post("/reject-connection/:connectionUsername", async (req, res) => {
  try {
    const userId = req.user.id;
    const connectionUserId = await resolveUsername(req.params.connectionUsername);

    if (!connectionUserId) {
      return res.status(404).json({ error: "User not found" });
    }

    const success = await socialService.rejectConnection(
      userId,
      connectionUserId
    );

    if (success) {
      res.json({ success: true });
    } else {
      res.status(400).json({
        error: "Failed to reject connection",
        message: "Connection request not found or you are not the recipient",
      });
    }
  } catch (error) {
    console.error("Error rejecting connection:", error);
    res.status(500).json({ error: "Failed to reject connection" });
  }
});

/**
 * Block a user
 * POST /api/social/block-connection/:connectionUsername
 */
router.post("/block-connection/:connectionUsername", async (req, res) => {
  try {
    const userId = req.user.id;
    const connectionUserId = await resolveUsername(req.params.connectionUsername);

    if (!connectionUserId) {
      return res.status(404).json({ error: "User not found" });
    }

    const success = await socialService.blockConnection(
      userId,
      connectionUserId
    );

    if (success) {
      res.json({ success: true });
    } else {
      res.status(400).json({
        error: "Failed to block user",
        message: "No connection found with this user",
      });
    }
  } catch (error) {
    console.error("Error blocking connection:", error);
    res.status(500).json({ error: "Failed to block user" });
  }
});

/**
 * Disconnect from a connected user (removes connection, allows reconnecting later)
 * POST /api/social/disconnect/:connectionUsername
 */
router.post("/disconnect/:connectionUsername", async (req, res) => {
  try {
    const userId = req.user.id;
    const connectionUserId = await resolveUsername(req.params.connectionUsername);

    if (!connectionUserId) {
      return res.status(404).json({ error: "User not found" });
    }

    const success = await socialService.disconnectConnection(
      userId,
      connectionUserId
    );

    if (success) {
      res.json({ success: true });
    } else {
      res.status(400).json({
        error: "Failed to disconnect",
        message: "No active connection found with this user",
      });
    }
  } catch (error) {
    console.error("Error disconnecting:", error);
    res.status(500).json({ error: "Failed to disconnect" });
  }
});

/**
 * Cancel a pending connection request (only by initiator)
 * DELETE /api/social/cancel-connection/:connectionUsername
 */
router.delete("/cancel-connection/:connectionUsername", async (req, res) => {
  try {
    const userId = req.user.id;
    const connectionUserId = await resolveUsername(req.params.connectionUsername);

    if (!connectionUserId) {
      return res.status(404).json({ error: "User not found" });
    }

    const success = await socialService.cancelConnectionRequest(
      userId,
      connectionUserId
    );

    if (success) {
      res.json({ success: true });
    } else {
      res.status(400).json({
        error: "Failed to cancel connection request",
        message: "Request not found or you are not the initiator",
      });
    }
  } catch (error) {
    console.error("Error cancelling connection request:", error);
    res.status(500).json({ error: "Failed to cancel connection request" });
  }
});

/**
 * Search users by name or interests
 * GET /api/social/search?q=query&limit=20
 */
router.get("/search", async (req, res) => {
  try {
    const userId = req.user.id;
    const query = req.query.q as string;
    const limit = parseInt(req.query.limit as string) || 20;

    if (!query || query.trim().length < 2) {
      return res.status(400).json({ error: "Search query must be at least 2 characters" });
    }

    const results = await socialService.searchUsers(userId, query.trim(), limit);
    res.json(results);
  } catch (error) {
    console.error("Error searching users:", error);
    res.status(500).json({ error: "Failed to search users" });
  }
});

/**
 * Discover matchable profiles
 * GET /api/social/discover-users?limit=20
 */
router.get("/discover-users", async (req, res) => {
  try {
    const userId = req.user.id;
    const limit = parseInt(req.query.limit as string) || 20;

    const profiles = await socialService.discoverProfiles(userId, limit);
    res.json(profiles);
  } catch (error) {
    console.error("Error discovering profiles:", error);
    res.status(500).json({ error: "Failed to discover profiles" });
  }
});

/**
 * Discover semantically-similar profiles ("people like you") via embedding
 * vector search over the social-profile directory.
 * GET /api/social/discover-similar?limit=10
 */
router.get("/discover-similar", async (req, res) => {
  try {
    const userId = req.user.id;
    const limit = Math.min(parseInt(req.query.limit as string) || 10, 50);

    const profiles = await socialService.findSimilarProfiles(userId, limit);
    res.json(profiles);
  } catch (error) {
    console.error("Error discovering similar profiles:", error);
    res.status(500).json({ error: "Failed to discover similar profiles" });
  }
});

/**
 * Get social data for the authenticated user's context
 * GET /api/social/context-data
 */
router.get("/context-data", async (req, res) => {
  try {
    const userId = req.user.id;

    const socialData = await socialService.getUserSocialData(userId);

    if (!socialData) {
      return res.status(404).json({ error: "Social data not found" });
    }

    res.json(socialData);
  } catch (error) {
    console.error("Error getting social context data:", error);
    res.status(500).json({ error: "Failed to get social context data" });
  }
});

// ─── Messaging Routes ──────────────────────────────────────────────────────

/**
 * Get all conversations for the authenticated user
 * GET /api/social/conversations
 */
router.get("/conversations", async (req, res) => {
  try {
    const userId = req.user.id;
    const conversations = await socialMessagingService.getConversations(userId);
    res.json(conversations);
  } catch (error) {
    console.error("Error getting conversations:", error);
    res.status(500).json({ error: "Failed to get conversations" });
  }
});

/**
 * Get total unread message count
 * GET /api/social/unread-count
 */
router.get("/unread-count", async (req, res) => {
  try {
    const userId = req.user.id;
    const count = await socialMessagingService.getUnreadCount(userId);
    res.json({ count });
  } catch (error) {
    console.error("Error getting unread count:", error);
    res.status(500).json({ error: "Failed to get unread count" });
  }
});

/**
 * Poll for new messages in a conversation
 * GET /api/social/messages/:otherUsername/new?after=timestamp
 */
router.get("/messages/:otherUsername/new", async (req, res) => {
  try {
    const userId = req.user.id;
    const otherUserId = await resolveUsername(req.params.otherUsername);

    if (!otherUserId) {
      return res.status(404).json({ error: "User not found" });
    }

    const after = req.query.after as string;

    if (!after) {
      return res.status(400).json({ error: "after parameter is required" });
    }

    const messages = await socialMessagingService.getNewMessages(
      userId,
      otherUserId,
      after
    );
    res.json(messages);
  } catch (error) {
    console.error("Error polling new messages:", error);
    res.status(500).json({ error: "Failed to get new messages" });
  }
});

/**
 * Mark messages as read in a conversation
 * PUT /api/social/messages/:otherUsername/read
 */
router.put("/messages/:otherUsername/read", async (req, res) => {
  try {
    const userId = req.user.id;
    const otherUserId = await resolveUsername(req.params.otherUsername);

    if (!otherUserId) {
      return res.status(404).json({ error: "User not found" });
    }

    const count = await socialMessagingService.markAsRead(userId, otherUserId);
    res.json({ success: true, markedCount: count });
  } catch (error) {
    console.error("Error marking messages as read:", error);
    res.status(500).json({ error: "Failed to mark messages as read" });
  }
});

/**
 * Get conversation history with a user
 * GET /api/social/messages/:otherUsername?before=&limit=50
 */
router.get("/messages/:otherUsername", async (req, res) => {
  try {
    const userId = req.user.id;
    const otherUserId = await resolveUsername(req.params.otherUsername);

    if (!otherUserId) {
      return res.status(404).json({ error: "User not found" });
    }

    const limit = parseInt(req.query.limit as string) || 50;
    const before = req.query.before as string | undefined;

    const messages = await socialMessagingService.getConversation(
      userId,
      otherUserId,
      limit,
      before
    );
    res.json(messages);
  } catch (error) {
    console.error("Error getting conversation:", error);
    res.status(500).json({ error: "Failed to get conversation" });
  }
});

/**
 * Send a message to a connected user
 * POST /api/social/messages/:otherUsername
 */
router.post("/messages/:otherUsername", async (req, res) => {
  try {
    const userId = req.user.id;
    const otherUserId = await resolveUsername(req.params.otherUsername);

    if (!otherUserId) {
      return res.status(404).json({ error: "User not found" });
    }

    const { content } = req.body;

    if (!content || !content.trim()) {
      return res.status(400).json({ error: "Message content is required" });
    }

    const message = await socialMessagingService.sendMessage(
      userId,
      otherUserId,
      content.trim()
    );
    res.status(201).json(message);
  } catch (error: any) {
    console.error("Error sending message:", error);
    res.status(500).json({
      error: "Failed to send message",
      message: error?.message || "Unknown error",
    });
  }
});

/**
 * Generate AI-powered conversation openers for a new chat
 * POST /api/social/icebreaker/:otherUsername
 */
router.post("/icebreaker/:otherUsername", async (req, res) => {
  try {
    const userId = req.user.id;
    const otherUserId = await resolveUsername(req.params.otherUsername);

    if (!otherUserId) {
      return res.status(404).json({ error: "User not found" });
    }
    if (otherUserId === userId) {
      return res.status(400).json({ error: "Cannot generate icebreakers for yourself" });
    }

    const [myProfile, theirProfile] = await Promise.all([
      socialService.getSocialProfile(userId),
      socialService.getSocialProfile(otherUserId),
    ]);

    if (!theirProfile) {
      return res.status(404).json({ error: "Recipient profile not found" });
    }

    const myInterests = (myProfile?.interests as string[] | undefined) || [];
    const theirInterests = (theirProfile.interests as string[] | undefined) || [];
    const sharedInterests = myInterests.filter((i) => theirInterests.includes(i));

    const prompt = `Generate 3 short conversational openers (under 15 words each) that ${
      myProfile?.name || "someone"
    } could send to ${theirProfile.name} when starting their first chat. Keep them warm and specific, not cringey or generic.

Their bio: ${theirProfile.bio || "(none)"}
Shared interests: ${sharedInterests.length > 0 ? sharedInterests.join(", ") : "(none)"}
Their other interests: ${theirInterests.slice(0, 5).join(", ") || "(none)"}

Return ONLY a JSON array of exactly 3 strings, no commentary, no markdown fences.`;

    const result = await aiService.generateAuxiliaryResponse(prompt, {
      temperature: 0.7,
      max_tokens: 200,
    });

    let icebreakers: string[] = [];
    try {
      const cleaned = result.text.replace(/```json|```/g, "").trim();
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed)) {
        icebreakers = parsed
          .filter((o): o is string => typeof o === "string" && o.trim().length > 0)
          .slice(0, 3);
      }
    } catch {
      // Fallback: heuristic line parsing
      icebreakers = result.text
        .split("\n")
        .map((line) => line.replace(/^[\d.\-*"\s]+/, "").replace(/["]+$/, "").trim())
        .filter((line) => line.length > 0 && line.length < 200)
        .slice(0, 3);
    }

    res.json({ icebreakers });
  } catch (error) {
    console.error("Error generating icebreakers:", error);
    res.status(500).json({ error: "Failed to generate icebreakers" });
  }
});

/**
 * Get social graph people (extracted from chats) annotated with linkedUser when
 * the person matches a real Synpse user.
 * GET /api/social/graph-people
 */
router.get("/graph-people", async (req, res) => {
  try {
    const userId = req.user.id;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 50);
    const people = await socialGraphService.getGraphPeopleWithUserMatches(userId, limit);
    res.json(people);
  } catch (error: any) {
    console.error("Error getting graph people:", error);
    res.status(500).json({
      error: "Failed to get graph people",
      message: error?.message || "Unknown error",
    });
  }
});

/**
 * Get stale relationships ("Keep in touch") — people from social graph not
 * mentioned in N days. Each entry also annotated with linkedUser when present.
 * GET /api/social/keep-in-touch?days=14
 */
router.get("/keep-in-touch", async (req, res) => {
  try {
    const userId = req.user.id;
    const days = Math.min(Math.max(parseInt(req.query.days as string) || 14, 1), 90);
    const stale = await socialGraphService.getStaleRelationships(userId, days);

    if (stale.length === 0) {
      return res.json([]);
    }

    const enriched = await Promise.all(
      stale.map(async (entry: any) => {
        const linkedUser = await socialGraphService.findLinkedUser([
          entry.name,
          ...(entry.aliases || []),
        ]);
        return {
          _id: entry._id,
          name: entry.name,
          relationship: entry.relationship,
          mentionCount: entry.mentionCount,
          lastMentioned: entry.lastMentioned,
          aiSummary: entry.aiSummary,
          linkedUser,
        };
      })
    );

    res.json(enriched);
  } catch (error: any) {
    console.error("Error getting keep-in-touch list:", error);
    res.status(500).json({
      error: "Failed to get keep-in-touch list",
      message: error?.message || "Unknown error",
    });
  }
});

/**
 * Skip (dismiss) a match. Removes from current recentMatches and excludes
 * from future runs.
 * POST /api/social/matchmaking/skip   body: { targetUsername }
 */
router.post("/matchmaking/skip", async (req, res) => {
  try {
    const userId = req.user.id;
    const { targetUsername, targetUserId } = req.body || {};
    let resolvedTargetId: string | null = null;
    if (targetUsername) {
      resolvedTargetId = await resolveUsername(targetUsername);
      if (!resolvedTargetId) {
        return res.status(404).json({ error: "User not found" });
      }
    } else if (targetUserId) {
      resolvedTargetId = targetUserId;
    }
    if (!resolvedTargetId) {
      return res.status(400).json({ error: "targetUsername is required" });
    }
    const ok = await socialService.skipMatch(userId, resolvedTargetId);
    res.json({ success: ok });
  } catch (error: any) {
    console.error("Error skipping match:", error);
    res.status(500).json({
      error: "Failed to skip match",
      message: error?.message || "Unknown error",
    });
  }
});

/**
 * Manually run matchmaking for the current user.
 * Rate-limited to one call per 60s per user.
 * POST /api/social/matchmaking/run
 */
const MANUAL_MATCHMAKING_COOLDOWN_MS = 60_000;
router.post("/matchmaking/run", async (req, res) => {
  try {
    const userId = req.user.id;
    const sinceLast = await socialService.msSinceLastManualMatchmaking(userId);
    if (sinceLast !== null && sinceLast < MANUAL_MATCHMAKING_COOLDOWN_MS) {
      const retryAfter = Math.ceil((MANUAL_MATCHMAKING_COOLDOWN_MS - sinceLast) / 1000);
      res.set("Retry-After", String(retryAfter));
      return res.status(429).json({
        error: "Too many requests",
        message: `Please wait ${retryAfter}s before refreshing matches again.`,
        retryAfterSeconds: retryAfter,
      });
    }

    const matches = await socialService.runMatchmakingForUser(userId);
    res.json({ matches, count: matches.length });
  } catch (error: any) {
    console.error("Error running manual matchmaking:", error);
    res.status(500).json({
      error: "Failed to run matchmaking",
      message: error?.message || "Unknown error",
    });
  }
});

export default router;
