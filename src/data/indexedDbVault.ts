/**
 * src/data/indexedDbVault.ts
 * Native IndexedDB storage vault for large binary-like payloads:
 * - Merchant license files (data URLs up to 5 MB)
 * - Pre-import backup safety snapshots
 * Keeps the main localStorage database compact and resilient.
 * Includes a pure in-memory vault for Node.js tests and repository.runIsolated().
 */
import type { DatabaseSchema } from './repository';
import { secureRandomId } from '../utils/random';

export interface StoredLicenseMeta {
  id: string;
  officeId: string;
  name: string;
  type: string;
  size: number;
  uploadedAt: string;
}

export interface StoredLicenseRecord extends StoredLicenseMeta {
  dataUrl: string;
}

export interface StoredSafetySnapshot {
  scopeKey: string;
  createdAt: string;
  data: DatabaseSchema;
}

export interface VaultAdapter {
  saveLicense(record: Omit<StoredLicenseRecord, 'id'> & { id?: string }): Promise<StoredLicenseMeta>;
  getLicense(officeId: string): Promise<StoredLicenseRecord | null>;
  deleteLicense(officeId: string): Promise<void>;
  saveSnapshot(scopeKey: string, data: DatabaseSchema): Promise<void>;
  getSnapshot(scopeKey: string): Promise<{ createdAt: string; data: DatabaseSchema } | null>;
  deleteSnapshot(scopeKey: string): Promise<void>;
  estimateBytes(): Promise<number>;
  clearAll(): Promise<void>;
}

const IDB_NAME = 'iraq_med_supplies_vault_v1';
const IDB_VERSION = 1;
const STORE_LICENSES = 'licenses';
const STORE_SNAPSHOTS = 'safety_snapshots';

function approxByteSize(value: unknown): number {
  try {
    const str = JSON.stringify(value);
    return new Blob([str]).size;
  } catch {
    try {
      return JSON.stringify(value).length * 2;
    } catch {
      return 0;
    }
  }
}

export function createMemoryVault(): VaultAdapter {
  const licenses = new Map<string, StoredLicenseRecord>();
  const snapshots = new Map<string, StoredSafetySnapshot>();

  return {
    async saveLicense(record) {
      const full: StoredLicenseRecord = {
        id: record.id || secureRandomId('lic'),
        officeId: record.officeId,
        name: record.name,
        type: record.type,
        size: record.size,
        uploadedAt: record.uploadedAt,
        dataUrl: record.dataUrl,
      };
      licenses.set(full.officeId, full);
      return {
        id: full.id,
        officeId: full.officeId,
        name: full.name,
        type: full.type,
        size: full.size,
        uploadedAt: full.uploadedAt,
      };
    },
    async getLicense(officeId) {
      const hit = licenses.get(officeId);
      return hit ? { ...hit } : null;
    },
    async deleteLicense(officeId) {
      licenses.delete(officeId);
    },
    async saveSnapshot(scopeKey, data) {
      snapshots.set(scopeKey, {
        scopeKey,
        createdAt: new Date().toISOString(),
        data: JSON.parse(JSON.stringify(data)),
      });
    },
    async getSnapshot(scopeKey) {
      const hit = snapshots.get(scopeKey);
      if (!hit) return null;
      return {
        createdAt: hit.createdAt,
        data: JSON.parse(JSON.stringify(hit.data)),
      };
    },
    async deleteSnapshot(scopeKey) {
      snapshots.delete(scopeKey);
    },
    async estimateBytes() {
      let total = 0;
      for (const lic of licenses.values()) total += approxByteSize(lic);
      for (const snap of snapshots.values()) total += approxByteSize(snap);
      return total;
    },
    async clearAll() {
      licenses.clear();
      snapshots.clear();
    },
  };
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_LICENSES)) {
        db.createObjectStore(STORE_LICENSES, { keyPath: 'officeId' });
      }
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'scopeKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function createIndexedDbVault(): VaultAdapter {
  const fallback = createMemoryVault();

  const withStore = async <T>(
    storeName: string,
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>
  ): Promise<T> => {
    const db = await openVaultDb();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = run(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
      });
    } finally {
      db.close();
    }
  };

  return {
    async saveLicense(record) {
      const full: StoredLicenseRecord = {
        id: record.id || secureRandomId('lic'),
        officeId: record.officeId,
        name: record.name,
        type: record.type,
        size: record.size,
        uploadedAt: record.uploadedAt,
        dataUrl: record.dataUrl,
      };
      await fallback.saveLicense(full);
      try {
        await withStore(STORE_LICENSES, 'readwrite', (store) => store.put(full));
      } catch (err) {
        console.warn('IndexedDB license write failed; using memory fallback:', err);
      }
      return {
        id: full.id,
        officeId: full.officeId,
        name: full.name,
        type: full.type,
        size: full.size,
        uploadedAt: full.uploadedAt,
      };
    },
    async getLicense(officeId) {
      try {
        const res = await withStore<StoredLicenseRecord | undefined>(
          STORE_LICENSES,
          'readonly',
          (store) => store.get(officeId)
        );
        if (res) return res;
      } catch {
        // Fallback to memory cache
      }
      return fallback.getLicense(officeId);
    },
    async deleteLicense(officeId) {
      await fallback.deleteLicense(officeId);
      try {
        await withStore(STORE_LICENSES, 'readwrite', (store) => store.delete(officeId));
      } catch {
        // ignore
      }
    },
    async saveSnapshot(scopeKey, data) {
      const payload: StoredSafetySnapshot = {
        scopeKey,
        createdAt: new Date().toISOString(),
        data: JSON.parse(JSON.stringify(data)),
      };
      await fallback.saveSnapshot(scopeKey, data);
      try {
        await withStore(STORE_SNAPSHOTS, 'readwrite', (store) => store.put(payload));
      } catch (err) {
        console.warn('IndexedDB safety snapshot write failed; keeping in memory:', err);
      }
    },
    async getSnapshot(scopeKey) {
      try {
        const res = await withStore<StoredSafetySnapshot | undefined>(
          STORE_SNAPSHOTS,
          'readonly',
          (store) => store.get(scopeKey)
        );
        if (res && res.data) {
          return { createdAt: res.createdAt, data: res.data };
        }
      } catch {
        // Fallback to memory
      }
      return fallback.getSnapshot(scopeKey);
    },
    async deleteSnapshot(scopeKey) {
      await fallback.deleteSnapshot(scopeKey);
      try {
        await withStore(STORE_SNAPSHOTS, 'readwrite', (store) => store.delete(scopeKey));
      } catch {
        // ignore
      }
    },
    async estimateBytes() {
      try {
        const db = await openVaultDb();
        try {
          const readAll = (name: string) =>
            new Promise<unknown[]>((resolve, reject) => {
              const tx = db.transaction(name, 'readonly');
              const req = tx.objectStore(name).getAll();
              req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
              req.onerror = () => reject(req.error);
            });
          const [lics, snaps] = await Promise.all([readAll(STORE_LICENSES), readAll(STORE_SNAPSHOTS)]);
          let total = 0;
          for (const item of lics) total += approxByteSize(item);
          for (const item of snaps) total += approxByteSize(item);
          return total;
        } finally {
          db.close();
        }
      } catch {
        return fallback.estimateBytes();
      }
    },
    async clearAll() {
      await fallback.clearAll();
      try {
        const db = await openVaultDb();
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction([STORE_LICENSES, STORE_SNAPSHOTS], 'readwrite');
            tx.objectStore(STORE_LICENSES).clear();
            tx.objectStore(STORE_SNAPSHOTS).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
        } finally {
          db.close();
        }
      } catch {
        // ignore
      }
    },
  };
}

