import mongoose, { Document, Schema } from "mongoose";

// User demographics & quick-pick preferences (collected in onboarding About You)
export type AgeRange =
  | "under-18"
  | "18-24"
  | "25-34"
  | "35-44"
  | "45-54"
  | "55-64"
  | "65+";
export type Gender = "male" | "female" | "non-binary" | "prefer-not-to-say";
export type TonePreference = "casual" | "warm" | "formal";

export interface IUserDemographics {
  ageRange?: AgeRange;
  gender?: Gender;
  tonePreference?: TonePreference;
}

// Silent device-inferred location (no permission prompt; derived from Intl/timezone/locale)
export interface IInferredLocation {
  timezone?: string;     // e.g. "Asia/Kolkata"
  locale?: string;       // e.g. "en-IN"
  countryCode?: string;  // e.g. "IN" (ISO-3166 alpha-2)
  inferredAt?: Date;
}

// Communication Profile from personality survey
export interface ICommunicationProfile {
  // Block 1: Communication Style
  directness: number; // 0 = gentle, 0.5 = balanced, 1 = blunt
  responseDepth: "concise" | "balanced" | "expansive";
  emotionalStyle: "analytical" | "balanced" | "validating";

  // Block 2: Personality & Vibe
  humorStyle: "dry" | "warm" | "absurd" | "earnest";
  challengeLevel: number; // 0 = affirming, 0.5 = collaborative, 1 = devil's advocate
  energyResponse: "uplift" | "mirror" | "space";
  curiosityStyle: "philosophical" | "practical" | "deep-dive" | "novel";

  // Block 3: Relationship & Deep Nature
  proactiveOutreach: "frequent" | "moderate" | "minimal";
  formality: "casual" | "warm" | "formal";
  attachmentOrientation: "seeking" | "secure" | "independent" | "contextual";
  emotionalGranularity: "low" | "medium" | "high" | "somatic";
  coreNeed: "autonomy" | "competence" | "relatedness" | "balanced";

  // Metadata
  completedAt: Date;
  version: number;
}

// Inferred profile from behavioral observation (all fields optional)
export interface IInferredProfile {
  directness?: number;
  responseDepth?: "concise" | "balanced" | "expansive";
  emotionalStyle?: "analytical" | "balanced" | "validating";
  humorStyle?: "dry" | "warm" | "absurd" | "earnest";
  challengeLevel?: number;
  energyResponse?: "uplift" | "mirror" | "space";
  curiosityStyle?: "philosophical" | "practical" | "deep-dive" | "novel";
  proactiveOutreach?: "frequent" | "moderate" | "minimal";
  formality?: "casual" | "warm" | "formal";
  attachmentOrientation?: "seeking" | "secure" | "independent" | "contextual";
  emotionalGranularity?: "low" | "medium" | "high" | "somatic";
  coreNeed?: "autonomy" | "competence" | "relatedness" | "balanced";
  confidence: Record<string, number>; // Per-dimension confidence 0-1
  lastInferredAt: Date;
  signalCount: number;
}

// Interface for User Interests
export interface IUserInterest {
  topic: string;
  level: number; // e.g., 1-5 scale
  addedAt: Date;
}

// Interface for Integrations (Example: Notion)
export interface IIntegration {
  platform: string; // "notion", "google_drive", "twitter", etc.
  credentials: {
    token?: string;
    userId?: string;
    workspaceId?: string;
    pageId?: string;
    apiKey?: string;
    clientId?: string;
    clientSecret?: string;
    // Add other platform-specific credentials
  };
  enabled: boolean;
  lastSync?: Date;
  metadata?: Record<string, any>;
}

// Interface for User Goals
export interface IUserGoal {
  goal: string;
  priority: number; // 1-10 scale
  progress?: number; // 0-100 scale
  createdAt: Date;
}

// Interface for User Mood
export interface IUserMood {
  emoji: string;
  description: string;
}

// Daily reflection push notification prefs
export interface IDailyReflectionPrefs {
  enabled: boolean;
  hourLocal: number;       // 0-23, hour of day in user's local timezone
  timezone: string;        // IANA, e.g. "America/Los_Angeles"
  lastSentDate?: string;   // YYYY-MM-DD, to prevent duplicate sends per day
}

export interface INotificationPrefs {
  dailyReflection?: IDailyReflectionPrefs;
  winbackOptOut?: boolean;
}

// Per-user state for win-back outreach attempts (managed by WinbackService).
export interface IWinbackState {
  attempts: number;       // Current streak; reset on user reply.
  lastSentAt?: Date;
  lastChannel?: string;   // For analytics.
  gaveUp: boolean;        // Tripped when attempts >= maxAttempts; reset on reply.
}

