import { v4 as uuidv4 } from "uuid";
import { databaseService } from "../config/mongodb";
import SessionModel, { ISession } from "../models/session.model"; // Import Mongoose model and interface

// Define Session interface locally for clarity if ISession import has issues
// interface Session extends ISession {}

// Use ISession directly
type Session = ISession;

// Constant for the global session ID prefix
const GLOBAL_USER_SESSION_PREFIX = "global-";
const TELEGRAM_SESSION_PREFIX = "telegram-";
const WEAROS_SESSION_PREFIX = "wearos-";

interface SessionAnalytics {
  totalSessions: number;
  activeSessions: number;
  averageSessionDuration: number;
  sessionsByDate: Record<string, number>;
}

class SessionService {
  private sessionTimeout = 30 * 24 * 60 * 60 * 1000; // 30 days
  private maxSessionsPerUser = 10; // Excludes global session
  private analyticsEnabled = true;
  // In-memory storage as fallback only
  private sessionsFallback: Map<string, Session> = new Map();

  constructor() {
    this.startSessionCleanup();
    console.log("SessionService initialized. Using MongoDB for persistence.");
  }

  private startSessionCleanup() {
    setInterval(
      async () => {
        try {
          await this.cleanupExpiredSessions();
        } catch (error) {
          console.error("Error cleaning up sessions:", error);
        }
      },
      60 * 60 * 1000
    );
  }

  // Cleans up expired sessions from the database
  private async cleanupExpiredSessions() {
    if (!databaseService.isConnected()) {
      console.warn("DB disconnected, skipping session cleanup.");
      return;
    }
    const expirationTime = new Date(Date.now() - this.sessionTimeout);
    try {
      const result = await SessionModel.deleteMany({
        lastActivity: { $lt: expirationTime },
        _id: {
          $not: {
            $regex: `^(${GLOBAL_USER_SESSION_PREFIX}|${TELEGRAM_SESSION_PREFIX}|${WEAROS_SESSION_PREFIX})`,
          },
        }, // Don't expire global, telegram, or Wear OS sessions
      });
      if (result.deletedCount && result.deletedCount > 0) {
        console.log(`Cleaned up ${result.deletedCount} expired sessions.`);
      }
    } catch (error) {
      console.error("Database error during session cleanup:", error);
    }
  }

  // --- Global Session Handling ---

  // Generates the predictable global session ID for a user
  public getGlobalSessionId(userId: string): string {
    return `${GLOBAL_USER_SESSION_PREFIX}${userId}`;
  }

  // Ensures the global session exists for a user, creates if not found
  async ensureGlobalSession(userId: string): Promise<Session> {
    const globalSessionId = this.getGlobalSessionId(userId);
    let session = await this.getSession(globalSessionId); // Use getSession which handles DB/fallback

    if (!session) {
      console.log(`Global session ${globalSessionId} not found, creating...`);
      const sessionData: Partial<Session> = {
        _id: globalSessionId,
        userId: userId,
        createdAt: new Date(),
        lastActivity: new Date(),
        metadata: { title: "Global", isGlobal: true },
      };

      if (databaseService.isConnected()) {
        try {
          session = await SessionModel.create(sessionData);
          console.log(`Global session ${globalSessionId} created in DB.`);
        } catch (dbError) {
          console.error("DB error creating global session:", dbError);
          // Fallback to in-memory if DB fails
          this.sessionsFallback.set(globalSessionId, sessionData as Session);
          session = sessionData as Session;
        }
      } else {
        console.warn(
          "DB disconnected, creating global session in fallback memory."
        );
        this.sessionsFallback.set(globalSessionId, sessionData as Session);
        session = sessionData as Session;
      }
    }
    return session;
  }

  // --- Telegram Session Handling ---

  public getTelegramSessionId(userId: string): string {
    return `${TELEGRAM_SESSION_PREFIX}${userId}`;
  }

