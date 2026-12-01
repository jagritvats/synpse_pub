import mongoose, { Schema, Document } from "mongoose";import bcrypt from "bcryptjs";

export type UserRole = "admin" | "user";
export type UserPlan = "free" | "pro" | "max";
export type UserStatus = "pending" | "approved" | "rejected" | "suspended";

export type AuthProvider = "local" | "google";

export interface IUser extends Document {
  username: string;
  email: string;
  password?: string;
  name?: string;
  globalPrompt?: string;
  role: UserRole;
  plan: UserPlan;
  status: UserStatus;
  authProvider: AuthProvider;
  googleId?: string;
  emailVerified: boolean;
  verificationCode?: string;
  verificationCodeExpiry?: Date;
  resetToken?: string;
  resetTokenExpiry?: Date;
  emailVerificationToken?: string;
  emailVerificationTokenExpiry?: Date;
  accountExpiresAt?: Date;
  onboardingComplete: boolean;
  skippedOnboarding: boolean;
  greetingSent: boolean;
  approvedAt?: Date;
  approvedBy?: string;
  googlePlayPurchaseToken?: string;
  lastLoginAt?: Date;
  loginCount: number;
  createdAt: Date;
  updatedAt: Date;

  comparePassword(candidatePassword: string): Promise<boolean>;
}

const UserSchema: Schema = new Schema(
  {
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
      minlength: 3,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/.+\@.+\..+/, "Please fill a valid email address"], // Basic email format validation
      index: true,
    },
    password: {
      type: String,
      // required: true, // Not strictly required if using OAuth etc.
      select: false, // Prevent password from being returned by default
    },
    authProvider: {
      type: String,
      enum: ["local", "google"],
      default: "local",
    },
    googleId: {
      type: String,
      sparse: true,
      unique: true,
      index: true,
    },
    name: {
      type: String,
      trim: true,
    },
    globalPrompt: {
      type: String,
      trim: true,
      default: null,
    },
    role: {
      type: String,
      enum: ["admin", "user"],
      default: "user",
    },
    plan: {
      type: String,
      enum: ["free", "pro", "max"],
      default: "free",
    },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "suspended"],
      default: "pending",
    },
    approvedAt: {
      type: Date,
    },
    approvedBy: {
      type: String,
    },
    emailVerified: {
      type: Boolean,
      default: false,
    },
    verificationCode: {
      type: String,
      select: false,
    },
    verificationCodeExpiry: {
      type: Date,
      select: false,
    },
    resetToken: {
      type: String,
      select: false,
    },
    resetTokenExpiry: {
      type: Date,
      select: false,
    },
    emailVerificationToken: {
      type: String,
      select: false,
    },
    emailVerificationTokenExpiry: {
      type: Date,
      select: false,
    },
    accountExpiresAt: {
      type: Date,
      select: false,
      default: undefined,
    },
    onboardingComplete: {
      type: Boolean,
      default: false,
    },
    skippedOnboarding: {
      type: Boolean,
      default: false,
    },
    greetingSent: {
      type: Boolean,
      default: false,
    },
    googlePlayPurchaseToken: {
      type: String,
      default: null,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    loginCount: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true } // Adds createdAt and updatedAt automatically
);

UserSchema.index({ status: 1 });
UserSchema.index({ role: 1 });
UserSchema.index({ accountExpiresAt: 1 }, { expireAfterSeconds: 0 });

// Pre-save hook to hash password
UserSchema.pre<IUser>("save", async function (next) {
  // Only hash the password if it has been modified (or is new)
  if (!this.isModified("password") || !this.password) {
    return next();
  }

  try {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (err) {
    // Ensure err is typed correctly or cast
    if (err instanceof Error) {
      return next(err);
    }
    // Fallback for unknown error types
    return next(new Error("Error hashing password"));
  }
});

// Method to compare password
UserSchema.methods.comparePassword = function (
  candidatePassword: string
): Promise<boolean> {
  if (!this.password) {
    console.error(
      "Attempted to compare password on a user document without a password field."
    );
    return Promise.resolve(false);
  }
  return bcrypt.compare(candidatePassword, this.password);
};

export const User = mongoose.model<IUser>("User", UserSchema);

export default User;
