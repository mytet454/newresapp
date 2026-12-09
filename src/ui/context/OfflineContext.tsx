/**
 * src/ui/context/OfflineContext.tsx
 * Manages browser online/offline state, IndexedDB queue for Sales & Stock Counts ONLY,
 * automatic sync on reconnect, and conflict inspection/resolution.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { offlineQueueStore } from '../../data/offlineQueueStore';
import {
  createQueuedSaleOp,
  createQueuedStockCountOp,
  getOfflineQueueCounts,
} from '../../domain/offlineQueue';
import {
  OfflineQueuedOperation,
  OfflineSalePayload,
  OfflineStockCountPayload,
} from '../../domain/types';
import { services } from '../../services';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

interface OfflineContextValue {
  isOnline: boolean;
  isSyncing: boolean;
  operations: OfflineQueuedOperation[];
  pendingOps: OfflineQueuedOperation[];
  conflictOps: OfflineQueuedOperation[];
  pendingCount: number;
  conflictCount: number;
  queueSaleOffline: (
    payload: OfflineSalePayload,
    summaryLabel: string
  ) => Promise<OfflineQueuedOperation>;
  queueStockCountOffline: (
    payload: OfflineStockCountPayload,
    summaryLabel: string
  ) => Promise<OfflineQueuedOperation>;
  syncNow: (silentIfEmpty?: boolean) => Promise<void>;
  retryConflictOp: (id: string) => Promise<void>;
  dismissOp: (id: string) => Promise<void>;
  reloadQueue: () => Promise<void>;
}

const OfflineContext = createContext<OfflineContextValue | undefined>(undefined);

const ALLOWED_OFFLINE_ROLES = new Set(['owner', 'accountant', 'cashier', 'warehouse_keeper']);

export const OfflineProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [operations, setOperations] = useState<OfflineQueuedOperation[]>([]);

  const syncingRef = useRef<boolean>(false);
  const wasOfflineRef = useRef<boolean>(false);

  const reloadQueue = useCallback(async () => {
    if (!user || !user.officeId || !ALLOWED_OFFLINE_ROLES.has(user.role)) {
      setOperations([]);
      return;
    }
    const list = await offlineQueueStore.listOps(user.officeId);
    setOperations(list);
  }, [user]);

  useEffect(() => {
    reloadQueue();
  }, [reloadQueue]);

  const syncNow = useCallback(
    async (silentIfEmpty = false) => {
      if (!user || !user.officeId || !ALLOWED_OFFLINE_ROLES.has(user.role)) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (!silentIfEmpty) {
          showToast('لا يمكن المزامنة الآن لأن الاتصال بالشبكة غير متاح.', 'info');
        }
        return;
      }
      if (syncingRef.current) return;

      syncingRef.current = true;
      setIsSyncing(true);
      try {
        const currentList = await offlineQueueStore.listOps(user.officeId);
        const pending = currentList.filter((o) => o.status === 'pending');
        if (pending.length === 0) {
          if (!silentIfEmpty) {
            showToast('لا توجد عمليات معلقة للمزامنة.', 'info');
          }
          setOperations(currentList);
          return;
        }

        const summary = await services.syncOfflineOperations(user, currentList);
        await offlineQueueStore.saveMany(summary.updatedQueue);
        // Remove synced operations from persistent queue once confirmed written to ledger store
        const remaining = summary.updatedQueue.filter((op) => op.status !== 'synced');
        for (const op of summary.updatedQueue) {
          if (op.status === 'synced') {
            await offlineQueueStore.removeOp(op.id);
          }
        }
        setOperations(remaining);

        if (summary.syncedCount > 0) {
          window.dispatchEvent(new CustomEvent('app:offline-synced'));
          showToast(
            `تمت مزامنة ${summary.syncedCount} عملية بنجاح إلى السجلات المعتمدة.`,
            'success'
          );
        }
        if (summary.conflictCount > 0) {
          showToast(
            `تنبيه: تعارض في ${summary.conflictCount} عملية تتطلب مراجعتك (لم يتم الكتابة فوق البيانات).`,
            'error'
          );
        }
      } catch (err: any) {
        if (!silentIfEmpty) {
          showToast(err?.message || 'تعذر إتمام المزامنة التلقائية.', 'error');
        }
      } finally {
        syncingRef.current = false;
        setIsSyncing(false);
      }
    },
    [user, showToast]
  );

  // Listen to browser online / offline events & auto-sync when connectivity returns
  useEffect(() => {
    const handleOffline = () => {
      wasOfflineRef.current = true;
      setIsOnline(false);
    };
    const handleOnline = () => {
      setIsOnline(true);
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false;
      }
      syncNow(true);
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [syncNow]);

  // Auto-sync on initial mount/login if online and pending items exist in IndexedDB
  useEffect(() => {
    if (isOnline && user && user.officeId && operations.some((op) => op.status === 'pending')) {
      syncNow(true);
    }
  }, [isOnline, user, operations, syncNow]);

  const queueSaleOffline = useCallback(
    async (payload: OfflineSalePayload, summaryLabel: string) => {
      if (!user || !user.officeId) {
        throw new Error('يجب تسجيل الدخول لمكتب طبي لحفظ العملية محلياً.');
      }
      const op = createQueuedSaleOp({
        officeId: user.officeId,
        userId: user.id,
        payload,
        summaryLabel,
      });
      await offlineQueueStore.enqueueOp(op);
      await reloadQueue();
      return op;
    },
    [user, reloadQueue]
  );

  const queueStockCountOffline = useCallback(
    async (payload: OfflineStockCountPayload, summaryLabel: string) => {
      if (!user || !user.officeId) {
        throw new Error('يجب تسجيل الدخول لمكتب طبي لحفظ الجرد محلياً.');
      }
      const op = createQueuedStockCountOp({
        officeId: user.officeId,
        userId: user.id,
        payload,
        summaryLabel,
      });
      await offlineQueueStore.enqueueOp(op);
      await reloadQueue();
      return op;
    },
    [user, reloadQueue]
  );

  const retryConflictOp = useCallback(
    async (id: string) => {
      if (!user || !user.officeId) return;
      const list = await offlineQueueStore.listOps(user.officeId);
      const updated = list.map((op) =>
        op.id === id
          ? {
              ...op,
              status: 'pending' as const,
              errorCode: undefined,
              conflictReason: undefined,
              conflictDetails: undefined,
            }
          : op
      );
      await offlineQueueStore.saveMany(updated);
      setOperations(updated);
      if (typeof navigator === 'undefined' || navigator.onLine) {
        await syncNow(false);
      }
    },
    [user, syncNow]
  );

  const dismissOp = useCallback(
    async (id: string) => {
      await offlineQueueStore.removeOp(id);
      await reloadQueue();
      showToast('تم استبعاد العملية المتعارضة من قائمة الانتظار.', 'info');
    },
    [reloadQueue, showToast]
  );

  const counts = useMemo(
    () => getOfflineQueueCounts(operations, user?.officeId),
    [operations, user?.officeId]
  );

  const pendingOps = useMemo(
    () => operations.filter((op) => op.status === 'pending' || op.status === 'syncing'),
    [operations]
  );
  const conflictOps = useMemo(
    () => operations.filter((op) => op.status === 'conflict'),
    [operations]
  );

  const value: OfflineContextValue = {
    isOnline,
    isSyncing,
    operations,
    pendingOps,
    conflictOps,
    pendingCount: counts.pendingCount,
    conflictCount: counts.conflictCount,
    queueSaleOffline,
    queueStockCountOffline,
    syncNow,
    retryConflictOp,
    dismissOp,
    reloadQueue,
  };

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
};

export function useOffline(): OfflineContextValue {
  const ctx = useContext(OfflineContext);
  if (!ctx) {
    throw new Error('useOffline must be used inside OfflineProvider');
  }
  return ctx;
}
