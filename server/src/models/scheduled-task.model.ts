import mongoose, { Document, Schema } from "mongoose";

export interface IScheduledTask extends Document {
  _id: string;
  userId: string;
  title: string;
  description: string;
  dueDate: Date;
  priority: "high" | "medium" | "low";
  status: "pending" | "completed" | "cancelled";
  recurringPattern?: string;
  completedAt?: Date;
  metadata?: Record<string, any>;
}

const ScheduledTaskSchema = new Schema<IScheduledTask>(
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
    title: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    dueDate: {
      type: Date,
      required: true,
    },
    priority: {
      type: String,
      enum: ["high", "medium", "low"],
      default: "medium",
    },
    status: {
      type: String,
      enum: ["pending", "completed", "cancelled"],
      default: "pending",
    },
    recurringPattern: {
      type: String,
    },
    completedAt: {
      type: Date,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
  }
);

ScheduledTaskSchema.index({ userId: 1, status: 1 });
ScheduledTaskSchema.index({ userId: 1, dueDate: 1 });

export const ScheduledTask = mongoose.model<IScheduledTask>(
  "ScheduledTask",
  ScheduledTaskSchema
);

export default ScheduledTask;
