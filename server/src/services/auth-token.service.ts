import crypto from "crypto";
import jwt from "jsonwebtoken";
import RefreshSession, {
  IRefreshSession,
  RefreshSessionClientType,
} from "../models/refresh-session.model";
import { IUser } from "../models/user.model";

const ACCESS_TOKEN_EXPIRES_IN = "7d";
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface AuthUserPayload {
  id: string;
  email: string;
  username: string;
  role: IUser["role"];
  status: IUser["status"];
  plan: IUser["plan"];
}

export interface RefreshRequestContext {
  ip?: string;
  userAgent?: string;
  clientType: RefreshSessionClientType;
}

export interface AuthTokenPair {
  accessToken: string;
  refreshToken: string;
}

class AuthTokenService {
  createAccessToken(payload: AuthUserPayload): string {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      throw new Error("JWT_SECRET is not configured");
    }

    return jwt.sign({ ...payload, tokenType: "access" }, secret, {
      expiresIn: ACCESS_TOKEN_EXPIRES_IN,
    });
  }

  async issueAuthTokens(
    user: Pick<IUser, "_id" | "email" | "username" | "role" | "status" | "plan">,
    context: RefreshRequestContext
  ): Promise<AuthTokenPair> {
    const refreshToken = this.generateOpaqueToken();
    const tokenHash = this.hashToken(refreshToken);

    await RefreshSession.create({
      userId: String(user._id),
      tokenHash,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      createdByIp: context.ip,
      createdByUserAgent: context.userAgent,
      lastUsedIp: context.ip,
      lastUsedUserAgent: context.userAgent,
      lastUsedAt: new Date(),
      clientType: context.clientType,
    });

    return {
      accessToken: this.createAccessToken({
        id: String(user._id),
        email: user.email,
        username: user.username,
        role: user.role,
        status: user.status,
        plan: user.plan,
      }),
      refreshToken,
    };
  }

  async rotateRefreshToken(
    rawRefreshToken: string,
    context: RefreshRequestContext
  ): Promise<{ session: IRefreshSession; tokens: AuthTokenPair }> {
    const tokenHash = this.hashToken(rawRefreshToken);
    const session = await RefreshSession.findOne({ tokenHash });

    if (!session) {
      throw new Error("Invalid refresh token");
    }

    if (session.revokedAt) {
      await this.revokeSessionChain(session);
      throw new Error("Refresh token reuse detected");
    }

    if (session.expiresAt.getTime() <= Date.now()) {
      session.revokedAt = new Date();
      await session.save();
      throw new Error("Refresh token expired");
    }

    if (session.clientType !== context.clientType) {
      throw new Error("Invalid refresh token");
    }

    const replacementToken = this.generateOpaqueToken();
    const replacementHash = this.hashToken(replacementToken);

    const replacementSession = await RefreshSession.create({
      userId: session.userId,
      tokenHash: replacementHash,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      createdByIp: session.createdByIp || context.ip,
      createdByUserAgent: session.createdByUserAgent || context.userAgent,
      lastUsedAt: new Date(),
      lastUsedIp: context.ip,
      lastUsedUserAgent: context.userAgent,
      clientType: context.clientType,
    });

    session.revokedAt = new Date();
    session.replacedBy = String(replacementSession._id);
    session.lastUsedAt = new Date();
    session.lastUsedIp = context.ip;
    session.lastUsedUserAgent = context.userAgent;
    await session.save();

    return {
      session: replacementSession,
      tokens: {
        accessToken: "",
        refreshToken: replacementToken,
      },
    };
  }

  async revokeByRefreshToken(rawRefreshToken: string): Promise<void> {
    const session = await RefreshSession.findOne({
      tokenHash: this.hashToken(rawRefreshToken),
    });

    if (!session) {
      return;
    }

    await this.revokeSessionChain(session);
  }

  async revokeSessionChain(session: IRefreshSession): Promise<void> {
    if (!session.revokedAt) {
      session.revokedAt = new Date();
      await session.save();
    }

    let nextId = session.replacedBy;
    while (nextId) {
      const nextSession = await RefreshSession.findById(nextId);
      if (!nextSession) {
        break;
      }
      if (!nextSession.revokedAt) {
        nextSession.revokedAt = new Date();
        await nextSession.save();
      }
      nextId = nextSession.replacedBy;
    }
  }

  async revokeUserSessions(userId: string, clientType?: RefreshSessionClientType): Promise<void> {
    const query: Record<string, unknown> = {
      userId,
      revokedAt: null,
    };

    if (clientType) {
      query.clientType = clientType;
    }

    await RefreshSession.updateMany(query, {
      $set: {
        revokedAt: new Date(),
      },
    });
  }

  async updateRotatedAccessToken(
    user: Pick<IUser, "_id" | "email" | "username" | "role" | "status" | "plan">,
    rotateResult: { session: IRefreshSession; tokens: AuthTokenPair }
  ): Promise<AuthTokenPair> {
    rotateResult.tokens.accessToken = this.createAccessToken({
      id: String(user._id),
      email: user.email,
      username: user.username,
      role: user.role,
      status: user.status,
      plan: user.plan,
    });

    return rotateResult.tokens;
  }

  verifyAccessToken(token: string): AuthUserPayload & { tokenType?: string } {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      throw new Error("JWT_SECRET is not configured");
    }

    return jwt.verify(token, secret) as AuthUserPayload & { tokenType?: string };
  }

  private generateOpaqueToken(): string {
    return crypto.randomBytes(48).toString("hex");
  }

  private hashToken(token: string): string {
    return crypto.createHash("sha256").update(token).digest("hex");
  }
}

export const authTokenService = new AuthTokenService();
