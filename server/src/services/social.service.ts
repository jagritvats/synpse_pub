import { memoryService, MemoryCategory } from "./memory.service";
import { MemoryType } from "../models/memory.model";
import { notificationService } from "./notification.service";
import { embeddingService } from "./embedding.service";
import { mongoVectorDbService } from "./mongo-vector-db.service";
import { aiService } from "./ai.service";
import { SocialProfile } from "../models/social-profile.model";
import { SocialConnection } from "../models/social-connection.model";
import { userService } from "./user.service";
import { planService } from "./plan.service";
import { createHash } from "crypto";

const EMBEDDING_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const FRESH_MATCH_PUSH_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const FRESH_MATCH_SCORE_THRESHOLD = 0.8;
// VectorDocument type tag for the cross-user social-profile directory index.
const SOCIAL_PROFILE_VECTOR_TYPE = "social-profile";

function cosineSimilarity(a: number[], b: number[]): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) {
    return 0;
  }
  let dot = 0,
    normA = 0,
    normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB) + 1e-8);
}

function profileEmbeddingSource(profile: any): string {
  const parts = [
    profile.bio || "",
    (profile.interests || []).join(", "),
    (profile.personalityTraits || []).join(", "),
    (profile.matching?.lookingFor || []).join(", "),
  ];
  return parts.filter(Boolean).join(" | ").trim();
}

function hashEmbeddingSource(text: string): string {
  return createHash("sha1").update(text).digest("hex");
}

/**
 * Interface for social context
 */
export interface SocialContext {
  recentInteractions: number;
  connectionCount: number;
  pendingConnectionRequests?: number;
  topConnections?: Array<{
    name: string;
    connectionStrength: number;
    lastInteractionDays: number;
  }>;
  matches?: Array<{
    username?: string;
    name: string;
    matchScore: number;
    interests: string[];
    sharedInterests?: string[];
  }>;
}

/**
 * Service for managing social interactions and matchmaking
 */
class SocialService {
  // Guards the one-time lazy backfill of the social-profile vector index.
  private profilesIndexed = false;

  constructor() {
    // Run matchmaking process periodically (twice daily)
    setInterval(() => this.runMatchmaking(), 12 * 60 * 60 * 1000);

    // Update connection strengths periodically (daily)
    setInterval(() => this.updateConnectionStrengths(), 24 * 60 * 60 * 1000);
  }

  /**
   * Create or update a user's social profile
   */
  async updateSocialProfile(
    userId: string,
    profileData: {
      name: string;
      bio?: string;
      interests?: string[];
      preferences?: Record<string, any>;
      personalityTraits?: string[];
      matching?: {
        enabled?: boolean;
        lookingFor?: string[];
        matchCriteria?: Record<string, any>;
        availableForMatching?: boolean;
      };
    }
  ): Promise<any> {
    const updateData: any = {
      ...profileData,
      updatedAt: new Date(),
    };

    if (profileData.matching) {
      const matchingUpdate: Record<string, any> = {};
      for (const [key, value] of Object.entries(profileData.matching)) {
        matchingUpdate[`matching.${key}`] = value;
      }
      delete updateData.matching;
      Object.assign(updateData, matchingUpdate);
    }

    const profile = await SocialProfile.findOneAndUpdate(
      { userId },
      {
        $set: updateData,
        $setOnInsert: {
          userId,
          connectionCount: 0,
          recentInteractions: 0,
          createdAt: new Date(),
          isActive: true,
        },
      },
      { upsert: true, new: true }
    ).exec();

    // Keep the semantic-discovery index in sync: (re)embed + index matchable
    // profiles, or drop them from the directory when matching is disabled.
    try {
      if (profile?.matching?.enabled && profile?.matching?.availableForMatching) {
        await this.getOrComputeProfileEmbedding(profile);
      } else {
        await mongoVectorDbService.deleteBySource(
          SOCIAL_PROFILE_VECTOR_TYPE,
          userId
        );
      }
    } catch {
      // Best-effort — discovery degrades gracefully if indexing fails
    }

    return profile;
  }

  /**
   * Get a user's social profile
   */
  async getSocialProfile(userId: string): Promise<any | null> {
    return SocialProfile.findOne({ userId }).exec();
  }

  /**
   * Create a connection request between two users
   */
  async createConnectionRequest(
    initiatingUserId: string,
    targetUserId: string,
    message?: string
  ): Promise<any> {
    if (initiatingUserId === targetUserId) {
      throw new Error("Cannot connect with yourself");
    }

    const initiatorProfile = await this.getSocialProfile(initiatingUserId);
    const targetProfile = await this.getSocialProfile(targetUserId);

    if (!initiatorProfile) {
      throw new Error("Initiating user profile not found");
    }
    if (!targetProfile) {
      throw new Error("Target user profile not found");
    }

    // Check if connection already exists
    const existingConnection = await SocialConnection.findOne({
      $or: [
        { userA: initiatingUserId, userB: targetUserId },
        { userA: targetUserId, userB: initiatingUserId },
      ],
    }).exec();

    if (existingConnection) {
      throw new Error("Connection already exists");
    }

    // Find shared interests
    const sharedInterests = initiatorProfile.interests.filter(
      (interest: string) => targetProfile.interests.includes(interest)
    );

    const newConnection = new SocialConnection({
      userA:
        initiatingUserId < targetUserId ? initiatingUserId : targetUserId,
      userB:
        initiatingUserId < targetUserId ? targetUserId : initiatingUserId,
      status: "pending",
      initiatedBy: initiatingUserId,
      sharedInterests,
      metadata: { initialMessage: message },
    });

    await newConnection.save();

    await SocialProfile.updateOne(
      { userId: initiatingUserId },
      { $inc: { recentInteractions: 1 } }
    ).exec();

    // Send push notification to target user
    notificationService
      .sendToUser(targetUserId, {
        title: "New Connection Request",
        body: `${initiatorProfile.name} wants to connect with you`,
        url: "/social/connections",
        tag: "social-connection-request",
      })
      .catch((err) =>
        console.warn("Failed to send connection notification:", err)
      );

    return newConnection;
  }

