/**
 * src/data/repository.ts
 * Repository and storage adapters for "سوق المستلزمات الطبية".
 *
 * Guarantees:
 * - LocalStorageAdapter.save NEVER swallows errors: throws AppError('STORAGE_FULL')
 *   and leaves existing stored data untouched (rollback).
 * - LocalStorageAdapter.load NEVER falls back to seed data on JSON parse errors or
 *   missing required fields: copies raw text to corrupt_<timestamp> and throws STORAGE_CORRUPT.
 * - Strips office.licenseDataUrl from the main database (stored in IndexedDB vault).
 * - Pre-import backup safety snapshots live in IndexedDB vault.
 * - repository.runIsolated(fn) swaps to an in-memory adapter + vault + session/rate-limiter
 *   snapshot and restores everything afterwards without touching localStorage.
 */
import {
  Account,
  AppError,
  AuditLog,
  Batch,
  ClosingRecord,
  EmployeePayrollProfile,
  Expense,
  GeneralOffer,
  InstallmentPlan,
  Invoice,
  JournalEntry,
  MarketChatMessage,
  MarketFavorite,
  MarketOrder,
  Notification,
  Offer,
  Office,
  OrderComplaint,
  Party,
  Payment,
  PayrollRun,
  Period,
  Product,
  PurchaseRequest,
  Quotation,
  RecurringExpense,
  ReturnNote,
  StockCount,
  StockMovement,
  StockTransfer,
  SupplierDue,
  SuspiciousAlert,
  User,
  Warehouse,
} from '../domain/types';
import { createInitialSeedData } from './seed';
import { generateQrToken } from '../domain/closingAndReports';
import {
  createMemoryVault,
  estimateDataUrlBytes,
  getActiveVault,
  swapActiveVault,
  VaultAdapter,
} from './indexedDbVault';
import { secureRandomId } from '../utils/random';

export * from '../domain/types';

export interface DatabaseSchema {
  _version?: number;
  offices: Office[];
  users: User[];
  warehouses: Warehouse[];
  products: Product[];
  batches: Batch[];
  stockMovements: StockMovement[];
  parties: Party[];
  invoices: Invoice[];
  payments: Payment[];
  accounts: Account[];
  journalEntries: JournalEntry[];
  expenses: Expense[];
  notifications: Notification[];
  auditLogs: AuditLog[];
  periods: Period[];
  purchaseRequests: PurchaseRequest[];
  offers: Offer[];
  generalOffers: GeneralOffer[];
  marketOrders: MarketOrder[];
  marketChats: MarketChatMessage[];
  marketFavorites: MarketFavorite[];
  orderComplaints: OrderComplaint[];
  quotations: Quotation[];
  returnNotes: ReturnNote[];
  supplierDues: SupplierDue[];
  installmentPlans: InstallmentPlan[];
  recurringExpenses: RecurringExpense[];
  payrollProfiles: EmployeePayrollProfile[];
  payrollRuns: PayrollRun[];
  closings: ClosingRecord[];
  stockCounts: StockCount[];
  stockTransfers: StockTransfer[];
  suspiciousAlerts: SuspiciousAlert[];
}

export interface StorageAdapter {
  load: () => DatabaseSchema;
  save: (d: DatabaseSchema, expectedVersion?: number) => void;
  reset: () => DatabaseSchema;
}

export interface CorruptBackupInfo {
  corruptKey: string;
  rawText: string;
  reason: string;
  detectedAt: string;
}

export const STORAGE_KEY = 'iraq_med_supplies_step1_db';
export const STORAGE_FULL_MESSAGE_AR =
  'تعذر حفظ البيانات: مساحة التخزين ممتلئة. صدّر نسخة احتياطية الآن';
const LEGACY_SAFETY_SNAPSHOT_KEY = 'iraq_med_supplies_pre_import_snapshot';

const REQUIRED_SCHEMA_ARRAY_KEYS: Array<keyof DatabaseSchema> = [
  'offices',
  'users',
  'warehouses',
  'products',
  'batches',
  'stockMovements',
  'parties',
  'invoices',
  'payments',
  'accounts',
  'journalEntries',
  'expenses',
  'notifications',
  'auditLogs',
  'periods',
];

let lastCorruptInfo: CorruptBackupInfo | null = null;
const storageErrorListeners = new Set<(err: AppError) => void>();

