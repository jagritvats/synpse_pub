import { Router, Request, Response } from "express";
import { z } from "zod";
import { userService } from "../services/user.service";
import { authMiddleware } from "../middlewares/auth.middleware";
import {
  authRateLimit,
  ipRateLimit,
} from "../middlewares/rate-limit.middleware";
import { adminService } from "../services/admin.service";
import { tokenTrackingService } from "../services/token-tracking.service";
import { UserRole, UserStatus, UserPlan } from "../models/user.model";
import { planService } from "../services/plan.service";
import CompanionState from "../models/companion-state.model";
import User from "../models/user.model";
import { emailService } from "../services/email.service";
import { authTokenService } from "../services/auth-token.service";
import { authSecurityService } from "../services/auth-security.service";
import { userStateService } from "../services/user-state.service";
import { googleAuthService } from "../services/google-auth.service";
import { sessionService } from "../services/session.service";
import { enhancedChatService } from "../services/enhanced-chat.service";
import { sseConnectionRegistry } from "../services/sse-connection-registry.service";
import {
  getRequestMeta,
  parseCookies,
  parseSchema,
} from "../utils/validation";

function getEnvInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }

  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const registerLimiter = ipRateLimit(
  getEnvInt("AUTH_REGISTER_RATE_LIMIT_MAX", 5),
  getEnvInt("AUTH_REGISTER_RATE_LIMIT_WINDOW_MS", 15 * 60 * 1000)
);
const loginLimiter = authRateLimit(
  getEnvInt("AUTH_LOGIN_RATE_LIMIT_MAX", 10),
  getEnvInt("AUTH_LOGIN_RATE_LIMIT_WINDOW_MS", 15 * 60 * 1000)
);
const authActionLimiter = authRateLimit(
  getEnvInt("AUTH_ACTION_RATE_LIMIT_MAX", 5),
  getEnvInt("AUTH_ACTION_RATE_LIMIT_WINDOW_MS", 15 * 60 * 1000)
);

const router = Router();
const REFRESH_COOKIE_NAME = "refreshToken";

const FIRST_GREETING_INSTRUCTION =
  "This is the very first time you're meeting them. They just finished setting up our connection. Greet them warmly in your own voice — brief (1-2 sentences), like the start of a real relationship, not a chatbot intro. Don't list features or capabilities.";

function buildGreetingInstruction(demo: {
  ageRange?: string;
  gender?: string;
  tonePreference?: string;
} | undefined | null): string {
  if (!demo) return FIRST_GREETING_INSTRUCTION;
  const facts: string[] = [];
  if (demo.ageRange) facts.push(`age range ${demo.ageRange}`);
  if (demo.gender) facts.push(`gender: ${demo.gender}`);
  if (demo.tonePreference) facts.push(`prefers ${demo.tonePreference} tone`);
  if (facts.length === 0) return FIRST_GREETING_INSTRUCTION;

  return (
    FIRST_GREETING_INSTRUCTION +
    `\n\nCalibrate to them: they're ${facts.join(", ")}. Pitch your warmth and word choice accordingly — e.g. don't open with "sup there!" to a 55-64 user, and don't be stiff with a casual-tone 18-24 user.`
  );
}

async function sendFirstGreeting(userId: string): Promise<void> {
  const claim = await User.updateOne(
    { _id: userId, greetingSent: { $ne: true } },
    { $set: { greetingSent: true } }
  );
  if (claim.modifiedCount === 0) {
    return;
  }

  try {
    const session = await sessionService.ensureGlobalSession(userId);
    const globalSessionId = String(session._id);

    let demo: { ageRange?: string; gender?: string; tonePreference?: string } | undefined;
    try {
      const userState = await userStateService.getOrCreateUserState(userId);
      demo = (userState as any)?.userDemographics || undefined;
    } catch {
      demo = undefined;
    }

    const instruction = buildGreetingInstruction(demo);

    const message = await enhancedChatService.generateProactiveMessage(
      userId,
      globalSessionId,
      instruction
    );

    if (sseConnectionRegistry.hasOpenSession(globalSessionId)) {
      sseConnectionRegistry.sendToSession(
        globalSessionId,
        {
          messageId: message.id,
          sessionId: message.sessionId,
          role: message.role,
          content: message.content,
          timestamp: message.timestamp,
          status: message.status,
          metadata: message.metadata,
        },
        "messageUpdate"
      );
    }
  } catch (err) {
    await User.updateOne(
      { _id: userId },
      { $set: { greetingSent: false } }
    ).catch((): void => undefined);
    throw err;
  }
}

