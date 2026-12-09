import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyInstallmentPaymentToPlan,
  assertNoChequesAllowed,
  buildInstallmentSchedule,
  buildPayrollJournalLines,
  calculatePayrollLine,
  evaluateSupplierDueStatus,
  isRecurringExpenseDueForMonth,
  refreshInstallmentPlanStatuses,
  summarizePayrollLines,
} from './advancedAccounting';
import { validateBalancedEntry } from './accounting';
import { Account, InstallmentPlan, RecurringExpense } from './types';

test('Installments strictly reject cheques', () => {
  assert.throws(
    () => assertNoChequesAllowed({ method: 'cheque' }),
    (err: any) => err.code === 'CHEQUES_NOT_ALLOWED'
  );
  assert.throws(
    () => assertNoChequesAllowed({ useCheques: true }),
    (err: any) => err.code === 'CHEQUES_NOT_ALLOWED'
  );
  assert.throws(
    () => assertNoChequesAllowed({ chequeNumber: 'CHK-123' }),
    (err: any) => err.code === 'CHEQUES_NOT_ALLOWED'
  );
  assert.doesNotThrow(() => assertNoChequesAllowed({ method: 'cash' }));
  assert.doesNotThrow(() => assertNoChequesAllowed({ method: 'transfer' }));
});

test('Installment schedule distributes integer remainder accurately and tracks partial + overdue', () => {
  const items = buildInstallmentSchedule({
    totalToFinance: 100000,
    count: 3,
    firstDueDate: '2026-01-10',
    intervalDays: 30,
    todayYmd: '2026-02-01',
    idPrefix: 'it',
  });

  assert.equal(items.length, 3);
  assert.equal(
    items.reduce((s, i) => s + i.amount, 0),
    100000
  );
  assert.equal(items[0].status, 'overdue');
  assert.equal(items[1].status, 'pending');

  const plan: InstallmentPlan = {
    id: 'plan_1',
    officeId: 'office_baghdad',
    invoiceId: 'inv_1',
    invoiceNumber: 'INV-S-1',
    partyId: 'party_1',
    partyName: 'مستشفى الأمل',
    totalInvoiceAmount: 150000,
    downPayment: 50000,
    financedAmount: 100000,
    paidAmount: 0,
    remainingBalance: 100000,
    chequesAllowed: false,
    items,
    createdByUserId: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  // Partial payment on installment #2 (which is still upcoming on 2026-02-09 relative to 2026-02-01)
  const { updatedPlan } = applyInstallmentPaymentToPlan(
    plan,
    items[1].id,
    15000,
    'transfer',
    '2026-02-01T10:00:00.000Z',
    '2026-02-01'
  );
  assert.equal(updatedPlan.paidAmount, 15000);
  assert.equal(updatedPlan.remainingBalance, 85000);
  assert.equal(updatedPlan.items[1].status, 'partial');
  assert.equal(updatedPlan.items[0].status, 'overdue');

  // When time advances past installment #3 due date, overdue flags update automatically
  const refreshedLater = refreshInstallmentPlanStatuses(updatedPlan, '2026-04-01');
  assert.equal(refreshedLater.items[1].status, 'overdue');
  assert.equal(refreshedLater.items[2].status, 'overdue');
});

test('Recurring expense idempotency by monthKey prevents double posting', () => {
  const tpl: RecurringExpense = {
    id: 'rec_1',
    officeId: 'office_baghdad',
    title: 'إيجار المستودع',
    category: 'مصاريف إيجار المستودعات',
    accountCode: '502',
    amount: 1200000,
    paidFrom: 'cash',
    frequency: 'monthly',
    dayOfMonth: 1,
    startMonth: '2026-02',
    postedMonths: ['2026-02'],
    lastPostedMonth: '2026-02',
    active: true,
    createdByUserId: 'u1',
    createdAt: '2026-02-01T00:00:00.000Z',
  };

  assert.equal(isRecurringExpenseDueForMonth(tpl, '2026-01'), false); // before startMonth
  assert.equal(isRecurringExpenseDueForMonth(tpl, '2026-02'), false); // already posted
  assert.equal(isRecurringExpenseDueForMonth(tpl, '2026-03'), true); // due!
  assert.equal(isRecurringExpenseDueForMonth({ ...tpl, active: false }, '2026-03'), false);
});

test('Payroll calculation and balanced journal lines', () => {
  const l1 = calculatePayrollLine({
    profileId: 'p1',
    employeeName: 'محاسب المكتب',
    roleTitle: 'محاسب',
    baseSalary: 1200000,
    bonuses: 150000,
    advances: 200000,
    deductions: 50000,
  });
  assert.equal(l1.netPay, 1100000);

  const l2 = calculatePayrollLine({
    profileId: 'p2',
    employeeName: 'أمين المستودع',
    roleTitle: 'أمين مستودع',
    baseSalary: 900000,
    bonuses: 0,
    advances: 100000,
    deductions: 0,
  });
  assert.equal(l2.netPay, 800000);

  const summary = summarizePayrollLines([l1, l2]);
  assert.equal(summary.totalNetPay, 1900000);

  const accounts: Account[] = [
    { id: 'a101', officeId: 'o1', code: '101', name: 'الصندوق', type: 'asset' },
    { id: 'a503', officeId: 'o1', code: '503', name: 'رواتب', type: 'expense' },
  ];
  const jLines = buildPayrollJournalLines(accounts, summary.totalNetPay, '101');
  assert.doesNotThrow(() => validateBalancedEntry(jLines));
  assert.equal(jLines[0].debit, 1900000);
  assert.equal(jLines[1].credit, 1900000);
});

test('Supplier due status flags overdue, due_soon, upcoming, and paid accurately', () => {
  assert.equal(evaluateSupplierDueStatus('2026-02-01', 0, '2026-02-10'), 'paid');
  assert.equal(evaluateSupplierDueStatus('2026-02-05', 500000, '2026-02-10'), 'overdue');
  assert.equal(evaluateSupplierDueStatus('2026-02-14', 500000, '2026-02-10'), 'due_soon');
  assert.equal(evaluateSupplierDueStatus('2026-03-01', 500000, '2026-02-10'), 'upcoming');
});
