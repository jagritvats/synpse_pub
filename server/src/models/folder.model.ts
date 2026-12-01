import mongoose, { Document, Schema } from "mongoose";

export interface IFolder extends Document {
  _id: string;
  userId: string;
  name: string;
  description: string;
  tags: string[];
  suggestedTags: string[];
  isIsolated: boolean;
  color?: string;
  icon?: string;
  sortOrder: number;
}

const FolderSchema = new Schema<IFolder>(
  {
    _id: {
      type: String,
      required: true,
    },
    userId: {
      type: String,
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      maxlength: 100,
    },
    description: {
      type: String,
      default: "",
      maxlength: 500,
    },
    tags: {
      type: [String],
      default: [],
    },
    suggestedTags: {
      type: [String],
      default: [],
    },
    isIsolated: {
      type: Boolean,
      default: false,
    },
    color: {
      type: String,
    },
    icon: {
      type: String,
    },
    sortOrder: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
    _id: false,
  }
);

FolderSchema.index({ userId: 1, sortOrder: 1 });
FolderSchema.index({ userId: 1, name: 1 }, { unique: true });

export const FolderModel = mongoose.model<IFolder>("Folder", FolderSchema);

export default FolderModel;