// --- AI Journaling Suite ---
// User-owned config for how the companion writes journal entries, and how often.
// Supersedes notificationPrefs.dailyReflection (kept as a read/write shim for old clients).
export type JournalPov =
  | "first_person_companion"
  | "third_person"
  | "second_person"
  | "letter"
  | "dialogue";
export type JournalTone =
  | "warm"
  | "reflective"
  | "candid"
  | "poetic"
  | "analytical"
  | "playful";
export type JournalLength = "brief" | "medium" | "expansive";
export type JournalFrequency = "manual" | "daily" | "weekly";

export interface IJournalingPrefs {
  enabled: boolean; // master switch for scheduled auto-journaling
  pov: JournalPov; // grammatical voice of generated entries
  tone: JournalTone; // emotional register
  length: JournalLength; // brief | medium | expansive
  frequency: JournalFrequency; // manual | daily | weekly
  hourLocal: number; // 0-23, local hour to generate/deliver
  dayOfWeek?: number; // 0-6 (Sun-Sat), only used when frequency = "weekly"
  timezone: string; // IANA, e.g. "America/Los_Angeles"
  deliverPush: boolean; // push a notification when an entry is generated
  guidedPrompts: boolean; // surface companion-suggested journaling prompts
  lastGeneratedDate?: string; // YYYY-MM-DD, prevents duplicate scheduled generation per day
  lastMonthlyDigest?: string; // YYYY-MM, prevents duplicate monthly digest generation
  lastYearlyDigest?: string; // YYYY, prevents duplicate yearly digest generation
}

// Interface for the UserState document
export interface IUserState extends Document {
  userId: string; // Link to the main User model
  interests: IUserInterest[];
  integrations: IIntegration[];
  userGoals: IUserGoal[]; // User-defined goals
  globalPrompt?: string; // Custom prompt applied to all AI interactions
  preferences?: Record<string, any>; // User preferences (theme, notifications, AI model, etc.)
  mood?: IUserMood; // User's current mood (persisted from CompanionSpace)
  journal?: string; // User's reflection journal text
  communicationProfile?: ICommunicationProfile; // Personality survey results
  inferredProfile?: IInferredProfile; // Behavioral inference results
  userDemographics?: IUserDemographics; // Optional onboarding About You data
  inferredLocation?: IInferredLocation; // Silent device-inferred location
  notificationPrefs?: INotificationPrefs; // Per-user notification preferences
  journalingPrefs?: IJournalingPrefs; // AI journaling suite config (voice, cadence, delivery)
  winbackState?: IWinbackState; // Short-term win-back outreach bookkeeping
  winbackLongTermState?: IWinbackState; // Long-term win-back outreach bookkeeping (3-month tier)
  createdAt: Date;
  updatedAt: Date;
}

// Mongoose Schemas
const InterestSchema = new Schema<IUserInterest>(
  {
    topic: { type: String, required: true },
    level: { type: Number, min: 1, max: 5, default: 3 },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false }
); // No separate _id for subdocuments unless needed