const defaultPlanFeatures = {
  thinking: false,
  activities: false,
  telegram: false,
  social: false,
  imageGeneration: false,
  voiceNotes: false,
  chat: false,
  journalAI: false,
};

const clientTypeSchema = z.enum(["web", "mobile"]).default("web");
const inferredLocationSchema = z
  .object({
    timezone: z.string().trim().min(1).max(64).optional(),
    locale: z.string().trim().min(1).max(32).optional(),
    countryCode: z.string().trim().min(2).max(8).optional(),
  })
  .optional();
const registerSchema = z.object({
  username: z.string().trim().min(3),
  email: z.string().trim().email(),
  password: z.string().min(8),
  name: z.string().trim().min(1).optional(),
  clientType: clientTypeSchema.optional(),
  inferredLocation: inferredLocationSchema,
});
const loginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
  clientType: clientTypeSchema.optional(),
});
const communicationProfileSchema = z.object({
  directness: z.number().min(0).max(1),
  responseDepth: z.enum(["concise", "balanced", "expansive"]),
  emotionalStyle: z.enum(["analytical", "balanced", "validating"]),
  humorStyle: z.enum(["dry", "warm", "absurd", "earnest"]),
  challengeLevel: z.number().min(0).max(1),
  energyResponse: z.enum(["uplift", "mirror", "space"]),
  curiosityStyle: z.enum(["philosophical", "practical", "deep-dive", "novel"]),
  proactiveOutreach: z.enum(["frequent", "moderate", "minimal"]),
  formality: z.enum(["casual", "warm", "formal"]),
  attachmentOrientation: z.enum(["seeking", "secure", "independent", "contextual"]),
  emotionalGranularity: z.enum(["low", "medium", "high", "somatic"]),
  coreNeed: z.enum(["autonomy", "competence", "relatedness", "balanced"]),
}).optional();

const journalingPrefsSchema = z
  .object({
    enabled: z.boolean().optional(),
    pov: z
      .enum([
        "first_person_companion",
        "third_person",
        "second_person",
        "letter",
        "dialogue",
      ])
      .optional(),
    tone: z
      .enum(["warm", "reflective", "candid", "poetic", "analytical", "playful"])
      .optional(),
    length: z.enum(["brief", "medium", "expansive"]).optional(),
    frequency: z.enum(["manual", "daily", "weekly"]).optional(),
    hourLocal: z.number().int().min(0).max(23).optional(),
    dayOfWeek: z.number().int().min(0).max(6).optional(),
    timezone: z.string().optional(),
    deliverPush: z.boolean().optional(),
    guidedPrompts: z.boolean().optional(),
  })
  .optional();

const onboardingSchema = z.object({
  personalityArchetype: z.enum(["warm", "guide", "casual"]),
  theme: z.string().trim().optional(),
  skipped: z.boolean().optional(),
  communicationProfile: communicationProfileSchema,
  journalingPrefs: journalingPrefsSchema,
});
const verifyCodeSchema = z.object({
  code: z.string().trim().min(1),
});
const forgotPasswordSchema = z.object({
  email: z.string().trim().email(),
});
const resetPasswordSchema = z.object({
  token: z.string().trim().min(1),
  newPassword: z.string().min(8),
});
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
});
const refreshSchema = z.object({
  clientType: clientTypeSchema.optional(),
  refreshToken: z.string().trim().min(1).optional(),
});
const logoutSchema = z.object({
  clientType: clientTypeSchema.optional(),
  refreshToken: z.string().trim().min(1).optional(),
});
const googleAuthSchema = z.object({
  token: z.string().min(1),
  clientType: clientTypeSchema.optional(),
});
const setPasswordSchema = z.object({
  newPassword: z.string().min(8),
});

