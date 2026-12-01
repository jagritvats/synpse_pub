import { apiClient } from "./api-client";
import { cacheSet, cacheGet } from "./offline-cache";
import { JournalPov, JournalTone, JournalLength } from "@/types/shared";

// Local type definitions — avoid importing from server/ which drags in mongoose
export enum ArtifactType {
  JOURNAL_ENTRY = "journal_entry",
  REFLECTION = "reflection",
  NOTE = "note",
  CODE_SNIPPET = "code_snippet",
  DOCUMENT = "document",
  VOICE_NOTE = "voice_note",
}

export enum ArtifactSource {
  USER_MANUAL = "user_manual",
  USER_REQUESTED = "user_requested",
  COMPANION_AUTO = "companion_auto",
}

export interface ArtifactCoverImage {
  id: string;
  type: "image";
  url: string;
  mimeType: string;
  width?: number;
  height?: number;
  thumbnailUrl?: string;
  source: "user_upload" | "ai_generated";
}

export interface ArtifactAudio {
  id: string;
  type: "audio";
  url: string;
  mimeType: string;
  durationSec?: number;
  transcriptionSource?: "browser" | "native" | "gemini" | "none";
  transcriptionStatus?: "done" | "failed";
}

export interface IArtifact {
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
  replies?: { author: "user" | "companion"; content: string; createdAt: string }[];
  coverImage?: ArtifactCoverImage;
  audio?: ArtifactAudio;
  createdAt: Date;
  updatedAt: Date;
}

interface FetchArtifactsParams {
  type?: ArtifactType;
  tags?: string;
  search?: string;
  mood?: string;
  isPinned?: boolean;
  limit?: number;
  offset?: number;
}

export const fetchArtifacts = async (
  params: FetchArtifactsParams = {}
): Promise<{ artifacts: IArtifact[]; total: number }> => {
  const query = new URLSearchParams();
  if (params.type) query.set("type", params.type);
  if (params.tags) query.set("tags", params.tags);
  if (params.search) query.set("search", params.search);
  if (params.mood) query.set("mood", params.mood);
  if (params.isPinned !== undefined)
    query.set("isPinned", String(params.isPinned));
  if (params.limit) query.set("limit", String(params.limit));
  if (params.offset) query.set("offset", String(params.offset));

  const qs = query.toString();
  const endpoint = `/artifacts${qs ? `?${qs}` : ""}`;

  try {
    const data = await apiClient<{ artifacts: IArtifact[]; total: number }>(
      endpoint,
      { targetBackend: "express" }
    );
    await cacheSet("artifacts", "list", data);
    return data;
  } catch (e) {
    const cached = await cacheGet<{ artifacts: IArtifact[]; total: number }>(
      "artifacts",
      "list"
    );
    if (cached) return cached;
    throw e;
  }
};

export const fetchArtifact = async (id: string): Promise<IArtifact> => {
  return apiClient<IArtifact>(`/artifacts/${id}`, {
    targetBackend: "express",
  });
};

export const createArtifact = async (data: {
  type?: ArtifactType;
  title: string;
  content: string;
  tags?: string[];
  sessionId?: string;
  coverImage?: ArtifactCoverImage;
}): Promise<IArtifact> => {
  return apiClient<IArtifact>("/artifacts", {
    method: "POST",
    body: data,
    targetBackend: "express",
  });
};

export const uploadArtifactImage = async (
  file: File
): Promise<ArtifactCoverImage> => {
  const formData = new FormData();
  formData.append("image", file);
  return apiClient<ArtifactCoverImage>("/artifacts/upload", {
    method: "POST",
    body: formData,
    targetBackend: "express",
  });
};

// Record a voice note: uploads the audio blob (+ optional browser transcript)
// and returns the created VOICE_NOTE artifact (transcript filled server-side
// when no browser transcript is supplied).
export const createVoiceNote = async (
  blob: Blob,
  opts: { durationSec?: number; transcript?: string; filename?: string } = {}
): Promise<IArtifact> => {
  const formData = new FormData();
  formData.append("audio", blob, opts.filename || "voice-note.webm");
  if (opts.durationSec != null)
    formData.append("durationSec", String(Math.round(opts.durationSec)));
  if (opts.transcript) formData.append("transcript", opts.transcript);
  return apiClient<IArtifact>("/artifacts/voice-note", {
    method: "POST",
    body: formData,
    targetBackend: "express",
  });
};

