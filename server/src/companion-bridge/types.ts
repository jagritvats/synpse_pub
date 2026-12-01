import { CompanionEmotion } from "../models/companion-state.model";

/**
 * Transport-agnostic companion events. The CompanionBridge core speaks only in
 * these terms; concrete transports (OpenAI provider shim, AIRI WebSocket peer,
 * future MCP) translate to/from their own wire formats. This keeps seams
 * pluggable without rewiring the Synapse cognition path.
 */

/** Resolved Synapse identity for a bridge interaction. */
export interface BridgeIdentity {
  userId: string;
  sessionId: string;
}

// --- Inbound: things the outside world tells the companion ---

/** The user said something to the companion (typed or transcribed speech). */
export interface UserSpokeEvent {
  kind: "userSpoke";
  identity: BridgeIdentity;
  text: string;
  /** Optional client-supplied id for correlation. */
  clientMessageId?: string;
}

/**
 * Ambient sensor update from the desktop shell (active window, idle time,
 * optionally OCR'd screen text). Routed into Synapse as conversational context
 * so the contemplative loop can react to what the user is doing.
 */
export interface SensorUpdateEvent {
  kind: "sensorUpdate";
  identity: BridgeIdentity;
  activeWindowTitle?: string;
  idleSeconds?: number;
  screenText?: string;
  /** Free-form extra signals (battery, music playing, etc.). */
  extra?: Record<string, unknown>;
}

export type CompanionInboundEvent = UserSpokeEvent | SensorUpdateEvent;

// --- Outbound: things the companion expresses to the world ---

/** A streamed token of the companion's reply (for incremental rendering/TTS). */
export interface SpeakDeltaEvent {
  kind: "speakDelta";
  identity: BridgeIdentity;
  token: string;
  /** Stable id for the in-flight utterance. */
  utteranceId: string;
}

/** A complete companion utterance (final text + the emotion it was said with). */
export interface SpeakEvent {
  kind: "speak";
  identity: BridgeIdentity;
  text: string;
  utteranceId: string;
  emotion?: CompanionEmotion;
  emotionIntensity?: number;
  /** True when the companion initiated this unprompted (contemplative loop). */
  proactive?: boolean;
}

/** The companion's emotional state changed. */
export interface SetEmotionEvent {
  kind: "setEmotion";
  identity: BridgeIdentity;
  emotion: CompanionEmotion;
  intensity: number;
  reason?: string;
}

/** The companion wants to perform a named action (extensible, for ActionManager). */
export interface ActionEvent {
  kind: "action";
  identity: BridgeIdentity;
  name: string;
  args?: Record<string, unknown>;
}

export type CompanionOutboundEvent =
  | SpeakDeltaEvent
  | SpeakEvent
  | SetEmotionEvent
  | ActionEvent;

/**
 * A transport plugs the abstract companion into a concrete surface. Transports
 * receive outbound events from the core (via {@link Transport.emit}) and push
 * inbound events back into the core through the handler given at start().
 */
export interface Transport {
  /** Stable transport name for logs (e.g. "openai-shim", "airi-peer"). */
  readonly name: string;

  /**
   * Begin operating. `onInbound` is how the transport feeds user/sensor events
   * into the core. May be a no-op for pull-style transports (the OpenAI shim
   * drives the core directly per-request and does not use this).
   */
  start(onInbound: (event: CompanionInboundEvent) => Promise<void>): Promise<void>;

  /** Deliver an outbound companion event to this surface. */
  emit(event: CompanionOutboundEvent): void;

  /** Tear down (close sockets, timers). */
  stop(): Promise<void>;
}