function notifyStorageError(err: AppError): void {
  for (const fn of storageErrorListeners) {
    try {
      fn(err);
    } catch {
      // ignore subscriber error
    }
  }
}

export function createEmptyValidSchema(): DatabaseSchema {
  return {
    _version: 1,
    offices: [],
    users: [],
    warehouses: [],
    products: [],
    batches: [],
    stockMovements: [],
    parties: [],
    invoices: [],
    payments: [],
    accounts: [],
    journalEntries: [],
    expenses: [],
    notifications: [],
    auditLogs: [],
    periods: [],
    purchaseRequests: [],
    offers: [],
    generalOffers: [],
    marketOrders: [],
    marketChats: [],
    marketFavorites: [],
    orderComplaints: [],
    quotations: [],
    returnNotes: [],
    supplierDues: [],
    installmentPlans: [],
    recurringExpenses: [],
    payrollProfiles: [],
    payrollRuns: [],
    closings: [],
    stockCounts: [],
    stockTransfers: [],
    suspiciousAlerts: [],
  };
}

/**
 * Strip heavy licenseDataUrl fields before writing to the main database store.
 * Returns a clean copy and any legacy data URLs discovered for IndexedDB migration.
 */
function stripLicenseDataUrls(data: DatabaseSchema): {
  cleaned: DatabaseSchema;
  extracted: Array<{ officeId: string; name: string; type: string; size: number; uploadedAt: string; dataUrl: string }>;
} {
  const extracted: Array<{
    officeId: string;
    name: string;
    type: string;
    size: number;
    uploadedAt: string;
    dataUrl: string;
  }> = [];

  let changed = false;
  const offices = (data.offices || []).map((office) => {
    if (!office.licenseDataUrl) return office;
    changed = true;
    const mimeMatch = office.licenseDataUrl.match(/^data:([^;]+);base64,/i);
    const type = office.licenseFileType || (mimeMatch ? mimeMatch[1].toLowerCase() : 'application/octet-stream');
    const size = office.licenseFileSize || estimateDataUrlBytes(office.licenseDataUrl);
    const fileId = office.licenseFileId || secureRandomId('lic');
    extracted.push({
      officeId: office.id,
      name: office.licenseFile || 'license.bin',
      type,
      size,
      uploadedAt: office.licenseUploadedAt || new Date().toISOString(),
      dataUrl: office.licenseDataUrl,
    });
    const copy: Office = {
      ...office,
      licenseFileId: fileId,
      licenseFileType: type,
      licenseFileSize: size,
    };
    delete copy.licenseDataUrl;
    return copy;
  });

  return {
    cleaned: changed ? { ...data, offices } : data,
    extracted,
  };
}

function validateLoadedSchema(parsed: unknown): { valid: boolean; reason?: string } {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, reason: 'بنية البيانات المخزنة ليست كائناً صالحاً.' };
  }
  const obj = parsed as Record<string, unknown>;
  for (const key of REQUIRED_SCHEMA_ARRAY_KEYS) {
    if (!Array.isArray(obj[key])) {
      return { valid: false, reason: `الحقل الأساسي "${key}" مفقود أو تالف في قاعدة البيانات.` };
    }
  }
  return { valid: true };
}

function quarantineCorruptRaw(
  raw: string,
  reason: string,
  storage?: StorageLike | null
): CorruptBackupInfo {
  const corruptKey = `corrupt_${Date.now()}`;
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined' && window.localStorage
          ? window.localStorage
          : null;
    if (target) {
      target.setItem(corruptKey, raw);
    }
  } catch {
    // Still retain raw text in memory for immediate download
  }
  const info: CorruptBackupInfo = {
    corruptKey,
    rawText: raw,
    reason,
    detectedAt: new Date().toISOString(),
  };
  lastCorruptInfo = info;
  return info;
}

class MemoryStorageAdapter implements StorageAdapter {
  private data: DatabaseSchema;

  constructor(initialData?: DatabaseSchema) {
    const raw = initialData ? JSON.parse(JSON.stringify(initialData)) : createInitialSeedData();
    this.data = stripLicenseDataUrls(raw).cleaned;
    if (typeof this.data._version !== 'number') {
      this.data._version = 1;
    }
  }

  load(): DatabaseSchema {
    return JSON.parse(JSON.stringify(this.data));
  }

