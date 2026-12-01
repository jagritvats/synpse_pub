import { EXPRESS_API_BASE_URL, getAuthTokenSafe } from "./api-client";
import type { SocialMessage } from "./social-api";

export type SocialStreamHandlers = {
  onMessage?: (message: SocialMessage) => void;
  onSent?: (message: SocialMessage) => void;
  onOpen?: () => void;
  onError?: () => void;
};

/**
 * Open an SSE stream for real-time social message delivery.
 * Returns a disconnect function that also cancels reconnection.
 *
 * Auto-reconnects with exponential backoff (cap 30s).
 */
export function openSocialStream(handlers: SocialStreamHandlers): () => void {
  let source: EventSource | null = null;
  let cancelled = false;
  let backoffMs = 1000;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    if (cancelled) return;
    const token = getAuthTokenSafe();
    if (!token) {
      handlers.onError?.();
      return;
    }

    const url = `${EXPRESS_API_BASE_URL}/api/social/messages/stream?token=${encodeURIComponent(token)}`;
    source = new EventSource(url);

    source.addEventListener("open", () => {
      backoffMs = 1000;
      handlers.onOpen?.();
    });

    source.addEventListener("message:new", (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data);
        if (data?.message) handlers.onMessage?.(data.message);
      } catch {
        // ignore malformed payloads
      }
    });

    source.addEventListener("message:sent", (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data);
        if (data?.message) handlers.onSent?.(data.message);
      } catch {
        // ignore
      }
    });

    source.addEventListener("error", () => {
      handlers.onError?.();
      if (source) {
        source.close();
        source = null;
      }
      if (cancelled) return;
      reconnectTimer = setTimeout(() => {
        connect();
      }, backoffMs);
      backoffMs = Math.min(backoffMs * 2, 30000);
    });
  };

  connect();

  return () => {
    cancelled = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (source) {
      source.close();
      source = null;
    }
  };
}
