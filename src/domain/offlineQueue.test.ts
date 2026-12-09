/**
 * src/domain/offlineQueue.test.ts
 * Unit tests for Step 12 pure offline queue, idempotency, conflict flagging,
 * and Gemini scanned invoice line review/correction helpers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createQueuedSaleOp,
  createQueuedStockCountOp,
  enqueueIdempotentOp,
  getOfflineQueueCounts,
  processOfflineSyncBatch,
} from './offlineQueue.ts';
import {
  addBlankScannedLine,
  buildPurchaseInvoiceParamsFromScan,
  computeScannedInvoiceSummary,
  normalizeScannedInvoiceDraft,
  removeScannedLine,
  updateScannedLine,
} from '../ai/invoiceScanner.ts';
import { AppError, ProductStockInfo } from './types.ts';

const sampleProducts: ProductStockInfo[] = [
  {
    id: 'prd_1',
    officeId: 'office_1',
    name: 'كمامات طبية 3 طبقات (علبة 50)',
    unit: 'علبة',
    purchasePrice: 2500,
    salePrice: 4000,
    reorderLevel: 20,
    avgCost: 2500,
    active: true,
    quantityOnHand: 50,
    batches: [],
    isLowStock: false,
    isNearExpiry: false,
  },
  {
    id: 'prd_2',
    officeId: 'office_1',
    name: 'كانيولا وريدية قياس 20 (باكيت 50)',
    unit: 'باكيت',
    purchasePrice: 12000,
    salePrice: 16500,
    reorderLevel: 10,
    avgCost: 12000,
    active: true,
    quantityOnHand: 25,
    batches: [],
    isLowStock: false,
    isNearExpiry: false,
  },
];

test('enqueueIdempotentOp deduplicates identical clientOpId and rejects unsupported kinds', () => {
  const op1 = createQueuedSaleOp({
    officeId: 'office_1',
    userId: 'usr_1',
    clientOpId: 'op_fixed_1',
    summaryLabel: 'بيع #1',
    payload: {
      date: '2026-04-01T10:00:00.000Z',
      partyId: 'cust_1',
      paymentMethod: 'cash',
      lines: [{ productId: 'prd_1', quantity: 2, unitPrice: 4000 }],
    },
  });

  let queue = enqueueIdempotentOp([], op1);
  queue = enqueueIdempotentOp(queue, op1); // duplicate
  assert.equal(queue.length, 1);

  assert.throws(() => {
    enqueueIdempotentOp(queue, { ...op1, id: 'bad', clientOpId: 'bad', kind: 'purchase' as any });
  });
});

test('processOfflineSyncBatch enforces FIFO, idempotency on re-sync, and flags stock conflicts', async () => {
  const sale1 = createQueuedSaleOp({
    officeId: 'office_1',
    userId: 'usr_1',
    clientOpId: 'op_s1',
    createdAt: '2026-04-01T09:00:00.000Z',
    summaryLabel: 'بيع 1',
    payload: {
      date: '2026-04-01T09:00:00.000Z',
      partyId: 'cust_1',
      paymentMethod: 'cash',
      lines: [{ productId: 'prd_1', quantity: 2, unitPrice: 4000 }],
    },
  });
  const saleConflict = createQueuedSaleOp({
    officeId: 'office_1',
    userId: 'usr_1',
    clientOpId: 'op_s2',
    createdAt: '2026-04-01T09:05:00.000Z',
    summaryLabel: 'بيع متعارض',
    payload: {
      date: '2026-04-01T09:05:00.000Z',
      partyId: 'cust_1',
      paymentMethod: 'cash',
      lines: [{ productId: 'prd_2', quantity: 999, unitPrice: 16500 }],
    },
  });
  const cnt1 = createQueuedStockCountOp({
    officeId: 'office_1',
    userId: 'usr_1',
    clientOpId: 'op_c1',
    createdAt: '2026-04-01T09:10:00.000Z',
    summaryLabel: 'جرد 1',
    payload: {
      warehouseId: 'wh_1',
      countedQuantities: { batch_1: 10 },
    },
  });

  const executedOrder: string[] = [];
  const res1 = await processOfflineSyncBatch([cnt1, saleConflict, sale1], async (op) => {
    executedOrder.push(op.clientOpId);
    if (op.clientOpId === 'op_s2') {
      throw new AppError('INSUFFICIENT_STOCK', 'الكمية المطلوبة بيعت مسبقاً ولا تكفي.');
    }
    return { recordId: `rec_${op.clientOpId}`, recordNumber: `NUM-${op.clientOpId}` };
  });

  // FIFO chronological order
  assert.deepEqual(executedOrder, ['op_s1', 'op_s2', 'op_c1']);
  assert.equal(res1.syncedCount, 2);
  assert.equal(res1.conflictCount, 1);
  assert.equal(res1.pendingCount, 0);

  const counts = getOfflineQueueCounts(res1.updatedQueue);
  assert.equal(counts.syncedCount, 2);
  assert.equal(counts.conflictCount, 1);
  assert.equal(counts.pendingCount, 0);

  // Re-running sync batch changes nothing (synced & conflict skipped)
  let secondExecutions = 0;
  const res2 = await processOfflineSyncBatch(res1.updatedQueue, async () => {
    secondExecutions += 1;
    return { recordId: 'should_not_run' };
  });
  assert.equal(secondExecutions, 0);
  assert.equal(res2.syncedCount, 0);
  assert.equal(res2.conflictCount, 0);
});

test('scanned invoice normalization and editable line correction before posting', () => {
  const draft = normalizeScannedInvoiceDraft(
    {
      supplierName: 'شركة دجلة الطبية',
      invoiceDate: '2026-04-10',
      lines: [
        {
          productName: 'كمامات طبية 3 طبقات',
          lotNumber: 'LOT-99',
          expiryDate: '2028-12-31',
          quantity: 10, // wrong scanned qty (should be 25)
          unitPrice: 9999, // wrong scanned price (should be 2400)
          discount: 0,
        },
      ],
    },
    sampleProducts
  );

  assert.equal(draft.lines.length, 1);
  assert.equal(draft.lines[0].matchedProductId, 'prd_1');

  // Edit wrong scanned line before confirming
  const lineUid = draft.lines[0].uid;
  const edited = updateScannedLine(draft, lineUid, {
    quantity: 25,
    purchasePrice: 2400,
    discount: 5000,
  });

  const summary = computeScannedInvoiceSummary(edited);
  assert.equal(summary.totalUnits, 25);
  assert.equal(summary.grossTotal, 60000);
  assert.equal(summary.totalDiscount, 5000);
  assert.equal(summary.netTotal, 55000);

  const withExtra = addBlankScannedLine(edited, sampleProducts);
  assert.equal(withExtra.lines.length, 2);
  const removed = removeScannedLine(withExtra, withExtra.lines[1].uid);
  assert.equal(removed.lines.length, 1);

  const postParams = buildPurchaseInvoiceParamsFromScan(removed, {
    partyId: 'sup_1',
    warehouseId: 'wh_1',
    paymentMethod: 'credit',
  });
  assert.equal(postParams.lines[0].quantity, 25);
  assert.equal(postParams.lines[0].purchasePrice, 2400);
  assert.equal(postParams.lines[0].discount, 5000);
});
