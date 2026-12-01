import { OAuth2Client } from "google-auth-library";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("GoogleAuthService");

export interface GoogleUserInfo {
  googleId: string;
  email: string;
  name: string;
  emailVerified: boolean;
  picture?: string;
}

class GoogleAuthService {
  private client: OAuth2Client | null = null;

  private getClient(): OAuth2Client {
    if (!this.client) {
      const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
      if (!clientId) {
        throw new Error("GOOGLE_OAUTH_CLIENT_ID is not configured");
      }
      this.client = new OAuth2Client(clientId);
    }
    return this.client;
  }

  /**
   * Verify a Google token (id_token or access_token).
   * - If it looks like a JWT (contains dots), verify as id_token.
   * - Otherwise, treat as access_token and call Google's userinfo endpoint.
   */
  async verifyToken(token: string): Promise<GoogleUserInfo> {
    if (!process.env.GOOGLE_OAUTH_CLIENT_ID) {
      throw new Error("Google Sign-In is not configured on this server");
    }

    if ((token.match(/\./g) || []).length === 2) {
      return this.verifyIdToken(token);
    }
    return this.verifyAccessToken(token);
  }

  private async verifyIdToken(idToken: string): Promise<GoogleUserInfo> {
    const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID!;
    const client = this.getClient();

    const ticket = await client.verifyIdToken({
      idToken,
      audience: clientId,
    });

    const payload = ticket.getPayload();
    if (!payload?.sub || !payload?.email) {
      throw new Error("Invalid Google ID token: missing required claims");
    }

    return {
      googleId: payload.sub,
      email: payload.email.toLowerCase(),
      name: payload.name || payload.email.split("@")[0],
      emailVerified: payload.email_verified ?? false,
      picture: payload.picture,
    };
  }

  private async verifyAccessToken(accessToken: string): Promise<GoogleUserInfo> {
    const response = await fetch(
      "https://www.googleapis.com/oauth2/v3/userinfo",
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    if (!response.ok) {
      throw new Error("Invalid Google access token");
    }

    const data = await response.json();
    if (!data.sub || !data.email) {
      throw new Error("Invalid Google token: missing required user info");
    }

    return {
      googleId: data.sub,
      email: data.email.toLowerCase(),
      name: data.name || data.email.split("@")[0],
      emailVerified: data.email_verified ?? false,
      picture: data.picture,
    };
  }
}

export const googleAuthService = new GoogleAuthService();