  save(data: DatabaseSchema, expectedVersion?: number): void {
    const currentVersion = typeof this.data._version === 'number' ? this.data._version : 1;
    if (expectedVersion !== undefined && currentVersion !== expectedVersion) {
      throw new AppError(
        'CONCURRENT_MODIFICATION',
        'تم تعديل البيانات من نافذة أو تبويب آخر قبل حفظ هذه التعديلات. يرجى تحديث الصفحة والمحاولة مجدداً.'
      );
    }
    const { cleaned } = stripLicenseDataUrls(JSON.parse(JSON.stringify(data)));
    cleaned._version = currentVersion + 1;
    this.data = cleaned;
  }

  reset(): DatabaseSchema {
    this.data = createInitialSeedData();
    this.data._version = 1;
    return JSON.parse(JSON.stringify(this.data));
  }
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export class LocalStorageAdapter implements StorageAdapter {
  private readonly getStorage: () => StorageLike | null;

  constructor(storageProvider?: () => StorageLike | null) {
    this.getStorage =
      storageProvider ||
      (() => (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null));
  }

  load(): DatabaseSchema {
    const storage = this.getStorage();
    if (!storage) {
      const s = createInitialSeedData();
      s._version = 1;
      return s;
    }

    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) {
      const seed = createInitialSeedData();
      seed._version = 1;
      this.save(seed);
      lastCorruptInfo = null;
      return seed;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      const info = quarantineCorruptRaw(raw, 'تعذر تحليل ملف قاعدة البيانات المحلية (JSON تالف).', storage);
      const err = new AppError(
        'STORAGE_CORRUPT',
        `تم اكتشاف تلف في البيانات المخزنة محلياً. تم حفظ نسخة خام احتياطياً تحت المفتاح "${info.corruptKey}".`
      );
      notifyStorageError(err);
      throw err;
    }

    const validation = validateLoadedSchema(parsed);
    if (!validation.valid) {
      const info = quarantineCorruptRaw(
        raw,
        validation.reason || 'بنية قاعدة البيانات غير مكتملة.',
        storage
      );
      const err = new AppError(
        'STORAGE_CORRUPT',
        `بيانات التخزين المحلي ناقصة أو تالفة (${info.reason}). تم حفظ نسخة خام تحت "${info.corruptKey}".`
      );
      notifyStorageError(err);
      throw err;
    }

    lastCorruptInfo = null;
    const obj = parsed as DatabaseSchema;
    let backfilledQr = false;
    const normalizedInvoices = obj.invoices.map((inv: Invoice) => {
      if (!inv.qrToken) {
        backfilledQr = true;
        return { ...inv, qrToken: generateQrToken() };
      }
      return inv;
    });

    const hydratedRaw: DatabaseSchema = {
      ...obj,
      _version: typeof obj._version === 'number' ? obj._version : 1,
      invoices: normalizedInvoices,
      purchaseRequests: Array.isArray(obj.purchaseRequests) ? obj.purchaseRequests : [],
      offers: Array.isArray(obj.offers) ? obj.offers : [],
      generalOffers: Array.isArray(obj.generalOffers) ? obj.generalOffers : [],
      marketOrders: Array.isArray(obj.marketOrders) ? obj.marketOrders : [],
      marketChats: Array.isArray(obj.marketChats) ? obj.marketChats : [],
      marketFavorites: Array.isArray(obj.marketFavorites) ? obj.marketFavorites : [],
      orderComplaints: Array.isArray(obj.orderComplaints) ? obj.orderComplaints : [],
      quotations: Array.isArray(obj.quotations) ? obj.quotations : [],
      returnNotes: Array.isArray(obj.returnNotes) ? obj.returnNotes : [],
      supplierDues: Array.isArray(obj.supplierDues) ? obj.supplierDues : [],
      installmentPlans: Array.isArray(obj.installmentPlans) ? obj.installmentPlans : [],
      recurringExpenses: Array.isArray(obj.recurringExpenses) ? obj.recurringExpenses : [],
      payrollProfiles: Array.isArray(obj.payrollProfiles) ? obj.payrollProfiles : [],
      payrollRuns: Array.isArray(obj.payrollRuns) ? obj.payrollRuns : [],
      closings: Array.isArray(obj.closings) ? obj.closings : [],
      stockCounts: Array.isArray(obj.stockCounts) ? obj.stockCounts : [],
      stockTransfers: Array.isArray(obj.stockTransfers) ? obj.stockTransfers : [],
      suspiciousAlerts: Array.isArray(obj.suspiciousAlerts) ? obj.suspiciousAlerts : [],
    };

    const { cleaned, extracted } = stripLicenseDataUrls(hydratedRaw);
    if (extracted.length > 0) {
      // Asynchronously migrate any legacy license data URLs into IndexedDB vault
      const vault = getActiveVault();
      for (const item of extracted) {
        const office = cleaned.offices.find((o) => o.id === item.officeId);
        void vault.saveLicense({ ...item, id: office?.licenseFileId }).catch(() => {});
      }
      try {
        this.save(cleaned);
      } catch {
        // Don't block read if quota prevents stripping write right now
      }
    } else if (backfilledQr) {
      this.save(cleaned);
    }

    return cleaned;
  }