  async ensureTelegramSession(userId: string): Promise<Session> {
    const telegramSessionId = this.getTelegramSessionId(userId);
    let session = await this.getSession(telegramSessionId);

    if (!session) {
      console.log(
        `Telegram session ${telegramSessionId} not found, creating...`
      );
      const sessionData: Partial<Session> = {
        _id: telegramSessionId,
        userId: userId,
        createdAt: new Date(),
        lastActivity: new Date(),
        metadata: { title: "Telegram", isTelegram: true },
      };

      if (databaseService.isConnected()) {
        try {
          session = await SessionModel.create(sessionData);
          console.log(`Telegram session ${telegramSessionId} created in DB.`);
        } catch (dbError) {
          console.error("DB error creating telegram session:", dbError);
          this.sessionsFallback.set(
            telegramSessionId,
            sessionData as Session
          );
          session = sessionData as Session;
        }
      } else {
        console.warn(
          "DB disconnected, creating telegram session in fallback memory."
        );
        this.sessionsFallback.set(telegramSessionId, sessionData as Session);
        session = sessionData as Session;
      }
    }
    return session;
  }

  // --- Wear OS Session Handling ---

  public getWearOsSessionId(userId: string): string {
    return `${WEAROS_SESSION_PREFIX}${userId}`;
  }

  async ensureWearOsSession(userId: string): Promise<Session> {
    const wearOsSessionId = this.getWearOsSessionId(userId);
    let session = await this.getSession(wearOsSessionId);

    if (!session) {
      console.log(`Wear OS session ${wearOsSessionId} not found, creating...`);
      const sessionData: Partial<Session> = {
        _id: wearOsSessionId,
        userId,
        createdAt: new Date(),
        lastActivity: new Date(),
        metadata: { title: "Wear OS", isWearOs: true },
      };

      if (databaseService.isConnected()) {
        try {
          session = await SessionModel.create(sessionData);
          console.log(`Wear OS session ${wearOsSessionId} created in DB.`);
        } catch (dbError) {
          console.error("DB error creating Wear OS session:", dbError);
          this.sessionsFallback.set(wearOsSessionId, sessionData as Session);
          session = sessionData as Session;
        }
      } else {
        console.warn(
          "DB disconnected, creating Wear OS session in fallback memory."
        );
        this.sessionsFallback.set(wearOsSessionId, sessionData as Session);
        session = sessionData as Session;
      }
    }

    return session;
  }

  // --- CRUD Operations (DB primary, fallback secondary) ---

  async createSession(
    userId: string,
    metadata?: Record<string, any>,
    folderId?: string | null
  ): Promise<Session> {
    const sessionId = uuidv4(); // Regular non-global session
    console.log(`Attempting to create session ${sessionId} for user ${userId}`);

    if (databaseService.isConnected()) {
      // Check max sessions in DB (excluding global)
      const userSessionCount = await SessionModel.countDocuments({
        userId,
        _id: { $not: { $regex: `^${GLOBAL_USER_SESSION_PREFIX}` } },
      });

      if (userSessionCount >= this.maxSessionsPerUser) {
        console.warn(
          `User ${userId} reached max sessions (${this.maxSessionsPerUser}). Ending oldest.`
        );
        const oldestSession = await SessionModel.findOne({
          userId,
          _id: { $not: { $regex: `^${GLOBAL_USER_SESSION_PREFIX}` } },
        }).sort({ lastActivity: 1 });

        if (oldestSession) {
          await this.endSession(oldestSession._id); // endSession handles DB/fallback update
        }
      }
    }
    // Note: Max session check/cleanup only runs if DB is connected.

    const sessionData: Partial<Session> = {
      _id: sessionId,
      userId,
      createdAt: new Date(),
      lastActivity: new Date(),
      metadata,
      ...(folderId && { folderId }),
    };

    let createdSession: Session;
    if (databaseService.isConnected()) {
      try {
        createdSession = await SessionModel.create(sessionData);
        console.log(`Session ${sessionId} created in DB.`);
        // Also update fallback map for consistency during potential brief disconnects
        this.sessionsFallback.set(sessionId, createdSession);
      } catch (dbError) {
        console.error(`DB error creating session ${sessionId}:`, dbError);
        // If DB fails, rely solely on fallback map for this session
        this.sessionsFallback.set(sessionId, sessionData as Session);
        createdSession = sessionData as Session;
        console.warn(
          `Session ${sessionId} created in fallback memory due to DB error.`
        );
      }
    } else {
      console.warn("DB disconnected, creating session in fallback memory.");
      this.sessionsFallback.set(sessionId, sessionData as Session);
      createdSession = sessionData as Session;
    }
    return createdSession;
  }

