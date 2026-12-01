type ObjectId = string;

export type UserRole = "admin" | "user";
export type UserPlan = "free" | "pro" | "max";
export type UserStatus = "pending" | "approved" | "rejected" | "suspended";
export type AuthProvider = "local" | "google";

export interface PlanFeatures {
  thinking: boolean;
  activities: boolean;
  telegram: boolean;
  social: boolean;
  imageGeneration: boolean;
  voiceNotes: boolean;
  // Journal-first pivot: AI threads + in-journal AI are paid add-ons.
  // Optional because servers predating the pivot don't send them.
  chat?: boolean;
  journalAI?: boolean;
}

export interface AppMaintenanceConfig {
  enabled: boolean;
  title: string;
  message: string;
}

export interface AppAnnouncement {
  id: string;
  title: string;
  message: string;
  enabled: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface User {
  id: string;
  username: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  plan: UserPlan;
  authProvider?: AuthProvider;
  hasPassword?: boolean;
  planFeatures?: PlanFeatures;
}

export interface JWTPayload {
  id: string;
  email: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  plan: UserPlan;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
}

export interface AITimelineEvent {
  id: string;
  type: "thought" | "action";
  content: string;
  timestamp: Date;
  relatedThoughtId?: string;
}

export interface UserSettings {
  userId: string | ObjectId;
  interests?: string[];
  globalPrompt?: string;
  integrations?: {
    notion?: {
      token: string;
      pageId: string;
    };
    twitter?: {
      token: string;
    };
  };
}

export interface MongoUser {
  _id: ObjectId;
  username: string;
  name: string;
  email: string;
  password: string;
  role: UserRole;
  status: UserStatus;
  plan: UserPlan;
  approvedAt?: Date;
  approvedBy?: string;
  createdAt: Date;
  updatedAt: Date;
}