const IntegrationSchema = new Schema<IIntegration>(
  {
    platform: {
      type: String,
      required: true,
    },
    credentials: { type: Schema.Types.Mixed, default: {} },
    enabled: { type: Boolean, default: false },
    lastSync: Date,
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { _id: false }
);

const UserGoalSchema = new Schema<IUserGoal>(
  {
    goal: { type: String, required: true },
    priority: { type: Number, min: 1, max: 10, default: 5 },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const UserStateSchema = new Schema<IUserState>(
  {
    userId: {
      type: String, // Storing as String, assuming User ID is managed elsewhere
      required: true,
      unique: true,
      index: true,
    },
    interests: {
      type: [InterestSchema],
      default: [],
    },
    integrations: {
      type: [IntegrationSchema],
      default: [],
    },
    userGoals: {
      type: [UserGoalSchema],
      default: [],
    },
    globalPrompt: {
      type: String,
      default: "",
      maxlength: 500,
    },
    preferences: {
      type: Schema.Types.Mixed,
      default: {},
    },
    mood: {
      emoji: { type: String },
      description: { type: String },
    },
    journal: {
      type: String,
      default: "",
    },
    communicationProfile: {
      type: new Schema(
        {
          directness: { type: Number, min: 0, max: 1 },
          responseDepth: { type: String, enum: ["concise", "balanced", "expansive"] },
          emotionalStyle: { type: String, enum: ["analytical", "balanced", "validating"] },
          humorStyle: { type: String, enum: ["dry", "warm", "absurd", "earnest"] },
          challengeLevel: { type: Number, min: 0, max: 1 },
          energyResponse: { type: String, enum: ["uplift", "mirror", "space"] },
          curiosityStyle: { type: String, enum: ["philosophical", "practical", "deep-dive", "novel"] },
          proactiveOutreach: { type: String, enum: ["frequent", "moderate", "minimal"] },
          formality: { type: String, enum: ["casual", "warm", "formal"] },
          attachmentOrientation: { type: String, enum: ["seeking", "secure", "independent", "contextual"] },
          emotionalGranularity: { type: String, enum: ["low", "medium", "high", "somatic"] },
          coreNeed: { type: String, enum: ["autonomy", "competence", "relatedness", "balanced"] },
          completedAt: { type: Date, default: Date.now },
          version: { type: Number, default: 1 },
        },
        { _id: false }
      ),
      default: undefined,
    },
    inferredProfile: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
    userDemographics: {
      type: new Schema(
        {
          ageRange: {
            type: String,
            enum: ["under-18", "18-24", "25-34", "35-44", "45-54", "55-64", "65+"],
          },
          gender: {
            type: String,
            enum: ["male", "female", "non-binary", "prefer-not-to-say"],
          },
          tonePreference: {
            type: String,
            enum: ["casual", "warm", "formal"],
          },
        },
        { _id: false }
      ),
      default: undefined,
    },
    inferredLocation: {
      type: new Schema(
        {
          timezone: { type: String },
          locale: { type: String },
          countryCode: { type: String },
          inferredAt: { type: Date, default: Date.now },
        },
        { _id: false }
      ),
      default: undefined,
    },
    notificationPrefs: {
      type: new Schema(
        {
          dailyReflection: {
            type: new Schema(
              {
                enabled: { type: Boolean, default: true },
                hourLocal: { type: Number, min: 0, max: 23, default: 8 },
                timezone: { type: String, default: "UTC" },
                lastSentDate: { type: String }, // YYYY-MM-DD
              },
              { _id: false }
            ),
            default: undefined,
          },
          winbackOptOut: { type: Boolean, default: false },
        },
        { _id: false }
      ),
      default: undefined,
    },
    winbackState: {
      type: new Schema(
        {
          attempts: { type: Number, default: 0, min: 0 },
          lastSentAt: { type: Date },
          lastChannel: { type: String },
          gaveUp: { type: Boolean, default: false },
        },
        { _id: false }
      ),
      default: undefined,
    },
    winbackLongTermState: {
      type: new Schema(
        {
          attempts: { type: Number, default: 0, min: 0 },
          lastSentAt: { type: Date },
          lastChannel: { type: String },
          gaveUp: { type: Boolean, default: false },
        },
        { _id: false }
      ),
      default: undefined,
    },
    journalingPrefs: {
      type: new Schema(
        {
          enabled: { type: Boolean, default: true },
          pov: {
            type: String,
            enum: [
              "first_person_companion",
              "third_person",
              "second_person",
              "letter",
              "dialogue",
            ],
            default: "first_person_companion",
          },
          tone: {
            type: String,
            enum: ["warm", "reflective", "candid", "poetic", "analytical", "playful"],
            default: "warm",
          },
          length: {
            type: String,
            enum: ["brief", "medium", "expansive"],
            default: "medium",
          },
          frequency: {
            type: String,
            enum: ["manual", "daily", "weekly"],
            default: "daily",
          },
          hourLocal: { type: Number, min: 0, max: 23, default: 8 },
          dayOfWeek: { type: Number, min: 0, max: 6 },
          timezone: { type: String, default: "UTC" },
          deliverPush: { type: Boolean, default: true },
          guidedPrompts: { type: Boolean, default: true },
          lastGeneratedDate: { type: String }, // YYYY-MM-DD
          lastMonthlyDigest: { type: String }, // YYYY-MM
          lastYearlyDigest: { type: String }, // YYYY
        },
        { _id: false }
      ),
      default: undefined,
    },
  },
  {
    timestamps: true, // Adds createdAt and updatedAt automatically
  }
);

// Index for scheduler queries (find enabled users efficiently)
UserStateSchema.index({ "notificationPrefs.dailyReflection.enabled": 1 });
UserStateSchema.index({ "journalingPrefs.enabled": 1 });

export const UserState = mongoose.model<IUserState>(
  "UserState",
  UserStateSchema
);

export default UserState;