  async getSession(sessionId: string): Promise<Session | null> {
    if (databaseService.isConnected()) {
      try {
        const session = await SessionModel.findById(sessionId).lean(); // Use lean for plain JS object
        if (session) {
          // Check if expired - potentially redundant if cleanup job runs often
          // if (Date.now() - session.lastActivity.getTime() > this.sessionTimeout && !sessionId.startsWith(GLOBAL_USER_SESSION_PREFIX)) {
          //   await this.endSession(sessionId);
          //   return null;
          // }
          // Update fallback cache
          this.sessionsFallback.set(sessionId, session as Session);
          return session as Session;
        }
      } catch (dbError) {
        console.error(`DB error getting session ${sessionId}:`, dbError);
        // Fall through to check fallback if DB error occurs
      }
    }

    // Fallback check
    console.warn(
      `DB disconnected or session ${sessionId} not found in DB, checking fallback.`
    );
    const fallbackSession = this.sessionsFallback.get(sessionId);
    if (fallbackSession) {
      // Check expiry in fallback too
      if (
        Date.now() - fallbackSession.lastActivity.getTime() >
          this.sessionTimeout &&
        !sessionId.startsWith(GLOBAL_USER_SESSION_PREFIX)
      ) {
        console.log(`Fallback session ${sessionId} expired, removing.`);
        this.sessionsFallback.delete(sessionId);
        return null;
      }
      return fallbackSession;
    }

    return null; // Not found in DB or fallback
  }

  // Updates activity time in DB and fallback
  async updateSessionActivity(sessionId: string): Promise<boolean> {
    const updateTime = new Date();
    let updated = false;
    if (databaseService.isConnected()) {
      try {
        const result = await SessionModel.updateOne(
          { _id: sessionId },
          { $set: { lastActivity: updateTime } }
        );
        if (result.modifiedCount > 0) {
          updated = true;
        }
      } catch (dbError) {
        console.error(
          `DB error updating activity for session ${sessionId}:`,
          dbError
        );
        // Continue to update fallback even if DB fails
      }
    }

    // Update fallback map regardless of DB status (if session exists there)
    const fallbackSession = this.sessionsFallback.get(sessionId);
    if (fallbackSession) {
      fallbackSession.lastActivity = updateTime;
      this.sessionsFallback.set(sessionId, fallbackSession);
      updated = true; // Consider it updated if fallback was updated
    } else if (updated) {
      // If updated in DB but not in fallback, fetch and cache
      this.getSession(sessionId).catch((e) =>
        console.error("Failed to cache session after DB activity update")
      );
    }

    if (!updated) {
      console.warn(`Session ${sessionId} not found for activity update.`);
    }
    return updated;
  }

  // Updates session metadata in DB and fallback
  async updateSessionMetadata(
    sessionId: string,
    metadataUpdates: Record<string, any>
  ): Promise<Session | null> {
    let updatedSession: Session | null = null;

    if (databaseService.isConnected()) {
      try {
        // Fetch the session first to merge metadata correctly
        const session = await SessionModel.findById(sessionId);
        if (!session) {
          console.warn(
            `Session ${sessionId} not found in DB for metadata update.`
          );
          // Still check fallback below
        } else {
          // Merge new metadata with existing
          const newMetadata = {
            ...(session.metadata || {}),
            ...metadataUpdates,
          };
          session.metadata = newMetadata;
          session.lastActivity = new Date(); // Update activity time
          updatedSession = await session.save();
          console.log(`Session ${sessionId} metadata updated in DB.`);
        }
      } catch (dbError) {
        console.error(
          `DB error updating metadata for session ${sessionId}:`,
          dbError
        );
        // Fall through to update fallback if DB fails but session might exist in fallback
      }
    }

    // Update fallback map (if session exists or was just updated in DB)
    const fallbackSession =
      this.sessionsFallback.get(sessionId) ||
      (updatedSession ? updatedSession : null);
    if (fallbackSession) {
      // Ensure metadata object exists
      fallbackSession.metadata = fallbackSession.metadata || {};
      // Merge updates
      fallbackSession.metadata = {
        ...fallbackSession.metadata,
        ...metadataUpdates,
      };
      fallbackSession.lastActivity = new Date();
      this.sessionsFallback.set(sessionId, fallbackSession);
      // If DB failed but fallback updated, return the fallback version
      if (!updatedSession) updatedSession = fallbackSession;
      console.log(`Session ${sessionId} metadata updated in fallback memory.`);
    } else if (updatedSession) {
      // If updated in DB but not initially in fallback, add it now
      this.sessionsFallback.set(sessionId, updatedSession);
    }

    if (!updatedSession) {
      console.warn(
        `Session ${sessionId} not found anywhere for metadata update.`
      );
    }
    return updatedSession;
  }

