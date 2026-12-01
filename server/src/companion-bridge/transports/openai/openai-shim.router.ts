import { Router, Request, Response, NextFunction } from "express";
import multer from "multer";
import { loggerFactory } from "../../../utils/logger.service";
import { companionBridge } from "../../companion-bridge";
import { bridgeIdentityService } from "../../bridge-identity.service";
import { companionBridgeConfig } from "../../companion-bridge.config";
import { toActToken } from "../../emotion-map";
import { CompanionEmotion } from "../../../models/companion-state.model";
import { ImageAttachment } from "../../../models/chat.model";
import { imageStorageService } from "../../../services/image-storage.service";
import {
  OpenAIChatCompletionRequest,
  OpenAIChatCompletionChunk,
  OpenAIChatCompletion,
  lastUserText,
  lastUserImageUrls,
  estimateTokens,
} from "./openai-shim.types";

const logger = loggerFactory.getLogger("CompanionBridgeOpenAI");

/** Virtual model id surfaced to OpenAI clients (Synapse picks the real model). */
const VIRTUAL_MODEL = "synapse-companion";

function isLoopback(req: Request): boolean {
  const ip = req.ip || req.socket.remoteAddress || "";
  return (
    ip === "127.0.0.1" ||
    ip === "::1" ||
    ip === "::ffff:127.0.0.1" ||
    ip.startsWith("127.")
  );
}

/**
 * Local-first guard. Honors COMPANION_BRIDGE_LOOPBACK_ONLY (reject non-loopback)
 * and the optional static COMPANION_BRIDGE_TOKEN (presented as `Authorization:
 * Bearer <token>` — which doubles as the OpenAI API key — or `x-api-key`).
 */
function bridgeGuard(req: Request, res: Response, next: NextFunction): void {
  if (companionBridgeConfig.loopbackOnly && !isLoopback(req)) {
    logger.warn(`Rejected non-loopback bridge request from ${req.ip}`);
    res.status(403).json({ error: { message: "Companion bridge is loopback-only", type: "forbidden" } });
    return;
  }
  if (companionBridgeConfig.token) {
    const header = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    const apiKey = (req.headers["x-api-key"] as string) || header;
    if (apiKey !== companionBridgeConfig.token) {
      res.status(401).json({ error: { message: "Invalid bridge token", type: "unauthorized" } });
      return;
    }
  }
  next();
}

/** Resolve the Synapse identity from headers / OpenAI `user` field. */
async function resolveIdentity(req: Request, openAIUser?: string) {
  const explicitUserId = req.headers["x-synapse-user-id"] as string | undefined;
  const identity =
    (req.headers["x-synapse-identity"] as string | undefined) || openAIUser;
  return bridgeIdentityService.resolve({ explicitUserId, identity });
}

const MAX_VISION_IMAGES = 4;

/**
 * Turn incoming OpenAI `image_url` parts into Synapse attachments so the
 * companion can SEE what the user shared. Supports `data:` URLs and http(s)
 * URLs; each is decoded/fetched and saved via ImageStorageService (which
 * Synapse's vision path then base64-encodes for the model).
 */
async function resolveIncomingImages(urls: string[]): Promise<ImageAttachment[]> {
  const out: ImageAttachment[] = [];
  for (const url of urls.slice(0, MAX_VISION_IMAGES)) {
    try {
      const { buffer, mimeType } = await fetchImageBuffer(url);
      if (!buffer) continue;
      const saved = await imageStorageService.saveUploadedImage(buffer, mimeType, "vision");
      out.push(saved);
    } catch (err) {
      logger.warn(`Vision: failed to ingest an image: ${(err as Error)?.message}`);
    }
  }
  return out;
}

