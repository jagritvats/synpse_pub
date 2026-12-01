import { SSEWrapper } from "../utils/sse.wrapper";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("SSEConnectionRegistry");

interface RegistryEntry {
  connectionId: string;
  sessionId: string;
  userId: string;
  wrapper: SSEWrapper;
  openedAt: number;
  lastSeenAt: number;
}

const MAX_CONNECTIONS_PER_USER = 5;
const STALE_SWEEP_INTERVAL_MS = 60 * 1000;

class SSEConnectionRegistryService {
  private byConnectionId = new Map<string, RegistryEntry>();
  private bySessionId = new Map<string, string>();

  constructor() {
    setInterval(() => this.cleanupStaleConnections(), STALE_SWEEP_INTERVAL_MS);
  }

  canRegister(sessionId: string, userId: string): { ok: true } | { ok: false; reason: string } {
    const currentUserConnections = this.getUserConnections(userId);
    const existingSessionConnectionId = this.bySessionId.get(sessionId);
    const existingSessionConnection = existingSessionConnectionId
      ? this.byConnectionId.get(existingSessionConnectionId)
      : undefined;

    if (
      !existingSessionConnection &&
      currentUserConnections.length >= MAX_CONNECTIONS_PER_USER
    ) {
      return { ok: false, reason: "Too many active SSE connections" };
    }

    return { ok: true };
  }

  register(sessionId: string, userId: string, wrapper: SSEWrapper): { ok: true; entry: RegistryEntry } | { ok: false; reason: string } {
    const allowed = this.canRegister(sessionId, userId);
    if (allowed.ok === false) {
      return allowed;
    }

    const existingSessionConnectionId = this.bySessionId.get(sessionId);
    const existingSessionConnection = existingSessionConnectionId
      ? this.byConnectionId.get(existingSessionConnectionId)
      : undefined;

    if (existingSessionConnection && existingSessionConnection.userId === userId) {
      existingSessionConnection.wrapper.close();
      this.unregister(existingSessionConnection.connectionId);
    }

    const entry: RegistryEntry = {
      connectionId: `${sessionId}:${Date.now()}:${Math.random().toString(36).slice(2)}`,
      sessionId,
      userId,
      wrapper,
      openedAt: Date.now(),
      lastSeenAt: Date.now(),
    };

    this.byConnectionId.set(entry.connectionId, entry);
    this.bySessionId.set(sessionId, entry.connectionId);
    return { ok: true, entry };
  }

  unregister(connectionId: string): void {
    const entry = this.byConnectionId.get(connectionId);
    if (!entry) {
      return;
    }

    this.byConnectionId.delete(connectionId);
    const current = this.bySessionId.get(entry.sessionId);
    if (current === connectionId) {
      this.bySessionId.delete(entry.sessionId);
    }
  }

  closeSession(sessionId: string): void {
    const connectionId = this.bySessionId.get(sessionId);
    if (!connectionId) {
      return;
    }
    const entry = this.byConnectionId.get(connectionId);
    if (!entry) {
      this.bySessionId.delete(sessionId);
      return;
    }
    entry.wrapper.close();
    this.unregister(connectionId);
  }

  sendToSession(sessionId: string, data: unknown, eventType?: string): void {
    const entry = this.getBySessionId(sessionId);
    if (!entry || entry.wrapper.isClosed()) {
      if (entry) {
        this.unregister(entry.connectionId);
      }
      return;
    }

    entry.lastSeenAt = Date.now();
    entry.wrapper.send(data, eventType);
  }

  hasOpenSession(sessionId: string): boolean {
    const entry = this.getBySessionId(sessionId);
    if (!entry) {
      return false;
    }

    if (entry.wrapper.isClosed()) {
      this.unregister(entry.connectionId);
      return false;
    }

    return true;
  }

  getBySessionId(sessionId: string): RegistryEntry | null {
    const connectionId = this.bySessionId.get(sessionId);
    if (!connectionId) {
      return null;
    }

    return this.byConnectionId.get(connectionId) || null;
  }

  cleanupStaleConnections(): void {
    let cleaned = 0;
    for (const [connectionId, entry] of this.byConnectionId.entries()) {
      if (entry.wrapper.isClosed()) {
        this.unregister(connectionId);
        cleaned += 1;
      }
    }
    if (cleaned > 0) {
      logger.info(`Cleaned up ${cleaned} stale SSE connection(s). Active: ${this.byConnectionId.size}`);
    }
  }

  private getUserConnections(userId: string): RegistryEntry[] {
    return Array.from(this.byConnectionId.values()).filter(
      (entry) => entry.userId === userId && !entry.wrapper.isClosed()
    );
  }
}

export const sseConnectionRegistry = new SSEConnectionRegistryService();
