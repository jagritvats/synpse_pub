import { v4 as uuidv4 } from "uuid";
import { loggerFactory } from "../utils/logger.service";
import { enhancedChatService } from "../services/enhanced-chat.service";
import { companionStateService } from "../services/companion-state.service";
import { companionThinkingService } from "../services/companion-thinking.service";
import { CompanionEmotion } from "../models/companion-state.model";
import { ChatConfig, ImageAttachment } from "../models/chat.model";
import { userService } from "../services/user.service";
import { authTokenService } from "../services/auth-token.service";
import { companionBridgeConfig, CompanionBridgeConfig } from "./companion-bridge.config";
import {
  BridgeIdentity,
  CompanionInboundEvent,
  CompanionOutboundEvent,
  SensorUpdateEvent,
  Transport,
} from "./types";

const logger = loggerFactory.getLogger("CompanionBridge");

/** Latest ambient sensor snapshot per user (kept in-memory, not persisted). */
interface SensorSnapshot {
  activeWindowTitle?: string;
  idleSeconds?: number;
  screenText?: string;
  extra?: Record<string, unknown>;
  at: number;
}

export interface RunTurnOptions {
  /** Honor an incoming model name as a per-turn override (still via ModelService). */
  modelOverride?: string;
  /** Streamed-token callback (provider shim re-emits these as OpenAI deltas). */
  onDelta?: (token: string, utteranceId: string) => void;
  /** Images the user shared this turn (companion vision input). */
  attachments?: ImageAttachment[];
}

export interface RunTurnResult {
  utteranceId: string;
  text: string;
  emotion?: CompanionEmotion;
  emotionIntensity?: number;
  /** Images the companion produced this turn (selfies / generated art). */
  attachments?: ImageAttachment[];
}

/**
 * Transport-agnostic core. Translates between Synapse cognition (one
 * EnhancedChatService turn = the full 13-layer prompt + memory + thinking loop)
 * and abstract companion events. Concrete transports plug in via the Transport
 * interface so seams (OpenAI shim, AIRI peer, MCP) attach without rewrites.
 */
export class CompanionBridge {
  private config: CompanionBridgeConfig = companionBridgeConfig;
  private transports: Transport[] = [];
  private sensorByUser: Map<string, SensorSnapshot> = new Map();
  private proactiveListenerAttached = false;
  /** Cached per-user access tokens for serving companion images via /uploads. */
  private tokenByUser: Map<string, { token: string; at: number }> = new Map();

  registerTransport(transport: Transport): void {
    this.transports.push(transport);
    logger.info(`Registered transport: ${transport.name}`);
  }

  async start(): Promise<void> {
    this.attachProactiveSeam();
    for (const transport of this.transports) {
      try {
        await transport.start((event) => this.handleInbound(event));
        logger.info(`Transport started: ${transport.name}`);
      } catch (err) {
        logger.error(`Failed to start transport ${transport.name}:`, err);
      }
    }
  }

  async stop(): Promise<void> {
    for (const transport of this.transports) {
      try {
        await transport.stop();
      } catch (err) {
        logger.error(`Error stopping transport ${transport.name}:`, err);
      }
    }
  }

  /** Fan an outbound event out to every transport. */
  private broadcast(event: CompanionOutboundEvent): void {
    for (const transport of this.transports) {
      try {
        transport.emit(event);
      } catch (err) {
        logger.error(`Transport ${transport.name} failed to emit ${event.kind}:`, err);
      }
    }
  }

  /** Route an inbound transport event into Synapse cognition. */
  private async handleInbound(event: CompanionInboundEvent): Promise<void> {
    if (event.kind === "sensorUpdate") {
      this.ingestSensor(event);
      return;
    }
    if (event.kind === "userSpoke") {
      await this.runTurn(event.identity, event.text, {
        onDelta: (token, utteranceId) =>
          this.broadcast({
            kind: "speakDelta",
            identity: event.identity,
            token,
            utteranceId,
          }),
      }).then((result) => {
        this.broadcast({
          kind: "speak",
          identity: event.identity,
          text: result.text,
          utteranceId: result.utteranceId,
          emotion: result.emotion,
          emotionIntensity: result.emotionIntensity,
        });
        if (result.emotion) {
          this.broadcast({
            kind: "setEmotion",
            identity: event.identity,
            emotion: result.emotion,
            intensity: result.emotionIntensity ?? 5,
          });
        }
      });
    }
  }

