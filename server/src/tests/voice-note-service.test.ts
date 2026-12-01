// Unit tests for ArtifactService.createVoiceNote — the new voice-note logic
// (transcript source selection, failure handling, audio metadata). Mongo, the
// vector index, audio storage and AI are all mocked so no DB/network is touched.

const transcribeAudio = jest.fn();
const generateAuxiliaryResponse = jest.fn().mockResolvedValue({ text: "calm" });
const saveVoiceNote = jest.fn(async (_b: Buffer, mime: string, dur?: number) => ({
  id: "audio-1",
  type: "audio",
  url: "/uploads/voice-notes/audio-1.webm",
  mimeType: mime,
  durationSec: dur,
}));

jest.mock("../services/audio-storage.service", () => ({
  audioStorageService: { saveVoiceNote },
}));

jest.mock("../services/mongo-vector-db.service", () => ({
  mongoVectorDbService: { addDocument: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock("../services/ai.service", () => ({
  aiService: { transcribeAudio, generateAuxiliaryResponse },
}));

// Mock the Artifact model so `new Artifact(...).save()` just echoes the doc back.
jest.mock("../models/artifact.model", () => {
  const actual = jest.requireActual("../models/artifact.model");
  class MockArtifact {
    [k: string]: any;
    constructor(data: any) {
      Object.assign(this, data);
      this._id = "voice-note-1";
    }
    save() {
      return Promise.resolve(this);
    }
  }
  return { __esModule: true, ...actual, default: MockArtifact, Artifact: MockArtifact };
});

import { artifactService } from "../services/artifact.service";
import { ArtifactType, ArtifactSource } from "../models/artifact.model";

const buffer = Buffer.from("fake-audio");

beforeEach(() => {
  transcribeAudio.mockReset();
  generateAuxiliaryResponse.mockResolvedValue({ text: "calm" });
});

describe("ArtifactService.createVoiceNote", () => {
  it("uses the browser transcript when provided and skips Gemini", async () => {
    const artifact: any = await artifactService.createVoiceNote("user-1", {
      buffer,
      mimeType: "audio/webm",
      durationSec: 8,
      providedTranscript: "Met an old friend today.",
    });

    expect(transcribeAudio).not.toHaveBeenCalled();
    expect(artifact.type).toBe(ArtifactType.VOICE_NOTE);
    expect(artifact.source).toBe(ArtifactSource.USER_MANUAL);
    expect(artifact.content).toBe("Met an old friend today.");
    expect(artifact.audio.url).toBe("/uploads/voice-notes/audio-1.webm");
    expect(artifact.audio.durationSec).toBe(8);
    expect(artifact.audio.transcriptionSource).toBe("browser");
    expect(artifact.audio.transcriptionStatus).toBe("done");
  });

  it("labels the source 'native' for an on-device mobile transcript", async () => {
    const artifact: any = await artifactService.createVoiceNote("user-1", {
      buffer,
      mimeType: "audio/wav",
      providedTranscript: "Walking home, thinking about the year.",
      transcriptSource: "native",
    });

    expect(transcribeAudio).not.toHaveBeenCalled();
    expect(artifact.content).toBe("Walking home, thinking about the year.");
    expect(artifact.audio.transcriptionSource).toBe("native");
    expect(artifact.audio.transcriptionStatus).toBe("done");
  });

  it("falls back to server-side Gemini when no transcript is supplied", async () => {
    transcribeAudio.mockResolvedValue({ text: "A quiet walk by the river." });

    const artifact: any = await artifactService.createVoiceNote("user-1", {
      buffer,
      mimeType: "audio/webm",
    });

    expect(transcribeAudio).toHaveBeenCalledTimes(1);
    expect(artifact.content).toBe("A quiet walk by the river.");
    expect(artifact.audio.transcriptionSource).toBe("gemini");
    expect(artifact.audio.transcriptionStatus).toBe("done");
  });

  it("keeps the audio but marks failed when transcription throws", async () => {
    transcribeAudio.mockRejectedValue(new Error("no GOOGLE_API_KEY"));

    const artifact: any = await artifactService.createVoiceNote("user-1", {
      buffer,
      mimeType: "audio/webm",
    });

    expect(artifact.content).toContain("transcription unavailable");
    expect(artifact.audio.url).toBe("/uploads/voice-notes/audio-1.webm");
    expect(artifact.audio.transcriptionSource).toBe("none");
    expect(artifact.audio.transcriptionStatus).toBe("failed");
    expect(artifact.mood).toBeUndefined(); // no transcript → no mood inference
  });
});
