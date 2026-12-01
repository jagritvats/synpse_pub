import fs from "fs";
import path from "path";
import sharp from "sharp";
import { v4 as uuidv4 } from "uuid";
import { loggerFactory } from "../utils/logger.service";

export interface ImageAttachment {
  id: string;
  type: "image";
  url: string;
  mimeType: string;
  width?: number;
  height?: number;
  thumbnailUrl?: string;
  source: "user_upload" | "ai_generated";
  generationPrompt?: string;
}

class ImageStorageService {
  private logger = loggerFactory.getLogger("ImageStorageService");
  private basePath: string;
  private imagesPath: string;
  private thumbnailsPath: string;

  constructor() {
    this.basePath = path.resolve(
      process.env.IMAGE_STORAGE_PATH || "./data/uploads"
    );
    this.imagesPath = path.join(this.basePath, "images");
    this.thumbnailsPath = path.join(this.basePath, "thumbnails");
    this.ensureDirectories();
  }

  private ensureDirectories(): void {
    for (const dir of [this.basePath, this.imagesPath, this.thumbnailsPath]) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
        this.logger.info(`Created directory: ${dir}`);
      }
    }
  }

  async saveUploadedImage(
    buffer: Buffer,
    mimeType: string,
    originalFilename?: string
  ): Promise<ImageAttachment> {
    return this.saveImage(buffer, mimeType, "user_upload");
  }

  async saveGeneratedImage(
    buffer: Buffer,
    prompt: string,
    mimeType: string = "image/png"
  ): Promise<ImageAttachment> {
    return this.saveImage(buffer, mimeType, "ai_generated", prompt);
  }

  private async saveImage(
    buffer: Buffer,
    mimeType: string,
    source: "user_upload" | "ai_generated",
    generationPrompt?: string
  ): Promise<ImageAttachment> {
    const id = uuidv4();
    const ext = this.getExtension(mimeType);
    const filename = `${id}${ext}`;
    const imagePath = path.join(this.imagesPath, filename);
    const thumbnailFilename = `${id}_thumb${ext}`;
    const thumbnailPath = path.join(this.thumbnailsPath, thumbnailFilename);

    try {
      // Process and save main image (optimize, max 1920px)
      const image = sharp(buffer);
      const metadata = await image.metadata();

      await image
        .resize(1920, 1920, { fit: "inside", withoutEnlargement: true })
        .toFile(imagePath);

      // Generate thumbnail (200x200)
      await sharp(buffer)
        .resize(200, 200, { fit: "cover" })
        .toFile(thumbnailPath);

      const attachment: ImageAttachment = {
        id,
        type: "image",
        url: `/uploads/images/${filename}`,
        mimeType,
        width: metadata.width,
        height: metadata.height,
        thumbnailUrl: `/uploads/thumbnails/${thumbnailFilename}`,
        source,
        generationPrompt,
      };

      this.logger.info(
        `Saved ${source} image: ${id} (${metadata.width}x${metadata.height})`
      );
      return attachment;
    } catch (error) {
      this.logger.error(`Failed to save image: ${error}`);
      throw error;
    }
  }

  getImagePath(imageId: string, ext: string = ".jpg"): string {
    return path.join(this.imagesPath, `${imageId}${ext}`);
  }

  async getImageAsBase64(imageUrl: string): Promise<string> {
    const filePath = path.join(this.basePath, imageUrl.replace("/uploads/", ""));
    if (!fs.existsSync(filePath)) {
      throw new Error(`Image not found: ${filePath}`);
    }
    const buffer = fs.readFileSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const mimeType =
      ext === ".png"
        ? "image/png"
        : ext === ".webp"
          ? "image/webp"
          : "image/jpeg";
    return `data:${mimeType};base64,${buffer.toString("base64")}`;
  }

  private getExtension(mimeType: string): string {
    switch (mimeType) {
      case "image/png":
        return ".png";
      case "image/webp":
        return ".webp";
      case "image/gif":
        return ".gif";
      default:
        return ".jpg";
    }
  }
}

export const imageStorageService = new ImageStorageService();
