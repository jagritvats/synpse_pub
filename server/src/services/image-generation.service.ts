import { loggerFactory } from "../utils/logger.service";
import { imageStorageService, ImageAttachment } from "./image-storage.service";
import { modelService } from "./model.service";

interface ImageGenOptions {
  style?: string;
  width?: number;
  height?: number;
  steps?: number;
  cfgScale?: number;
  cfg_scale?: number;
  negativePrompt?: string;
  negative_prompt?: string;
  samplerName?: string;
  sampler_name?: string;
  scheduler?: string;
  seed?: number;
}

type ImageProvider = "forge" | "grok" | "auto";

class ImageGenerationService {
  private logger = loggerFactory.getLogger("ImageGenerationService");
  private provider: ImageProvider;
  private forgeUrl: string;

  constructor() {
    const provider = (process.env.IMAGE_GEN_PROVIDER || "forge").toLowerCase();
    this.provider =
      provider === "fooocus" ? "forge" : (provider as ImageProvider);
    this.forgeUrl =
      process.env.IMAGE_GEN_API_URL ||
      process.env.FORGE_API_URL ||
      process.env.FOOOCUS_API_URL ||
      "http://127.0.0.1:7860";

    this.logger.info(
      `Initialized. Provider: ${this.provider}, Forge URL: ${this.forgeUrl}`
    );
  }

  async generateImage(
    prompt: string,
    options: ImageGenOptions = {}
  ): Promise<ImageAttachment> {
    this.logger.info(
      `Generating image: "${prompt.slice(0, 80)}..." [${this.provider}]`
    );

    if (this.provider === "forge" || this.provider === "auto") {
      try {
        return await this.generateWithForge(prompt, options);
      } catch (err) {
        this.logger.warn(`Forge generation failed: ${err}`);
        if (this.provider === "auto" && modelService.isXAIEnabled()) {
          this.logger.info("Falling back to Grok Imagine...");
          return await this.generateWithGrok(prompt, options);
        }
        throw err;
      }
    }

    if (this.provider === "grok") {
      return await this.generateWithGrok(prompt, options);
    }

    throw new Error(`Unknown image generation provider: ${this.provider}`);
  }

  /**
   * Forge Neo / AUTOMATIC1111 WebUI API.
   * Requires --api flag on launch.
   * POST /sdapi/v1/txt2img → { images: [base64], parameters, info }
   */
  private async generateWithForge(
    prompt: string,
    options: ImageGenOptions
  ): Promise<ImageAttachment> {
    const promptWithStyle = options.style
      ? `${prompt}, ${options.style}`
      : prompt;
    const negativePrompt =
      options.negativePrompt ||
      options.negative_prompt ||
      process.env.IMAGE_GEN_NEGATIVE_PROMPT ||
      "worst quality, low quality, blurry, noisy, deformed hands, extra fingers, missing fingers, bad anatomy, bad proportions, duplicate, cloned face, disfigured, ugly, mutilated, poorly drawn face, poorly drawn hands, mutation, fused fingers, too many fingers, long neck, cropped, watermark, text, logo, signature, jpeg artifacts, out of frame, lowres, cartoon, anime, illustration, 3d render, sketch, painting, cgi, unrealistic, artificial";
    const overrideSettings: Record<string, string | number> = {};

    if (process.env.IMAGE_GEN_MODEL_CHECKPOINT) {
      overrideSettings.sd_model_checkpoint =
        process.env.IMAGE_GEN_MODEL_CHECKPOINT;
    }

    if (process.env.IMAGE_GEN_CLIP_SKIP) {
      overrideSettings.CLIP_stop_at_last_layers = parseInt(
        process.env.IMAGE_GEN_CLIP_SKIP,
        10
      );
    }

    const payload = {
      prompt: promptWithStyle,
      negative_prompt: negativePrompt,
      steps: options.steps || parseInt(process.env.IMAGE_GEN_STEPS || "28", 10),
      cfg_scale:
        options.cfgScale ||
        options.cfg_scale ||
        parseFloat(process.env.IMAGE_GEN_CFG_SCALE || "6"),
      width: options.width || parseInt(process.env.IMAGE_GEN_WIDTH || "1024", 10),
      height:
        options.height || parseInt(process.env.IMAGE_GEN_HEIGHT || "1024", 10),
      sampler_name:
        options.samplerName ||
        options.sampler_name ||
        process.env.IMAGE_GEN_SAMPLER ||
        "DPM++ 2M SDE",
      scheduler: options.scheduler || process.env.IMAGE_GEN_SCHEDULER || "Karras",
      seed: options.seed ?? -1,
      batch_size: 1,
      n_iter: 1,
      ...(Object.keys(overrideSettings).length > 0
        ? {
            override_settings: overrideSettings,
            override_settings_restore_afterwards: true,
          }
        : {}),
    };

    this.logger.info(
      `Forge txt2img: "${promptWithStyle.slice(0, 60)}..." ${payload.width}x${payload.height} steps=${payload.steps}`
    );

    const res = await fetch(`${this.forgeUrl}/sdapi/v1/txt2img`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Forge API error (${res.status}): ${errText.slice(0, 300)}`);
    }

    const result = await res.json();

    if (!result.images || !result.images[0]) {
      throw new Error("Forge returned no images");
    }

    const imageBase64 = String(result.images[0]).replace(
      /^data:image\/\w+;base64,/,
      ""
    );
    const buffer = Buffer.from(imageBase64, "base64");
    const infoPreview =
      typeof result.info === "string"
        ? result.info.slice(0, 200)
        : JSON.stringify(result.info).slice(0, 200);
    this.logger.info(
      `Forge generation complete (${(buffer.length / 1024).toFixed(1)} KB) ${infoPreview}`
    );

    return imageStorageService.saveGeneratedImage(
      buffer,
      promptWithStyle,
      "image/png"
    );
  }

  private async generateWithGrok(
    prompt: string,
    options: ImageGenOptions
  ): Promise<ImageAttachment> {
    const xaiClient = modelService.getXAIClient();
    if (!xaiClient) {
      throw new Error("xAI client not available for image generation");
    }

    const response = await xaiClient.images.generate({
      model: "grok-imagine-image",
      prompt,
      n: 1,
    });

    const imageUrl = response.data?.[0]?.url;
    const b64 = response.data?.[0]?.b64_json;

    let buffer: Buffer;
    if (b64) {
      buffer = Buffer.from(b64, "base64");
    } else if (imageUrl) {
      const imgResponse = await fetch(imageUrl);
      buffer = Buffer.from(await imgResponse.arrayBuffer());
    } else {
      throw new Error("No image data in Grok response");
    }

    return imageStorageService.saveGeneratedImage(buffer, prompt, "image/png");
  }

  isAvailable(): boolean {
    if (this.provider === "forge" || this.provider === "auto") {
      return !!this.forgeUrl;
    }
    if (this.provider === "grok") {
      return modelService.isXAIEnabled();
    }
    return false;
  }
}

export const imageGenerationService = new ImageGenerationService();
