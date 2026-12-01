/// <reference lib="webworker" />
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import {
  CacheFirst,
  NetworkFirst,
  NetworkOnly,
  StaleWhileRevalidate,
  Serwist,
  ExpirationPlugin,
} from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope & typeof globalThis;

// Custom runtime caching rules
const runtimeCaching = [
  // Static resources (CSS, JS, fonts) — stale-while-revalidate
  {
    matcher({ request }: { request: Request }) {
      return (
        request.destination === "style" ||
        request.destination === "script" ||
        request.destination === "font"
      );
    },
    handler: new StaleWhileRevalidate({
      cacheName: "static-resources",
      plugins: [
        new ExpirationPlugin({
          maxEntries: 60,
          maxAgeSeconds: 30 * 24 * 60 * 60,
        }),
      ],
    }),
  },
  // Images — cache first
  {
    matcher({ request }: { request: Request }) {
      return request.destination === "image";
    },
    handler: new CacheFirst({
      cacheName: "images",
      plugins: [
        new ExpirationPlugin({
          maxEntries: 100,
          maxAgeSeconds: 30 * 24 * 60 * 60,
        }),
      ],
    }),
  },
  // SSE connections — NEVER cache (critical)
  {
    matcher({ url }: { url: URL }) {
      return url.pathname.includes("/events");
    },
    handler: new NetworkOnly(),
  },
  // Auth endpoints — never cache
  {
    matcher({ url }: { url: URL }) {
      return (
        url.pathname.includes("/api/auth/") ||
        url.pathname.includes("/auth/")
      );
    },
    handler: new NetworkOnly(),
  },
  // RSC Prefetch — triggered on link hover (App Router prefetch)
  // NetworkFirst: always try server first so deploys are picked up immediately;
  // cache is only an offline fallback. Short TTL because RSC payloads contain
  // build-specific server action IDs that break across deployments.
  {
    matcher({
      request,
      url: { pathname },
      sameOrigin,
    }: {
      request: Request;
      url: URL;
      sameOrigin: boolean;
    }) {
      return (
        request.headers.get("RSC") === "1" &&
        request.headers.get("Next-Router-Prefetch") === "1" &&
        sameOrigin &&
        !pathname.startsWith("/api/")
      );
    },
    handler: new NetworkFirst({
      cacheName: "pages-rsc-prefetch",
      plugins: [
        new ExpirationPlugin({
          maxEntries: 200,
          maxAgeSeconds: 24 * 60 * 60, // 1 day
        }),
      ],
    }),
  },
  // RSC Navigation — triggered on actual page click (App Router navigation)
  {
    matcher({
      request,
      url: { pathname },
      sameOrigin,
    }: {
      request: Request;
      url: URL;
      sameOrigin: boolean;
    }) {
      return (
        request.headers.get("RSC") === "1" &&
        sameOrigin &&
        !pathname.startsWith("/api/")
      );
    },
    handler: new NetworkFirst({
      cacheName: "pages-rsc",
      plugins: [
        new ExpirationPlugin({
          maxEntries: 200,
          maxAgeSeconds: 24 * 60 * 60, // 1 day
        }),
      ],
    }),
  },
  // HTML pages — network first (full page loads / hard refresh)
  {
    matcher({ request }: { request: Request }) {
      return request.destination === "document";
    },
    handler: new NetworkFirst({
      cacheName: "pages",
      plugins: [
        new ExpirationPlugin({
          maxEntries: 30,
          maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days — long cache for offline resilience
        }),
      ],
    }),
  },
];

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  precacheOptions: {
    cleanupOutdatedCaches: true,
  },
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching,
  fallbacks: {
    entries: [
      {
        url: "/offline",
        matcher({ request }) {
          return request.destination === "document";
        },
      },
    ],
  },
});

serwist.addEventListeners();

// Purge build-sensitive caches when a new SW activates (after a deploy).
// RSC payloads and HTML pages contain build-specific server action IDs that
// break with "Failed to find Server Action" if served from a stale cache.
const BUILD_SENSITIVE_CACHES = ["pages-rsc-prefetch", "pages-rsc", "pages", "static-resources"];

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => BUILD_SENSITIVE_CACHES.includes(name))
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.matchAll({ type: "window" }))
      .then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: "SW_UPDATED" });
        }
      })
  );
});

