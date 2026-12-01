/**
 * IndexedDB-based offline message queue.
 * Messages are queued here when the user is offline and flushed
 * via Background Sync or on reconnect.
 */

import { openDB } from "./idb";

export interface QueuedMessage {
  id: string;
  sessionId: string;
  content: string;
  clientTempId: string;
  timestamp: number;
  retries: number;
}

const STORE_NAME = "message-queue";
const TOKEN_STORE = "auth-token";

export async function enqueueMessage(
  msg: Omit<QueuedMessage, "retries">
): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).put({ ...msg, retries: 0 });
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function dequeueAll(): Promise<QueuedMessage[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, "readonly");
  return new Promise((resolve, reject) => {
    const request = tx.objectStore(STORE_NAME).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function removeFromQueue(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).delete(id);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getQueueSize(): Promise<number> {
  const db = await openDB();
  const tx = db.transaction(STORE_NAME, "readonly");
  return new Promise((resolve, reject) => {
    const request = tx.objectStore(STORE_NAME).count();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Store auth token in IndexedDB so the service worker can access it */
export async function storeAuthToken(token: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(TOKEN_STORE, "readwrite");
  tx.objectStore(TOKEN_STORE).put({ key: "authToken", value: token });
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Retrieve auth token from IndexedDB (for service worker use) */
export async function getStoredAuthToken(): Promise<string | null> {
  const db = await openDB();
  const tx = db.transaction(TOKEN_STORE, "readonly");
  return new Promise((resolve, reject) => {
    const request = tx.objectStore(TOKEN_STORE).get("authToken");
    request.onsuccess = () => resolve(request.result?.value ?? null);
    request.onerror = () => reject(request.error);
  });
}

/** Clear auth token from IndexedDB */
export async function clearStoredAuthToken(): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(TOKEN_STORE, "readwrite");
  tx.objectStore(TOKEN_STORE).delete("authToken");
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
