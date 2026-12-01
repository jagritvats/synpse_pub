import crypto from "crypto";
import User, { IUser, UserRole, UserStatus, UserPlan, AuthProvider } from "../models/user.model";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("UserService");

export interface CreateUserOptions {
  role?: UserRole;
  status?: UserStatus;
  plan?: UserPlan;
}

class UserService {
  async createUser(
    userData: Partial<IUser>,
    options?: CreateUserOptions
  ): Promise<IUser> {
    if (!userData.username) {
      throw new Error("Username is required to create user.");
    }
    if (!userData.email) {
      throw new Error("Email is required to create user.");
    }

    const user = new User(userData);

    // Apply role/status overrides before save (avoids needing .save() after .toObject())
    if (options?.role) user.role = options.role;
    if (options?.status) user.status = options.status;
    if (options?.plan) user.plan = options.plan;

    await user.save();

    return user.toObject() as IUser;
  }

  async findUserByUsername(
    username: string
  ): Promise<
    (IUser & { comparePassword: (password: string) => Promise<boolean> }) | null
  > {
    return User.findOne({ username: username.toLowerCase() })
      .select("+password")
      .exec();
  }

  async findUserByEmail(
    email: string
  ): Promise<
    (IUser & { comparePassword: (password: string) => Promise<boolean> }) | null
  > {
    return User.findOne({ email }).select("+password").exec();
  }

  async findUserById(id: string): Promise<IUser | null> {
    return User.findById(id).select("+password").exec();
  }

  async updateUserPrompt(
    userId: string,
    prompt: string
  ): Promise<IUser | null> {
    return User.findByIdAndUpdate(
      userId,
      { $set: { globalPrompt: prompt } },
      { new: true }
    ).exec();
  }

  /**
   * Change password for an authenticated user.
   * Verifies current password before setting the new one.
   */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string
  ): Promise<void> {
    const user = await User.findById(userId).select("+password").exec();
    if (!user) throw new Error("User not found");

    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) throw new Error("Current password is incorrect");

    user.password = newPassword; // pre-save hook hashes it
    await user.save();
    logger.info(`Password changed for user ${userId}`);
  }

  /**
   * Generate an email verification token for a user.
   * Returns the raw token (to include in the magic link).
   * Stores a SHA-256 hash in the DB so a DB leak doesn't expose tokens.
   */
  async generateEmailVerificationToken(userId: string): Promise<string> {
    const user = await User.findById(userId)
      .select("+emailVerificationToken +emailVerificationTokenExpiry")
      .exec();
    if (!user) throw new Error("User not found");

    const rawToken = crypto.randomBytes(16).toString("hex"); // 32-char hex
    const hashedToken = crypto.createHash("sha256").update(rawToken).digest("hex");

    user.emailVerificationToken = hashedToken;
    user.emailVerificationTokenExpiry = new Date(Date.now() + 15 * 60 * 1000); // 15 min
    await user.save();

    logger.info(`Email verification token generated for user ${userId}`);
    return rawToken;
  }

  /**
   * Verify email using a raw token from the magic link.
   * Hashes the incoming token and matches against the stored hash.
   * Returns the user if valid so a JWT can be issued.
   */
  async verifyEmailByToken(rawToken: string): Promise<IUser> {
    const hashedToken = crypto.createHash("sha256").update(rawToken).digest("hex");

    const user = await User.findOne({
      emailVerificationToken: hashedToken,
      emailVerificationTokenExpiry: { $gt: new Date() },
    })
      .select("+emailVerificationToken +emailVerificationTokenExpiry +accountExpiresAt")
      .exec();

    if (!user) throw new Error("Invalid or expired verification link");

    user.emailVerified = true;
    user.emailVerificationToken = undefined;
    user.emailVerificationTokenExpiry = undefined;
    // Also clear OTP and expiry fields
    user.verificationCode = undefined;
    user.verificationCodeExpiry = undefined;
    user.accountExpiresAt = undefined;
    await user.save();

    logger.info(`Email verified via magic link for user ${user._id}`);
    return user;
  }

  async findUserByGoogleId(googleId: string): Promise<IUser | null> {
    return User.findOne({ googleId }).select("+password").exec();
  }

  async createGoogleUser(data: {
    googleId: string;
    email: string;
    name: string;
  }, options?: CreateUserOptions): Promise<IUser> {
    const baseUsername = data.email.split("@")[0].replace(/[^a-z0-9_]/gi, "").toLowerCase();
    let username = baseUsername;
    let suffix = 0;

    while (await User.exists({ username })) {
      suffix++;
      username = `${baseUsername}${suffix}`;
    }

    const user = new User({
      username,
      email: data.email.toLowerCase(),
      name: data.name,
      authProvider: "google" as AuthProvider,
      googleId: data.googleId,
      emailVerified: true,
      role: options?.role || "user",
      status: options?.status || "pending",
      plan: options?.plan || "free",
    });

    await user.save();
    logger.info(`Google user created: ${username} (${data.email})`);

    const userObject = user.toObject();
    delete userObject.password;
    return userObject as IUser;
  }

  async linkGoogleAccount(userId: string, googleId: string): Promise<void> {
    await User.updateOne({ _id: userId }, { $set: { googleId } });
    logger.info(`Google account linked for user ${userId}`);
  }

  /**
   * Set password for a user who doesn't have one (e.g. Google-only users).
   */
  async setPassword(userId: string, newPassword: string): Promise<void> {
    const user = await User.findById(userId).select("+password").exec();
    if (!user) throw new Error("User not found");

    if (user.password) {
      throw new Error("Password already set. Use change-password instead.");
    }

    user.password = newPassword; // pre-save hook hashes it
    await user.save();
    logger.info(`Password set for user ${userId}`);
  }

  async userHasPassword(userId: string): Promise<boolean> {
    const user = await User.findById(userId).select("+password").exec();
    return !!user?.password;
  }

  /**
   * Generate a password reset token for the given email.
   * Returns the raw token (to be included in the reset link).
   * Stores a SHA-256 hash in the DB so a DB leak doesn't expose tokens.
   */
  async generateResetToken(email: string): Promise<string | null> {
    const user = await User.findOne({ email: email.toLowerCase() })
      .select("+resetToken +resetTokenExpiry")
      .exec();
    if (!user) return null; // don't reveal whether email exists

    const rawToken = crypto.randomBytes(16).toString("hex"); // 32-char hex
    const hashedToken = crypto.createHash("sha256").update(rawToken).digest("hex");

    user.resetToken = hashedToken;
    user.resetTokenExpiry = new Date(Date.now() + 15 * 60 * 1000); // 15 min
    await user.save();

    logger.info(`Reset token generated for ${email}`);
    return rawToken;
  }

  /**
   * Reset password using a raw token from the email link.
   * Hashes the incoming token and matches against the stored hash.
   */
  async resetPassword(rawToken: string, newPassword: string): Promise<void> {
    const hashedToken = crypto.createHash("sha256").update(rawToken).digest("hex");

    const user = await User.findOne({
      resetToken: hashedToken,
      resetTokenExpiry: { $gt: new Date() },
    })
      .select("+resetToken +resetTokenExpiry +password")
      .exec();

    if (!user) throw new Error("Invalid or expired reset token");

    user.password = newPassword; // pre-save hook hashes it
    user.resetToken = undefined;
    user.resetTokenExpiry = undefined;
    await user.save();

    logger.info(`Password reset completed for user ${user._id}`);
  }
}

export const userService = new UserService();
