import mongoose, { Document, Schema } from "mongoose";

/**
 * Types of artifacts that can be created
 */
export enum ArtifactType {
  JOURNAL_ENTRY = "journal_entry",
  REFLECTION = "reflection",
  NOTE = "note",
  CODE_SNIPPET = "code_snippet",
  DOCUMENT = "document",
  VOICE_NOTE = "voice_note",
  MONTHLY_DIGEST = "monthly_digest",
  YEARLY_DIGEST = "yearly_digest",
}

/**
 * How the artifact was created
 */
export enum ArtifactSource {
  USER_MANUAL = "user_manual",
  USER_REQUESTED = "user_requested",
  COMPANION_AUTO = "companion_auto",
}

/**
 * Interface representing an artifact document in MongoDB
 */
/** A turn in a co-written exchange on an entry (powers the "dialogue" POV). */
export interface IArtifactReply {
  author: "user" | "companion";
  content: string;
  createdAt: Date;
}

/** Optional cover photo on an entry (mirrors the chat IMessageAttachment shape). */
export interface IArtifactCoverImage {
  id: string;
  type: "image";
  url: string;
  mimeType: string;
  width?: number;
  height?: number;
  thumbnailUrl?: string;
  source: "user_upload" | "ai_generated";
}

/** Recorded audio backing a VOICE_NOTE entry. The file lives under /uploads. */
export interface IArtifactAudio {
  id: string;
  type: "audio";
  url: string;
  mimeType: string;
  durationSec?: number;
  /** Where the transcript came from: browser Web Speech, native on-device STT, server Gemini, or none. */
  transcriptionSource?: "browser" | "native" | "gemini" | "none";
  transcriptionStatus?: "done" | "failed";
}

export interface IArtifact extends Document {
  _id: string;
  userId: string;
  type: ArtifactType;
  source: ArtifactSource;
  title: string;
  content: string;
  tags: string[];
  sessionId?: string;
  thinkingRecordId?: string;
  isPinned: boolean;
  isDeleted: boolean;
  mood?: string;
  summary?: string;
  metadata?: Record<string, any>;
  replies?: IArtifactReply[];
  coverImage?: IArtifactCoverImage;
  audio?: IArtifactAudio;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Mongoose schema for artifacts
 */
const ArtifactSchema = new Schema<IArtifact>(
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
    type: {
      type: String,
      required: true,
      enum: Object.values(ArtifactType),
      default: ArtifactType.JOURNAL_ENTRY,
    },
    source: {
      type: String,
      required: true,
      enum: Object.values(ArtifactSource),
      default: ArtifactSource.USER_MANUAL,
    },
    title: {
      type: String,
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    tags: {
      type: [String],
      default: [],
    },
    sessionId: {
      type: String,
      index: true,
    },
    thinkingRecordId: {
      type: String,
    },
    isPinned: {
      type: Boolean,
      default: false,
    },
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    mood: {
      type: String,
    },
    summary: {
      type: String,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
    replies: {
      type: [
        new Schema(
          {
            author: { type: String, enum: ["user", "companion"], required: true },
            content: { type: String, required: true },
            createdAt: { type: Date, default: Date.now },
          },
          { _id: false }
        ),
      ],
      default: undefined,
    },
    coverImage: {
      type: new Schema(
        {
          id: { type: String, required: true },
          type: { type: String, default: "image" },
          url: { type: String, required: true },
          mimeType: { type: String },
          width: { type: Number },
          height: { type: Number },
          thumbnailUrl: { type: String },
          source: { type: String, enum: ["user_upload", "ai_generated"], default: "user_upload" },
        },
        { _id: false }
      ),
      default: undefined,
    },
    audio: {
      type: new Schema(
        {
          id: { type: String, required: true },
          type: { type: String, default: "audio" },
          url: { type: String, required: true },
          mimeType: { type: String },
          durationSec: { type: Number },
          transcriptionSource: {
            type: String,
            enum: ["browser", "native", "gemini", "none"],
          },
          transcriptionStatus: { type: String, enum: ["done", "failed"] },
        },
        { _id: false }
      ),
      default: undefined,
    },
  },
  {
    timestamps: true,
    _id: false,
  }
);

// Composite indexes for efficient querying
ArtifactSchema.index({ userId: 1, createdAt: -1 });
ArtifactSchema.index({ userId: 1, type: 1, createdAt: -1 });
ArtifactSchema.index({ userId: 1, isPinned: 1, createdAt: -1 });
ArtifactSchema.index({ userId: 1, isDeleted: 1 });

export const Artifact = mongoose.model<IArtifact>("Artifact", ArtifactSchema);

export default Artifact;
