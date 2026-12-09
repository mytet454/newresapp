/**
 * src/data/repository.ts
 * Repository and storage adapters for "سوق المستلزمات الطبية".
 * Persists in localStorage with graceful in-memory fallback.
 * Supports isolated in-memory instances for self-tests.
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

export const STORAGE_KEY = 'iraq_med_supplies_step1_db';
const SAFETY_SNAPSHOT_KEY = 'iraq_med_supplies_pre_import_snapshot';

let memorySafetySnapshot: { createdAt: string; scopeKey: string; data: DatabaseSchema } | null = null;

class MemoryStorageAdapter {
  private data: DatabaseSchema;

  constructor(initialData?: DatabaseSchema) {
    this.data = initialData ? JSON.parse(JSON.stringify(initialData)) : createInitialSeedData();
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
    const next = JSON.parse(JSON.stringify(data));
    next._version = currentVersion + 1;
    this.data = next;
  }

  reset(): DatabaseSchema {
    this.data = createInitialSeedData();
    this.data._version = 1;
    return JSON.parse(JSON.stringify(this.data));
  }
}

class LocalStorageAdapter {
  load(): DatabaseSchema {
    try {
      if (typeof window === 'undefined' || !window.localStorage) {
        const s = createInitialSeedData();
        s._version = 1;
        return s;
      }
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const seed = createInitialSeedData();
        seed._version = 1;
        this.save(seed);
        return seed;
      }
      const parsed = JSON.parse(raw);
      let backfilledQr = false;
      const normalizedInvoices = Array.isArray(parsed.invoices)
        ? parsed.invoices.map((inv: Invoice) => {
            if (!inv.qrToken) {
              backfilledQr = true;
              return { ...inv, qrToken: generateQrToken() };
            }
            return inv;
          })
        : [];
      const hydrated: DatabaseSchema = {
        ...parsed,
        _version: typeof parsed._version === 'number' ? parsed._version : 1,
        invoices: normalizedInvoices,
        purchaseRequests: Array.isArray(parsed.purchaseRequests) ? parsed.purchaseRequests : [],
        offers: Array.isArray(parsed.offers) ? parsed.offers : [],
        generalOffers: Array.isArray(parsed.generalOffers) ? parsed.generalOffers : [],
        marketOrders: Array.isArray(parsed.marketOrders) ? parsed.marketOrders : [],
        marketChats: Array.isArray(parsed.marketChats) ? parsed.marketChats : [],
        marketFavorites: Array.isArray(parsed.marketFavorites) ? parsed.marketFavorites : [],
        orderComplaints: Array.isArray(parsed.orderComplaints) ? parsed.orderComplaints : [],
        quotations: Array.isArray(parsed.quotations) ? parsed.quotations : [],
        returnNotes: Array.isArray(parsed.returnNotes) ? parsed.returnNotes : [],
        supplierDues: Array.isArray(parsed.supplierDues) ? parsed.supplierDues : [],
        installmentPlans: Array.isArray(parsed.installmentPlans) ? parsed.installmentPlans : [],
        recurringExpenses: Array.isArray(parsed.recurringExpenses) ? parsed.recurringExpenses : [],
        payrollProfiles: Array.isArray(parsed.payrollProfiles) ? parsed.payrollProfiles : [],
        payrollRuns: Array.isArray(parsed.payrollRuns) ? parsed.payrollRuns : [],
        closings: Array.isArray(parsed.closings) ? parsed.closings : [],
        stockCounts: Array.isArray(parsed.stockCounts) ? parsed.stockCounts : [],
        stockTransfers: Array.isArray(parsed.stockTransfers) ? parsed.stockTransfers : [],
        suspiciousAlerts: Array.isArray(parsed.suspiciousAlerts) ? parsed.suspiciousAlerts : [],
      };
      if (backfilledQr) {
        this.save(hydrated);
      }
      return hydrated;
    } catch (e) {
      console.warn('LocalStorage error, falling back to memory seed:', e);
      const s = createInitialSeedData();
      s._version = 1;
      return s;
    }
  }

  save(data: DatabaseSchema, expectedVersion?: number): void {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        let currentVersion = 1;
        const existingRaw = window.localStorage.getItem(STORAGE_KEY);
        if (existingRaw) {
          try {
            const parsed = JSON.parse(existingRaw);
            currentVersion = typeof parsed._version === 'number' ? parsed._version : 1;
          } catch {
            currentVersion = 1;
          }
        }
        if (expectedVersion !== undefined && existingRaw && currentVersion !== expectedVersion) {
          throw new AppError(
            'CONCURRENT_MODIFICATION',
            'تم تعديل البيانات من نافذة أو تبويب آخر قبل حفظ هذه التعديلات. يرجى تحديث الصفحة والمحاولة مجدداً.'
          );
        }
        const next: DatabaseSchema = {
          ...data,
          _version: currentVersion + 1,
        };
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      }
    } catch (e) {
      if (e instanceof AppError) throw e;
      console.warn('Failed to save to localStorage:', e);
    }
  }

  reset(): DatabaseSchema {
    const seed = createInitialSeedData();
    seed._version = 1;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(STORAGE_KEY);
        window.localStorage.removeItem(SAFETY_SNAPSHOT_KEY);
      }
    } catch {
      // ignore
    }
    memorySafetySnapshot = null;
    this.save(seed);
    return seed;
  }
}

// Global active store
const activeAdapter: {
  load: () => DatabaseSchema;
  save: (d: DatabaseSchema, expectedVersion?: number) => void;
  reset: () => DatabaseSchema;
} =
  typeof window !== 'undefined' && window.localStorage
    ? new LocalStorageAdapter()
    : new MemoryStorageAdapter();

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

  saveBackupSafetySnapshot(scopeKey: string, data: DatabaseSchema): void {
    const payload = {
      createdAt: new Date().toISOString(),
      scopeKey,
      data: JSON.parse(JSON.stringify(data)),
    };
    memorySafetySnapshot = payload;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(SAFETY_SNAPSHOT_KEY, JSON.stringify(payload));
      }
    } catch {
      // ignore storage quota overflow on safety backup
    }
  },

  getBackupSafetySnapshot(scopeKey: string): { createdAt: string; data: DatabaseSchema } | null {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(SAFETY_SNAPSHOT_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.scopeKey === scopeKey && parsed.data) {
            return { createdAt: parsed.createdAt, data: parsed.data };
          }
        }
      }
    } catch {
      // ignore
    }
    if (memorySafetySnapshot && memorySafetySnapshot.scopeKey === scopeKey) {
      return {
        createdAt: memorySafetySnapshot.createdAt,
        data: JSON.parse(JSON.stringify(memorySafetySnapshot.data)),
      };
    }
    return null;
  },

  clearBackupSafetySnapshot(): void {
    memorySafetySnapshot = null;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(SAFETY_SNAPSHOT_KEY);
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
