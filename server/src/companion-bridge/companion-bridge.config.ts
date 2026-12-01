import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("CompanionBridgeConfig");

/**
 * Companion Bridge configuration — all knobs are read from environment so the
 * bridge stays additive and feature-flagged. Nothing here pins a model: the
 * companion's intelligence scales with whatever provider/model Synapse is
 * already configured to run (see AIService + ModelService).
 */
export interface CompanionBridgeConfig {
  /** Master feature flag. When false the bridge is never initialized/mounted. */
  enabled: boolean;

  /**
   * When true, only loopback (127.0.0.1 / ::1) clients may reach the bridge.
   * This is how we honor "bind to localhost / local-first" while still reusing
   * the shared Express server on PORT=5000 (app-layer enforcement instead of a
   * second listener). Set false only if you front the bridge with your own
   * trusted proxy.
   */
  loopbackOnly: boolean;

  /**
   * Optional static token. When set it must be presented as
   * `Authorization: Bearer <token>` or `x-api-key: <token>`. For AIRI/xsAI this
   * doubles as the OpenAI-compatible "API key". Empty string disables the check
   * (relying on loopback-trust alone).
   */
  token: string;

  /**
   * Identity resolution defaults. An incoming request maps to a Synapse userId
   * via (in priority order): X-Synapse-User-Id header → X-Synapse-Identity
   * header / OpenAI `user` field → these env defaults.
   */
  defaultUserId: string; // exact existing Synapse userId (wins over email)
  defaultUserEmail: string; // find-or-create by this email
  /** Identity used when nothing else is supplied (the lone desktop companion). */
  defaultIdentity: string;
  /** Plan assigned to auto-provisioned bridge users. */
  provisionPlan: "free" | "pro" | "max";

  /**
   * Session strategy. "dedicated" gives the bridge its own `companion-<userId>`
   * thread (shares memory + companion-state, which are user-scoped, but keeps
   * AIRI turns out of the web "Global" history). "global" reuses the existing
   * `global-<userId>` session.
   */
  sessionStrategy: "dedicated" | "global";

  /**
   * Model handling. Default false → the incoming OpenAI `model` field is
   * IGNORED and Synapse picks the provider/model. true → honor it as a
   * per-turn override (still routed through ModelService, never pinned).
   */
  honorIncomingModel: boolean;

  /**
   * Inject AIRI `<|ACT {"emotion":...}|>` control tokens into the streamed reply
   * so the avatar emotes from Synapse's companion-state. AIRI strips these from
   * speech; a RAW (non-AIRI) OpenAI client would see them as text, so set this
   * false for raw clients. Default true (the bridge's primary consumer is AIRI).
   */
  emitEmotionMarkers: boolean;

  /**
   * Accept incoming images (OpenAI `image_url` parts) so the companion can SEE
   * what the user shares — routed into Synapse's vision pipeline. Default true.
   */
  visionEnabled: boolean;

  /**
   * Surface companion-GENERATED images (selfies/art) back to the client as
   * markdown image links so they render in the overlay. Default true.
   */
  imagePassthrough: boolean;

  /**
   * Public base URL the overlay uses to fetch companion images from `/uploads`
   * (a token is appended automatically). Default http://localhost:5000 .
   */
  publicBaseUrl: string;

  // --- Seam 2 (AIRI brain peer) ---
  /** When true, attempt to connect to AIRI's channel server as a peer. */
  airiPeerEnabled: boolean;
  /** AIRI server-runtime websocket URL, e.g. ws://localhost:6121/ws */
  airiServerUrl: string;
  /** Token for AIRI's channel server, if it requires one. */
  airiServerToken: string;
  /** Display name this peer announces to AIRI. */
  airiPeerName: string;

  /**
   * Local OpenAI-compatible Whisper server used by POST /v1/audio/transcriptions.
   * AIRI Hearing cannot call :8178 directly (CORS preflight 405), so the bridge
   * proxies it under the same origin that already works for chat.
   */
  whisperBaseUrl: string;
  whisperApiKey: string;
}

function bool(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined || v === "") return fallback;
  return v === "true" || v === "1" || v === "yes";
}

export function loadCompanionBridgeConfig(): CompanionBridgeConfig {
  const config: CompanionBridgeConfig = {
    enabled: bool(process.env.COMPANION_BRIDGE_ENABLED, false),
    loopbackOnly: bool(process.env.COMPANION_BRIDGE_LOOPBACK_ONLY, true),
    token: process.env.COMPANION_BRIDGE_TOKEN || "",
    defaultUserId: process.env.COMPANION_BRIDGE_USER_ID || "",
    defaultUserEmail: process.env.COMPANION_BRIDGE_USER_EMAIL || "",
    defaultIdentity: process.env.COMPANION_BRIDGE_DEFAULT_IDENTITY || "airi",
    provisionPlan:
      (process.env.COMPANION_BRIDGE_PROVISION_PLAN as "free" | "pro" | "max") ||
      "max",
    sessionStrategy:
      (process.env.COMPANION_BRIDGE_SESSION as "dedicated" | "global") ||
      "dedicated",
    honorIncomingModel: bool(process.env.COMPANION_BRIDGE_HONOR_MODEL, false),
    emitEmotionMarkers: bool(process.env.COMPANION_BRIDGE_EMIT_EMOTION_MARKERS, true),
    visionEnabled: bool(process.env.COMPANION_BRIDGE_VISION_ENABLED, true),
    imagePassthrough: bool(process.env.COMPANION_BRIDGE_IMAGE_PASSTHROUGH, true),
    publicBaseUrl:
      process.env.COMPANION_BRIDGE_PUBLIC_BASE_URL || "http://localhost:5000",

    airiPeerEnabled: bool(process.env.COMPANION_BRIDGE_AIRI_PEER_ENABLED, false),
    airiServerUrl:
      process.env.COMPANION_BRIDGE_AIRI_SERVER_URL || "ws://localhost:6121/ws",
    airiServerToken: process.env.COMPANION_BRIDGE_AIRI_SERVER_TOKEN || "",
    airiPeerName: process.env.COMPANION_BRIDGE_AIRI_PEER_NAME || "synapse-brain",
    whisperBaseUrl: (process.env.WHISPER_BASE_URL || "http://127.0.0.1:8178/v1").replace(/\/+$/, ""),
    whisperApiKey: process.env.WHISPER_API_KEY || "local",
  };

  if (config.enabled) {
    logger.info(
      `Companion bridge config loaded (loopbackOnly=${config.loopbackOnly}, ` +
        `session=${config.sessionStrategy}, honorModel=${config.honorIncomingModel}, ` +
        `airiPeer=${config.airiPeerEnabled})`
    );
    if (!config.token && config.loopbackOnly) {
      logger.warn(
        "COMPANION_BRIDGE_TOKEN is empty — relying on loopback-trust only. " +
          "Set a token if anything other than this machine can reach the port."
      );
    }
  }

  return config;
}

export const companionBridgeConfig = loadCompanionBridgeConfig();