  // Marks session ended in DB (sets endTime) and removes from fallback
  async endSession(sessionId: string): Promise<boolean> {
    const endTime = new Date();
    let ended = false;
    if (databaseService.isConnected()) {
      try {
        const result = await SessionModel.updateOne(
          { _id: sessionId },
          { $set: { endTime: endTime, lastActivity: endTime } }
        );
        if (result.modifiedCount > 0) {
          ended = true;
          console.log(`Session ${sessionId} marked ended in DB.`);
        }
      } catch (dbError) {
        console.error(`DB error ending session ${sessionId}:`, dbError);
      }
    }

    // Always remove from fallback map when ended
    if (this.sessionsFallback.has(sessionId)) {
      this.sessionsFallback.delete(sessionId);
      console.log(`Session ${sessionId} removed from fallback memory.`);
      ended = true; // Consider ended if removed from fallback
    }

    if (!ended) {
      console.warn(`Session ${sessionId} not found to end.`);
    }
    return ended;
  }

  // Gets sessions for a user - DB primary, fallback secondary
  public async getUserSessions(userId: string, limit: number = 10, before?: string): Promise<{ sessions: Session[]; hasMore: boolean; oldestTimestamp: string | null }> {
    // Ensure global session exists for the user first
    await this.ensureGlobalSession(userId);

    let dbSessions: Session[] = [];
    if (databaseService.isConnected()) {
      try {
        const query: any = { userId, deletedAt: { $exists: false } };
        if (before) {
          const beforeDate = new Date(before);
          if (!isNaN(beforeDate.getTime())) {
            query.lastActivity = { ...query.lastActivity, $lt: beforeDate };
          }
        }
        const fetched = (await SessionModel.find(query).sort({ lastActivity: -1 }).limit(limit + 1).lean()) as Session[];
        const hasMore = fetched.length > limit;
        dbSessions = hasMore ? fetched.slice(0, limit) : fetched;
        // Update fallback cache with fetched sessions
        dbSessions.forEach((session) =>
          this.sessionsFallback.set(session._id, session)
        );
        const oldestTimestamp = dbSessions.length > 0
          ? new Date(dbSessions[dbSessions.length - 1].lastActivity || dbSessions[dbSessions.length - 1].createdAt).toISOString()
          : null;
        return { sessions: dbSessions, hasMore, oldestTimestamp };
      } catch (dbError) {
        console.error(`DB error getting sessions for user ${userId}:`, dbError);
        // Fall through to return fallback if DB fails
      }
    } else {
      console.warn(
        `DB disconnected, returning sessions from fallback for user ${userId}.`
      );
    }

    // If DB failed or disconnected, return only from fallback
    if (!databaseService.isConnected() || dbSessions.length === 0) {
      const fallbackSessions = Array.from(
        this.sessionsFallback.values()
      ).filter((session) => session.userId === userId);
      // Ensure the global session is included if only using fallback
      const globalSessionId = this.getGlobalSessionId(userId);
      if (!fallbackSessions.some((s) => s._id === globalSessionId)) {
        const globalFallback = this.sessionsFallback.get(globalSessionId);
        if (globalFallback) fallbackSessions.push(globalFallback);
      }
      return { sessions: fallbackSessions, hasMore: false, oldestTimestamp: null };
    }

    return { sessions: dbSessions, hasMore: false, oldestTimestamp: null };
  }

  // --- Soft Delete Operations ---