let activeVault: VaultAdapter =
  typeof indexedDB !== 'undefined' ? createIndexedDbVault() : createMemoryVault();

export function getActiveVault(): VaultAdapter {
  return activeVault;
}

export function swapActiveVault(next: VaultAdapter): VaultAdapter {
  const prev = activeVault;
  activeVault = next;
  return prev;
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  const b64 = (comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl).replace(/\s+/g, '');
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

export const LOCAL_STORAGE_QUOTA_BYTES = 5 * 1024 * 1024; // 5 MiB conservative estimate

export interface StorageUsageSummary {
  localStorageUsedBytes: number;
  localStorageQuotaBytes: number;
  localStoragePercent: number;
  indexedDbUsedBytes: number;
  browserQuotaBytes: number | null;
  browserUsedBytes: number | null;
  warning: boolean;
}

export async function getStorageUsageSummary(): Promise<StorageUsageSummary> {
  let localStorageUsedBytes = 0;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (!k) continue;
        const v = window.localStorage.getItem(k) || '';
        localStorageUsedBytes += (k.length + v.length) * 2;
      }
    }
  } catch {
    localStorageUsedBytes = 0;
  }

  const indexedDbUsedBytes = await activeVault.estimateBytes();
  let browserQuotaBytes: number | null = null;
  let browserUsedBytes: number | null = null;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (typeof est.quota === 'number' && est.quota > 0) browserQuotaBytes = est.quota;
      if (typeof est.usage === 'number' && est.usage >= 0) browserUsedBytes = est.usage;
    }
  } catch {
    // ignore
  }

  const localStoragePercent = Math.min(
    100,
    Math.round((localStorageUsedBytes / LOCAL_STORAGE_QUOTA_BYTES) * 100)
  );
  return {
    localStorageUsedBytes,
    localStorageQuotaBytes: LOCAL_STORAGE_QUOTA_BYTES,
    localStoragePercent,
    indexedDbUsedBytes,
    browserQuotaBytes,
    browserUsedBytes,
    warning: localStoragePercent >= 70,
  };
}
