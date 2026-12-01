import fs from "fs";
import os from "os";
import path from "path";

// The singleton reads IMAGE_STORAGE_PATH in its constructor, so the env must be
// set before the module is required. require() inside beforeAll guarantees that.
const TEST_DIR = path.join(os.tmpdir(), `synapse-audio-test-${Date.now()}`);
let audioStorageService: typeof import("../services/audio-storage.service").audioStorageService;

beforeAll(() => {
  process.env.IMAGE_STORAGE_PATH = TEST_DIR;
  audioStorageService = require("../services/audio-storage.service").audioStorageService;
});

afterAll(() => {
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

describe("audio-storage.service", () => {
  it("writes the buffer under voice-notes/ and returns a /uploads url", async () => {
    const buffer = Buffer.from("fake-audio-bytes");
    const result = await audioStorageService.saveVoiceNote(buffer, "audio/webm", 12);

    expect(result.type).toBe("audio");
    expect(result.mimeType).toBe("audio/webm");
    expect(result.durationSec).toBe(12);
    expect(result.url).toMatch(/^\/uploads\/voice-notes\/.+\.webm$/);

    // File actually exists on disk.
    const onDisk = path.join(TEST_DIR, result.url.replace("/uploads/", ""));
    expect(fs.existsSync(onDisk)).toBe(true);
  });

  it("maps mime types to sensible extensions (codec suffix tolerated)", async () => {
    const cases: Array<[string, RegExp]> = [
      ["audio/webm;codecs=opus", /\.webm$/],
      ["audio/mp4", /\.m4a$/],
      ["audio/mpeg", /\.mp3$/],
      ["audio/wav", /\.wav$/],
      ["audio/ogg", /\.ogg$/],
      ["application/octet-stream", /\.webm$/], // unknown → webm fallback
    ];
    for (const [mime, extRe] of cases) {
      const result = await audioStorageService.saveVoiceNote(Buffer.from("x"), mime);
      expect(result.url).toMatch(extRe);
    }
  });

  it("round-trips a saved file back to base64", async () => {
    const buffer = Buffer.from("hello-voice");
    const saved = await audioStorageService.saveVoiceNote(buffer, "audio/webm");
    const base64 = await audioStorageService.getAudioAsBase64(saved.url);
    expect(Buffer.from(base64, "base64").toString()).toBe("hello-voice");
  });

  it("throws when reading a missing file", async () => {
    await expect(
      audioStorageService.getAudioAsBase64("/uploads/voice-notes/does-not-exist.webm")
    ).rejects.toThrow();
  });
});