function setRefreshCookie(res: Response, refreshToken: string): void {
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: "/",
  });
}

function clearRefreshCookie(res: Response): void {
  res.cookie(REFRESH_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    expires: new Date(0),
    path: "/",
  });
}

function getRefreshTokenFromRequest(req: Request): string | undefined {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[REFRESH_COOKIE_NAME];
}

function buildUserResponse(user: any, planFeatures?: Record<string, boolean>, extra?: Record<string, any>) {
  return {
    id: String(user._id),
    username: user.username,
    email: user.email,
    name: user.name,
    role: user.role || "user",
    status: user.status || "pending",
    plan: user.plan || "free",
    authProvider: user.authProvider || "local",
    emailVerified: user.emailVerified ?? false,
    onboardingComplete: user.onboardingComplete ?? false,
    hasPassword: !!user.password,
    ...(planFeatures ? { planFeatures } : {}),
    ...(extra || {}),
  };
}

async function buildPlanFeatures(plan: UserPlan) {
  const planConfig = await planService.getPlan((plan || "free") as UserPlan);
  return {
    ...defaultPlanFeatures,
    ...(planConfig?.features ?? {}),
  };
}

async function respondWithAuthSession(
  req: Request,
  res: Response,
  user: any,
  options?: { clientType?: "web" | "mobile"; includePlanFeatures?: boolean }
) {
  const clientType = options?.clientType || "web";
  const planFeatures = options?.includePlanFeatures
    ? await buildPlanFeatures((user.plan || "free") as UserPlan)
    : undefined;
  const tokens = await authTokenService.issueAuthTokens(user, {
    ...getRequestMeta(req),
    clientType,
  });

  if (clientType === "web") {
    setRefreshCookie(res, tokens.refreshToken);
  }

  return {
    accessToken: tokens.accessToken,
    ...(clientType === "mobile" ? { refreshToken: tokens.refreshToken } : {}),
    user: buildUserResponse(user, planFeatures),
  };
}

