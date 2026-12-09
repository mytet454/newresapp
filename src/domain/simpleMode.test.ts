import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomerSummarySentence,
  buildExpenseConsequence,
  buildInvoiceOneLineSummary,
  buildPaymentConsequence,
  buildProductSummarySentence,
  buildPurchaseConsequence,
  buildReturnConsequence,
  buildSaleConsequence,
  buildVoidConsequence,
  detectSaleSoftWarnings,
  formatTerm,
  getDefaultUiModeForRole,
} from './simpleMode';

test('default UI mode defaults to simple for owner/cashier/keeper and accountant for accountants', () => {
  assert.equal(getDefaultUiModeForRole('owner'), 'simple');
  assert.equal(getDefaultUiModeForRole('cashier'), 'simple');
  assert.equal(getDefaultUiModeForRole('warehouse_keeper'), 'simple');
  assert.equal(getDefaultUiModeForRole('accountant'), 'accountant');
  assert.equal(getDefaultUiModeForRole('external_accountant'), 'accountant');
});

test('plain dictionary formats simple vs accountant terms with brackets', () => {
  assert.equal(formatTerm('receivables', 'simple'), 'مبالغ لك عند الزبائن');
  assert.equal(
    formatTerm('receivables', 'accountant'),
    'مبالغ لك عند الزبائن (الذمم المدينة)'
  );
  assert.equal(formatTerm('cogs', 'simple'), 'تكلفة ما بعته');
  assert.equal(
    formatTerm('cogs', 'accountant'),
    'تكلفة ما بعته (تكلفة البضاعة المباعة)'
  );
  assert.equal(formatTerm('post', 'simple'), 'حفظ');
  assert.equal(formatTerm('voidInvoice', 'simple'), 'إلغاء الفاتورة');
  assert.equal(formatTerm('voidInvoice', 'accountant'), 'إلغاء الفاتورة');
});

test('sale consequence handles partial payment and balanced journal preview', () => {
  const c = buildSaleConsequence({
    partyName: 'مستشفى الأمل',
    netTotal: 100000,
    paidAmount: 40000,
    paymentMethod: 'credit',
    paidChannel: 'cash',
    lines: [
      {
        productName: 'كمامات N95',
        unit: 'علبة',
        quantity: 10,
        lotNumber: 'LOT-01',
        expiryDate: '2027-05-01',
        unitCost: 6000,
      },
    ],
  });

  assert.equal(c.plainSentences.length, 2);
  assert.ok(c.plainSentences[0].includes('10 علبة'));
  assert.ok(c.plainSentences[1].includes('40,000 د.ع'));
  assert.ok(c.plainSentences[1].includes('60,000 د.ع'));

  const sumDr = c.journalPreview.reduce((s, l) => s + l.debit, 0);
  const sumCr = c.journalPreview.reduce((s, l) => s + l.credit, 0);
  assert.equal(sumDr, sumCr);
  assert.equal(sumDr, 160000);
});

test('purchase, payment, expense, return, and void consequences stay balanced', () => {
  const pur = buildPurchaseConsequence({
    supplierName: 'مذخر الرافدين',
    warehouseName: 'المخزن الرئيسي',
    netTotal: 250000,
    paidAmount: 100000,
    paymentMethod: 'credit',
    paidChannel: 'transfer',
    lines: [{ productName: 'سرنجات', unit: 'باكيت', quantity: 25 }],
  });
  assert.equal(
    pur.journalPreview.reduce((s, l) => s + l.debit, 0),
    pur.journalPreview.reduce((s, l) => s + l.credit, 0)
  );
  assert.ok(pur.plainSentences[1].includes('150,000 د.ع'));

  const pay = buildPaymentConsequence({
    direction: 'in',
    partyName: 'عيادة دجلة',
    amount: 50000,
    method: 'cash',
    currentBalance: 120000,
  });
  assert.ok(pay.plainSentences[0].includes('70,000 د.ع'));

  const exp = buildExpenseConsequence({
    categoryName: 'كهرباء',
    amount: 35000,
    paidFromCode: '101',
  });
  assert.equal(exp.journalPreview[0].debit, 35000);

  const ret = buildReturnConsequence({
    kind: 'sale',
    partyName: 'مستشفى الأمل',
    refundMethod: 'credit',
    totalUnits: 2,
    totalAmount: 20000,
    cogsTotal: 12000,
  });
  assert.equal(
    ret.journalPreview.reduce((s, l) => s + l.debit, 0),
    ret.journalPreview.reduce((s, l) => s + l.credit, 0)
  );

  const v = buildVoidConsequence({
    invoiceNumber: 'INV-2026-000010',
    kind: 'sale',
    partyName: 'زبون نقدي',
    totalAmount: 50000,
    paidAmount: 50000,
    paymentMethod: 'cash',
    totalUnits: 5,
  });
  assert.ok(v.plainSentences[0].includes('5'));
});

test('soft warning detector warns without blocking on below cost, high discount, qty spike, and date', () => {
  const warnings = detectSaleSoftWarnings({
    dateYmd: '2026-01-01',
    todayYmd: '2026-06-01',
    grossLinesSubtotal: 100000,
    totalDiscount: 30000,
    lines: [
      {
        productName: 'أوكسيميتر',
        quantity: 30,
        unitPrice: 4000,
        discount: 0,
        avgCost: 5000,
        usualQty: 5,
      },
    ],
  });
  const keys = new Set(warnings.map((w) => w.key));
  assert.ok(keys.has('price_below_cost'));
  assert.ok(keys.has('high_discount'));
  assert.ok(keys.has('unusual_qty'));
  assert.ok(keys.has('distant_date'));
});

test('detail summary sentences format amounts and days in plain Arabic', () => {
  const nowMs = Date.UTC(2026, 6, 15);
  const custSummary = buildCustomerSummarySentence({
    kind: 'customer',
    balance: 1250000,
    payments: [
      {
        id: 'p1',
        officeId: 'o1',
        partyId: 'c1',
        direction: 'in',
        amount: 200000,
        method: 'cash',
        date: new Date(nowMs - 5 * 24 * 60 * 60 * 1000).toISOString(),
      },
    ],
    nowMs,
  });
  assert.equal(custSummary, 'عليه 1,250,000 د.ع — آخر دفعة قبل 5 يوماً');

  const prodSummary = buildProductSummarySentence({
    quantityOnHand: 45,
    unit: 'علبة',
    batches: [{ quantityOnHand: 45, expiryDate: '2026-08-16' }],
    nowMs,
  });
  assert.equal(prodSummary, 'المتوفر 45 علبة — أقرب انتهاء بعد 32 يوماً');

  const invSummary = buildInvoiceOneLineSummary({
    status: 'posted',
    total: 50000,
    paid: 20000,
    creatorName: 'د. علي الجبوري',
    dateIso: '2026-07-15T10:15:00.000Z',
  });
  assert.ok(invSummary.includes('30,000 د.ع'));
  assert.ok(invSummary.includes('د. علي الجبوري'));
});
