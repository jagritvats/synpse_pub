import fs from "fs";
import path from "path";
import { v4 as uuidv4 } from "uuid";
import { loggerFactory } from "../utils/logger.service";

export interface VoiceNoteAudio {
  id: string;
  type: "audio";
  url: string;
  mimeType: string;
  durationSec?: number;
}

/**
 * Local file storage for voice-note recordings. Mirrors ImageStorageService,
 * writing under the same `IMAGE_STORAGE_PATH` base so the existing JWT-gated
 * `/uploads` route serves the files automatically (subfolder `voice-notes/`).
 */
class AudioStorageService {
  private logger = loggerFactory.getLogger("AudioStorageService");
  private basePath: string;
  private audioPath: string;

  constructor() {
    this.basePath = path.resolve(
      process.env.IMAGE_STORAGE_PATH || "./data/uploads"
    );
    this.audioPath = path.join(this.basePath, "voice-notes");
    this.ensureDirectories();
  }

  private ensureDirectories(): void {
    if (!fs.existsSync(this.audioPath)) {
      fs.mkdirSync(this.audioPath, { recursive: true });
      this.logger.info(`Created directory: ${this.audioPath}`);
    }
  }

  async saveVoiceNote(
    buffer: Buffer,
    mimeType: string,
    durationSec?: number
  ): Promise<VoiceNoteAudio> {
    const id = uuidv4();
    const ext = this.getExtension(mimeType);
    const filename = `${id}${ext}`;
    const filePath = path.join(this.audioPath, filename);

    await fs.promises.writeFile(filePath, buffer);

    const audio: VoiceNoteAudio = {
      id,
      type: "audio",
      url: `/uploads/voice-notes/${filename}`,
      mimeType,
      durationSec,
    };

    this.logger.info(
      `Saved voice note: ${id} (${mimeType}, ${buffer.length} bytes)`
    );
    return audio;
  }

  /** Read a stored voice note back as base64 for transcription. */
  async getAudioAsBase64(audioUrl: string): Promise<string> {
    const filePath = path.join(
      this.basePath,
      audioUrl.replace("/uploads/", "")
    );
    if (!fs.existsSync(filePath)) {
      throw new Error(`Voice note not found: ${filePath}`);
    }
    const buffer = await fs.promises.readFile(filePath);
    return buffer.toString("base64");
  }

  private getExtension(mimeType: string): string {
    // Strip any codec suffix, e.g. "audio/webm;codecs=opus".
    const base = mimeType.split(";")[0].trim();
    switch (base) {
      case "audio/webm":
        return ".webm";
      case "audio/ogg":
        return ".ogg";
      case "audio/mp4":
      case "audio/x-m4a":
      case "audio/m4a":
        return ".m4a";
      case "audio/mpeg":
        return ".mp3";
      case "audio/wav":
      case "audio/x-wav":
        return ".wav";
      default:
        return ".webm";
    }
  }
}

export const audioStorageService = new AudioStorageService();
