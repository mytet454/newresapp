import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateReorderSuggestions,
  computeStockCountLines,
  validateStockTransferLines,
  validateTransferStatusTransition,
} from './advancedInventory';
import { buildStockCountJournalLines, STANDARD_ACCOUNTS } from './accounting';
import { Account, AppError, Batch, Invoice, Party, Product, StockMovement } from './types';

test('computeStockCountLines computes shortage/surplus and balanced loss/gain journal entry', () => {
  const accounts: Account[] = [
    { id: 'a104', officeId: 'o1', code: STANDARD_ACCOUNTS.INVENTORY, name: 'المخزون', type: 'asset' },
    { id: 'a506', officeId: 'o1', code: STANDARD_ACCOUNTS.INVENTORY_LOSS, name: 'عجز الجرد', type: 'expense' },
    { id: 'a402', officeId: 'o1', code: STANDARD_ACCOUNTS.INVENTORY_GAIN, name: 'فائض الجرد', type: 'revenue' },
  ];
  const products: Product[] = [
    {
      id: 'p1',
      officeId: 'o1',
      name: 'قفازات فحص',
      unit: 'علبة',
      purchasePrice: 5000,
      salePrice: 8000,
      reorderLevel: 10,
      avgCost: 5000,
      active: true,
    },
    {
      id: 'p2',
      officeId: 'o1',
      name: 'كمامات جراحية',
      unit: 'علبة',
      purchasePrice: 2000,
      salePrice: 3500,
      reorderLevel: 10,
      avgCost: 2000,
      active: true,
    },
  ];
  const batches: Batch[] = [
    { id: 'b1', productId: 'p1', warehouseId: 'w1', lotNumber: 'L1', expiryDate: '2028-01-01' },
    { id: 'b2', productId: 'p2', warehouseId: 'w1', lotNumber: 'L2', expiryDate: '2028-01-01' },
  ];
  const movements: StockMovement[] = [
    { id: 'm1', officeId: 'o1', type: 'purchase', productId: 'p1', batchId: 'b1', warehouseId: 'w1', quantity: 20, refType: 'init', refId: '1', date: '2026-01-01', userId: 'u1' },
    { id: 'm2', officeId: 'o1', type: 'purchase', productId: 'p2', batchId: 'b2', warehouseId: 'w1', quantity: 10, refType: 'init', refId: '1', date: '2026-01-01', userId: 'u1' },
  ];

  // p1 has shortage of 3 (20 -> 17 => loss 15,000), p2 has surplus of 2 (10 -> 12 => gain 4,000)
  const countRes = computeStockCountLines({
    warehouseId: 'w1',
    products,
    batches,
    movements,
    countedQuantities: { b1: 17, b2: 12 },
  });

  assert.equal(countRes.shortageUnits, 3);
  assert.equal(countRes.surplusUnits, 2);
  assert.equal(countRes.totalLossValue, 15000);
  assert.equal(countRes.totalGainValue, 4000);

  const journalLines = buildStockCountJournalLines(accounts, countRes.totalLossValue, countRes.totalGainValue);
  const sumDebit = journalLines.reduce((s, l) => s + l.debit, 0);
  const sumCredit = journalLines.reduce((s, l) => s + l.credit, 0);
  assert.equal(sumDebit, sumCredit);
  assert.equal(sumDebit, 19000);
});

test('validateStockTransferLines and status transitions enforce warehouse rules', () => {
  const products: Product[] = [
    { id: 'p1', officeId: 'o1', name: 'محلول ملحي', unit: 'قنينة', purchasePrice: 900, salePrice: 1500, reorderLevel: 20, avgCost: 900, active: true },
  ];
  const batches: Batch[] = [
    { id: 'b1', productId: 'p1', warehouseId: 'w1', lotNumber: 'L1', expiryDate: '2027-06-01' },
  ];
  const movements: StockMovement[] = [
    { id: 'm1', officeId: 'o1', type: 'purchase', productId: 'p1', batchId: 'b1', warehouseId: 'w1', quantity: 30, refType: 'init', refId: '1', date: '2026-01-01', userId: 'u1' },
  ];

  assert.throws(
    () =>
      validateStockTransferLines({
        fromWarehouseId: 'w1',
        toWarehouseId: 'w1',
        requestedLines: [{ batchId: 'b1', quantity: 5 }],
        batches,
        products,
        movements,
      }),
    (err: unknown) => err instanceof AppError && err.code === 'SAME_WAREHOUSE_TRANSFER'
  );

  assert.throws(
    () =>
      validateStockTransferLines({
        fromWarehouseId: 'w1',
        toWarehouseId: 'w2',
        requestedLines: [{ batchId: 'b1', quantity: 20 }, { batchId: 'b1', quantity: 15 }],
        batches,
        products,
        movements,
      }),
    (err: unknown) => err instanceof AppError && err.code === 'INSUFFICIENT_STOCK'
  );

  const ok = validateStockTransferLines({
    fromWarehouseId: 'w1',
    toWarehouseId: 'w2',
    requestedLines: [{ batchId: 'b1', quantity: 12 }],
    batches,
    products,
    movements,
  });
  assert.equal(ok.totalQuantity, 12);

  validateTransferStatusTransition('in_transit', 'received');
  assert.throws(
    () => validateTransferStatusTransition('received', 'received'),
    (err: unknown) => err instanceof AppError && err.code === 'INVALID_TRANSFER_TRANSITION'
  );
});

