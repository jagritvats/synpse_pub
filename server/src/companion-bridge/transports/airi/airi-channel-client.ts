import WebSocket from "ws";
import superjson from "superjson";
import { v4 as uuidv4 } from "uuid";
import { loggerFactory } from "../../../utils/logger.service";
import { AiriEventMap, ModuleIdentity } from "./airi-events";

const logger = loggerFactory.getLogger("AiriChannelClient");

export interface AiriChannelClientOptions {
  /** Channel-server URL, e.g. ws://localhost:6121/ws */
  url: string;
  /** Module name announced to the server (e.g. "synapse-brain"). */
  name: string;
  /** Stable plugin id for this peer (shared across instances). */
  pluginId: string;
  /** Optional auth token (sent via module:authenticate). */
  token?: string;
  /** Events this peer can handle (sent in the announce). */
  possibleEvents?: Array<keyof AiriEventMap>;
  onReady?: () => void;
  onClose?: () => void;
  onError?: (err: unknown) => void;
}

type AnyHandler = (event: { type: string; data: any; metadata?: any }) => void | Promise<void>;

/**
 * Self-contained client for AIRI's WebSocket channel server
 * (`@proj-airi/server-runtime`). Reimplements the wire protocol so the bridge
 * does NOT depend on AIRI's pnpm-workspace `@proj-airi/server-sdk` (which isn't
 * cleanly npm-installable). Verified against the cloned source:
 *
 *   - serialization: superjson.stringify/parse  (server-sdk/src/client.ts:275,631)
 *   - handshake:     open → [module:authenticate] → module:authenticated
 *                         → module:announce → module:announced(self) → ready
 *   - heartbeat:     transport:connection:heartbeat {kind:ping|pong} (~15s)
 *   - envelope:      { type, data, metadata:{ source:ModuleIdentity, event:{id} } }
 *
 * Handles reconnect with capped exponential backoff.
 */
export class AiriChannelClient {
  private opts: AiriChannelClientOptions;
  private ws: WebSocket | null = null;
  private identity: ModuleIdentity;
  private handlers: Map<string, Set<AnyHandler>> = new Map();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private shouldClose = false;
  private ready = false;

  // Heartbeat: server marks a peer unhealthy after a read-timeout window; we
  // ping at ~15s (half of AIRI's default 30s readTimeout).
  private static readonly HEARTBEAT_MS = 15_000;
  private static readonly MAX_BACKOFF_MS = 30_000;

  constructor(options: AiriChannelClientOptions) {
    this.opts = options;
    // ModuleIdentity announced to the server (per-process instance id).
    this.identity = {
      id: `${options.pluginId}-${uuidv4().slice(0, 8)}`,
      kind: "plugin",
      plugin: { id: options.pluginId },
    };
  }

  isReady(): boolean {
    return this.ready;
  }

  /** Register a handler for an inbound event type. */
  onEvent<E extends keyof AiriEventMap>(
    type: E,
    handler: (event: { type: E; data: AiriEventMap[E] }) => void | Promise<void>
  ): void {
    if (!this.handlers.has(type as string)) {
      this.handlers.set(type as string, new Set());
    }
    this.handlers.get(type as string)!.add(handler as AnyHandler);
  }

  /** Send an event. Fills the metadata envelope (source + event id). */
  send(type: keyof AiriEventMap | string, data: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    const payload = {
      type,
      data,
      metadata: {
        source: this.identity,
        event: { id: uuidv4() },
      },
    };
    try {
      this.ws.send(superjson.stringify(payload));
      return true;
    } catch (err) {
      logger.error("Failed to send event:", err);
      return false;
    }
  }

  connect(): void {
    this.shouldClose = false;
    this.openSocket();
  }

  close(): void {
    this.shouldClose = true;
    this.ready = false;
    this.clearTimers();
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
  }

  // --- internals ---

  private openSocket(): void {
    logger.info(`Connecting to AIRI channel server at ${this.opts.url}`);
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.opts.url);
    } catch (err) {
      this.opts.onError?.(err);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.on("open", () => {
      // AIRI only emits `module:authenticated` after `module:authenticate`.
      // An empty token is valid when the channel server has no auth configured
      // (the local Electron server default).
      this.send("module:authenticate", { token: this.opts.token || "" });
    });

    ws.on("message", (raw: WebSocket.RawData) => this.handleMessage(raw.toString()));

    ws.on("error", (err) => {
      logger.warn(`AIRI socket error: ${(err as Error)?.message ?? err}`);
      this.opts.onError?.(err);
    });

    ws.on("close", () => {
      this.ready = false;
      this.clearHeartbeat();
      this.opts.onClose?.();
      if (!this.shouldClose) this.scheduleReconnect();
    });
  }

  private handleMessage(raw: string): void {
    const event = this.parse(raw);
    if (!event || typeof event.type !== "string") return;

    switch (event.type) {
      case "module:authenticated":
        // Authenticated → announce. AIRI broadcasts `module:announced` to
        // *other* peers only, so we become ready here (not on an echo).
        this.send("module:announce", {
          name: this.opts.name,
          identity: this.identity,
          possibleEvents: this.opts.possibleEvents ?? [],
        });
        if (!this.ready) {
          this.ready = true;
          this.reconnectAttempts = 0;
          this.startHeartbeat();
          logger.info("AIRI channel peer ready.");
          this.opts.onReady?.();
        }
        return;
      case "module:announced":
        return;
      case "transport:connection:heartbeat":
        // Reply to pings with a pong; ignore pongs.
        if (event.data?.kind === "ping") {
          this.send("transport:connection:heartbeat", {
            kind: "pong",
            message: "💛",
            at: Date.now(),
          });
        }
        return;
      case "error":
      case "error:permission":
        logger.warn(`AIRI channel error event: ${JSON.stringify(event.data)}`);
        return;
    }

    // Dispatch to user handlers.
    const set = this.handlers.get(event.type);
    if (set) {
      for (const handler of set) {
        Promise.resolve(handler(event)).catch((err) =>
          logger.error(`Handler for ${event.type} threw:`, err)
        );
      }
    }
  }

  /** superjson first (the server's format), fall back to plain JSON. */
  private parse(raw: string): { type: string; data: any; metadata?: any } | null {
    try {
      const parsed = superjson.parse<any>(raw);
      if (parsed && typeof parsed === "object" && "type" in parsed) return parsed;
    } catch {
      /* fall through */
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && "type" in parsed) return parsed;
    } catch {
      /* ignore */
    }
    return null;
  }

  private startHeartbeat(): void {
    this.clearHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      this.send("transport:connection:heartbeat", {
        kind: "ping",
        message: "🩵",
        at: Date.now(),
      });
    }, AiriChannelClient.HEARTBEAT_MS);
  }

  private scheduleReconnect(): void {
    if (this.shouldClose || this.reconnectTimer) return;
    this.reconnectAttempts += 1;
    const backoff = Math.min(
      AiriChannelClient.MAX_BACKOFF_MS,
      1000 * 2 ** Math.min(this.reconnectAttempts, 5)
    );
    logger.info(`Reconnecting to AIRI in ${backoff}ms (attempt ${this.reconnectAttempts})`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.shouldClose) this.openSocket();
    }, backoff);
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
