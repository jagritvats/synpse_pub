import { loggerFactory } from "../../../utils/logger.service";
import { companionBridgeConfig } from "../../companion-bridge.config";
import { bridgeIdentityService } from "../../bridge-identity.service";
import { toActToken } from "../../emotion-map";
import { CompanionEmotion } from "../../../models/companion-state.model";
import {
  CompanionInboundEvent,
  CompanionOutboundEvent,
  Transport,
} from "../../types";
import { AiriChannelClient } from "./airi-channel-client";

const logger = loggerFactory.getLogger("CompanionBridgeAiriPeer");

/**
 * Seam 2 — AIRI "brain peer". Connects to AIRI's channel server
 * (`@proj-airi/server-runtime`) as a peer via our self-contained
 * {@link AiriChannelClient}, the same way AIRI's Discord/Telegram bots join —
 * but with the direction REVERSED: here Synapse IS the brain.
 *
 *   user speaks ──input:text──▶ peer ──userSpoke──▶ CompanionBridge.runTurn()
 *   reply        ◀──output:gen-ai:chat:message/complete── peer ◀── speak
 *   proactive    ◀──output:gen-ai:chat:message────────────peer ◀── speak{proactive}
 *
 * Emotion rides along inside the spoken content as an `<|ACT {...}|>` token,
 * which AIRI strips from speech and uses to drive the avatar's expression.
 */
export class AiriPeerTransport implements Transport {
  readonly name = "airi-peer";
  private client: AiriChannelClient | null = null;
  private onInbound: ((event: CompanionInboundEvent) => Promise<void>) | null = null;

  async start(onInbound: (event: CompanionInboundEvent) => Promise<void>): Promise<void> {
    this.onInbound = onInbound;

    if (!companionBridgeConfig.airiPeerEnabled) {
      logger.info("AIRI peer disabled (COMPANION_BRIDGE_AIRI_PEER_ENABLED=false). Not connecting.");
      return;
    }

    this.client = new AiriChannelClient({
      url: companionBridgeConfig.airiServerUrl,
      name: companionBridgeConfig.airiPeerName,
      pluginId: companionBridgeConfig.airiPeerName,
      token: companionBridgeConfig.airiServerToken || undefined,
      possibleEvents: [
        "input:text",
        "input:text:voice",
        "output:gen-ai:chat:message",
        "output:gen-ai:chat:complete",
      ],
      onReady: () => logger.info("AIRI peer connected and ready."),
      onClose: () => logger.warn("AIRI peer connection closed."),
      onError: (err) => logger.debug("AIRI peer transport error:", err),
    });

    // User spoke to the avatar → feed Synapse cognition.
    this.client.onEvent("input:text", async (event) => {
      const text = event.data?.text;
      if (!text || !this.onInbound) return;
      const identity = await this.resolveIdentity();
      await this.onInbound({ kind: "userSpoke", identity, text });
    });

    this.client.onEvent("input:text:voice", async (event) => {
      const text = event.data?.transcription;
      if (!text || !this.onInbound) return;
      const identity = await this.resolveIdentity();
      await this.onInbound({ kind: "userSpoke", identity, text });
    });

    this.client.connect();
  }

  emit(event: CompanionOutboundEvent): void {
    if (!this.client) return;
    try {
      switch (event.kind) {
        case "speak": {
          // Typed/voice turns already stream over the OpenAI shim; re-emitting
          // those here would make the avatar say the reply twice. The peer is
          // for unprompted (thinking-loop) speech only.
          if (!event.proactive) break;
          const marker =
            companionBridgeConfig.emitEmotionMarkers && event.emotion
              ? toActToken(event.emotion, event.emotionIntensity ?? 5)
              : "";
          const content = `${marker}${event.text}`;
          this.client.send("output:gen-ai:chat:message", {
            message: { role: "assistant", content },
          });
          this.client.send("output:gen-ai:chat:complete", {
            message: { role: "assistant", content },
            toolCalls: [],
            usage: {
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
              source: "estimate-based",
            },
          });
          break;
        }
        case "setEmotion": {
          // No dedicated emotion event in the protocol — deliver expression as a
          // content-only ACT token (AIRI strips it, so nothing is "spoken").
          if (!companionBridgeConfig.emitEmotionMarkers) break;
          const marker = toActToken(event.emotion as CompanionEmotion, event.intensity);
          this.client.send("output:gen-ai:chat:message", {
            message: { role: "assistant", content: marker },
          });
          break;
        }
        case "speakDelta":
          // AIRI consumes whole messages here; streaming partials are handled on
          // the provider seam. (Wire incremental output:gen-ai:chat:message if a
          // future AIRI stage consumes partials.)
          break;
        case "action":
          logger.debug(`AIRI peer action (unwired): ${event.name}`);
          break;
      }
    } catch (err) {
      logger.error("AIRI peer emit failed:", err);
    }
  }

  async stop(): Promise<void> {
    try {
      this.client?.close();
    } catch (err) {
      logger.error("Error closing AIRI peer:", err);
    }
    this.client = null;
  }

  /**
   * Resolve which Synapse user this AIRI instance maps to. A single local AIRI
   * desktop = the configured default identity. (Multi-instance routing would
   * key off the event's metadata.source module id.)
   */
  private async resolveIdentity() {
    return bridgeIdentityService.resolve({ identity: companionBridgeConfig.defaultIdentity });
  }
}
