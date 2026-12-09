import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClosingReportSnapshot,
  buildPublicInvoiceVerificationPayload,
  calculateBalanceSheet,
  calculateCashFlowStatement,
  calculateCustomerAgeing,
  calculateTopCustomers,
  calculateTopProducts,
  generateQrToken,
  getPeriodClosingRange,
  isExternalAccountantExpired,
} from './closingAndReports';
import { checkPeriodLock } from './accounting';
import { Account, Invoice, JournalEntry, Office, Party, Payment, Product, ReturnNote } from './types';

const sampleAccounts: Account[] = [
  { id: 'a101', officeId: 'off1', code: '101', name: 'الصندوق', type: 'asset' },
  { id: 'a102', officeId: 'off1', code: '102', name: 'المصرف', type: 'asset' },
  { id: 'a103', officeId: 'off1', code: '103', name: 'الذمم المدينة', type: 'asset' },
  { id: 'a104', officeId: 'off1', code: '104', name: 'المخزون', type: 'asset' },
  { id: 'a201', officeId: 'off1', code: '201', name: 'الذمم الدائنة', type: 'liability' },
  { id: 'a301', officeId: 'off1', code: '301', name: 'رأس المال', type: 'equity' },
  { id: 'a401', officeId: 'off1', code: '401', name: 'إيراد المبيعات', type: 'revenue' },
  { id: 'a501', officeId: 'off1', code: '501', name: 'تكلفة المبيعات', type: 'expense' },
  { id: 'a502', officeId: 'off1', code: '502', name: 'مصاريف الإيجار', type: 'expense' },
];

test('QR token generator produces unique unguessable tokens & 4-field public payload', () => {
  const t1 = generateQrToken();
  const t2 = generateQrToken();
  assert.ok(t1.startsWith('qr_') && t1.length >= 24);
  assert.notEqual(t1, t2);

  const inv: Invoice = {
    id: 'inv1',
    officeId: 'off1',
    kind: 'sale',
    number: 'INV-SAL-2026-00001',
    date: '2026-03-10T10:00:00.000Z',
    partyId: 'cust1',
    lines: [{ productId: 'p1', batchId: 'b1', quantity: 5, unitPrice: 10000, discount: 0, total: 50000 }],
    discount: 0,
    total: 50000,
    paid: 50000,
    paymentMethod: 'cash',
    status: 'posted',
    notes: 'ملاحظة سرية للعميل',
    userId: 'u1',
    qrToken: t1,
  };
  const office: Office = {
    id: 'off1',
    name: 'مكتب الرافدين',
    city: 'بغداد',
    phone: '0770',
    status: 'approved',
    nearExpiryDays: 90,
    defaultReorderLevel: 10,
    allowNegativeStock: false,
    createdAt: '2026-01-01',
  };

  const payload = buildPublicInvoiceVerificationPayload(inv, office);
  assert.deepEqual(Object.keys(payload).sort(), ['date', 'invoiceNumber', 'officeName', 'total']);
  assert.equal(payload.invoiceNumber, 'INV-SAL-2026-00001');
  assert.equal(payload.total, 50000);
  assert.equal(payload.officeName, 'مكتب الرافدين');
  assert.equal('notes' in payload, false);
  assert.equal('lines' in payload, false);
});

test('Period closing ranges and checkPeriodLock end-of-day enforcement', () => {
  const m = getPeriodClosingRange('month', '2026-03');
  assert.equal(m.periodStart, '2026-03-01');
  assert.equal(m.periodEnd, '2026-03-31');

  const y = getPeriodClosingRange('year', '2026');
  assert.equal(y.periodStart, '2026-01-01');
  assert.equal(y.periodEnd, '2026-12-31');

  // Same closing day timestamp must still be locked
  assert.throws(() => checkPeriodLock('2026-03-31T18:30:00.000Z', '2026-03-31'), { code: 'PERIOD_CLOSED' });
  // Next day must pass
  assert.doesNotThrow(() => checkPeriodLock('2026-04-01T00:01:00.000Z', '2026-03-31'));
});

