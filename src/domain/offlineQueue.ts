/**
 * src/domain/offlineQueue.ts
 * Pure, deterministic domain logic for Step 12 Offline Mode (Sales & Stock Counts ONLY).
 * - Only 'sale' and 'stock_count' operations may be queued offline.
 * - Every operation carries a unique clientOpId and is idempotent.
 * - Stock/period/business conflicts are flagged explicitly and never silently overwritten.
 */
import {
  OfflineOpKind,
  OfflineQueuedOperation,
  OfflineSalePayload,
  OfflineStockCountPayload,
} from './types';

export const ALLOWED_OFFLINE_KINDS: readonly OfflineOpKind[] = ['sale', 'stock_count'];

export const OFFLINE_CONFLICT_ERROR_CODES = new Set<string>([
  'INSUFFICIENT_STOCK',
  'NEGATIVE_STOCK_BLOCKED',
  'NO_SELLABLE_BATCH',
  'PERIOD_CLOSED',
  'PRODUCT_NOT_FOUND',
  'INVALID_PARTY',
  'WAREHOUSE_NOT_FOUND',
  'VALIDATION_ERROR',
  'STOCK_COUNT_NOT_FOUND',
  'INVALID_STOCK_COUNT_STATE',
  'PERMISSION_DENIED',
  'OFFICE_NOT_FOUND',
]);