  /**
   * Accept a connection request
   */
  async acceptConnection(
    userId: string,
    connectionUserId: string
  ): Promise<boolean> {
    const connection = await SocialConnection.findOne({
      $or: [
        { userA: userId, userB: connectionUserId },
        { userA: connectionUserId, userB: userId },
      ],
      status: "pending",
      initiatedBy: connectionUserId,
    }).exec();

    if (!connection) {
      return false;
    }

    connection.status = "connected";
    connection.lastInteraction = new Date();
    await connection.save();

    await SocialProfile.updateOne(
      { userId },
      { $inc: { connectionCount: 1, recentInteractions: 1 } }
    ).exec();

    await SocialProfile.updateOne(
      { userId: connectionUserId },
      { $inc: { connectionCount: 1, recentInteractions: 1 } }
    ).exec();

    // Create memory for both users
    const userProfile = await this.getSocialProfile(userId);
    const connectionProfile = await this.getSocialProfile(connectionUserId);

    if (userProfile && connectionProfile) {
      await memoryService.addMemory(
        userId,
        `Connected with ${connectionProfile.name}`,
        MemoryType.LONG_TERM,
        "social-service",
        { connectionId: connection._id, type: "new-connection" },
        6,
        MemoryCategory.RELATIONSHIP
      );

      await memoryService.addMemory(
        connectionUserId,
        `Connected with ${userProfile.name}`,
        MemoryType.LONG_TERM,
        "social-service",
        { connectionId: connection._id, type: "new-connection" },
        6,
        MemoryCategory.RELATIONSHIP
      );

      // Notify the initiator that their request was accepted
      notificationService
        .sendToUser(connectionUserId, {
          title: "Connection Accepted",
          body: `${userProfile.name} accepted your connection request`,
          url: "/social/connections",
          tag: "social-connection-accepted",
        })
        .catch((err) =>
          console.warn("Failed to send acceptance notification:", err)
        );
    }

    return true;
  }

  /**
   * Get all connections for a user
   */
  async getUserConnections(
    userId: string,
    status?: string,
    limit: number = 50
  ): Promise<any[]> {
    const query: any = {
      $or: [{ userA: userId }, { userB: userId }],
    };

    if (status) {
      query.status = status;
    }

    const connections = await SocialConnection.find(query)
      .sort({ lastInteraction: -1 })
      .limit(limit)
      .exec();

    // Enhance connections with user info — resolve usernames to avoid exposing MongoDB _ids
    return Promise.all(
      connections.map(async (conn) => {
        const otherUserId = conn.userA === userId ? conn.userB : conn.userA;
        const initiatedBySelf = conn.initiatedBy === userId;

        const [otherProfile, otherUser] = await Promise.all([
          SocialProfile.findOne({ userId: otherUserId }).exec(),
          userService.findUserById(otherUserId),
        ]);

        const otherUsername = otherUser?.username || "unknown";

        return {
          _id: conn._id,
          userA: conn.userA === userId ? "self" : otherUsername,
          userB: conn.userB === userId ? "self" : otherUsername,
          status: conn.status,
          initiatedBy: initiatedBySelf ? "self" : otherUsername,
          connectionStrength: conn.connectionStrength,
          lastInteraction: conn.lastInteraction,
          interactionCount: conn.interactionCount,
          sharedInterests: conn.sharedInterests,
          createdAt: conn.createdAt,
          metadata: conn.metadata,
          otherUser: {
            username: otherUsername,
            name: otherProfile?.name || otherUser?.name || otherUsername,
            bio: otherProfile?.bio,
          },
        };
      })
    );
  }

  /**
   * Get pending connection requests for a user
   */
  async getPendingConnectionRequests(userId: string): Promise<any[]> {
    return this.getUserConnections(userId, "pending");
  }

  /**
   * Record an interaction between connected users
   */
  async recordInteraction(
    userA: string,
    userB: string,
    interactionType: string,
    metadata?: Record<string, any>
  ): Promise<boolean> {
    const connection = await SocialConnection.findOne({
      $or: [
        { userA, userB },
        { userA: userB, userB: userA },
      ],
      status: "connected",
    }).exec();

    if (!connection) {
      return false;
    }

    connection.lastInteraction = new Date();
    connection.interactionCount += 1;
    connection.metadata = {
      ...connection.metadata,
      lastInteractionType: interactionType,
      lastInteractionMetadata: metadata,
    };

    await connection.save();

    await SocialProfile.updateMany(
      { userId: { $in: [userA, userB] } },
      { $inc: { recentInteractions: 1 } }
    ).exec();

    return true;
  }

