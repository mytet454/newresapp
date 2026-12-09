/**
 * src/domain/returnsAndQuotes.test.ts
 * Pure unit tests (node:test) for Step 8 quotations and returns logic.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildValidatedReturnAmounts,
  calculateQuotationTotals,
  computeReturnableInvoiceLines,
  resolveQuotationStatus,
} from './returnsAndQuotes';
import {
  buildPurchaseReturnJournalLines,
  buildSalesReturnJournalLines,
  validateBalancedEntry,
} from './accounting';
import { Account, Invoice, ReturnNote, StockMovement } from './types';

test('calculateQuotationTotals calculates line and quote discounts accurately', () => {
  const res = calculateQuotationTotals(
    [
      {
        productId: 'p1',
        productName: 'قفازات فحص',
        unit: 'علبة',
        quantity: 4,
        unitPrice: 8000,
        discount: 2000,
      },
      {
        productId: 'p2',
        productName: 'كمامات طبية',
        unit: 'علبة',
        quantity: 2,
        unitPrice: 5000,
      },
    ],
    1500
  );

  assert.equal(res.lines[0].total, 30000);
  assert.equal(res.lines[1].total, 10000);
  assert.equal(res.subtotal, 40000);
  assert.equal(res.discount, 1500);
  assert.equal(res.total, 38500);
});

test('resolveQuotationStatus marks expired quotes and preserves converted status', () => {
  assert.equal(resolveQuotationStatus({ status: 'sent', validUntil: '2026-01-10' }, '2026-01-15'), 'expired');
  assert.equal(resolveQuotationStatus({ status: 'sent', validUntil: '2026-01-20' }, '2026-01-15'), 'sent');
  assert.equal(resolveQuotationStatus({ status: 'converted', validUntil: '2026-01-01' }, '2026-01-15'), 'converted');
});

test('computeReturnableInvoiceLines & buildValidatedReturnAmounts track partial and full returns cleanly', () => {
  const invoice: Invoice = {
    id: 'inv_1',
    officeId: 'off_1',
    kind: 'sale',
    number: 'INV-2026-000001',
    date: '2026-02-01T10:00:00.000Z',
    partyId: 'cust_1',
    lines: [
      { productId: 'p1', batchId: 'b1', quantity: 10, unitPrice: 10000, discount: 0, total: 100000 },
    ],
    discount: 10000, // 10% invoice-level discount -> effective 9,000 per unit
    total: 90000,
    paid: 0,
    paymentMethod: 'credit',
    status: 'posted',
    userId: 'u1',
  };

  const movements: StockMovement[] = [
    {
      id: 'm1',
      officeId: 'off_1',
      type: 'sale',
      productId: 'p1',
      batchId: 'b1',
      warehouseId: 'wh_1',
      quantity: -10,
      refType: 'sale_invoice',
      refId: 'inv_1',
      date: '2026-02-01T10:00:00.000Z',
      userId: 'u1',
    },
  ];

  // First partial return of 4 units
  const firstSummary = computeReturnableInvoiceLines(invoice, [], movements, 'wh_default');
  assert.equal(firstSummary[0].remainingQuantity, 10);
  const ret1 = buildValidatedReturnAmounts(invoice, firstSummary, [], [
    { productId: 'p1', batchId: 'b1', quantity: 4 },
  ]);
  assert.equal(ret1.total, 36000);
  assert.equal(ret1.resolvedLines[0].warehouseId, 'wh_1');

  const priorReturn: ReturnNote = {
    id: 'ret_1',
    officeId: 'off_1',
    kind: 'sale_return',
    number: 'RET-S-2026-000001',
    date: '2026-02-02T10:00:00.000Z',
    originalInvoiceId: 'inv_1',
    originalInvoiceNumber: 'INV-2026-000001',
    partyId: 'cust_1',
    refundMethod: 'credit',
    lines: ret1.resolvedLines,
    total: ret1.total,
    reason: 'كمية زائدة',
    status: 'posted',
    userId: 'u1',
    createdAt: '2026-02-02T10:00:00.000Z',
  };

  // Second attempt exceeding remaining 6 -> throws RETURN_QTY_EXCEEDED
  const secondSummary = computeReturnableInvoiceLines(invoice, [priorReturn], movements, 'wh_default');
  assert.equal(secondSummary[0].remainingQuantity, 6);
  assert.throws(
    () =>
      buildValidatedReturnAmounts(invoice, secondSummary, [priorReturn], [
        { productId: 'p1', batchId: 'b1', quantity: 7 },
      ]),
    (err: any) => err.code === 'RETURN_QTY_EXCEEDED'
  );

  // Returning remaining 6 units equals exact remaining invoice total (54,000)
  const ret2 = buildValidatedReturnAmounts(invoice, secondSummary, [priorReturn], [
    { productId: 'p1', batchId: 'b1', quantity: 6 },
  ]);
  assert.equal(ret2.total, 54000);
  assert.equal(ret1.total + ret2.total, invoice.total);
});

test('buildSalesReturnJournalLines and buildPurchaseReturnJournalLines produce balanced double entries', () => {
  const accounts: Account[] = [
    { id: '101', officeId: 'o1', code: '101', name: 'الصندوق', type: 'asset' },
    { id: '102', officeId: 'o1', code: '102', name: 'المصرف', type: 'asset' },
    { id: '103', officeId: 'o1', code: '103', name: 'المدينون', type: 'asset' },
    { id: '104', officeId: 'o1', code: '104', name: 'المخزون', type: 'asset' },
    { id: '201', officeId: 'o1', code: '201', name: 'الدائنون', type: 'liability' },
    { id: '401', officeId: 'o1', code: '401', name: 'المبيعات', type: 'revenue' },
    { id: '501', officeId: 'o1', code: '501', name: 'تكلفة المبيعات', type: 'expense' },
  ];

  const sr = buildSalesReturnJournalLines(accounts, 36000, 22000, 'credit');
  validateBalancedEntry(sr.revenueReversalLines);
  validateBalancedEntry(sr.cogsReversalLines);
  assert.equal(sr.revenueReversalLines[0].accountId, '401');
  assert.equal(sr.revenueReversalLines[0].debit, 36000);
  assert.equal(sr.revenueReversalLines[1].accountId, '103');
  assert.equal(sr.revenueReversalLines[1].credit, 36000);
  assert.equal(sr.cogsReversalLines[0].accountId, '104');
  assert.equal(sr.cogsReversalLines[1].accountId, '501');

  const pr = buildPurchaseReturnJournalLines(accounts, 50000, 'credit');
  validateBalancedEntry(pr);
  assert.equal(pr[0].accountId, '201');
  assert.equal(pr[0].debit, 50000);
  assert.equal(pr[1].accountId, '104');
  assert.equal(pr[1].credit, 50000);
});