test('calculateReorderSuggestions reacts to large sales and selects lowest recent supplier price', () => {
  const now = new Date('2026-11-23T10:00:00.000Z');
  const products: Product[] = [
    { id: 'p1', officeId: 'o1', name: 'كانيولا 20G', unit: 'علبة', purchasePrice: 15000, salePrice: 22000, reorderLevel: 20, avgCost: 15000, active: true },
  ];
  const parties: Party[] = [
    { id: 's1', officeId: 'o1', kind: 'supplier', name: 'شركة دجلة', phone: '07701', city: 'بغداد', openingBalance: 0 },
    { id: 's2', officeId: 'o1', kind: 'supplier', name: 'شركة الفرات', phone: '07702', city: 'بغداد', openingBalance: 0 },
  ];
  const purchaseInvoices: Invoice[] = [
    {
      id: 'pinv1',
      officeId: 'o1',
      kind: 'purchase',
      number: 'PUR-1',
      date: '2026-11-10T10:00:00.000Z',
      partyId: 's1',
      lines: [{ productId: 'p1', batchId: 'b1', quantity: 50, unitPrice: 15500, discount: 0, total: 775000 }],
      discount: 0,
      total: 775000,
      paid: 775000,
      paymentMethod: 'cash',
      status: 'posted',
      userId: 'u1',
    },
    {
      id: 'pinv2',
      officeId: 'o1',
      kind: 'purchase',
      number: 'PUR-2',
      date: '2026-11-15T10:00:00.000Z',
      partyId: 's2',
      lines: [{ productId: 'p1', batchId: 'b2', quantity: 50, unitPrice: 14200, discount: 0, total: 710000 }],
      discount: 0,
      total: 710000,
      paid: 710000,
      paymentMethod: 'cash',
      status: 'posted',
      userId: 'u1',
    },
  ];
  const baseMovements: StockMovement[] = [
    { id: 'm1', officeId: 'o1', type: 'purchase', productId: 'p1', batchId: 'b1', warehouseId: 'w1', quantity: 100, refType: 'purchase', refId: 'pinv1', date: '2026-11-10T10:00:00.000Z', userId: 'u1' },
  ];

  const before = calculateReorderSuggestions({
    products,
    movements: baseMovements,
    invoices: purchaseInvoices,
    returnNotes: [],
    parties,
    lookbackDays: 30,
    targetCoverageDays: 30,
    now,
  })[0];

  assert.equal(before.currentStock, 100);
  assert.equal(before.suggestedQuantity, 0);
  assert.equal(before.bestSupplierId, 's2');
  assert.equal(before.bestRecentPrice, 14200);

  // Now simulate a large sale of 60 units
  const largeSale: Invoice = {
    id: 'sinv1',
    officeId: 'o1',
    kind: 'sale',
    number: 'SAL-1',
    date: '2026-11-22T10:00:00.000Z',
    partyId: 'c1',
    lines: [{ productId: 'p1', batchId: 'b1', quantity: 60, unitPrice: 22000, discount: 0, total: 1320000 }],
    discount: 0,
    total: 1320000,
    paid: 1320000,
    paymentMethod: 'cash',
    status: 'posted',
    userId: 'u1',
  };
  const afterMovements: StockMovement[] = [
    ...baseMovements,
    { id: 'm2', officeId: 'o1', type: 'sale', productId: 'p1', batchId: 'b1', warehouseId: 'w1', quantity: -60, refType: 'sale_invoice', refId: 'sinv1', date: '2026-11-22T10:00:00.000Z', userId: 'u1' },
  ];

  const after = calculateReorderSuggestions({
    products,
    movements: afterMovements,
    invoices: [...purchaseInvoices, largeSale],
    returnNotes: [],
    parties,
    lookbackDays: 30,
    targetCoverageDays: 30,
    now,
  })[0];

  assert.equal(after.currentStock, 40);
  assert.equal(after.dailySalesRate, 2); // 60 / 30
  assert.equal(after.daysOfStockLeft, 20); // 40 / 2
  assert.equal(after.suggestedQuantity, 20); // target 60 - current 40
  assert.equal(after.urgency, 'soon');
});
