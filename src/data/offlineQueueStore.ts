/**
 * src/data/offlineQueueStore.ts
 * IndexedDB-backed local queue for offline Sales and Stock Counts ONLY.
 * Gracefully falls back to localStorage or an in-memory Map when IndexedDB is unavailable.
 */
import { OfflineQueuedOperation } from '../domain/types';
import { ALLOWED_OFFLINE_KINDS } from '../domain/offlineQueue';

const DB_NAME = 'iraq_med_offline_db';
const DB_VERSION = 1;
const STORE_NAME = 'operations';
const FALLBACK_STORAGE_KEY = 'iraq_med_offline_queue_fallback_v1';

const memoryFallbackMap = new Map<string, OfflineQueuedOperation>();

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('officeId', 'officeId', { unique: false });
        store.createIndex('clientOpId', 'clientOpId', { unique: true });
        store.createIndex('status', 'status', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

function readFallbackAll(): OfflineQueuedOperation[] {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(FALLBACK_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    }
  } catch {
    // ignore
  }
  return Array.from(memoryFallbackMap.values());
}

function writeFallbackAll(list: OfflineQueuedOperation[]): void {
  memoryFallbackMap.clear();
  for (const item of list) {
    memoryFallbackMap.set(item.id, item);
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(list));
    }
  } catch {
    // ignore
  }
}

export const offlineQueueStore = {
  async listOps(officeId?: string | null): Promise<OfflineQueuedOperation[]> {
    let all: OfflineQueuedOperation[] = [];
    if (hasIndexedDb()) {
      try {
        const db = await openDb();
        all = await new Promise<OfflineQueuedOperation[]>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => reject(req.error);
          tx.oncomplete = () => db.close();
        });
      } catch {
        all = readFallbackAll();
      }
    } else {
      all = readFallbackAll();
    }

    const filtered = officeId ? all.filter((op) => op.officeId === officeId) : all;
    return filtered.sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
  },

  async enqueueOp(op: OfflineQueuedOperation): Promise<void> {
    if (!ALLOWED_OFFLINE_KINDS.includes(op.kind)) {
      throw new Error('وضع عدم الاتصال مخصص لعمليات البيع والجرد المخزني فقط.');
    }

    if (hasIndexedDb()) {
      try {
        const db = await openDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          const checkReq = store.get(op.id);
          checkReq.onsuccess = () => {
            if (!checkReq.result) {
              store.put(op);
            }
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        });
        return;
      } catch {
        // fallback below
      }
    }

    const current = readFallbackAll();
    if (!current.some((x) => x.id === op.id || x.clientOpId === op.clientOpId)) {
      writeFallbackAll([...current, op]);
    }
  },

  async saveMany(ops: OfflineQueuedOperation[]): Promise<void> {
    if (hasIndexedDb()) {
      try {
        const db = await openDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          for (const op of ops) {
            store.put(op);
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        });
        return;
      } catch {
        // fallback below
      }
    }

    const map = new Map(readFallbackAll().map((x) => [x.id, x]));
    for (const op of ops) {
      map.set(op.id, op);
    }
    writeFallbackAll(Array.from(map.values()));
  },

  async removeOp(id: string): Promise<void> {
    if (hasIndexedDb()) {
      try {
        const db = await openDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          store.delete(id);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        });
        return;
      } catch {
        // fallback below
      }
    }

    const next = readFallbackAll().filter((x) => x.id !== id);
    writeFallbackAll(next);
  },

  async clearSynced(officeId?: string | null): Promise<void> {
    const all = await this.listOps(officeId);
    const syncedIds = all.filter((o) => o.status === 'synced').map((o) => o.id);
    for (const id of syncedIds) {
      await this.removeOp(id);
    }
  },
};