  save(data: DatabaseSchema, expectedVersion?: number): void {
    const storage = this.getStorage();
    if (!storage) {
      return;
    }

    let currentVersion = 1;
    const existingRaw = storage.getItem(STORAGE_KEY);
    if (existingRaw) {
      try {
        const parsed = JSON.parse(existingRaw);
        currentVersion = typeof parsed._version === 'number' ? parsed._version : 1;
      } catch {
        throw new AppError(
          'STORAGE_CORRUPT',
          'تعذر حفظ البيانات لأن قاعدة البيانات المحلية الحالية تالفة. يرجى استعادة نسخة احتياطية.'
        );
      }
    }

    if (expectedVersion !== undefined && existingRaw && currentVersion !== expectedVersion) {
      throw new AppError(
        'CONCURRENT_MODIFICATION',
        'تم تعديل البيانات من نافذة أو تبويب آخر قبل حفظ هذه التعديلات. يرجى تحديث الصفحة والمحاولة مجدداً.'
      );
    }

    const { cleaned } = stripLicenseDataUrls(data);
    const next: DatabaseSchema = {
      ...cleaned,
      _version: currentVersion + 1,
    };

    let serialized: string;
    try {
      serialized = JSON.stringify(next);
    } catch {
      const err = new AppError('STORAGE_FULL', STORAGE_FULL_MESSAGE_AR);
      notifyStorageError(err);
      throw err;
    }

    try {
      storage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Rollback is automatic because existingRaw in localStorage was never overwritten
      const err = new AppError('STORAGE_FULL', STORAGE_FULL_MESSAGE_AR);
      notifyStorageError(err);
      throw err;
    }
  }

  reset(): DatabaseSchema {
    const seed = createInitialSeedData();
    seed._version = 1;
    const storage = this.getStorage();
    if (storage) {
      storage.removeItem(STORAGE_KEY);
      storage.removeItem(LEGACY_SAFETY_SNAPSHOT_KEY);
    }
    lastCorruptInfo = null;
    this.save(seed);
    void getActiveVault().clearAll().catch(() => {});
    return seed;
  }
}

// Global active store (swappable safely inside runIsolated)
let activeAdapter: StorageAdapter =
  typeof window !== 'undefined' && window.localStorage
    ? new LocalStorageAdapter()
    : new MemoryStorageAdapter();

// Isolation hooks registered by services layer so runIsolated isolates session & rate-limiters
interface IsolationHooks {
  captureState: () => unknown;
  restoreState: (snapshot: unknown) => void;
  resetState: () => void;
}

let isolationHooks: IsolationHooks | null = null;
let isolationDepth = 0;