  /**
   * Get social data for user context
   */
  async getUserSocialData(userId: string): Promise<SocialContext | null> {
    try {
      const profile = await this.getSocialProfile(userId);
      if (!profile) {
        return null;
      }

      const connections = await this.getUserConnections(
        userId,
        "connected",
        10
      );

      const pendingRequests = await this.getPendingConnectionRequests(userId);

      const topConnections = connections
        .sort((a, b) => b.connectionStrength - a.connectionStrength)
        .slice(0, 3)
        .map((conn) => {
          const daysSinceLastInteraction = conn.lastInteraction
            ? Math.round(
                (Date.now() - new Date(conn.lastInteraction).getTime()) /
                  (1000 * 60 * 60 * 24)
              )
            : 0;

          return {
            name: conn.otherUser.name,
            connectionStrength: conn.connectionStrength,
            lastInteractionDays: daysSinceLastInteraction,
          };
        });

      let matches: any[] = [];
      if (
        profile.matching &&
        profile.matching.enabled &&
        profile.matching.recentMatches
      ) {
        matches = profile.matching.recentMatches
          .filter((m: any) => !m.interacted)
          .slice(0, 3)
          .map((match: any) => ({
            username: match.username,
            name: match.name,
            matchScore: match.matchScore,
            interests: match.interests || [],
            sharedInterests: match.sharedInterests || [],
          }));
      }

      const socialContext: SocialContext = {
        connectionCount: profile.connectionCount || 0,
        recentInteractions: profile.recentInteractions || 0,
        pendingConnectionRequests: pendingRequests.length,
        topConnections: topConnections.length > 0 ? topConnections : undefined,
        matches: matches.length > 0 ? matches : undefined,
      };

      return socialContext;
    } catch (error) {
      console.error("Error getting user social data:", error);
      return null;
    }
  }

  /**
   * Get or compute a profile's matchmaking embedding.
   * Cached on profile.matching.embedding for EMBEDDING_TTL_MS; recomputed when
   * the source text (bio + interests + traits + lookingFor) hash changes.
   *
   * Returns null gracefully if embedding service is unavailable.
   */
  async getOrComputeProfileEmbedding(profile: any): Promise<number[] | null> {
    const source = profileEmbeddingSource(profile);
    if (!source) return null;
    const sourceHash = hashEmbeddingSource(source);

    const cached = profile.matching?.embedding as number[] | undefined;
    const cachedHash = profile.matching?.embeddingSourceHash as string | undefined;
    const cachedAt = profile.matching?.embeddingComputedAt as Date | undefined;
    const isFresh =
      cached && cached.length > 0 &&
      cachedHash === sourceHash &&
      cachedAt &&
      Date.now() - new Date(cachedAt).getTime() < EMBEDDING_TTL_MS;

    if (isFresh) return cached;

    const embedding = await embeddingService.embedText(source).catch((): null => null);
    if (!embedding) return null;

    if (profile.matching) {
      profile.matching.embedding = embedding;
      profile.matching.embeddingComputedAt = new Date();
      profile.matching.embeddingSourceHash = sourceHash;
      try {
        await profile.save();
      } catch {
        // Non-fatal — embedding is still usable in-memory
      }
    }

    // Mirror the fresh embedding into the cross-user discovery index.
    await this.indexProfileEmbedding(profile, embedding);

    return embedding;
  }

  /**
   * Upsert (or remove) a profile's entry in the social-profile vector index.
   * Only matchable profiles are indexed; everyone else is dropped so they never
   * surface in semantic discovery. Best-effort — never throws.
   */
  private async indexProfileEmbedding(
    profile: any,
    embedding: number[] | null
  ): Promise<void> {
    const userId = profile?.userId;
    if (!userId) return;
    try {
      const matchable =
        profile.matching?.enabled && profile.matching?.availableForMatching;
      const source = profileEmbeddingSource(profile);
      if (!matchable || !embedding || embedding.length === 0 || !source) {
        await mongoVectorDbService.deleteBySource(
          SOCIAL_PROFILE_VECTOR_TYPE,
          userId
        );
        return;
      }
      await mongoVectorDbService.upsertDocumentWithEmbedding(
        userId,
        source,
        SOCIAL_PROFILE_VECTOR_TYPE,
        embedding,
        userId,
        { name: profile.name }
      );
    } catch {
      // Best-effort — discovery degrades gracefully if indexing fails
    }
  }

  /**
   * One-time (per process) backfill so existing matchable profiles — whose
   * embeddings predate the vector index — become searchable. Idempotent: the
   * underlying upsert keys on (type, sourceId).
   */
  private async ensureProfilesIndexed(): Promise<void> {
    if (this.profilesIndexed) return;
    this.profilesIndexed = true;
    try {
      const profiles = await SocialProfile.find({
        "matching.enabled": true,
        "matching.availableForMatching": true,
      }).exec();
      for (const profile of profiles) {
        const embedding = await this.getOrComputeProfileEmbedding(profile);
        await this.indexProfileEmbedding(profile, embedding);
      }
    } catch {
      // If backfill fails, allow a later retry
      this.profilesIndexed = false;
    }
  }