// Compose one written journal entry from recent voice notes + relevant memories.
export const composeJournalFromVoiceNotes = async (
  opts: { voiceNoteIds?: string[]; sinceHours?: number } = {}
): Promise<IArtifact> => {
  return apiClient<IArtifact>("/artifacts/journal-from-voice", {
    method: "POST",
    body: opts,
    targetBackend: "express",
  });
};

// Count voice notes with usable transcripts in the recent window — used to
// hide the Compose button when there's nothing for it to compose from.
export const fetchTranscribedVoiceCount = async (
  sinceHours = 24
): Promise<number> => {
  const data = await apiClient<{ count: number }>(
    `/artifacts/voice-transcribed-count?sinceHours=${sinceHours}`,
    { targetBackend: "express" }
  );
  return data.count;
};

export const fetchJournalImageUploadEnabled = async (): Promise<boolean> => {
  try {
    const cfg = await apiClient<{ features?: { journalImageUpload?: boolean } }>(
      "/app-config",
      { targetBackend: "express" }
    );
    return cfg.features?.journalImageUpload === true;
  } catch {
    return false;
  }
};

export const updateArtifact = async (
  id: string,
  data: {
    title?: string;
    content?: string;
    tags?: string[];
    type?: ArtifactType;
    coverImage?: ArtifactCoverImage;
  }
): Promise<IArtifact> => {
  return apiClient<IArtifact>(`/artifacts/${id}`, {
    method: "PUT",
    body: data,
    targetBackend: "express",
  });
};

export const deleteArtifact = async (id: string): Promise<void> => {
  await apiClient(`/artifacts/${id}`, {
    method: "DELETE",
    targetBackend: "express",
  });
};

export const toggleArtifactPin = async (id: string): Promise<IArtifact> => {
  return apiClient<IArtifact>(`/artifacts/${id}/pin`, {
    method: "POST",
    targetBackend: "express",
  });
};

export const addArtifactReply = async (
  id: string,
  content: string
): Promise<IArtifact> => {
  return apiClient<IArtifact>(`/artifacts/${id}/reply`, {
    method: "POST",
    body: { content },
    targetBackend: "express",
  });
};

export const rewriteArtifact = async (
  id: string,
  opts: { pov?: JournalPov; tone?: JournalTone; length?: JournalLength }
): Promise<IArtifact> => {
  return apiClient<IArtifact>(`/artifacts/${id}/rewrite`, {
    method: "POST",
    body: opts,
    targetBackend: "express",
  });
};

export const fetchArtifactTags = async (): Promise<string[]> => {
  const data = await apiClient<{ tags: string[] }>("/artifacts/tags", {
    targetBackend: "express",
  });
  return data.tags;
};

export const fetchArtifactMoods = async (): Promise<string[]> => {
  const data = await apiClient<{ moods: string[] }>("/artifacts/moods", {
    targetBackend: "express",
  });
  return data.moods;
};

export const fetchOnThisDay = async (): Promise<IArtifact[]> => {
  const data = await apiClient<{ artifacts: IArtifact[] }>(
    "/artifacts/on-this-day",
    { targetBackend: "express" }
  );
  return data.artifacts;
};

export const searchArtifacts = async (
  q: string,
  limit = 20
): Promise<IArtifact[]> => {
  const data = await apiClient<{ artifacts: IArtifact[] }>(
    `/artifacts/search?q=${encodeURIComponent(q)}&limit=${limit}`,
    { targetBackend: "express" }
  );
  return data.artifacts;
};

export const fetchSessionArtifacts = async (
  sessionId: string
): Promise<IArtifact[]> => {
  const data = await apiClient<{ artifacts: IArtifact[] }>(
    `/artifacts/session/${sessionId}`,
    { targetBackend: "express" }
  );
  return data.artifacts;
};

export const generateArtifact = async (
  sessionId: string,
  title?: string
): Promise<IArtifact> => {
  return apiClient<IArtifact>("/artifacts/generate", {
    method: "POST",
    body: { sessionId, title },
    targetBackend: "express",
  });
};

// Generate a standalone journal entry (no chat session) from recent context.
export const generateStandaloneArtifact = async (): Promise<IArtifact> => {
  return apiClient<IArtifact>("/artifacts/generate", {
    method: "POST",
    body: {},
    targetBackend: "express",
  });
};

// Fetch tailored journaling prompts the user can write on.
export const fetchGuidedPrompts = async (): Promise<string[]> => {
  const data = await apiClient<{ prompts: string[] }>(
    "/artifacts/guided-prompts",
    { targetBackend: "express" }
  );
  return data.prompts;
};