  /**
   * Run exactly one Synapse turn for the given identity. This is the single
   * cognition entry point — used directly by the OpenAI provider shim and by
   * inbound `userSpoke` events. Never pins a model: passes no model unless an
   * override is explicitly honored (config + caller), letting ModelService pick.
   */
  async runTurn(
    identity: BridgeIdentity,
    text: string,
    options: RunTurnOptions = {}
  ): Promise<RunTurnResult> {
    const utteranceId = uuidv4();
    const clientMessageId = uuidv4();

    // Fold any recent ambient sensor context into the turn so the full prompt
    // pipeline (ContextService + thinking loop) sees what the user is doing.
    const message = this.composeWithAmbientContext(identity.userId, text);

    // `synapse-companion` is the shim's public model id, not a model
    // ModelService can load. Forwarding it 404s the turn when honor-model is on.
    const requestedModel = options.modelOverride?.trim();
    const modelOverride =
      requestedModel && requestedModel !== "synapse-companion" ? requestedModel : undefined;

    const config: ChatConfig | undefined =
      this.config.honorIncomingModel && modelOverride
        ? { model: modelOverride }
        : undefined;

    const onToken = options.onDelta
      ? (token: string) => options.onDelta!(token, utteranceId)
      : undefined;

    const assistant = await enhancedChatService.handleMessage(
      identity.userId,
      message,
      identity.sessionId,
      clientMessageId,
      config,
      options.attachments && options.attachments.length > 0
        ? options.attachments
        : undefined,
      undefined, // onPhase
      undefined, // onStreamStart
      onToken,
      undefined, // onActionProgress
      undefined, // parentMessageId
      undefined // onMessageDelta
    );

    const emotion = this.normalizeEmotion(assistant.companionEmotion?.emotion);
    return {
      utteranceId,
      text: assistant.content,
      emotion,
      emotionIntensity: assistant.companionEmotion?.intensity,
      attachments: assistant.attachments,
    };
  }

  /**
   * Build an absolute, token-authenticated URL for a companion image so an
   * external overlay (AIRI) can fetch it from the JWT-gated `/uploads` route.
   * Tokens are minted per-user and cached (7-day access tokens).
   */
  async getImageUrl(userId: string, relativeUrl: string): Promise<string | null> {
    try {
      const token = await this.getUserToken(userId);
      if (!token) return null;
      const base = this.config.publicBaseUrl.replace(/\/$/, "");
      return `${base}${relativeUrl}?token=${encodeURIComponent(token)}`;
    } catch (err) {
      logger.warn(`Failed to build image URL for ${userId}:`, err);
      return null;
    }
  }

  /** The companion's persona (identity/appearance/personality) for the overlay. */
  async getPersona(userId: string) {
    return companionStateService.getPersona(userId);
  }

  private async getUserToken(userId: string): Promise<string | null> {
    const cached = this.tokenByUser.get(userId);
    // Reuse until ~6 days old (access tokens live 7d).
    if (cached && Date.now() - cached.at < 6 * 24 * 60 * 60 * 1000) {
      return cached.token;
    }
    const user = await userService.findUserById(userId);
    if (!user) return null;
    const token = authTokenService.createAccessToken({
      id: String(user._id),
      email: user.email,
      username: user.username,
      role: user.role,
      status: user.status,
      plan: user.plan,
    });
    this.tokenByUser.set(userId, { token, at: Date.now() });
    return token;
  }

  /** Read the companion's current emotion straight from companion-state. */
  async getCurrentEmotion(
    userId: string
  ): Promise<{ emotion: CompanionEmotion; intensity: number } | null> {
    try {
      const state = await companionStateService.getOrCreateCompanionState(userId);
      const current = (state as any).currentEmotion;
      if (!current) return null;
      return {
        emotion: this.normalizeEmotion(current.emotion) ?? CompanionEmotion.NEUTRAL,
        intensity: current.intensity ?? 5,
      };
    } catch (err) {
      logger.warn(`Failed to read current emotion for ${userId}:`, err);
      return null;
    }
  }