export function generateClientOpId(prefix = 'op'): string {
  const cryptoObj = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return `${prefix}_${cryptoObj.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createQueuedSaleOp(params: {
  officeId: string;
  userId: string;
  payload: OfflineSalePayload;
  summaryLabel: string;
  clientOpId?: string;
  createdAt?: string;
}): OfflineQueuedOperation {
  const clientOpId = params.clientOpId || generateClientOpId('sale_op');
  return {
    id: clientOpId,
    clientOpId,
    kind: 'sale',
    officeId: params.officeId,
    userId: params.userId,
    createdAt: params.createdAt || new Date().toISOString(),
    status: 'pending',
    payload: JSON.parse(JSON.stringify(params.payload)),
    summaryLabel: params.summaryLabel,
    attempts: 0,
  };
}

export function createQueuedStockCountOp(params: {
  officeId: string;
  userId: string;
  payload: OfflineStockCountPayload;
  summaryLabel: string;
  clientOpId?: string;
  createdAt?: string;
}): OfflineQueuedOperation {
  const clientOpId = params.clientOpId || generateClientOpId('cnt_op');
  return {
    id: clientOpId,
    clientOpId,
    kind: 'stock_count',
    officeId: params.officeId,
    userId: params.userId,
    createdAt: params.createdAt || new Date().toISOString(),
    status: 'pending',
    payload: JSON.parse(JSON.stringify(params.payload)),
    summaryLabel: params.summaryLabel,
    attempts: 0,
  };
}

/**
 * Enqueue idempotently: rejects unsupported kinds and ignores duplicate clientOpId/id.
 */
export function enqueueIdempotentOp(
  queue: OfflineQueuedOperation[],
  op: OfflineQueuedOperation
): OfflineQueuedOperation[] {
  if (!ALLOWED_OFFLINE_KINDS.includes(op.kind)) {
    throw new Error('وضع عدم الاتصال مخصص لعمليات البيع والجرد المخزني فقط.');
  }
  if (queue.some((existing) => existing.clientOpId === op.clientOpId || existing.id === op.id)) {
    return [...queue];
  }
  return [...queue, op];
}

export function isConflictError(err: any): {
  isConflict: boolean;
  code: string;
  reason: string;
} {
  const code = typeof err?.code === 'string' ? err.code : 'SYNC_ERROR';
  const rawMessage =
    typeof err?.message === 'string' && err.message.trim()
      ? err.message.trim()
      : 'تعذر تنفيذ العملية أثناء المزامنة.';

  if (OFFLINE_CONFLICT_ERROR_CODES.has(code)) {
    return {
      isConflict: true,
      code,
      reason: rawMessage,
    };
  }

  return {
    isConflict: false,
    code,
    reason: rawMessage,
  };
}

export interface SyncExecutorResult {
  recordId: string;
  recordNumber?: string;
}

export interface SyncBatchSummary {
  updatedQueue: OfflineQueuedOperation[];
  syncedCount: number;
  conflictCount: number;
  pendingCount: number;
}

/**
 * Pure FIFO batch processor for offline operations.
 * - Only processes 'pending' ops matching optional officeScope.
 * - Never re-applies 'synced' or 'conflict' ops (strict idempotency + no silent conflict overwrite).
 */
export async function processOfflineSyncBatch(
  queue: OfflineQueuedOperation[],
  executor: (op: OfflineQueuedOperation) => Promise<SyncExecutorResult>,
  officeScope?: string | null
): Promise<SyncBatchSummary> {
  const nextQueue: OfflineQueuedOperation[] = queue.map((item) => ({ ...item }));
  let syncedCount = 0;
  let conflictCount = 0;

  // Sort pending indices chronologically (FIFO)
  const pendingIndices = nextQueue
    .map((op, idx) => ({ op, idx }))
    .filter(
      ({ op }) =>
        op.status === 'pending' &&
        (officeScope === undefined || officeScope === null || op.officeId === officeScope)
    )
    .sort((a, b) => new Date(a.op.createdAt).getTime() - new Date(b.op.createdAt).getTime())
    .map(({ idx }) => idx);

  for (const idx of pendingIndices) {
    const current = nextQueue[idx];
    const attemptAt = new Date().toISOString();

    try {
      const res = await executor(current);
      nextQueue[idx] = {
        ...current,
        status: 'synced',
        attempts: current.attempts + 1,
        lastAttemptAt: attemptAt,
        errorCode: undefined,
        conflictReason: undefined,
        conflictDetails: undefined,
        syncedRecordId: res.recordId,
        syncedNumber: res.recordNumber,
      };
      syncedCount += 1;
    } catch (err: any) {
      const classified = isConflictError(err);
      if (classified.isConflict) {
        nextQueue[idx] = {
          ...current,
          status: 'conflict',
          attempts: current.attempts + 1,
          lastAttemptAt: attemptAt,
          errorCode: classified.code,
          conflictReason: classified.reason,
          conflictDetails:
            current.kind === 'sale'
              ? 'حدث تعارض مع الرصيد الفعلي أو الفترة المحاسبية أثناء غياب الاتصال؛ لم يتم الكتابة فوق البيانات.'
              : 'تعذر ترحيل الجرد المخزني تلقائياً بسبب تعارض بالبيانات؛ يرجى المراجعة.',
        };
        conflictCount += 1;
      } else {
        // Transient network/unexpected error: stays pending for next retry
        nextQueue[idx] = {
          ...current,
          status: 'pending',
          attempts: current.attempts + 1,
          lastAttemptAt: attemptAt,
          errorCode: classified.code,
        };
      }
    }
  }

  const pendingCount = nextQueue.filter(
    (op) =>
      op.status === 'pending' &&
      (officeScope === undefined || officeScope === null || op.officeId === officeScope)
  ).length;

  return {
    updatedQueue: nextQueue,
    syncedCount,
    conflictCount,
    pendingCount,
  };
}

export function getOfflineQueueCounts(
  queue: OfflineQueuedOperation[],
  officeId?: string | null
): { pendingCount: number; conflictCount: number; syncedCount: number } {
  let pendingCount = 0;
  let conflictCount = 0;
  let syncedCount = 0;

  for (const op of queue) {
    if (officeId && op.officeId !== officeId) continue;
    if (op.status === 'pending' || op.status === 'syncing') pendingCount += 1;
    else if (op.status === 'conflict') conflictCount += 1;
    else if (op.status === 'synced') syncedCount += 1;
  }
  return { pendingCount, conflictCount, syncedCount };
}
