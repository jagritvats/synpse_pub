/**
 * IndexedDB cache for conversations (threads + messages).
 * Enables offline reading of previously viewed chats.
 */

import type { Message, Thread } from "@/types/types";
import { openDB } from "./idb";

const THREADS_STORE = "cached-threads";
const MESSAGES_STORE = "cached-messages";

export async function cacheThreads(threads: Thread[]): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(THREADS_STORE, "readwrite");
    const store = tx.objectStore(THREADS_STORE);
    for (const thread of threads) {
      store.put({ ...thread, messages: undefined }); // Don't cache messages in thread object
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) {
    console.warn("Failed to cache threads:", e);
  }
}

export async function getCachedThreads(): Promise<Thread[]> {
  try {
    const db = await openDB();
    const tx = db.transaction(THREADS_STORE, "readonly");
    return new Promise((resolve, reject) => {
      const req = tx.objectStore(THREADS_STORE).getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn("Failed to get cached threads:", e);
    return [];
  }
}

export async function cacheMessages(
  sessionId: string,
  messages: Message[]
): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(MESSAGES_STORE, "readwrite");
    const store = tx.objectStore(MESSAGES_STORE);
    for (const msg of messages) {
      store.put({ ...msg, sessionId });
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) {
    console.warn("Failed to cache messages:", e);
  }
}

export async function getCachedMessages(
  sessionId: string
): Promise<Message[]> {
  try {
    const db = await openDB();
    const tx = db.transaction(MESSAGES_STORE, "readonly");
    const index = tx.objectStore(MESSAGES_STORE).index("sessionId");
    return new Promise((resolve, reject) => {
      const req = index.getAll(sessionId);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn("Failed to get cached messages:", e);
    return [];
  }
}