export const repository = {
  getSnapshot(): DatabaseSchema {
    return activeAdapter.load();
  },

  commit(data: DatabaseSchema, expectedVersion?: number): void {
    activeAdapter.save(data, expectedVersion);
  },

  reset(): DatabaseSchema {
    return activeAdapter.reset();
  },

  registerIsolationHooks(hooks: IsolationHooks): void {
    isolationHooks = hooks;
  },

  isIsolated(): boolean {
    return isolationDepth > 0;
  },

  /**
   * Executes fn inside a completely isolated in-memory database, IndexedDB vault,
   * session state, and rate-limiter state. Always restores live state in finally.
   * NEVER writes to localStorage or real IndexedDB.
   */
  async runIsolated<T>(
    fn: () => Promise<T> | T,
    options?: { initialData?: DatabaseSchema; adapter?: StorageAdapter }
  ): Promise<T> {
    const prevAdapter = activeAdapter;
    const prevVault = swapActiveVault(createMemoryVault());
    const prevCorrupt = lastCorruptInfo;
    const prevServiceState = isolationHooks ? isolationHooks.captureState() : null;

    activeAdapter = options?.adapter || new MemoryStorageAdapter(options?.initialData);
    isolationDepth += 1;
    if (isolationHooks) {
      isolationHooks.resetState();
    }

    try {
      return await fn();
    } finally {
      isolationDepth -= 1;
      activeAdapter = prevAdapter;
      swapActiveVault(prevVault);
      lastCorruptInfo = prevCorrupt;
      if (isolationHooks) {
        isolationHooks.restoreState(prevServiceState);
      }
    }
  },

  subscribeStorageError(listener: (err: AppError) => void): () => void {
    storageErrorListeners.add(listener);
    return () => {
      storageErrorListeners.delete(listener);
    };
  },

  getCorruptBackupInfo(): CorruptBackupInfo | null {
    return lastCorruptInfo ? { ...lastCorruptInfo } : null;
  },

  clearCorruptState(): void {
    lastCorruptInfo = null;
  },

  restoreRawDatabase(data: DatabaseSchema): void {
    const { cleaned } = stripLicenseDataUrls(data);
    cleaned._version = 1;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
      } catch {
        const err = new AppError('STORAGE_FULL', STORAGE_FULL_MESSAGE_AR);
        notifyStorageError(err);
        throw err;
      }
    } else {
      activeAdapter.save(cleaned);
    }
    lastCorruptInfo = null;
  },

  startEmptyDatabase(): void {
    const empty = createEmptyValidSchema();
    this.restoreRawDatabase(empty);
  },

  // IndexedDB Vault helpers for licenses and safety snapshots
  getVault(): VaultAdapter {
    return getActiveVault();
  },

  async saveBackupSafetySnapshot(scopeKey: string, data: DatabaseSchema): Promise<void> {
    const { cleaned } = stripLicenseDataUrls(data);
    await getActiveVault().saveSnapshot(scopeKey, cleaned);
    // Clean up legacy localStorage safety snapshot key if present
    try {
      if (typeof window !== 'undefined' && window.localStorage && isolationDepth === 0) {
        window.localStorage.removeItem(LEGACY_SAFETY_SNAPSHOT_KEY);
      }
    } catch {
      // ignore
    }
  },

  async getBackupSafetySnapshot(
    scopeKey: string
  ): Promise<{ createdAt: string; data: DatabaseSchema } | null> {
    const fromVault = await getActiveVault().getSnapshot(scopeKey);
    if (fromVault) return fromVault;

    // One-time migration if legacy snapshot exists in localStorage
    if (isolationDepth === 0) {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          const raw = window.localStorage.getItem(LEGACY_SAFETY_SNAPSHOT_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.scopeKey === scopeKey && parsed.data) {
              await getActiveVault().saveSnapshot(scopeKey, parsed.data);
              window.localStorage.removeItem(LEGACY_SAFETY_SNAPSHOT_KEY);
              return { createdAt: parsed.createdAt, data: parsed.data };
            }
          }
        }
      } catch {
        // ignore
      }
    }
    return null;
  },

  async clearBackupSafetySnapshot(scopeKey?: string): Promise<void> {
    if (scopeKey) {
      await getActiveVault().deleteSnapshot(scopeKey);
    }
    try {
      if (typeof window !== 'undefined' && window.localStorage && isolationDepth === 0) {
        window.localStorage.removeItem(LEGACY_SAFETY_SNAPSHOT_KEY);
      }
    } catch {
      // ignore
    }
  },

  /**
   * Create an isolated, pristine in-memory repository instance for testing
   */
  createIsolatedInstance(): {
    getSnapshot: () => DatabaseSchema;
    commit: (d: DatabaseSchema, expectedVersion?: number) => void;
    reset: () => DatabaseSchema;
  } {
    const mem = new MemoryStorageAdapter();
    return {
      getSnapshot: () => mem.load(),
      commit: (d: DatabaseSchema, expectedVersion?: number) => mem.save(d, expectedVersion),
      reset: () => mem.reset(),
    };
  },
};
