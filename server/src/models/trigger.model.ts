import mongoose, { Document, Schema } from "mongoose";

export enum TriggerType {
  TIME = "time",
  EVENT = "event",
  CONDITION = "condition",
}

export enum ActionType {
  NOTIFICATION = "notification",
  EMAIL = "email",
  EXECUTE_FUNCTION = "execute_function",
  API_CALL = "api_call",
}

export interface ITriggerAction {
  id: string;
  type: ActionType;
  config: any;
}

export interface ITrigger extends Document {
  _id: string;
  userId: string;
  name: string;
  description?: string;
  type: TriggerType;
  conditions: any;
  actions: ITriggerAction[];
  isActive: boolean;
  lastTriggered?: Date;
}

const TriggerActionSchema = new Schema<ITriggerAction>(
  {
    id: { type: String, required: true },
    type: {
      type: String,
      enum: Object.values(ActionType),
      required: true,
    },
    config: {
      type: Schema.Types.Mixed,
      required: true,
    },
  },
  { _id: false }
);

const TriggerSchema = new Schema<ITrigger>(
  {
    _id: {
      type: String,
      required: true,
      default: () => new mongoose.Types.ObjectId().toString(),
    },
    userId: {
      type: String,
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
    },
    description: {
      type: String,
    },
    type: {
      type: String,
      enum: Object.values(TriggerType),
      required: true,
    },
    conditions: {
      type: Schema.Types.Mixed,
      required: true,
    },
    actions: {
      type: [TriggerActionSchema],
      required: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    lastTriggered: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

TriggerSchema.index({ userId: 1, isActive: 1 });

export const Trigger = mongoose.model<ITrigger>("Trigger", TriggerSchema);

export default Trigger;
