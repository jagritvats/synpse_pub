import mongoose, { Schema, Document } from "mongoose";

export interface IAppAnnouncementInteraction extends Document {
  userId: string;
  announcementId: string;
  viewedAt?: Date;
  dismissedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const AppAnnouncementInteractionSchema = new Schema(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    announcementId: {
      type: String,
      required: true,
      index: true,
    },
    viewedAt: {
      type: Date,
    },
    dismissedAt: {
      type: Date,
    },
  },
  { timestamps: true }
);

AppAnnouncementInteractionSchema.index(
  { userId: 1, announcementId: 1 },
  { unique: true }
);

export const AppAnnouncementInteraction =
  mongoose.model<IAppAnnouncementInteraction>(
    "AppAnnouncementInteraction",
    AppAnnouncementInteractionSchema
  );

export default AppAnnouncementInteraction;
