/**
 * Generic offline cache utility using IndexedDB.
 * Cache-aside pattern: cache on success, read on failure.
 */

import { openDB } from "./idb";

interface CacheEntry {
  key: string;
  value: any;
  updatedAt: number;
}

/** Store a value in an IndexedDB object store */
export async function cacheSet(
  store: string,
  key: string,
  value: any
): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put({
      key,
      value,
      updatedAt: Date.now(),
    } satisfies CacheEntry);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) {
    console.warn(`Failed to cache ${key} in ${store}:`, e);
  }
}

/** Retrieve a cached value from an IndexedDB object store */
export async function cacheGet<T>(
  store: string,
  key: string
): Promise<T | null> {
  try {
    const db = await openDB();
    const tx = db.transaction(store, "readonly");
    return new Promise((resolve, reject) => {
      const request = tx.objectStore(store).get(key);
      request.onsuccess = () => {
        const entry = request.result as CacheEntry | undefined;
        resolve(entry ? (entry.value as T) : null);
      };
      request.onerror = () => reject(request.error);
    });
  } catch (e) {
    console.warn(`Failed to read ${key} from ${store}:`, e);
    return null;
  }
}

/** Retrieve all cached values from an IndexedDB object store */
export async function cacheGetAll<T>(store: string): Promise<T[]> {
  try {
    const db = await openDB();
    const tx = db.transaction(store, "readonly");
    return new Promise((resolve, reject) => {
      const request = tx.objectStore(store).getAll();
      request.onsuccess = () => {
        const entries = request.result as CacheEntry[];
        resolve(entries.map((e) => e.value as T));
      };
      request.onerror = () => reject(request.error);
    });
  } catch (e) {
    console.warn(`Failed to read all from ${store}:`, e);
    return [];
  }
}