test('External accountant expiry checks', () => {
  assert.equal(
    isExternalAccountantExpired({ role: 'external_accountant', expiresAt: null }, new Date('2026-04-01T12:00:00Z')),
    false
  );
  assert.equal(
    isExternalAccountantExpired({ role: 'external_accountant', expiresAt: '2026-04-01' }, new Date('2026-04-01T20:00:00Z')),
    false
  );
  assert.equal(
    isExternalAccountantExpired({ role: 'external_accountant', expiresAt: '2026-03-31' }, new Date('2026-04-01T00:01:00Z')),
    true
  );
  assert.equal(
    isExternalAccountantExpired({ role: 'accountant', expiresAt: '2020-01-01' }, new Date('2026-04-01T00:01:00Z')),
    false
  );
});

test('Balance Sheet & Cash Flow Statements reconcile accurately', () => {
  const entries: JournalEntry[] = [
    // Opening capital 1,000,000 cash (Feb)
    {
      id: 'j1',
      officeId: 'off1',
      date: '2026-02-15T10:00:00.000Z',
      memo: 'رأس مال',
      refType: 'opening',
      refId: 'op1',
      lines: [
        { accountId: 'a101', debit: 1000000, credit: 0 },
        { accountId: 'a301', debit: 0, credit: 1000000 },
      ],
    },
    // Purchase inventory 400,000 cash (Mar 02)
    {
      id: 'j2',
      officeId: 'off1',
      date: '2026-03-02T10:00:00.000Z',
      memo: 'شراء مخزون',
      refType: 'purchase_invoice',
      refId: 'invp1',
      lines: [
        { accountId: 'a104', debit: 400000, credit: 0 },
        { accountId: 'a101', debit: 0, credit: 400000 },
      ],
    },
    // Cash sale 350,000 (Mar 10), COGS 200,000
    {
      id: 'j3',
      officeId: 'off1',
      date: '2026-03-10T10:00:00.000Z',
      memo: 'بيع نقدي',
      refType: 'sale_invoice',
      refId: 'invs1',
      lines: [
        { accountId: 'a101', debit: 350000, credit: 0 },
        { accountId: 'a401', debit: 0, credit: 350000 },
        { accountId: 'a501', debit: 200000, credit: 0 },
        { accountId: 'a104', debit: 0, credit: 200000 },
      ],
    },
    // Rent expense 50,000 bank (Mar 15)
    {
      id: 'j4',
      officeId: 'off1',
      date: '2026-03-15T10:00:00.000Z',
      memo: 'إيجار',
      refType: 'expense',
      refId: 'exp1',
      lines: [
        { accountId: 'a502', debit: 50000, credit: 0 },
        { accountId: 'a102', debit: 0, credit: 50000 },
      ],
    },
  ];

  const bs = calculateBalanceSheet(sampleAccounts, entries, '2026-03-31');
  assert.equal(bs.isBalanced, true);
  assert.equal(bs.currentNetEarnings, 100000); // 350k - 200k - 50k
  assert.equal(bs.totalAssets, 1100000); // Cash 950k - Bank 50k + Inv 200k = 1,100,000
  assert.equal(bs.totalLiabilitiesAndEquity, 1100000); // Capital 1,000,000 + Profit 100,000

  const cf = calculateCashFlowStatement(sampleAccounts, entries, '2026-03-01', '2026-03-31');
  assert.equal(cf.openingCashBalance, 1000000);
  assert.equal(cf.totalInflows, 350000);
  assert.equal(cf.totalOutflows, 450000);
  assert.equal(cf.netCashChange, -100000);
  assert.equal(cf.closingCashBalance, 900000);
  assert.equal(cf.isReconciled, true);

  const snap = buildClosingReportSnapshot(sampleAccounts, entries, [], '2026-03-01', '2026-03-31');
  assert.equal(snap.netProfit, 100000);
  assert.equal(snap.isBalanced, true);
});