  /**
   * Semantic "people like you" discovery. Vector-searches the social-profile
   * directory for the profiles most similar to the caller's, excluding self,
   * blocked, already-connected, and skip-listed users. Returns null-safe enriched
   * cards. Falls back to an empty list when embeddings are unavailable (callers
   * can still use {@link discoverProfiles}).
   */
  async findSimilarProfiles(
    currentUserId: string,
    limit: number = 10
  ): Promise<any[]> {
    const currentProfile = await this.getSocialProfile(currentUserId);
    if (!currentProfile) return [];

    const myEmbedding = await this.getOrComputeProfileEmbedding(currentProfile);
    if (!myEmbedding) return [];

    await this.ensureProfilesIndexed();

    const results = await mongoVectorDbService.searchByEmbedding(myEmbedding, {
      type: SOCIAL_PROFILE_VECTOR_TYPE,
      limit: limit * 3,
      excludeUserId: currentUserId,
    });
    if (results.length === 0) return [];

    // Exclusions: blocked, already-connected/pending, and dismissed candidates.
    const connections = await this.getUserConnections(currentUserId);
    const connectedUserIds = new Set(
      connections.map((conn) =>
        conn.userA === currentUserId ? conn.userB : conn.userA
      )
    );
    const blockedUserIds = new Set(
      connections
        .filter((c) => c.status === "blocked")
        .map((conn) => (conn.userA === currentUserId ? conn.userB : conn.userA))
    );
    const skipList = new Set<string>(currentProfile.matching?.skipList || []);
    const myInterests = new Set<string>(currentProfile.interests || []);

    const candidates = results
      .map((r) => ({
        userId: (r.document.sourceId || "").toString(),
        similarity: r.score,
      }))
      .filter(
        (c) =>
          c.userId &&
          c.userId !== currentUserId &&
          !blockedUserIds.has(c.userId) &&
          !skipList.has(c.userId)
      )
      .slice(0, limit);

    const enriched = await Promise.all(
      candidates.map(async (c) => {
        const [profile, user, connection] = await Promise.all([
          SocialProfile.findOne({ userId: c.userId }).exec(),
          userService.findUserById(c.userId).catch((): null => null),
          SocialConnection.findOne({
            $or: [
              { userA: currentUserId, userB: c.userId },
              { userA: c.userId, userB: currentUserId },
            ],
          }).exec(),
        ]);
        if (!profile) return null;
        const matchInterests = (profile.interests as string[]) || [];
        const sharedInterests = matchInterests.filter((i) =>
          myInterests.has(i)
        );
        return {
          username: user?.username || "unknown",
          name: profile.name,
          bio: profile.bio,
          interests: matchInterests,
          personalityTraits: profile.personalityTraits,
          matchScore: c.similarity,
          sharedInterests,
          connectionStatus: connection?.status || null,
          alreadyConnected: connectedUserIds.has(c.userId),
        };
      })
    );

    return enriched.filter((e): e is NonNullable<typeof e> => e !== null);
  }

  /**
   * Count mutual connections between userA and a batch of candidate user IDs.
   * Returns a Map of candidateUserId -> mutual count.
   * Uses a single query to fetch all connections involving candidates.
   */
  private async computeMutualCounts(
    userId: string,
    candidateIds: string[]
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (candidateIds.length === 0) return result;

    const myConnections = await this.getUserConnections(userId);
    const myFriends = new Set(
      myConnections.map((c) => (c.userA === userId ? c.userB : c.userA))
    );

    // Pull all "connected" connections involving any candidate
    const candidateConnections = await SocialConnection.find({
      status: "connected",
      $or: [
        { userA: { $in: candidateIds } },
        { userB: { $in: candidateIds } },
      ],
    }).exec();

    // Build a candidateUserId -> Set(friendIds) map
    const candidateFriends = new Map<string, Set<string>>();
    for (const conn of candidateConnections) {
      const a = conn.userA;
      const b = conn.userB;
      if (candidateIds.includes(a)) {
        if (!candidateFriends.has(a)) candidateFriends.set(a, new Set());
        candidateFriends.get(a)!.add(b);
      }
      if (candidateIds.includes(b)) {
        if (!candidateFriends.has(b)) candidateFriends.set(b, new Set());
        candidateFriends.get(b)!.add(a);
      }
    }

    for (const id of candidateIds) {
      const friends = candidateFriends.get(id) || new Set();
      let mutual = 0;
      friends.forEach((f) => {
        if (myFriends.has(f)) mutual++;
      });
      result.set(id, mutual);
    }
    return result;
  }