async function fetchImageBuffer(
  url: string
): Promise<{ buffer: Buffer | null; mimeType: string }> {
  if (url.startsWith("data:")) {
    // data:image/png;base64,XXXX
    const match = /^data:([^;]+);base64,(.*)$/s.exec(url);
    if (!match) return { buffer: null, mimeType: "image/png" };
    return { buffer: Buffer.from(match[2], "base64"), mimeType: match[1] };
  }
  if (url.startsWith("http://") || url.startsWith("https://")) {
    const res = await fetch(url);
    if (!res.ok) return { buffer: null, mimeType: "image/png" };
    const arr = Buffer.from(await res.arrayBuffer());
    return { buffer: arr, mimeType: res.headers.get("content-type") || "image/png" };
  }
  return { buffer: null, mimeType: "image/png" };
}

/**
 * Append companion-generated images as markdown so the overlay renders them.
 * Each relative `/uploads/...` URL is turned into an absolute, token-auth'd URL.
 */
async function appendImagesMarkdown(
  userId: string,
  text: string,
  attachments?: ImageAttachment[]
): Promise<string> {
  if (!companionBridgeConfig.imagePassthrough || !attachments?.length) return text;
  const generated = attachments.filter((a) => a.source === "ai_generated");
  if (!generated.length) return text;
  const lines: string[] = [];
  for (const att of generated) {
    const abs = await companionBridge.getImageUrl(userId, att.url);
    if (abs) lines.push(`![${att.generationPrompt || "image"}](${abs})`);
  }
  return lines.length ? `${text}\n\n${lines.join("\n")}` : text;
}

