import mongoose, { Schema, Document } from "mongoose";

// Interface matching the one in session.service.ts
export interface ISession extends Document {
  _id: string; // Use _id for Mongoose default ID
  userId: string;
  folderId?: string | null;
  createdAt: Date;
  lastActivity: Date;
  userAgent?: string;
  ipAddress?: string;
  endTime?: Date;
  deletedAt?: Date;
  metadata?: Record<string, any>;
  // Add chatHistory here if messages are embedded (Alternative to separate Message collection)
  // chatHistory?: {
  //   id: string;
  //   role: string;
  //   content: string;
  //   timestamp: Date;
  //   status?: string;
  //   metadata?: Record<string, any>;
  // }[];
}

const SessionSchema = new Schema<ISession>(
  {
    _id: {
      type: String,
      required: true,
      // Default set in service logic (UUID or specific 'global-anonymous')
    },
    userId: {
      type: String,
      required: true,
      index: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
    lastActivity: {
      type: Date,
      default: Date.now,
      index: true,
    },
    userAgent: {
      type: String,
    },
    ipAddress: {
      type: String,
    },
    endTime: {
      type: Date,
    },
    folderId: {
      type: String,
      default: null,
      index: true,
    },
    deletedAt: {
      type: Date,
      default: undefined,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
    // chatHistory: [ // Add if embedding messages
    //   {
    //     id: String,
    //     role: String,
    //     content: String,
    //     timestamp: Date,
    //     status: String,
    //     metadata: Schema.Types.Mixed,
    //   }
    // ]
  },
  {
    timestamps: true, // Use Mongoose built-in timestamps (createdAt, updatedAt)
    _id: false, // Disable default Mongoose _id generation since we provide it
  }
);

// Index for efficient user session lookup
SessionSchema.index({ userId: 1, lastActivity: -1 });
SessionSchema.index({ userId: 1, folderId: 1, lastActivity: -1 });

// TTL index: auto-purge soft-deleted sessions after 30 days
SessionSchema.index({ deletedAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60, partialFilterExpression: { deletedAt: { $exists: true } } });

// Pre-save hook to ensure lastActivity is updated (Mongoose timestamps handle createdAt/updatedAt)
SessionSchema.pre<ISession>("save", function (next) {
  if (this.isModified()) {
    this.lastActivity = new Date();
  }
  next();
});

export const SessionModel = mongoose.model<ISession>("Session", SessionSchema);

export default SessionModel;
