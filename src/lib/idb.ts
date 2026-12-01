/**
 * Shared IndexedDB connection for all offline stores.
 * Single source of truth for DB version and store creation.
 */

const DB_NAME = "synapse-offline";
const DB_VERSION = 3;

export function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      // v1 stores
      if (!db.objectStoreNames.contains("message-queue")) {
        db.createObjectStore("message-queue", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("auth-token")) {
        db.createObjectStore("auth-token", { keyPath: "key" });
      }
      // v2 stores
      if (!db.objectStoreNames.contains("cached-threads")) {
        db.createObjectStore("cached-threads", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("cached-messages")) {
        const store = db.createObjectStore("cached-messages", {
          keyPath: "id",
        });
        store.createIndex("sessionId", "sessionId", { unique: false });
      }
      // v3 stores — offline cache for settings, companion state, app config
      if (!db.objectStoreNames.contains("user-state")) {
        db.createObjectStore("user-state", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("companion-state")) {
        db.createObjectStore("companion-state", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("app-config")) {
        db.createObjectStore("app-config", { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
