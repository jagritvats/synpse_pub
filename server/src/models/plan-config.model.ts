import mongoose, { Schema, Document } from "mongoose";
import { UserPlan } from "./user.model";

export interface IPlanFeatures {
  thinking: boolean;
  activities: boolean;
  telegram: boolean;
  social: boolean;
  imageGeneration: boolean;
  voiceNotes: boolean;
  /** AI companion threads (web/mobile chat + Telegram). Journal-first pivot: paid add-on. */
  chat: boolean;
  /** AI inside the journal: tailored prompts, rewrites, semantic search, auto-reflections, entry indexing. */
  journalAI: boolean;
}

export type PlanFeatureKey = keyof IPlanFeatures;

export type WebPlanAvailability = "disabled" | "waitlist" | "active";
export type AndroidPlanAvailability = "disabled" | "active";
export type BillingCurrency = "INR" | "USD";

export interface IPlanBillingCurrencyConfig {
  amount: number;
  razorpayPlanId?: string;
}

export interface IPlanWebBillingConfig {
  availability: WebPlanAvailability;
  currencies: Partial<Record<BillingCurrency, IPlanBillingCurrencyConfig>>;
}

export interface IPlanAndroidBillingConfig {
  availability: AndroidPlanAvailability;
  productId?: string;
}

export interface IPlanBillingConfig {
  web: IPlanWebBillingConfig;
  android: IPlanAndroidBillingConfig;
}

export interface IPlanConfig extends Document {
  plan: UserPlan;
  displayName: string;
  price: number;
  messagesPerDay: number;
  tokensPerDay: number;
  maxTokensPerMessage: number;
  features: IPlanFeatures;
  billing: IPlanBillingConfig;
  updatedBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

const PlanConfigSchema: Schema = new Schema(
  {
    plan: {
      type: String,
      enum: ["free", "pro", "max"],
      required: true,
      unique: true,
    },
    displayName: {
      type: String,
      required: true,
    },
    price: {
      type: Number,
      required: true,
      default: 0,
    },
    messagesPerDay: {
      type: Number,
      required: true,
    },
    tokensPerDay: {
      type: Number,
      required: true,
    },
    maxTokensPerMessage: {
      type: Number,
      required: true,
    },
    features: {
      thinking: { type: Boolean, default: false },
      activities: { type: Boolean, default: false },
      telegram: { type: Boolean, default: false },
      social: { type: Boolean, default: false },
      imageGeneration: { type: Boolean, default: false },
      voiceNotes: { type: Boolean, default: false },
      chat: { type: Boolean, default: false },
      journalAI: { type: Boolean, default: false },
    },
    billing: {
      web: {
        availability: {
          type: String,
          enum: ["disabled", "waitlist", "active"],
          default: "disabled",
        },
        currencies: {
          INR: {
            amount: { type: Number, default: 0 },
            razorpayPlanId: { type: String, default: "" },
          },
          USD: {
            amount: { type: Number, default: 0 },
            razorpayPlanId: { type: String, default: "" },
          },
        },
      },
      android: {
        availability: {
          type: String,
          enum: ["disabled", "active"],
          default: "disabled",
        },
        productId: { type: String, default: "" },
      },
    },
    updatedBy: {
      type: String,
    },
  },
  { timestamps: true }
);

export const PlanConfig = mongoose.model<IPlanConfig>(
  "PlanConfig",
  PlanConfigSchema
);

export const DEFAULT_PLANS: Omit<IPlanConfig, keyof Document>[] = [
  {
    plan: "free" as UserPlan,
    displayName: "Free",
    price: 0,
    messagesPerDay: 10,
    tokensPerDay: 20000,
    maxTokensPerMessage: 500,
    // Journal-first: the free plan journals with zero paid AI calls.
    features: { thinking: false, activities: false, telegram: false, social: false, imageGeneration: false, voiceNotes: false, chat: false, journalAI: false },
    billing: {
      web: {
        availability: "disabled",
        currencies: {
          INR: { amount: 0, razorpayPlanId: "" },
          USD: { amount: 0, razorpayPlanId: "" },
        },
      },
      android: {
        availability: "disabled",
        productId: "",
      },
    },
  } as any,
  {
    plan: "pro" as UserPlan,
    displayName: "Pro",
    price: 15,
    messagesPerDay: 50,
    tokensPerDay: 200000,
    maxTokensPerMessage: 2000,
    features: { thinking: true, activities: true, telegram: true, social: true, imageGeneration: false, voiceNotes: true, chat: true, journalAI: true },
    billing: {
      web: {
        availability: "waitlist",
        currencies: {
          INR: { amount: 15, razorpayPlanId: "" },
          USD: { amount: 15, razorpayPlanId: "" },
        },
      },
      android: {
        availability: "disabled",
        productId: "pro_monthly",
      },
    },
  } as any,
  {
    plan: "max" as UserPlan,
    displayName: "Max",
    price: 30,
    messagesPerDay: 200,
    tokensPerDay: 1000000,
    maxTokensPerMessage: 4000,
    features: { thinking: true, activities: true, telegram: true, social: true, imageGeneration: true, voiceNotes: true, chat: true, journalAI: true },
    billing: {
      web: {
        availability: "waitlist",
        currencies: {
          INR: { amount: 30, razorpayPlanId: "" },
          USD: { amount: 30, razorpayPlanId: "" },
        },
      },
      android: {
        availability: "disabled",
        productId: "max_monthly",
      },
    },
  } as any,
];

export default PlanConfig;