router.post("/register", registerLimiter, authActionLimiter, async (req: Request, res: Response) => {
  const parsed = parseSchema(registerSchema, req.body, res);
  if (!parsed) {
    return;
  }

  const { username, email, password, name, clientType = "web", inferredLocation } = parsed;

  try {
    const [existingByUsername, existingByEmail] = await Promise.all([
      userService.findUserByUsername(username),
      userService.findUserByEmail(email.toLowerCase()),
    ]);
    if (existingByUsername || existingByEmail) {
      return res.status(400).json({
        message: "An account with this username or email already exists",
      });
    }

    const adminEmail = process.env.ADMIN_EMAIL?.trim();
    let role: UserRole = "user";
    let status: UserStatus = "pending";
    let plan: UserPlan = "free";

    if (adminEmail && email.toLowerCase() === adminEmail.toLowerCase()) {
      role = "admin";
      status = "approved";
      plan = "max";
    } else {
      const settings = await adminService.getAppSettings();
      if (!settings.requireApproval) {
        status = "approved";
      }
    }

    const newUser = await userService.createUser(
      { username, email: email.toLowerCase(), password, name: name || username },
      { role, status, plan }
    );

    if (
      inferredLocation &&
      (inferredLocation.timezone || inferredLocation.locale || inferredLocation.countryCode)
    ) {
      void (async () => {
        try {
          const userState = await userStateService.getOrCreateUserState(String(newUser._id));
          (userState as any).inferredLocation = {
            timezone: inferredLocation.timezone,
            locale: inferredLocation.locale,
            countryCode: inferredLocation.countryCode,
            inferredAt: new Date(),
          };
          await userState.save();
        } catch (locErr) {
          console.warn("[Auth] Failed to persist inferredLocation:", locErr);
        }
      })();
    }

    const verificationCode = emailService.generateOTP();
    const verificationExpiry = new Date(Date.now() + 5 * 60 * 1000);
    const registrationUpdatePayload: Record<string, unknown> = {
      verificationCode,
      verificationCodeExpiry: verificationExpiry,
    };
    if (role !== "admin") {
      registrationUpdatePayload.accountExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
    }
    User.findByIdAndUpdate(newUser._id, registrationUpdatePayload).catch(() => {});

    const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000";
    userService
      .generateEmailVerificationToken(String(newUser._id))
      .then((rawToken) => {
        const magicLink = `${frontendUrl}/verify-email?token=${rawToken}`;
        emailService
          .sendVerificationEmail(email.toLowerCase(), verificationCode, magicLink)
          .catch((err) => {
            console.error("Failed to send verification email on register:", err);
          });
      })
      .catch(() => {
        emailService
          .sendVerificationEmail(email.toLowerCase(), verificationCode)
          .catch((err) => {
            console.error("Failed to send verification email on register:", err);
          });
      });

    const sessionResponse = await respondWithAuthSession(req, res, newUser, {
      clientType,
    });

    res.status(201).json(sessionResponse);
  } catch (error: any) {
    console.error("Registration Error:", error);
    if (error.code === 11000) {
      return res.status(400).json({
        message: "An account with this username or email already exists",
      });
    }
    res.status(500).json({
      message: "Error registering user",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

router.post("/login", loginLimiter, async (req: Request, res: Response) => {
  const parsed = parseSchema(loginSchema, req.body, res);
  if (!parsed) {
    return;
  }

  const { username, password, clientType = "web" } = parsed;
  const normalizedIdentifier = username.toLowerCase();

  try {
    const isEmail = username.includes("@");
    const user = isEmail
      ? await userService.findUserByEmail(normalizedIdentifier)
      : await userService.findUserByUsername(username);

    if (!user) {
      await authSecurityService.recordLoginFailure({
        normalizedIdentifier,
        ip: getRequestMeta(req).ip,
        userAgent: getRequestMeta(req).userAgent,
      });
      return res.status(401).json({ message: "Invalid credentials" });
    }

    if (!user.password) {
      return res.status(401).json({
        message: "This account uses Google sign-in. Please use the Google button to log in.",
      });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      await authSecurityService.recordLoginFailure({
        normalizedIdentifier,
        userId: String(user._id),
        email: user.email,
        ip: getRequestMeta(req).ip,
        userAgent: getRequestMeta(req).userAgent,
      });
      return res.status(401).json({ message: "Invalid credentials" });
    }

    authSecurityService.clearFailures(`login:${normalizedIdentifier}`);
    await User.updateOne(
      { _id: user._id },
      { $set: { lastLoginAt: new Date() }, $inc: { loginCount: 1 } }
    );
    const sessionResponse = await respondWithAuthSession(req, res, user, {
      clientType,
      includePlanFeatures: true,
    });

    res.json(sessionResponse);
  } catch (error) {
    console.error("Login Error:", error);
    res.status(500).json({
      message: "Error logging in",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

router.post("/refresh", async (req: Request, res: Response) => {
  const parsed = parseSchema(refreshSchema, req.body ?? {}, res);
  if (!parsed) {
    return;
  }

  const clientType = parsed.clientType || "web";
  const rawRefreshToken =
    clientType === "mobile" ? parsed.refreshToken : getRefreshTokenFromRequest(req);

  if (!rawRefreshToken) {
    clearRefreshCookie(res);
    return res.status(400).json({ message: "Refresh token is required" });
  }

  try {
    const rotateResult = await authTokenService.rotateRefreshToken(rawRefreshToken, {
      ...getRequestMeta(req),
      clientType,
    });

    const user = await userService.findUserById(rotateResult.session.userId);
    if (!user) {
      await authTokenService.revokeSessionChain(rotateResult.session);
      clearRefreshCookie(res);
      return res.status(401).json({ message: "Unauthorized: User not found" });
    }

    const tokens = await authTokenService.updateRotatedAccessToken(user, rotateResult);
    if (clientType === "web") {
      setRefreshCookie(res, tokens.refreshToken);
    }

    const planFeatures = await buildPlanFeatures((user.plan || "free") as UserPlan);
    res.json({
      accessToken: tokens.accessToken,
      ...(clientType === "mobile" ? { refreshToken: tokens.refreshToken } : {}),
      user: buildUserResponse(user, planFeatures),
    });
  } catch (error: any) {
    clearRefreshCookie(res);
    res.status(401).json({
      message:
        error.message === "Refresh token reuse detected"
          ? "Refresh token reuse detected"
          : "Invalid refresh token",
    });
  }
});

router.post("/logout", async (req: Request, res: Response) => {
  const parsed = parseSchema(logoutSchema, req.body ?? {}, res);
  if (!parsed) {
    return;
  }

  const clientType = parsed.clientType || "web";
  const rawRefreshToken =
    clientType === "mobile" ? parsed.refreshToken : getRefreshTokenFromRequest(req);

  if (rawRefreshToken) {
    await authTokenService.revokeByRefreshToken(rawRefreshToken);
  }
  clearRefreshCookie(res);
  res.json({ message: "Logged out successfully" });
});

router.get("/me", authMiddleware, async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const user = await User.findById(req.user.id).select("+password").exec();

    if (!user) {
      return res
        .status(404)
        .json({ message: "User associated with token not found" });
    }

    const planFeatures = await buildPlanFeatures((user.plan || "free") as UserPlan);
    res.json({
      ...buildUserResponse(user, planFeatures),
      globalPrompt: user.globalPrompt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    });
  } catch (error) {
    console.error("Get Me Error:", error);
    res.status(500).json({
      message: "Error fetching user data",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

router.get("/usage", authMiddleware, async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const usage = await tokenTrackingService.getUserUsagePercentage(req.user.id);
    res.json(usage);
  } catch (error) {
    console.error("Get Usage Error:", error);
    res.status(500).json({
      message: "Error fetching usage data",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

router.post("/onboarding", authMiddleware, async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const parsed = parseSchema(onboardingSchema, req.body, res);
  if (!parsed) {
    return;
  }

  const { personalityArchetype, theme, skipped, communicationProfile, journalingPrefs } =
    parsed;

  try {
    await CompanionState.findOneAndUpdate(
      { userId: req.user.id },
      { $set: { personalityArchetype } },
      { upsert: true }
    );

    // Save communication profile if provided (from personality survey)
    if (communicationProfile) {
      await userStateService.updateCommunicationProfile(req.user.id, {
        ...communicationProfile,
        completedAt: new Date(),
        version: 1,
      } as any);
    }

    // Save journaling preferences if provided (from the journaling onboarding step)
    if (journalingPrefs) {
      await userStateService.updateJournalingPrefs(
        req.user.id,
        journalingPrefs as any
      );
    }

    const user = await userService.findUserById(req.user.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    user.onboardingComplete = true;
    if (skipped) {
      user.skippedOnboarding = true;
    }
    await user.save();

    res.json({
      onboardingComplete: true,
      skippedOnboarding: !!skipped,
      personalityArchetype,
      theme: theme || "system",
    });

    if (!user.greetingSent) {
      void sendFirstGreeting(req.user.id).catch((err) =>
        console.error(`First-greeting failed for user ${req.user?.id}:`, err)
      );
    }
  } catch (error) {
    console.error("Onboarding Error:", error);
    res.status(500).json({
      message: "Error saving onboarding preferences",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

router.post("/send-verification", authMiddleware, authActionLimiter, async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const user = await User.findById(req.user.id).select("+verificationCode +verificationCodeExpiry +accountExpiresAt");
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (user.accountExpiresAt && new Date() > user.accountExpiresAt) {
      await User.findByIdAndDelete(user._id);
      return res.status(410).json({ message: "Registration expired. Please register again.", code: "REGISTRATION_EXPIRED" });
    }

    if (user.emailVerified) {
      return res.json({ message: "Email already verified" });
    }

    const code = emailService.generateOTP();
    user.verificationCode = code;
    user.verificationCodeExpiry = new Date(Date.now() + 5 * 60 * 1000);
    await user.save();

    const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000";
    let magicLink: string | undefined;
    try {
      const rawToken = await userService.generateEmailVerificationToken(String(user._id));
      magicLink = `${frontendUrl}/verify-email?token=${rawToken}`;
    } catch {
      magicLink = undefined;
    }

    await emailService.sendVerificationEmail(user.email, code, magicLink);
    res.json({ message: "Verification code sent" });
  } catch (error) {
    console.error("Send Verification Error:", error);
    res.status(500).json({ message: "Failed to send verification email" });
  }
});

router.post("/verify-email", authMiddleware, authActionLimiter, async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const parsed = parseSchema(verifyCodeSchema, req.body, res);
  if (!parsed) {
    return;
  }

  try {
    const user = await User.findById(req.user.id).select("+verificationCode +verificationCodeExpiry +accountExpiresAt");
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (user.accountExpiresAt && new Date() > user.accountExpiresAt) {
      await User.findByIdAndDelete(user._id);
      return res.status(410).json({ message: "Registration expired. Please register again.", code: "REGISTRATION_EXPIRED" });
    }

    if (user.emailVerified) {
      return res.json({ verified: true, message: "Email already verified" });
    }

    if (!user.verificationCode || !user.verificationCodeExpiry) {
      return res.status(400).json({ message: "No verification code pending. Request a new one." });
    }

    if (new Date() > user.verificationCodeExpiry) {
      return res.status(400).json({ message: "Verification code has expired. Request a new one." });
    }

    if (user.verificationCode !== parsed.code) {
      return res.status(400).json({ message: "Invalid verification code" });
    }

    user.emailVerified = true;
    user.verificationCode = undefined;
    user.verificationCodeExpiry = undefined;
    user.accountExpiresAt = undefined;
    await user.save();

    res.json({ verified: true, message: "Email verified successfully" });
  } catch (error) {
    console.error("Verify Email Error:", error);
    res.status(500).json({ message: "Failed to verify email" });
  }
});

router.get("/verify-email-token", async (req: Request, res: Response) => {
  const tokenQuery = req.query.token;
  const clientTypeQuery = req.query.clientType;

  const token = typeof tokenQuery === "string" ? tokenQuery : undefined;
  const clientType =
    typeof clientTypeQuery === "string" && clientTypeQuery === "mobile"
      ? "mobile"
      : "web";

  if (!token) {
    return res.status(400).json({ message: "Verification token is required" });
  }

  try {
    const user = await userService.verifyEmailByToken(token);
    const sessionResponse = await respondWithAuthSession(req, res, user, {
      clientType,
    });

    res.json({
      verified: true,
      message: "Email verified successfully",
      ...sessionResponse,
    });
  } catch (error: any) {
    if (error.message === "Invalid or expired verification link") {
      return res.status(410).json({ message: "Registration expired. Please register again.", code: "REGISTRATION_EXPIRED" });
    }
    console.error("Verify Email Token Error:", error);
    res.status(500).json({ message: "Failed to verify email" });
  }
});

router.post("/change-password", authMiddleware, authActionLimiter, async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const parsed = parseSchema(changePasswordSchema, req.body, res);
  if (!parsed) {
    return;
  }

  try {
    await userService.changePassword(req.user.id, parsed.currentPassword, parsed.newPassword);
    await authTokenService.revokeUserSessions(req.user.id);
    clearRefreshCookie(res);
    res.json({ message: "Password changed successfully" });
  } catch (error: any) {
    if (error.message === "Current password is incorrect") {
      return res.status(400).json({ message: error.message });
    }
    console.error("Change Password Error:", error);
    res.status(500).json({ message: "Failed to change password" });
  }
});

router.post("/google", registerLimiter, async (req: Request, res: Response) => {
  const parsed = parseSchema(googleAuthSchema, req.body, res);
  if (!parsed) return;

  const { token, clientType = "web" } = parsed;

  try {
    const googleUser = await googleAuthService.verifyToken(token);

    // 1. Check if user already linked by googleId
    let user = await userService.findUserByGoogleId(googleUser.googleId);

    if (user) {
      await User.updateOne(
        { _id: user._id },
        { $set: { lastLoginAt: new Date() }, $inc: { loginCount: 1 } }
      );
      const sessionResponse = await respondWithAuthSession(req, res, user, {
        clientType,
        includePlanFeatures: true,
      });
      return res.json(sessionResponse);
    }

    // 2. Check if email matches an existing user — link Google account
    const existingByEmail = await userService.findUserByEmail(googleUser.email);
    if (existingByEmail) {
      await userService.linkGoogleAccount(String(existingByEmail._id), googleUser.googleId);
      if (!existingByEmail.emailVerified) {
        await User.updateOne({ _id: existingByEmail._id }, { $set: { emailVerified: true } });
        existingByEmail.emailVerified = true;
      }
      await User.updateOne(
        { _id: existingByEmail._id },
        { $set: { lastLoginAt: new Date() }, $inc: { loginCount: 1 } }
      );
      const sessionResponse = await respondWithAuthSession(req, res, existingByEmail, {
        clientType,
        includePlanFeatures: true,
      });
      return res.json(sessionResponse);
    }

    // 3. New user — create account
    const adminEmail = process.env.ADMIN_EMAIL?.trim();
    let role: UserRole = "user";
    let status: UserStatus = "pending";
    let plan: UserPlan = "free";

    if (adminEmail && googleUser.email.toLowerCase() === adminEmail.toLowerCase()) {
      role = "admin";
      status = "approved";
      plan = "max";
    } else {
      const settings = await adminService.getAppSettings();
      if (!settings.requireApproval) {
        status = "approved";
      }
    }

    const newUser = await userService.createGoogleUser(
      {
        googleId: googleUser.googleId,
        email: googleUser.email,
        name: googleUser.name,
      },
      { role, status, plan }
    );

    const sessionResponse = await respondWithAuthSession(req, res, newUser, {
      clientType,
    });
    res.status(201).json(sessionResponse);
  } catch (error: any) {
    console.error("Google Auth Error:", error);
    if (error.message?.includes("Invalid") || error.message?.includes("not configured")) {
      return res.status(400).json({ message: error.message });
    }
    res.status(500).json({
      message: "Error during Google sign-in",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

router.post("/set-password", authMiddleware, authActionLimiter, async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const parsed = parseSchema(setPasswordSchema, req.body, res);
  if (!parsed) return;

  try {
    await userService.setPassword(req.user.id, parsed.newPassword);
    res.json({ message: "Password set successfully" });
  } catch (error: any) {
    if (error.message === "Password already set. Use change-password instead.") {
      return res.status(400).json({ message: error.message });
    }
    console.error("Set Password Error:", error);
    res.status(500).json({ message: "Failed to set password" });
  }
});

router.post("/forgot-password", authActionLimiter, async (req: Request, res: Response) => {
  const parsed = parseSchema(forgotPasswordSchema, req.body, res);
  if (!parsed) {
    return;
  }

  const genericMessage = "If an account with that email exists, we've sent a password reset link.";

  try {
    const rawToken = await userService.generateResetToken(parsed.email.toLowerCase());

    if (rawToken) {
      const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000";
      const resetLink = `${frontendUrl}/reset-password?token=${rawToken}`;
      emailService.sendPasswordResetEmail(parsed.email.toLowerCase(), resetLink).catch((err) => {
        console.error("Failed to send reset email:", err);
      });
    }

    res.json({ message: genericMessage });
  } catch (error) {
    console.error("Forgot Password Error:", error);
    res.json({ message: genericMessage });
  }
});

router.post("/reset-password", authActionLimiter, async (req: Request, res: Response) => {
  const parsed = parseSchema(resetPasswordSchema, req.body, res);
  if (!parsed) {
    return;
  }

  try {
    await userService.resetPassword(parsed.token, parsed.newPassword);
    res.json({ message: "Password has been reset successfully" });
  } catch (error: any) {
    if (error.message === "Invalid or expired reset token") {
      return res.status(400).json({ message: "This reset link is invalid or has expired. Please request a new one." });
    }
    console.error("Reset Password Error:", error);
    res.status(500).json({ message: "Failed to reset password" });
  }
});

export default router;