  // --- Senses ---

  private ingestSensor(event: SensorUpdateEvent): void {
    this.sensorByUser.set(event.identity.userId, {
      activeWindowTitle: event.activeWindowTitle,
      idleSeconds: event.idleSeconds,
      screenText: event.screenText,
      extra: event.extra,
      at: Date.now(),
    });
    logger.debug(
      `Sensor update for ${event.identity.userId}: window="${event.activeWindowTitle}" idle=${event.idleSeconds}s`
    );
  }

  /**
   * Public ingress used by the senses endpoint/transport. Stores the latest
   * snapshot; it is woven into the next turn (and is available to the proactive
   * loop). Returns immediately — sensing is non-blocking.
   */
  ingestSensorUpdate(
    identity: BridgeIdentity,
    data: {
      activeWindowTitle?: string;
      idleSeconds?: number;
      screenText?: string;
      extra?: Record<string, unknown>;
    }
  ): void {
    this.ingestSensor({ kind: "sensorUpdate", identity, ...data });
  }

  /** Prefix a turn with a compact ambient note if a fresh snapshot exists. */
  private composeWithAmbientContext(userId: string, text: string): string {
    const snapshot = this.sensorByUser.get(userId);
    // Only consider snapshots from the last 5 minutes as "current".
    if (!snapshot || Date.now() - snapshot.at > 5 * 60 * 1000) return text;

    const parts: string[] = [];
    if (snapshot.activeWindowTitle) parts.push(`active window: "${snapshot.activeWindowTitle}"`);
    if (typeof snapshot.idleSeconds === "number") parts.push(`idle for ${snapshot.idleSeconds}s`);
    if (snapshot.screenText) {
      const trimmed = snapshot.screenText.slice(0, 500);
      parts.push(`on-screen text: "${trimmed}"`);
    }
    if (parts.length === 0) return text;

    return `[ambient: ${parts.join("; ")}]\n${text}`;
  }

  // --- Proactivity seam ---

  /**
   * Subscribe to the CompanionThinkingService proactive impulse hook (emitted
   * additively by that service after it persists impulses). When the
   * contemplative loop decides the companion wants to bring something up
   * unprompted, surface it as a proactive `speak` on every transport.
   */
  private attachProactiveSeam(): void {
    if (this.proactiveListenerAttached) return;
    const emitter = companionThinkingService as unknown as {
      on?: (event: string, listener: (payload: any) => void) => void;
    };
    if (typeof emitter.on !== "function") {
      logger.warn(
        "CompanionThinkingService does not expose an event emitter; proactive seam disabled."
      );
      return;
    }

    emitter.on("proactiveImpulse", async (payload: { userId: string; impulses: any[] }) => {
      try {
        if (!payload?.impulses?.length) return;
        const sessionId = await import("./bridge-identity.service").then((m) =>
          m.bridgeIdentityService.ensureSession(payload.userId)
        );
        const identity: BridgeIdentity = { userId: payload.userId, sessionId };
        const emotionState = await this.getCurrentEmotion(payload.userId);

        // Surface the most urgent impulse as the companion speaking unprompted.
        const top = [...payload.impulses].sort(
          (a, b) => (b.urgency ?? 0) - (a.urgency ?? 0)
        )[0];
        if (!top?.content) return;

        this.broadcast({
          kind: "speak",
          identity,
          text: top.content,
          utteranceId: uuidv4(),
          emotion: emotionState?.emotion,
          emotionIntensity: emotionState?.intensity,
          proactive: true,
        });
        logger.info(
          `Proactive impulse surfaced for ${payload.userId} (urgency=${top.urgency}, type=${top.type})`
        );
      } catch (err) {
        logger.error("Failed to surface proactive impulse:", err);
      }
    });
    this.proactiveListenerAttached = true;
    logger.info("Proactive seam attached to CompanionThinkingService.");
  }

  private normalizeEmotion(value?: string): CompanionEmotion | undefined {
    if (!value) return undefined;
    const match = Object.values(CompanionEmotion).find((e) => e === value);
    return match as CompanionEmotion | undefined;
  }
}

export const companionBridge = new CompanionBridge();
