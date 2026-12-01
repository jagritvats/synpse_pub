import crypto from "crypto";
import { loggerFactory } from "../utils/logger.service";
import { userService } from "../services/user.service";
import { sessionService } from "../services/session.service";
import { chatSessionManager } from "../services/chat-session.service";
import { databaseService } from "../config/mongodb";
import SessionModel from "../models/session.model";
import { companionBridgeConfig, CompanionBridgeConfig } from "./companion-bridge.config";
import { BridgeIdentity } from "./types";

const logger = loggerFactory.getLogger("BridgeIdentityService");

const COMPANION_SESSION_PREFIX = "companion-";

/**
 * Resolves an external channel identity (the desktop companion user) to a
 * Synapse userId + chat session. Memory and companion-state are user-scoped, so
 * any session for a given userId shares the same brain; the dedicated
 * `companion-<userId>` session just keeps AIRI turns out of the web history.
 *
 * Mirrors the Telegram/Wear "ensure channel session" pattern (session.service)
 * locally so the bridge stays additive and never mutates existing services.
 */
class BridgeIdentityService {
  private config: CompanionBridgeConfig = companionBridgeConfig;
  /** identity string -> userId cache (avoids a user lookup per request). */
  private userIdCache: Map<string, string> = new Map();

  /**
   * Resolve a request's identity hints into a concrete {userId, sessionId}.
   *
   * Priority:
   *  1. explicitUserId (e.g. X-Synapse-User-Id header) — must be an existing user
   *  2. identity string (OpenAI `user` field / X-Synapse-Identity) — find-or-create
   *  3. configured default user id / email
   *  4. configured default identity ("airi")
   */
  async resolve(opts: {
    explicitUserId?: string;
    identity?: string;
  }): Promise<BridgeIdentity> {
    const userId = await this.resolveUserId(opts);
    const sessionId = await this.ensureSession(userId);
    return { userId, sessionId };
  }

  private async resolveUserId(opts: {
    explicitUserId?: string;
    identity?: string;
  }): Promise<string> {
    // 1. Explicit, pre-existing Synapse userId.
    if (opts.explicitUserId) {
      const user = await userService.findUserById(opts.explicitUserId);
      if (!user) {
        throw new Error(
          `Companion bridge: X-Synapse-User-Id ${opts.explicitUserId} not found`
        );
      }
      return String(user._id);
    }

    // 2/3/4. Configured defaults take over when no per-request identity is given.
    if (this.config.defaultUserId) {
      const user = await userService.findUserById(this.config.defaultUserId);
      if (!user) {
        throw new Error(
          `Companion bridge: COMPANION_BRIDGE_USER_ID ${this.config.defaultUserId} not found`
        );
      }
      return String(user._id);
    }

    const identity =
      opts.identity?.trim() ||
      this.config.defaultUserEmail.trim() ||
      this.config.defaultIdentity.trim();

    return this.findOrCreateByIdentity(identity);
  }

  /**
   * Find-or-create a Synapse user for a free-form identity string. The identity
   * is normalized into a deterministic email so repeat connections from the
   * same desktop map to the same user (and thus the same memory/companion).
   */
  private async findOrCreateByIdentity(identity: string): Promise<string> {
    const cached = this.userIdCache.get(identity);
    if (cached) return cached;

    const email = this.identityToEmail(identity);
    let user = await userService.findUserByEmail(email);

    if (!user) {
      const username = this.identityToUsername(identity);
      logger.info(
        `Provisioning bridge user for identity "${identity}" (email=${email}, username=${username})`
      );
      user = (await userService.createUser(
        {
          username,
          email,
          name: identity,
          // Local provider, no real password needed — bridge is loopback-only.
          password: crypto.randomBytes(24).toString("hex"),
          emailVerified: true,
        },
        { status: "approved", plan: this.config.provisionPlan }
      )) as typeof user;
    }

    const userId = String(user!._id);
    this.userIdCache.set(identity, userId);
    return userId;
  }

  /** "Jane Doe" / "airi" -> "airi@companion.bridge.local" (deterministic). */
  private identityToEmail(identity: string): string {
    if (identity.includes("@")) return identity.toLowerCase();
    const slug = this.slugify(identity);
    return `${slug}@companion.bridge.local`;
  }

  /** Ensures a >=3 char lowercase username unique-ish per identity. */
  private identityToUsername(identity: string): string {
    const base = this.slugify(identity.includes("@") ? identity.split("@")[0] : identity);
    const padded = base.length >= 3 ? base : `${base}_airi`;
    // Short hash suffix avoids collisions while staying stable per identity.
    const suffix = crypto
      .createHash("sha1")
      .update(identity.toLowerCase())
      .digest("hex")
      .slice(0, 6);
    return `${padded}_${suffix}`.slice(0, 40);
  }

  private slugify(value: string): string {
    return (
      value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "airi"
    );
  }

  // --- Session handling (mirrors session.service ensure* pattern) ---

  private companionSessionId(userId: string): string {
    return `${COMPANION_SESSION_PREFIX}${userId}`;
  }

  /**
   * Ensure the bridge's chat session exists (DB + in-memory) and return its id.
   * Honors COMPANION_BRIDGE_SESSION ("dedicated" | "global").
   */
  async ensureSession(userId: string): Promise<string> {
    if (this.config.sessionStrategy === "global") {
      const session = await sessionService.ensureGlobalSession(userId);
      this.ensureInMemory(session._id, userId);
      return session._id;
    }

    const sessionId = this.companionSessionId(userId);
    const existing = await sessionService.getSession(sessionId);
    if (!existing) {
      const sessionData = {
        _id: sessionId,
        userId,
        createdAt: new Date(),
        lastActivity: new Date(),
        metadata: { title: "Companion (AIRI)", isCompanionBridge: true },
      };
      if (databaseService.isConnected()) {
        try {
          await SessionModel.create(sessionData);
          logger.info(`Companion bridge session ${sessionId} created in DB.`);
        } catch (err) {
          logger.warn(
            `Failed to create companion bridge session ${sessionId} in DB; continuing.`,
            err
          );
        }
      }
    }
    this.ensureInMemory(sessionId, userId);
    return sessionId;
  }

  private ensureInMemory(sessionId: string, userId: string): void {
    if (!chatSessionManager.getSession(sessionId)) {
      chatSessionManager.initializeSession(sessionId, userId);
    }
  }
}

export const bridgeIdentityService = new BridgeIdentityService();