test('Customer Ageing, Top Customers, and Top Products compute buckets & rankings accurately', () => {
  const customers: Party[] = [
    { id: 'c1', officeId: 'off1', kind: 'customer', name: 'مستشفى الشفاء', phone: '0771', city: 'بغداد', openingBalance: 0 },
    { id: 'c2', officeId: 'off1', kind: 'customer', name: 'عيادة النور', phone: '0772', city: 'النجف', openingBalance: 0 },
  ];
  const products: Product[] = [
    { id: 'p1', officeId: 'off1', name: 'قفازات', unit: 'علبة', purchasePrice: 3000, salePrice: 5000, reorderLevel: 5, avgCost: 3000, active: true },
    { id: 'p2', officeId: 'off1', name: 'كانيولا', unit: 'علبة', purchasePrice: 10000, salePrice: 15000, reorderLevel: 5, avgCost: 10000, active: true },
  ];
  const invoices: Invoice[] = [
    {
      id: 'i1',
      officeId: 'off1',
      kind: 'sale',
      number: 'INV-1',
      date: '2026-03-20T10:00:00.000Z', // 11 days before 2026-03-31 => 0-30
      partyId: 'c1',
      lines: [{ productId: 'p1', batchId: 'b1', quantity: 10, unitPrice: 5000, discount: 0, total: 50000 }],
      discount: 0,
      total: 50000,
      paid: 0,
      paymentMethod: 'credit',
      status: 'posted',
      userId: 'u1',
    },
    {
      id: 'i2',
      officeId: 'off1',
      kind: 'sale',
      number: 'INV-2',
      date: '2026-02-10T10:00:00.000Z', // 49 days before 2026-03-31 => 31-60
      partyId: 'c1',
      lines: [{ productId: 'p2', batchId: 'b2', quantity: 5, unitPrice: 15000, discount: 0, total: 75000 }],
      discount: 0,
      total: 75000,
      paid: 0,
      paymentMethod: 'credit',
      status: 'posted',
      userId: 'u1',
    },
    {
      id: 'i3',
      officeId: 'off1',
      kind: 'sale',
      number: 'INV-3',
      date: '2025-12-15T10:00:00.000Z', // 106 days before 2026-03-31 => +90
      partyId: 'c2',
      lines: [{ productId: 'p2', batchId: 'b2', quantity: 2, unitPrice: 15000, discount: 0, total: 30000 }],
      discount: 0,
      total: 30000,
      paid: 0,
      paymentMethod: 'credit',
      status: 'posted',
      userId: 'u1',
    },
  ];
  const payments: Payment[] = [
    { id: 'pay1', officeId: 'off1', partyId: 'c1', direction: 'in', amount: 25000, method: 'cash', date: '2026-03-25' },
  ];
  const returns: ReturnNote[] = [
    {
      id: 'ret1',
      officeId: 'off1',
      kind: 'sale_return',
      number: 'RET-1',
      date: '2026-03-26',
      originalInvoiceId: 'i1',
      originalInvoiceNumber: 'INV-1',
      partyId: 'c1',
      refundMethod: 'credit',
      lines: [{ productId: 'p1', batchId: 'b1', warehouseId: 'w1', quantity: 2, unitPrice: 5000, total: 10000 }],
      total: 10000,
      reason: 'تالف',
      status: 'posted',
      userId: 'u1',
      createdAt: '2026-03-26T10:00:00.000Z',
    },
  ];

  const ageing = calculateCustomerAgeing(customers, invoices, payments, returns, '2026-03-31');
  const c1 = ageing.rows.find((r) => r.partyId === 'c1');
  const c2 = ageing.rows.find((r) => r.partyId === 'c2');
  assert.ok(c1 && c2);
  // c1: i2 (75k, 49d) reduced FIFO by payment 25k => 50k in 31-60; i1 (50k - 10k return = 40k, 11d) => 40k in 0-30
  assert.equal(c1.bucket31To60, 50000);
  assert.equal(c1.bucket0To30, 40000);
  assert.equal(c1.totalDue, 90000);
  assert.equal(c2.bucketOver90, 30000);

  const topCust = calculateTopCustomers(customers, invoices, returns, '2026-01-01', '2026-03-31');
  assert.equal(topCust.length, 1);
  assert.equal(topCust[0].netSales, 115000); // 125k - 10k return

  const topProd = calculateTopProducts(products, invoices, returns, '2026-01-01', '2026-03-31');
  assert.equal(topProd[0].productId, 'p2');
  assert.equal(topProd[0].netRevenue, 75000);
  assert.equal(topProd[1].productId, 'p1');
  assert.equal(topProd[1].netQuantity, 8);
});