  async softDeleteSession(sessionId: string): Promise<boolean> {
    // Prevent deleting global, telegram, or Wear OS sessions
    if (
      sessionId.startsWith(GLOBAL_USER_SESSION_PREFIX) ||
      sessionId.startsWith(TELEGRAM_SESSION_PREFIX) ||
      sessionId.startsWith(WEAROS_SESSION_PREFIX)
    ) {
      console.warn(`Cannot soft-delete special session ${sessionId}`);
      return false;
    }

    let deleted = false;
    if (databaseService.isConnected()) {
      try {
        const result = await SessionModel.updateOne(
          { _id: sessionId },
          { $set: { deletedAt: new Date(), lastActivity: new Date() } }
        );
        if (result.modifiedCount > 0) {
          deleted = true;
          console.log(`Session ${sessionId} soft-deleted in DB.`);
        }
      } catch (dbError) {
        console.error(`DB error soft-deleting session ${sessionId}:`, dbError);
      }
    }

    // Remove from fallback cache (soft-deleted sessions shouldn't be in active cache)
    if (this.sessionsFallback.has(sessionId)) {
      this.sessionsFallback.delete(sessionId);
      deleted = true;
    }

    return deleted;
  }

  async restoreSession(sessionId: string): Promise<Session | null> {
    if (!databaseService.isConnected()) {
      console.warn("DB disconnected, cannot restore session.");
      return null;
    }

    try {
      const session = await SessionModel.findOneAndUpdate(
        { _id: sessionId, deletedAt: { $exists: true } },
        { $unset: { deletedAt: "" }, $set: { lastActivity: new Date() } },
        { new: true }
      ).lean();

      if (session) {
        this.sessionsFallback.set(sessionId, session as Session);
        console.log(`Session ${sessionId} restored.`);
        return session as Session;
      }

      console.warn(`Session ${sessionId} not found or not deleted.`);
      return null;
    } catch (error) {
      console.error(`Error restoring session ${sessionId}:`, error);
      return null;
    }
  }

  async getDeletedSessions(userId: string): Promise<Session[]> {
    if (!databaseService.isConnected()) {
      console.warn("DB disconnected, cannot fetch deleted sessions.");
      return [];
    }

    try {
      const sessions = await SessionModel.find({
        userId,
        deletedAt: { $exists: true },
      })
        .sort({ deletedAt: -1 })
        .limit(50)
        .lean();
      return sessions as Session[];
    } catch (error) {
      console.error(`Error fetching deleted sessions for user ${userId}:`, error);
      return [];
    }
  }

  // Removed saveSession, logSessionCreation, getAllSessions as direct DB ops are used
  // Deprecated analytics methods remain unchanged for now
  /**
   * @deprecated Analytics functionality needs proper implementation
   */
  async getSessionAnalytics(
    options: {
      startDate?: Date;
      endDate?: Date;
      userId?: string;
    } = {}
  ): Promise<SessionAnalytics> {
    console.warn("getSessionAnalytics is deprecated and needs implementation.");
    // Return dummy data as placeholder
    return {
      totalSessions: 0,
      activeSessions: 0,
      averageSessionDuration: 0,
      sessionsByDate: {},
    };
  }

  /**
   * @deprecated Analytics functionality needs proper implementation
   */
  private groupSessionsByDate(
    analytics: any[] // Use any[] until the structure from getAnalytics is clear
  ): Record<string, number> {
    console.warn("groupSessionsByDate is deprecated and needs implementation.");
    // Return empty object as placeholder
    return {};
  }

  private async saveAnalytics(analytics: any): Promise<void> {
    // Implement analytics storage logic here
    console.log("Saving analytics:", analytics);
  }

  /**
   * Search for sessions by userId pattern (regex)
   * Used to find sessions that match a pattern, e.g., all telegram users
   */
  public async searchSessionsByUserIdPattern(
    pattern: string
  ): Promise<Session[]> {
    try {
      if (!databaseService.isConnected()) {
        console.warn("DB disconnected, fallback search in memory storage.");
        // Search in memory - basic regex test
        const regex = new RegExp(pattern);
        const sessions = Array.from(this.sessionsFallback.values()).filter(
          (session) => regex.test(session.userId)
        );
        return sessions;
      }

      // Create a regular expression for MongoDB
      const sessions = await SessionModel.find({
        userId: { $regex: pattern },
      }).lean();

      // Also update the fallback cache
      sessions.forEach((session) => {
        this.sessionsFallback.set(session._id, session as Session);
      });

      return sessions as Session[];
    } catch (error) {
      console.error("Error searching sessions by userId pattern:", error);
      return [];
    }
  }
}

// Export a singleton instance
export const sessionService = new SessionService();
