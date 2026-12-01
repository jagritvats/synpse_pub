import mongoose, { Schema, Document } from "mongoose";

export type WinbackChannel = "webPush" | "mobilePush" | "telegram";

export interface IInactivityPauseSettings {
  enabled: boolean;
  consolidationDays: number;
  reflectionDays: number;
  consolidationJournalDays: number;
  autoJournalDigestDays: number;
}

export interface IWinbackSettings {
  enabled: boolean;
  minInactiveDays: number;
  maxInactiveDays: number;
  intervalDays: number;
  maxAttempts: number;
  sendHourLocal: number;
  channels: WinbackChannel[];
  saveAsArtifact: boolean;
}

export interface IWinbackLongTermSettings {
  enabled: boolean;
  startInactiveDays: number;
  intervalDays: number;
  durationDays: number;
  sendHourLocal: number;
  channels: WinbackChannel[];
  saveAsArtifact: boolean;
}

export const DEFAULT_INACTIVITY_PAUSE: IInactivityPauseSettings = {
  enabled: true,
  consolidationDays: 7,
  reflectionDays: 7,
  consolidationJournalDays: 7,
  autoJournalDigestDays: 14,
};

export const DEFAULT_WINBACK: IWinbackSettings = {
  enabled: false,
  minInactiveDays: 7,
  maxInactiveDays: 60,
  intervalDays: 7,
  maxAttempts: 4,
  sendHourLocal: 10,
  channels: ["mobilePush", "telegram", "webPush"],
  saveAsArtifact: true,
};

export const DEFAULT_WINBACK_LONG_TERM: IWinbackLongTermSettings = {
  enabled: false,
  startInactiveDays: 30,
  intervalDays: 7,
  durationDays: 90,
  sendHourLocal: 10,
  channels: ["mobilePush", "telegram", "webPush"],
  saveAsArtifact: true,
};

export interface IIntrospectionSettings {
  /** Master switch: gates the AI-demanded action AND the thinking-loop trigger. */
  enabled: boolean;
  /** Whether the background thinking loop may auto-trigger introspection. */
  thinkingTriggerEnabled: boolean;
  /** Throttle: auto-trigger at most once every N thinking cycles per session. */
  thinkingTriggerEveryNCycles: number;
  /** Max sub-queries in a single introspection plan. */
  maxSubQueries: number;
  /** Max findings returned per dimension. */
  perDimensionLimit: number;
}

export const DEFAULT_INTROSPECTION: IIntrospectionSettings = {
  enabled: true,
  // Off by default — the autonomous thinking-loop trigger is opt-in via admin
  // settings. The AI-demanded action and admin dry-run still work when enabled.
  thinkingTriggerEnabled: false,
  thinkingTriggerEveryNCycles: 5,
  maxSubQueries: 6,
  perDimensionLimit: 8,
};

