/**
 * Shared types between frontend and backend.
 * Duplicated here to avoid importing from server/ which drags in mongoose.
 * Source of truth: server/src/models/
 */

// From server/src/models/user-state.model.ts
export interface IUserInterest {
  topic: string;
  level: number;
  addedAt: Date;
}

export interface IIntegration {
  platform: string;
  credentials: {
    token?: string;
    userId?: string;
    workspaceId?: string;
    pageId?: string;
    apiKey?: string;
    clientId?: string;
    clientSecret?: string;
  };
  enabled: boolean;
  lastSync?: Date;
  metadata?: Record<string, any>;
}

export interface IUserGoal {
  goal: string;
  priority: number;
  progress?: number;
  createdAt: Date;
}

export interface IUserMood {
  emoji: string;
  description: string;
}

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

export interface IInferredLocation {
  timezone?: string;
  locale?: string;
  countryCode?: string;
  inferredAt?: Date;
}

export interface ICommunicationProfile {
  directness: number;
  responseDepth: "concise" | "balanced" | "expansive";
  emotionalStyle: "analytical" | "balanced" | "validating";
  humorStyle: "dry" | "warm" | "absurd" | "earnest";
  challengeLevel: number;
  energyResponse: "uplift" | "mirror" | "space";
  curiosityStyle: "philosophical" | "practical" | "deep-dive" | "novel";
  proactiveOutreach: "frequent" | "moderate" | "minimal";
  formality: "casual" | "warm" | "formal";
  attachmentOrientation: "seeking" | "secure" | "independent" | "contextual";
  emotionalGranularity: "low" | "medium" | "high" | "somatic";
  coreNeed: "autonomy" | "competence" | "relatedness" | "balanced";
  completedAt?: Date;
  version?: number;
}

// AI Journaling Suite preferences (mirror of server IJournalingPrefs)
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
  enabled: boolean;
  pov: JournalPov;
  tone: JournalTone;
  length: JournalLength;
  frequency: JournalFrequency;
  hourLocal: number;
  dayOfWeek?: number;
  timezone: string;
  deliverPush: boolean;
  guidedPrompts: boolean;
  lastGeneratedDate?: string;
}

export interface IUserState {
  userId: string;
  interests: IUserInterest[];
  integrations: IIntegration[];
  userGoals: IUserGoal[];
  globalPrompt?: string;
  preferences?: Record<string, any>;
  mood?: IUserMood;
  journal?: string;
  communicationProfile?: ICommunicationProfile;
  userDemographics?: IUserDemographics;
  inferredLocation?: IInferredLocation;
  journalingPrefs?: IJournalingPrefs;
  createdAt: Date;
  updatedAt: Date;
}

// From server/src/models/companion-state.model.ts
export interface IGoal {
  goal: string;
  priority: number;
  progress?: number;
  createdAt: Date;
}

export interface ICompanionPersona {
  name: string;
  gender: string;
  age: string;
  pronouns: string;
  appearance: string;
  dressStyle: string;
  backstory: string;
  situation: string;
  personalityTraits: string[];
  communicationStyle: string;
  quirks: string[];
  motivations: string[];
  values: string[];
  responseDirective: string;
  exampleMessage: string;
  isCustomized: boolean;
  updatedAt: Date;
}