  /**
   * Generate a 1-sentence "why this match" reason for each of the top matches
   * in a single AI call. Returns a Map of userId -> reason. Best-effort: if AI
   * fails or returns malformed output, returns empty map and callers fall back
   * to no reason (UI handles absent reason gracefully).
   */
  private async generateMatchReasons(
    myProfile: any,
    topMatches: Array<{ userId: string; name: string; sharedInterests?: string[]; interests?: string[] }>
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (topMatches.length === 0) return result;

    const myName = myProfile.name || "the user";
    const myBio = myProfile.bio || "";
    const myInterests = (myProfile.interests || []).join(", ") || "(none)";
    const myLookingFor = (myProfile.matching?.lookingFor || []).join(", ") || "(none)";

    const candidates = topMatches.map((m, i) => ({
      idx: i,
      userId: m.userId,
      name: m.name,
      shared: (m.sharedInterests && m.sharedInterests.length > 0 ? m.sharedInterests : (m.interests || []).slice(0, 5)).join(", ") || "(none)",
    }));

    const prompt = `Generate a short, specific "why this match" sentence (<20 words) for each candidate, from the viewpoint of ${myName}. Mention concrete shared interests when possible; never generic. Return ONLY a JSON array of strings in the SAME order as the candidates.

${myName}'s bio: ${myBio || "(none)"}
${myName}'s interests: ${myInterests}
${myName} is looking for: ${myLookingFor}

Candidates:
${candidates.map((c) => `${c.idx + 1}. ${c.name} — shared interests: ${c.shared}`).join("\n")}`;

    try {
      const aiResp = await aiService.generateAuxiliaryResponse(prompt, {
        temperature: 0.6,
        max_tokens: 350,
      });
      const cleaned = (aiResp.text || "").replace(/```json|```/g, "").trim();
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed)) {
        parsed.forEach((reason: any, i: number) => {
          if (typeof reason === "string" && reason.trim() && candidates[i]) {
            result.set(candidates[i].userId, reason.trim());
          }
        });
      }
    } catch {
      // Swallow — reason is best-effort
    }
    return result;
  }

  /**
   * Advanced scoring. Composes semantic similarity, interest overlap,
   * reciprocity, friends-of-friends, and activity decay. Each component is
   * clamped to [0, 1]; the final score is a weighted average × activity decay.
   *
   * Returns the score AND the component breakdown so callers can render badges.
   */
  private scoreMatch(args: {
    profileA: any;
    profileB: any;
    embedA: number[] | null;
    embedB: number[] | null;
    mutualCount: number;
  }): { score: number; mutual: boolean; fofCount: number } {
    const { profileA, profileB, embedA, embedB, mutualCount } = args;

    // Semantic
    const hasEmbeddings = embedA && embedB && embedA.length > 0 && embedB.length > 0;
    const semanticScore = hasEmbeddings ? Math.max(0, cosineSimilarity(embedA, embedB)) : 0;

    // Interest Jaccard
    const interestsA = new Set<string>(profileA.interests || []);
    const interestsB = new Set<string>(profileB.interests || []);
    const interestInter = [...interestsA].filter((i) => interestsB.has(i)).length;
    const interestUnion = new Set([...interestsA, ...interestsB]).size;
    const interestScore = interestUnion > 0 ? interestInter / interestUnion : 0;

    // Reciprocity: A's lookingFor matches B's traits, and B's lookingFor matches A's traits.
    const traitsA = new Set<string>((profileA.personalityTraits || []).map((t: string) => t.toLowerCase()));
    const traitsB = new Set<string>((profileB.personalityTraits || []).map((t: string) => t.toLowerCase()));
    const wantsA = (profileA.matching?.lookingFor || []).map((t: string) => t.toLowerCase());
    const wantsB = (profileB.matching?.lookingFor || []).map((t: string) => t.toLowerCase());
    const aSatisfied = wantsA.length === 0 ? 0.5 : wantsA.some((w: string) => traitsB.has(w)) ? 1 : 0;
    const bSatisfied = wantsB.length === 0 ? 0.5 : wantsB.some((w: string) => traitsA.has(w)) ? 1 : 0;
    const reciprocityScore = (aSatisfied + bSatisfied) / 2;
    const mutual = aSatisfied === 1 && bSatisfied === 1;

    // Friends-of-friends: 1 mutual = 0.5, 3+ mutuals = 1.0
    const fofScore = Math.min(mutualCount / 3, 1);

    // Trait overlap (downweighted vs old algorithm)
    const sharedTraitCount = [...traitsA].filter((t) => traitsB.has(t)).length;
    const traitScore = Math.max(traitsA.size, traitsB.size, 1)
      ? sharedTraitCount / Math.max(traitsA.size, traitsB.size, 1)
      : 0;

    // Weights — sum to 1. When no embeddings, interest weight is bumped up.
    const w = hasEmbeddings
      ? { semantic: 0.45, interest: 0.15, reciprocity: 0.2, fof: 0.1, trait: 0.1 }
      : { semantic: 0, interest: 0.45, reciprocity: 0.25, fof: 0.15, trait: 0.15 };

    let score =
      semanticScore * w.semantic +
      interestScore * w.interest +
      reciprocityScore * w.reciprocity +
      fofScore * w.fof +
      traitScore * w.trait;

    // Activity decay — favor recently-updated profiles
    const updated = profileB.updatedAt ? new Date(profileB.updatedAt).getTime() : 0;
    const daysSinceUpdate = updated ? (Date.now() - updated) / (1000 * 60 * 60 * 24) : 999;
    let decay = 1;
    if (daysSinceUpdate > 14 && daysSinceUpdate <= 45) decay = 0.85;
    else if (daysSinceUpdate > 45) decay = 0.7;
    score *= decay;

    return {
      score: Math.max(0, Math.min(1, score)),
      mutual,
      fofCount: mutualCount,
    };
  }

  /**
   * Run matchmaking algorithm to find potential matches for a single user.
   * Returns the persisted matches so callers can react (e.g. manual trigger).
   */
  async runMatchmakingForUser(userId: string): Promise<any[]> {
    const profile = await SocialProfile.findOne({ userId }).exec();
    if (!profile || !profile.matching?.enabled || !profile.matching?.availableForMatching) {
      return [];
    }

    const matchingProfiles = await SocialProfile.find({
      "matching.enabled": true,
      "matching.availableForMatching": true,
      userId: { $ne: userId },
    }).exec();

    if (matchingProfiles.length === 0) {
      return [];
    }

    // Exclude already-connected users and skip-listed users
    const connections = await this.getUserConnections(userId);
    const connectedUserIds = connections.map((conn) =>
      conn.userA === userId ? conn.userB : conn.userA
    );
    const skipList = new Set<string>(profile.matching?.skipList || []);

    const candidates = matchingProfiles.filter(
      (match) =>
        !connectedUserIds.includes(match.userId) && !skipList.has(match.userId)
    );

    if (candidates.length === 0) {
      profile.matching!.recentMatches = [] as any;
      profile.matching!.lastManualRunAt = new Date() as any;
      await profile.save();
      return [];
    }

    // Pre-compute: embeddings + usernames + mutual counts (all batched)
    const myEmbedding = await this.getOrComputeProfileEmbedding(profile);
    const [candidateUsers, candidateEmbeddings, mutualMap] = await Promise.all([
      Promise.all(
        candidates.map((c) =>
          userService.findUserById(c.userId).catch((): null => null)
        )
      ),
      Promise.all(candidates.map((c) => this.getOrComputeProfileEmbedding(c))),
      this.computeMutualCounts(
        userId,
        candidates.map((c) => c.userId)
      ),
    ]);

    const myInterests = new Set<string>(profile.interests || []);

    const scored = candidates.map((match, idx) => {
      const breakdown = this.scoreMatch({
        profileA: profile,
        profileB: match,
        embedA: myEmbedding,
        embedB: candidateEmbeddings[idx],
        mutualCount: mutualMap.get(match.userId) || 0,
      });
      const matchInterests = match.interests || [];
      const sharedInterests = matchInterests.filter((i) => myInterests.has(i));
      return {
        userId: match.userId,
        username: candidateUsers[idx]?.username,
        name: match.name,
        matchScore: breakdown.score,
        interests: matchInterests,
        sharedInterests,
        mutual: breakdown.mutual,
        fofCount: breakdown.fofCount,
        reason: undefined as string | undefined,
        timestamp: new Date(),
        interacted: false,
      };
    });

    // Pick top with light diversity: 3 highest + up to 2 strong outliers
    // (i.e. high-FoF or mutual that ranked 4-8).
    const sortedByScore = [...scored].filter((m) => m.matchScore > 0.4).sort((a, b) => b.matchScore - a.matchScore);
    const topThree = sortedByScore.slice(0, 3);
    const outlierPool = sortedByScore
      .slice(3, 8)
      .filter((m) => m.mutual || m.fofCount > 0)
      .slice(0, 2);
    const picked = [...topThree, ...outlierPool];

    // Generate reasons for picked matches in a single AI call
    const reasons = await this.generateMatchReasons(profile, picked);
    for (const m of picked) {
      const r = reasons.get(m.userId);
      if (r) m.reason = r;
    }

    // Detect fresh high-quality match for push notification
    const previousMatchIds = new Set(
      (profile.matching?.recentMatches || []).map((m: any) => m.userId)
    );
    const freshHighScore = picked.find(
      (m) => !previousMatchIds.has(m.userId) && m.matchScore >= FRESH_MATCH_SCORE_THRESHOLD
    );

    profile.matching!.recentMatches = picked as any;
    profile.matching!.lastManualRunAt = new Date() as any;
    await profile.save();

    // Fire a push notification at most once per 24h
    if (freshHighScore) {
      const lastPush = profile.matching?.lastMatchPushAt as Date | undefined;
      const canPush = !lastPush || Date.now() - new Date(lastPush).getTime() > FRESH_MATCH_PUSH_COOLDOWN_MS;
      if (canPush) {
        const targetUrl = freshHighScore.username
          ? `/social/algo-chat?user=${encodeURIComponent(freshHighScore.username)}`
          : "/social/discover";
        notificationService
          .sendToUser(userId, {
            title: `New match: ${freshHighScore.name}`,
            body: freshHighScore.reason || `${Math.round(freshHighScore.matchScore * 100)}% match — say hi.`,
            url: targetUrl,
            tag: `social-match-${freshHighScore.userId}`,
          })
          .catch(() => {});
        profile.matching!.lastMatchPushAt = new Date() as any;
        await profile.save().catch(() => {});
      }
    }

    return picked;
  }

  /**
   * Run matchmaking for everyone. Background cron entry point.
   */
  private async runMatchmaking(): Promise<void> {
    try {
      const matchingProfiles = await SocialProfile.find({
        "matching.enabled": true,
        "matching.availableForMatching": true,
      }).exec();

      if (matchingProfiles.length < 2) {
        console.log("Not enough profiles available for matching");
        return;
      }

      // Match explanations are LLM calls — run only for `social` plans.
      const entitled = await planService.filterUsersWithFeature(
        matchingProfiles.map((p) => String(p.userId)),
        "social"
      );

      for (const profile of matchingProfiles) {
        if (!entitled.has(String(profile.userId))) continue;
        const matches = await this.runMatchmakingForUser(profile.userId);
        console.log(`Found ${matches.length} matches for user ${profile.userId}`);
      }
    } catch (error) {
      console.error("Error running matchmaking:", error);
    }
  }

  /**
   * Dismiss a candidate user from future matchmaking runs.
   * Also removes them from the current recentMatches snapshot.
   */
  async skipMatch(userId: string, targetUserId: string): Promise<boolean> {
    if (userId === targetUserId) return false;
    const result = await SocialProfile.updateOne(
      { userId },
      {
        $addToSet: { "matching.skipList": targetUserId },
        $pull: { "matching.recentMatches": { userId: targetUserId } },
      }
    ).exec();
    return result.modifiedCount > 0;
  }

  /**
   * Undo a skip. Useful for "show suggestions again" type controls.
   */
  async unskipMatch(userId: string, targetUserId: string): Promise<boolean> {
    const result = await SocialProfile.updateOne(
      { userId },
      { $pull: { "matching.skipList": targetUserId } }
    ).exec();
    return result.modifiedCount > 0;
  }

  /**
   * Time (ms) since last manual matchmaking run for a user. Null if never run.
   */
  async msSinceLastManualMatchmaking(userId: string): Promise<number | null> {
    const profile = await SocialProfile.findOne({ userId }, { "matching.lastManualRunAt": 1 }).exec();
    const last = profile?.matching?.lastManualRunAt as Date | undefined;
    if (!last) return null;
    return Date.now() - new Date(last).getTime();
  }

  /**
   * Check if users are already connected or have a pending request
   */
  async areUsersConnected(userA: string, userB: string, status?: string): Promise<boolean> {
    try {
      const sorted = [userA, userB].sort();
      const query: any = {
        userA: sorted[0],
        userB: sorted[1],
      };
      if (status) query.status = status;
      const connection = await SocialConnection.findOne(query).exec();
      return !!connection;
    } catch (error) {
      console.error("Error checking user connection:", error);
      return false;
    }
  }

  /**
   * Update connection strengths based on interaction data
   */
  private async updateConnectionStrengths(): Promise<void> {
    try {
      const connections = await SocialConnection.find({
        status: "connected",
      }).exec();

      for (const connection of connections) {
        let strength = Math.min(connection.sharedInterests.length * 0.5, 4);
        strength += Math.min(connection.interactionCount * 0.2, 5);

        if (connection.lastInteraction) {
          const daysSinceInteraction =
            (Date.now() - connection.lastInteraction.getTime()) /
            (1000 * 60 * 60 * 24);
          strength *= Math.pow(0.95, Math.min(daysSinceInteraction, 30));
        }

        connection.connectionStrength = Math.max(0, Math.min(10, strength));
        await connection.save();
      }

      console.log(
        `Updated connection strengths for ${connections.length} connections`
      );
    } catch (error) {
      console.error("Error updating connection strengths:", error);
    }
  }

  /**
   * Reject a pending connection request
   */
  async rejectConnection(
    userId: string,
    connectionUserId: string
  ): Promise<boolean> {
    const connection = await SocialConnection.findOne({
      $or: [
        { userA: userId, userB: connectionUserId },
        { userA: connectionUserId, userB: userId },
      ],
      status: "pending",
      initiatedBy: connectionUserId,
    }).exec();

    if (!connection) {
      return false;
    }

    connection.status = "rejected";
    await connection.save();
    return true;
  }

  /**
   * Block a user (works on any connection status)
   */
  async blockConnection(
    userId: string,
    connectionUserId: string
  ): Promise<boolean> {
    const connection = await SocialConnection.findOne({
      $or: [
        { userA: userId, userB: connectionUserId },
        { userA: connectionUserId, userB: userId },
      ],
    }).exec();

    if (!connection) {
      return false;
    }

    const wasConnected = connection.status === "connected";
    connection.status = "blocked";
    await connection.save();

    if (wasConnected) {
      await SocialProfile.updateOne(
        { userId },
        { $inc: { connectionCount: -1 } }
      ).exec();
      await SocialProfile.updateOne(
        { userId: connectionUserId },
        { $inc: { connectionCount: -1 } }
      ).exec();
    }

    return true;
  }

  /**
   * Disconnect from a connected user (deletes the connection, allowing reconnection later)
   */
  async disconnectConnection(
    userId: string,
    connectionUserId: string
  ): Promise<boolean> {
    const connection = await SocialConnection.findOne({
      $or: [
        { userA: userId, userB: connectionUserId },
        { userA: connectionUserId, userB: userId },
      ],
      status: "connected",
    }).exec();

    if (!connection) {
      return false;
    }

    await connection.deleteOne();

    await SocialProfile.updateOne(
      { userId },
      { $inc: { connectionCount: -1 } }
    ).exec();
    await SocialProfile.updateOne(
      { userId: connectionUserId },
      { $inc: { connectionCount: -1 } }
    ).exec();

    return true;
  }

  /**
   * Cancel a pending connection request (only by the initiator)
   */
  async cancelConnectionRequest(
    userId: string,
    connectionUserId: string
  ): Promise<boolean> {
    const result = await SocialConnection.deleteOne({
      $or: [
        { userA: userId, userB: connectionUserId },
        { userA: connectionUserId, userB: userId },
      ],
      status: "pending",
      initiatedBy: userId,
    }).exec();

    return result.deletedCount > 0;
  }

  /**
   * Search for users by name or interests
   */
  async searchUsers(
    currentUserId: string,
    query: string,
    limit: number = 20
  ): Promise<any[]> {
    const regex = new RegExp(query, "i");

    // Get blocked user IDs to exclude
    const blockedConnections = await SocialConnection.find({
      $or: [{ userA: currentUserId }, { userB: currentUserId }],
      status: "blocked",
    }).exec();
    const blockedUserIds = blockedConnections.map((c) =>
      c.userA === currentUserId ? c.userB : c.userA
    );

    const profiles = await SocialProfile.find({
      userId: { $ne: currentUserId, $nin: blockedUserIds },
      isActive: true,
      $or: [{ name: regex }, { interests: regex }],
    })
      .limit(limit)
      .exec();

    // Enrich with connection status and username
    return Promise.all(
      profiles.map(async (profile) => {
        const [connection, user] = await Promise.all([
          SocialConnection.findOne({
            $or: [
              { userA: currentUserId, userB: profile.userId },
              { userA: profile.userId, userB: currentUserId },
            ],
          }).exec(),
          userService.findUserById(profile.userId),
        ]);

        return {
          username: user?.username || "unknown",
          name: profile.name,
          bio: profile.bio,
          interests: profile.interests,
          personalityTraits: profile.personalityTraits,
          connectionStatus: connection?.status || null,
        };
      })
    );
  }

  /**
   * Discover profiles available for matching
   */
  async discoverProfiles(
    currentUserId: string,
    limit: number = 20
  ): Promise<any[]> {
    // Get blocked user IDs to exclude
    const blockedConnections = await SocialConnection.find({
      $or: [{ userA: currentUserId }, { userB: currentUserId }],
      status: "blocked",
    }).exec();
    const blockedUserIds = blockedConnections.map((c) =>
      c.userA === currentUserId ? c.userB : c.userA
    );

    // Over-fetch so the embedding-aware ranking has a meaningful pool to sort,
    // then slice to the requested limit after scoring.
    const fetchN = Math.min(Math.max(limit * 3, limit), 100);
    const profiles = await SocialProfile.find({
      userId: { $ne: currentUserId, $nin: blockedUserIds },
      isActive: true,
      "matching.enabled": true,
      "matching.availableForMatching": true,
    })
      .limit(fetchN)
      .exec();

    if (profiles.length === 0) return [];

    // Get current user's profile for match scoring
    const currentProfile = await this.getSocialProfile(currentUserId);

    // Pre-compute embeddings (mine + candidates) and mutual counts in batch so
    // discovery uses the SAME composite scoring as the matchmaker (semantic +
    // interest + reciprocity + friends-of-friends + traits), not a keyword stub.
    const myEmbedding = currentProfile
      ? await this.getOrComputeProfileEmbedding(currentProfile)
      : null;
    const [candidateUsers, candidateEmbeddings, mutualMap] = await Promise.all([
      Promise.all(
        profiles.map((p) =>
          userService.findUserById(p.userId).catch((): null => null)
        )
      ),
      Promise.all(
        profiles.map((p) => this.getOrComputeProfileEmbedding(p))
      ),
      this.computeMutualCounts(
        currentUserId,
        profiles.map((p) => p.userId)
      ),
    ]);

    const myInterests = new Set<string>(currentProfile?.interests || []);

    const enriched = await Promise.all(
      profiles.map(async (profile, idx) => {
        const connection = await SocialConnection.findOne({
          $or: [
            { userA: currentUserId, userB: profile.userId },
            { userA: profile.userId, userB: currentUserId },
          ],
        }).exec();

        const matchInterests = (profile.interests as string[]) || [];
        const sharedInterests = matchInterests.filter((i) =>
          myInterests.has(i)
        );
        const matchScore = currentProfile
          ? this.scoreMatch({
              profileA: currentProfile,
              profileB: profile,
              embedA: myEmbedding,
              embedB: candidateEmbeddings[idx],
              mutualCount: mutualMap.get(profile.userId) || 0,
            }).score
          : 0;

        return {
          username: candidateUsers[idx]?.username || "unknown",
          name: profile.name,
          bio: profile.bio,
          interests: matchInterests,
          personalityTraits: profile.personalityTraits,
          matchScore,
          sharedInterests,
          connectionStatus: connection?.status || null,
        };
      })
    );

    return enriched.sort((a, b) => b.matchScore - a.matchScore).slice(0, limit);
  }
}

// Singleton instance
export const socialService = new SocialService();