// Proactively cache key pages on SW install so they're available offline
// Uses serwist.handleRequest() to route through runtime caching strategies,
// which also populates RSC payload caches for App Router navigation
const urlsToProactivelyCache = ["/chat", "/login", "/settings/prompt", "/offline"];
self.addEventListener("install", (event: any) => {
  event.waitUntil(
    Promise.all(
      urlsToProactivelyCache.map((url) => {
        try {
          const response = (serwist as any).handleRequest({ request: new Request(url), event });
          return response ? response.catch(() => {}) : Promise.resolve();
        } catch {
          return Promise.resolve();
        }
      })
    )
  );
});

// --- Background Sync: flush offline message queue ---

const DB_NAME = "synapse-offline";

function openIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function getAllFromStore(
  store: IDBObjectStore
): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function getFromStore(
  store: IDBObjectStore,
  key: string
): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function flushMessageQueue() {
  let db: IDBDatabase;
  try {
    db = await openIDB();
  } catch {
    return; // DB not available yet
  }

  // Get auth token from IndexedDB
  let token: string | null = null;
  try {
    const tx = db.transaction("auth-token", "readonly");
    const result = await getFromStore(
      tx.objectStore("auth-token"),
      "authToken"
    );
    token = result?.value ?? null;
  } catch {
    return; // No token store
  }

  if (!token) return;

  // Get queued messages
  let messages: any[];
  try {
    const tx = db.transaction("message-queue", "readonly");
    messages = await getAllFromStore(tx.objectStore("message-queue"));
  } catch {
    return;
  }

  const backendBaseUrl = process.env.NEXT_PUBLIC_EXPRESS_API_BASE_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5000");

  for (const msg of messages) {
    try {
      const response = await fetch(
        `${backendBaseUrl}/api/chat/${msg.sessionId}/message`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            message: msg.content,
            clientTempId: msg.clientTempId,
          }),
        }
      );

      if (response.ok) {
        // Remove from queue
        const deleteTx = db.transaction("message-queue", "readwrite");
        deleteTx.objectStore("message-queue").delete(msg.id);
      } else if (response.status === 429) {
        // Rate limited — keep in queue, will retry on next sync
        break;
      } else if (response.status === 401 || response.status === 403) {
        // Auth failed — preserve queue, notify client to re-authenticate
        const clients = await self.clients.matchAll({ type: "window" });
        for (const client of clients) {
          client.postMessage({
            type: "AUTH_EXPIRED_QUEUE_BLOCKED",
            queueSize: messages.length,
          });
        }
        break;
      }
    } catch {
      // Network error — will retry on next sync
      break;
    }
  }
}

self.addEventListener("sync", (event: any) => {
  if (event.tag === "send-messages") {
    event.waitUntil(flushMessageQueue());
  }
});

// --- Push Notification handlers (Phase 3 — skeleton) ---

self.addEventListener("push", (event: PushEvent) => {
  if (!event.data) return;

  try {
    const data = event.data.json();
    const options: any = {
      body: data.body,
      icon: data.icon || "/icons/icon-192x192.png",
      badge: data.badge || "/icons/icon-72x72.png",
      tag: data.tag || "default",
      renotify: true,
      data: { url: data.url || "/chat" },
      actions: [
        { action: "open", title: "Open" },
        { action: "dismiss", title: "Dismiss" },
      ],
    };
    event.waitUntil(self.registration.showNotification(data.title, options));
  } catch {
    // Invalid push data
  }
});

self.addEventListener("notificationclick", (event: NotificationEvent) => {
  event.notification.close();
  if (event.action === "dismiss") return;

  const url = event.notification.data?.url || "/chat";
  event.waitUntil(
    (self as any).clients
      .matchAll({ type: "window" })
      .then((clients: any[]) => {
        for (const client of clients) {
          if (client.url.includes("/chat") && "focus" in client) {
            return client.focus();
          }
        }
        return (self as any).clients.openWindow(url);
      })
  );
});