export function createOpenAIShimRouter(): Router {
  const router = Router();
  router.use(bridgeGuard);

  const whisperUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024 },
  });

  // --- GET /v1/models — lets AIRI's provider picker see a model. ---
  router.get("/v1/models", (_req: Request, res: Response) => {
    res.json({
      object: "list",
      data: [
        {
          id: VIRTUAL_MODEL,
          object: "model",
          created: Math.floor(Date.now() / 1000),
          owned_by: "synapse",
        },
      ],
    });
  });

  // --- POST /v1/chat/completions — one EnhancedChatService turn. ---
  router.post("/v1/chat/completions", async (req: Request, res: Response) => {
    const body = req.body as OpenAIChatCompletionRequest;
    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      res.status(400).json({ error: { message: "messages[] is required", type: "invalid_request_error" } });
      return;
    }

    const text = lastUserText(body.messages);
    logger.info(`Chat completions ${body.stream ? "stream" : "sync"} model=${body.model || VIRTUAL_MODEL} text="${text.slice(0, 80)}"`);
    if (!text.trim()) {
      res.status(400).json({ error: { message: "No user message content found", type: "invalid_request_error" } });
      return;
    }

    let identity;
    try {
      identity = await resolveIdentity(req, body.user);
    } catch (err: any) {
      logger.error("Identity resolution failed:", err);
      res.status(400).json({ error: { message: err?.message || "Identity resolution failed", type: "invalid_request_error" } });
      return;
    }

    const id = `chatcmpl-${Math.random().toString(36).slice(2)}`;
    const created = Math.floor(Date.now() / 1000);
    const model = body.model || VIRTUAL_MODEL;
    const promptTokens = estimateTokens(text);

    // Vision: ingest any images the user shared so the companion can see them.
    let visionAttachments: ImageAttachment[] = [];
    if (companionBridgeConfig.visionEnabled) {
      const urls = lastUserImageUrls(body.messages);
      if (urls.length) visionAttachments = await resolveIncomingImages(urls);
    }

    if (body.stream) {
      // SSE stream of OpenAI chat.completion.chunk deltas.
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });

      const sendChunk = (chunk: OpenAIChatCompletionChunk) => {
        res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      };

      // First chunk announces the assistant role (OpenAI convention).
      sendChunk({
        id,
        object: "chat.completion.chunk",
        created,
        model,
        choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
      });

      // Emit an emotion control token (kept OUT of the usage `full` accumulator).
      const sendActDelta = (marker: string) =>
        sendChunk({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [{ index: 0, delta: { content: marker }, finish_reason: null }],
        });

      // Lead with the companion's CURRENT mood so the avatar emotes as it starts
      // speaking (AIRI strips the <|ACT|> token from the spoken text).
      let startEmotion: CompanionEmotion | undefined;
      if (companionBridgeConfig.emitEmotionMarkers) {
        const cur = await companionBridge.getCurrentEmotion(identity.userId);
        if (cur) {
          startEmotion = cur.emotion;
          sendActDelta(toActToken(cur.emotion, cur.intensity));
        }
      }

      let full = "";
      try {
        const result = await companionBridge.runTurn(identity, text, {
          modelOverride: body.model,
          attachments: visionAttachments,
          onDelta: (token) => {
            full += token;
            sendChunk({
              id,
              object: "chat.completion.chunk",
              created,
              model,
              choices: [{ index: 0, delta: { content: token }, finish_reason: null }],
            });
          },
        });

        // Settle into the post-turn mood if the reply shifted it.
        if (
          companionBridgeConfig.emitEmotionMarkers &&
          result.emotion &&
          result.emotion !== startEmotion
        ) {
          sendActDelta(toActToken(result.emotion, result.emotionIntensity ?? 5));
        }

        // If the provider didn't stream tokens (non-streaming model path), emit
        // the whole content as one delta so the client still receives it.
        if (!full && result.text) {
          sendChunk({
            id,
            object: "chat.completion.chunk",
            created,
            model,
            choices: [{ index: 0, delta: { content: result.text }, finish_reason: null }],
          });
          full = result.text;
        }

        // Companion sent image(s) (selfie / generated art) → stream them as
        // markdown so the overlay renders them.
        const imagesMd = await appendImagesMarkdown(identity.userId, "", result.attachments);
        if (imagesMd) sendActDelta(imagesMd);

        const completionTokens = estimateTokens(full);
        sendChunk({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: promptTokens + completionTokens,
          },
        });
        res.write("data: [DONE]\n\n");
        res.end();
      } catch (err: any) {
        logger.error("Streaming turn failed:", err);
        // Best-effort error delta, then close the stream.
        sendChunk({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [{ index: 0, delta: { content: `\n[companion error: ${err?.message || "unknown"}]` }, finish_reason: "stop" }],
        });
        res.write("data: [DONE]\n\n");
        res.end();
      }
      return;
    }

    // Non-streaming.
    try {
      const result = await companionBridge.runTurn(identity, text, {
        modelOverride: body.model,
        attachments: visionAttachments,
      });
      const completionTokens = estimateTokens(result.text);
      // Lead with an emotion token so AIRI emotes; harmless ordering for clients
      // that strip it. (Disable via COMPANION_BRIDGE_EMIT_EMOTION_MARKERS=false.)
      let content =
        companionBridgeConfig.emitEmotionMarkers && result.emotion
          ? `${toActToken(result.emotion, result.emotionIntensity ?? 5)}${result.text}`
          : result.text;
      // Append companion-generated images as markdown.
      content = await appendImagesMarkdown(identity.userId, content, result.attachments);
      const payload: OpenAIChatCompletion = {
        id,
        object: "chat.completion",
        created,
        model,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
        },
      };
      res.json(payload);
    } catch (err: any) {
      logger.error("Turn failed:", err);
      res.status(500).json({ error: { message: err?.message || "Companion turn failed", type: "server_error" } });
    }
  });

  // --- POST /senses — ambient sensor ingress (active window/idle/screen). ---
  router.post("/senses", async (req: Request, res: Response) => {
    try {
      const identity = await resolveIdentity(req, req.body?.user);
      const { activeWindowTitle, idleSeconds, screenText, extra } = req.body || {};
      companionBridge.ingestSensorUpdate(identity, {
        activeWindowTitle,
        idleSeconds,
        screenText,
        extra,
      });
      res.json({ ok: true });
    } catch (err: any) {
      res.status(400).json({ error: { message: err?.message || "sensor ingest failed" } });
    }
  });

  // --- GET /state/emotion — current companion emotion (debug/diagnostics). ---
  router.get("/state/emotion", async (req: Request, res: Response) => {
    try {
      const identity = await resolveIdentity(req, req.query.user as string | undefined);
      const emotion = await companionBridge.getCurrentEmotion(identity.userId);
      res.json({ userId: identity.userId, sessionId: identity.sessionId, emotion });
    } catch (err: any) {
      res.status(400).json({ error: { message: err?.message || "failed" } });
    }
  });

  // --- GET /persona — the companion's identity for the overlay (name, look…). ---
  router.get("/persona", async (req: Request, res: Response) => {
    try {
      const identity = await resolveIdentity(req, req.query.user as string | undefined);
      const persona = await companionBridge.getPersona(identity.userId);
      res.json({ userId: identity.userId, persona });
    } catch (err: any) {
      res.status(400).json({ error: { message: err?.message || "failed" } });
    }
  });

  // --- POST /v1/audio/transcriptions — proxy to local Whisper. ---
  // AIRI Hearing runs in the Electron renderer (origin http://localhost:5173).
  // The Whisper container does not answer CORS preflight (OPTIONS 405), so
  // the renderer cannot POST to :8178 directly. This route is same-origin
  // as chat and already has permissive CORS on /api/companion-bridge.
  router.post("/v1/audio/transcriptions", whisperUpload.single("file"), async (req: Request, res: Response) => {
    const file = req.file;
    if (!file?.buffer?.length) {
      res.status(400).json({ error: { message: "file is required", type: "invalid_request_error" } });
      return;
    }

    const model = typeof req.body?.model === "string" && req.body.model.trim()
      ? req.body.model.trim()
      : "tiny.en";
    const language = typeof req.body?.language === "string" ? req.body.language.trim() : "";

    try {
      const form = new FormData();
      const bytes = new Uint8Array(file.buffer);
      form.append(
        "file",
        new Blob([bytes], { type: file.mimetype || "application/octet-stream" }),
        file.originalname || "recording.wav",
      );
      form.append("model", model);
      if (language)
        form.append("language", language);

      const whisperUrl = `${companionBridgeConfig.whisperBaseUrl}/audio/transcriptions`;
      logger.info(`Whisper proxy → ${whisperUrl} (${file.size} bytes, model=${model})`);
      const upstream = await fetch(whisperUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${companionBridgeConfig.whisperApiKey}`,
        },
        body: form,
      });

      const payload = await upstream.text();
      res.status(upstream.status);
      res.type(upstream.headers.get("content-type") || "application/json");
      res.send(payload);

      if (!upstream.ok) {
        logger.warn(`Whisper upstream ${upstream.status}: ${payload.slice(0, 300)}`);
      }
    }
    catch (err: any) {
      const cause = err?.cause?.message || err?.cause?.code || "";
      logger.error(`Whisper proxy failed: ${err?.message || err}${cause ? ` (${cause})` : ""}`);
      res.status(502).json({
        error: {
          message: cause || err?.message || "Whisper server is unreachable. Run ./start-whisper.ps1",
          type: "upstream_error",
        },
      });
    }
  });

  // --- GET /v1/info — capabilities the overlay can rely on. ---
  router.get("/v1/info", (_req: Request, res: Response) => {
    res.json({
      bridge: "companion",
      model: "synapse-managed",
      capabilities: {
        streaming: true,
        emotionMarkers: companionBridgeConfig.emitEmotionMarkers,
        vision: companionBridgeConfig.visionEnabled,
        imageGeneration: companionBridgeConfig.imagePassthrough,
        proactive: companionBridgeConfig.airiPeerEnabled,
        senses: true,
      },
      emotions: [
        "happy", "sad", "angry", "think", "surprised",
        "awkward", "question", "curious", "neutral",
      ],
    });
  });

  // --- GET /health — bridge liveness (no auth-sensitive data). ---
  router.get("/health", (_req: Request, res: Response) => {
    res.json({ ok: true, bridge: "companion", model: "synapse-managed" });
  });

  return router;
}