export interface IAppSettings extends Document {
  requireApproval: boolean;
  paymentsWaitlistMode: boolean;
  journalImageUploadEnabled: boolean;
  maintenance: {
    enabled: boolean;
    title: string;
    message: string;
  };
  announcements: Array<{
    id: string;
    title: string;
    message: string;
    enabled: boolean;
    createdAt: Date;
    updatedAt: Date;
  }>;
  inactivityPause: IInactivityPauseSettings;
  winback: IWinbackSettings;
  winbackLongTerm: IWinbackLongTermSettings;
  introspection: IIntrospectionSettings;
  updatedBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

const MaintenanceSchema = new Schema(
  {
    enabled: {
      type: Boolean,
      default: false,
    },
    title: {
      type: String,
      default: "Maintenance in progress",
      trim: true,
      maxlength: 120,
    },
    message: {
      type: String,
      default: "Synpse is under maintenance. Messaging is temporarily paused.",
      trim: true,
      maxlength: 1000,
    },
  },
  { _id: false }
);

const AnnouncementSchema = new Schema(
  {
    id: {
      type: String,
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    enabled: {
      type: Boolean,
      default: true,
    },
  },
  { _id: false, timestamps: true }
);

const InactivityPauseSchema = new Schema(
  {
    enabled: { type: Boolean, default: DEFAULT_INACTIVITY_PAUSE.enabled },
    consolidationDays: { type: Number, min: 1, max: 365, default: DEFAULT_INACTIVITY_PAUSE.consolidationDays },
    reflectionDays: { type: Number, min: 1, max: 365, default: DEFAULT_INACTIVITY_PAUSE.reflectionDays },
    consolidationJournalDays: { type: Number, min: 1, max: 365, default: DEFAULT_INACTIVITY_PAUSE.consolidationJournalDays },
    autoJournalDigestDays: { type: Number, min: 1, max: 365, default: DEFAULT_INACTIVITY_PAUSE.autoJournalDigestDays },
  },
  { _id: false }
);

const WinbackSchema = new Schema(
  {
    enabled: { type: Boolean, default: DEFAULT_WINBACK.enabled },
    minInactiveDays: { type: Number, min: 1, max: 365, default: DEFAULT_WINBACK.minInactiveDays },
    maxInactiveDays: { type: Number, min: 1, max: 730, default: DEFAULT_WINBACK.maxInactiveDays },
    intervalDays: { type: Number, min: 1, max: 365, default: DEFAULT_WINBACK.intervalDays },
    maxAttempts: { type: Number, min: 1, max: 20, default: DEFAULT_WINBACK.maxAttempts },
    sendHourLocal: { type: Number, min: 0, max: 23, default: DEFAULT_WINBACK.sendHourLocal },
    channels: {
      type: [{ type: String, enum: ["webPush", "mobilePush", "telegram"] }],
      default: DEFAULT_WINBACK.channels,
    },
    saveAsArtifact: { type: Boolean, default: DEFAULT_WINBACK.saveAsArtifact },
  },
  { _id: false }
);

const WinbackLongTermSchema = new Schema(
  {
    enabled: { type: Boolean, default: DEFAULT_WINBACK_LONG_TERM.enabled },
    startInactiveDays: { type: Number, min: 1, max: 365, default: DEFAULT_WINBACK_LONG_TERM.startInactiveDays },
    intervalDays: { type: Number, min: 1, max: 365, default: DEFAULT_WINBACK_LONG_TERM.intervalDays },
    durationDays: { type: Number, min: 1, max: 730, default: DEFAULT_WINBACK_LONG_TERM.durationDays },
    sendHourLocal: { type: Number, min: 0, max: 23, default: DEFAULT_WINBACK_LONG_TERM.sendHourLocal },
    channels: {
      type: [{ type: String, enum: ["webPush", "mobilePush", "telegram"] }],
      default: DEFAULT_WINBACK_LONG_TERM.channels,
    },
    saveAsArtifact: { type: Boolean, default: DEFAULT_WINBACK_LONG_TERM.saveAsArtifact },
  },
  { _id: false }
);

const IntrospectionSchema = new Schema(
  {
    enabled: { type: Boolean, default: DEFAULT_INTROSPECTION.enabled },
    thinkingTriggerEnabled: {
      type: Boolean,
      default: DEFAULT_INTROSPECTION.thinkingTriggerEnabled,
    },
    thinkingTriggerEveryNCycles: {
      type: Number,
      min: 1,
      max: 100,
      default: DEFAULT_INTROSPECTION.thinkingTriggerEveryNCycles,
    },
    maxSubQueries: {
      type: Number,
      min: 1,
      max: 12,
      default: DEFAULT_INTROSPECTION.maxSubQueries,
    },
    perDimensionLimit: {
      type: Number,
      min: 1,
      max: 50,
      default: DEFAULT_INTROSPECTION.perDimensionLimit,
    },
  },
  { _id: false }
);

const AppSettingsSchema: Schema = new Schema(
  {
    requireApproval: {
      type: Boolean,
      default: true,
    },
    paymentsWaitlistMode: {
      type: Boolean,
      default: true,
    },
    journalImageUploadEnabled: {
      type: Boolean,
      default: false,
    },
    maintenance: {
      type: MaintenanceSchema,
      default: () => ({}),
    },
    announcements: {
      type: [AnnouncementSchema],
      default: [],
    },
    inactivityPause: {
      type: InactivityPauseSchema,
      default: () => ({ ...DEFAULT_INACTIVITY_PAUSE }),
    },
    winback: {
      type: WinbackSchema,
      default: () => ({ ...DEFAULT_WINBACK, channels: [...DEFAULT_WINBACK.channels] }),
    },
    winbackLongTerm: {
      type: WinbackLongTermSchema,
      default: () => ({
        ...DEFAULT_WINBACK_LONG_TERM,
        channels: [...DEFAULT_WINBACK_LONG_TERM.channels],
      }),
    },
    introspection: {
      type: IntrospectionSchema,
      default: () => ({ ...DEFAULT_INTROSPECTION }),
    },
    updatedBy: {
      type: String,
    },
  },
  { timestamps: true }
);

export const AppSettings = mongoose.model<IAppSettings>(
  "AppSettings",
  AppSettingsSchema
);

export default AppSettings;
