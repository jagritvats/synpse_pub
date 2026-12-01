import mongoose, { Document, Schema } from "mongoose";

// ---------------------------------------------------------------------------
// Sub-interfaces
// ---------------------------------------------------------------------------

export interface IPersonalFact {
  key: string;
  value: string;
  confidence: number; // 0-1, grows with confirmation, shrinks with contradiction
  lastUpdated: Date;
}

export interface IPersonalityTrait {
  trait: string;
  evidence: string; // what led to this observation
  confidence: number; // 0-1
  lastUpdated: Date;
}

export interface IEmotionalPattern {
  pattern: string; // natural observation: "tends to feel anxious on Mondays"
  frequency: string; // "weekly", "often", "sometimes"
  trigger?: string; // what seems to cause it
  lastUpdated: Date;
}

export interface IGoalOrValue {
  item: string;
  type: "goal" | "value";
  importance: number; // 1-10
  lastUpdated: Date;
}

export interface ICommunicationPreference {
  preference: string; // natural observation: "keeps messages short and punchy"
  evidence: string; // what led to this
  lastUpdated: Date;
}

// ---------------------------------------------------------------------------
// Main interface
// ---------------------------------------------------------------------------

export interface IUserModel extends Document {
  userId: string;

  // Domains — each entry tracks its own freshness
  personalFacts: IPersonalFact[];
  personalityTraits: IPersonalityTrait[];
  lifeSituation: { narrative: string; lastUpdated: Date };
  emotionalPatterns: IEmotionalPattern[];
  goalsAndValues: IGoalOrValue[];
  communicationPreferences: ICommunicationPreference[];

  // Cached narrative for prompt injection (~300 tokens)
  narrativeCache: { text: string; generatedAt: Date };

  lastReflectionAt: Date;
  reflectionCount: number;
  createdAt: Date;
  updatedAt: Date;
}

// ---------------------------------------------------------------------------
// Sub-schemas
// ---------------------------------------------------------------------------

const PersonalFactSchema = new Schema(
  {
    key: { type: String, required: true },
    value: { type: String, required: true },
    confidence: { type: Number, min: 0, max: 1, default: 0.5 },
    lastUpdated: { type: Date, default: Date.now },
  },
  { _id: false }
);

const PersonalityTraitSchema = new Schema(
  {
    trait: { type: String, required: true },
    evidence: { type: String, default: "" },
    confidence: { type: Number, min: 0, max: 1, default: 0.5 },
    lastUpdated: { type: Date, default: Date.now },
  },
  { _id: false }
);

const EmotionalPatternSchema = new Schema(
  {
    pattern: { type: String, required: true },
    frequency: { type: String, default: "sometimes" },
    trigger: String,
    lastUpdated: { type: Date, default: Date.now },
  },
  { _id: false }
);

const GoalOrValueSchema = new Schema(
  {
    item: { type: String, required: true },
    type: { type: String, enum: ["goal", "value"], required: true },
    importance: { type: Number, min: 1, max: 10, default: 5 },
    lastUpdated: { type: Date, default: Date.now },
  },
  { _id: false }
);

const CommunicationPreferenceSchema = new Schema(
  {
    preference: { type: String, required: true },
    evidence: { type: String, default: "" },
    lastUpdated: { type: Date, default: Date.now },
  },
  { _id: false }
);

// ---------------------------------------------------------------------------
// Main schema
// ---------------------------------------------------------------------------

const UserModelSchema = new Schema<IUserModel>(
  {
    userId: { type: String, required: true, unique: true, index: true },

    personalFacts: { type: [PersonalFactSchema], default: [] },
    personalityTraits: { type: [PersonalityTraitSchema], default: [] },
    lifeSituation: {
      type: {
        narrative: { type: String, default: "" },
        lastUpdated: { type: Date, default: Date.now },
      },
      default: { narrative: "", lastUpdated: new Date() },
    },
    emotionalPatterns: { type: [EmotionalPatternSchema], default: [] },
    goalsAndValues: { type: [GoalOrValueSchema], default: [] },
    communicationPreferences: {
      type: [CommunicationPreferenceSchema],
      default: [],
    },

    narrativeCache: {
      type: {
        text: { type: String, default: "" },
        generatedAt: { type: Date, default: Date.now },
      },
      default: { text: "", generatedAt: new Date() },
    },

    lastReflectionAt: { type: Date, default: Date.now },
    reflectionCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

// No TTL index — this is permanent, evolving understanding

export const UserModel = mongoose.model<IUserModel>(
  "UserModel",
  UserModelSchema
);

export default UserModel;
