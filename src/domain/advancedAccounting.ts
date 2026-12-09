/**
 * src/domain/advancedAccounting.ts
 * Pure domain logic for Step 9 — Advanced Accounting Part 2:
 * - Supplier Dues status & due-date calculations
 * - Customer Invoice Installment Plans (STRICTLY NO CHEQUES)
 * - Recurring Fixed Expenses (idempotent by YYYY-MM monthKey)
 * - Monthly Payroll calculation & balanced double-entry builder
 */
import {
  Account,
  AppError,
  InstallmentItem,
  InstallmentPlan,
  InstallmentStatus,
  JournalLine,
  PayrollEmployeeLine,
  RecurringExpense,
  SupplierDueStatus,
} from './types';

function toYmdUtc(dateStr: string): string {
  const s = (dateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) {
    throw new AppError('INVALID_DATE', 'تنسيق التاريخ غير صالح. استخدم صيغة YYYY-MM-DD.');
  }
  return d.toISOString().slice(0, 10);
}

export function getTodayYmd(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function getMonthKey(dateInput?: string | Date): string {
  if (!dateInput) {
    return new Date().toISOString().slice(0, 7);
  }
  if (dateInput instanceof Date) {
    return dateInput.toISOString().slice(0, 7);
  }
  const trimmed = dateInput.trim();
  if (/^\d{4}-\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 7);
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) {
    throw new AppError('INVALID_MONTH', 'صيغة الشهر غير صالحة. استخدم الصيغة YYYY-MM.');
  }
  return d.toISOString().slice(0, 7);
}

export function addDaysToYmd(baseYmd: string, days: number): string {
  const ymd = toYmdUtc(baseYmd);
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function computeDaysUntilDue(dueDate: string, todayYmd: string = getTodayYmd()): number {
  const due = toYmdUtc(dueDate);
  const ref = toYmdUtc(todayYmd);
  const msDue = Date.parse(`${due}T00:00:00.000Z`);
  const msRef = Date.parse(`${ref}T00:00:00.000Z`);
  return Math.round((msDue - msRef) / (24 * 60 * 60 * 1000));
}

// ==========================================
// 1. Supplier Dues
// ==========================================
export function evaluateSupplierDueStatus(
  dueDate: string,
  remainingAmount: number,
  todayYmd: string = getTodayYmd(),
  dueSoonDays: number = 7
): SupplierDueStatus {
  if (remainingAmount <= 0) return 'paid';
  const days = computeDaysUntilDue(dueDate, todayYmd);
  if (days < 0) return 'overdue';
  if (days <= dueSoonDays) return 'due_soon';
  return 'upcoming';
}

// ==========================================
// 2. Customer Installment Plans (NO CHEQUES)
// ==========================================
export function assertNoChequesAllowed(input: {
  method?: string;
  useCheques?: boolean;
  chequeNumber?: string;
}): void {
  const method = (input.method || '').trim().toLowerCase();
  if (
    input.useCheques ||
    Boolean(input.chequeNumber && input.chequeNumber.trim()) ||
    method === 'cheque' ||
    method === 'check' ||
    method.includes('صك') ||
    method.includes('شيك')
  ) {
    throw new AppError(
      'CHEQUES_NOT_ALLOWED',
      'الدفع بالصكوك غير مدعوم في نظام الأقساط؛ استخدم الدفع النقدي أو التحويل المصرفي فقط.'
    );
  }
}

export function evaluateInstallmentItemStatus(
  item: Pick<InstallmentItem, 'amount' | 'paidAmount' | 'dueDate'>,
  todayYmd: string = getTodayYmd()
): InstallmentStatus {
  const remaining = Math.max(0, Math.round(item.amount) - Math.round(item.paidAmount));
  if (remaining <= 0) return 'paid';
  if (computeDaysUntilDue(item.dueDate, todayYmd) < 0) return 'overdue';
  if (item.paidAmount > 0) return 'partial';
  return 'pending';
}

export function buildInstallmentSchedule(params: {
  totalToFinance: number;
  count: number;
  firstDueDate: string;
  intervalDays?: number;
  todayYmd?: string;
  idPrefix?: string;
}): InstallmentItem[] {
  const totalToFinance = Math.round(params.totalToFinance);
  const count = Math.round(params.count);
  const intervalDays = Math.round(params.intervalDays ?? 30);
  const todayYmd = params.todayYmd || getTodayYmd();

  if (totalToFinance <= 0) {
    throw new AppError('VALIDATION_ERROR', 'المبلغ المطلوب تقسيطه يجب أن يكون أكبر من صفر.');
  }
  if (!Number.isFinite(count) || count < 1 || count > 36) {
    throw new AppError('VALIDATION_ERROR', 'عدد الأقساط يجب أن يكون بين 1 و 36 قسطاً.');
  }
  if (!Number.isFinite(intervalDays) || intervalDays < 1 || intervalDays > 365) {
    throw new AppError('VALIDATION_ERROR', 'الفاصل الزمني بين الأقساط يجب أن يكون بين 1 و 365 يوماً.');
  }

  const startYmd = toYmdUtc(params.firstDueDate);
  const baseShare = Math.floor(totalToFinance / count);
  const remainder = totalToFinance - baseShare * count;
  const prefix = params.idPrefix || 'inst_item';

  const items: InstallmentItem[] = [];
  for (let i = 0; i < count; i++) {
    const dueDate = i === 0 ? startYmd : addDaysToYmd(startYmd, i * intervalDays);
    const amount = i === count - 1 ? baseShare + remainder : baseShare;
    const item: InstallmentItem = {
      id: `${prefix}_${i + 1}`,
      index: i + 1,
      dueDate,
      amount,
      paidAmount: 0,
      status: 'pending',
    };
    item.status = evaluateInstallmentItemStatus(item, todayYmd);
    items.push(item);
  }
  return items;
}

export function refreshInstallmentPlanStatuses(
  plan: InstallmentPlan,
  todayYmd: string = getTodayYmd()
): InstallmentPlan {
  const items = plan.items.map((item) => ({
    ...item,
    status: evaluateInstallmentItemStatus(item, todayYmd),
  }));
  const paidAmount = items.reduce((s, it) => s + Math.round(it.paidAmount), 0);
  const remainingBalance = Math.max(0, Math.round(plan.financedAmount) - paidAmount);
  return {
    ...plan,
    paidAmount,
    remainingBalance,
    items,
  };
}

export function applyInstallmentPaymentToPlan(
  plan: InstallmentPlan,
  installmentId: string,
  paymentAmount: number,
  method: string,
  paidAt: string,
  todayYmd: string = getTodayYmd()
): { updatedPlan: InstallmentPlan; updatedItem: InstallmentItem; appliedAmount: number } {
  assertNoChequesAllowed({ method });
  if (method !== 'cash' && method !== 'transfer') {
    throw new AppError(
      'INVALID_PAYMENT_METHOD',
      'وسيلة سداد القسط المسموحة هي النقدي أو التحويل المصرفي فقط (لا صكوك).'
    );
  }

  const amount = Math.round(paymentAmount);
  if (amount <= 0) {
    throw new AppError('VALIDATION_ERROR', 'مبلغ القسط المدفوع يجب أن يكون أكبر من صفر.');
  }

  const targetIndex = plan.items.findIndex((it) => it.id === installmentId);
  if (targetIndex === -1) {
    throw new AppError('INSTALLMENT_NOT_FOUND', 'القسط المطلوب غير موجود ضمن خطة التقسيط.');
  }

  const target = plan.items[targetIndex];
  const itemRemaining = Math.max(0, Math.round(target.amount) - Math.round(target.paidAmount));
  if (itemRemaining <= 0) {
    throw new AppError('ALREADY_PAID', 'هذا القسط مسدد بالكامل مسبقاً.');
  }
  if (amount > itemRemaining) {
    throw new AppError(
      'OVERPAYMENT',
      `المبلغ المدفوع (${amount}) يتجاوز المتبقي من هذا القسط (${itemRemaining}).`
    );
  }

  const nextItems = plan.items.map((it, idx) => {
    if (idx !== targetIndex) {
      return {
        ...it,
        status: evaluateInstallmentItemStatus(it, todayYmd),
      };
    }
    const newPaid = Math.round(it.paidAmount) + amount;
    const updated: InstallmentItem = {
      ...it,
      paidAmount: newPaid,
      paidAt: newPaid >= it.amount ? paidAt : it.paidAt,
      status: 'pending',
    };
    updated.status = evaluateInstallmentItemStatus(updated, todayYmd);
    return updated;
  });

  const paidAmount = nextItems.reduce((s, it) => s + Math.round(it.paidAmount), 0);
  const remainingBalance = Math.max(0, Math.round(plan.financedAmount) - paidAmount);

  const updatedPlan: InstallmentPlan = {
    ...plan,
    paidAmount,
    remainingBalance,
    items: nextItems,
  };

  return {
    updatedPlan,
    updatedItem: nextItems[targetIndex],
    appliedAmount: amount,
  };
}

// ==========================================
// 3. Recurring Fixed Expenses (Idempotent by MonthKey)
// ==========================================
export function isRecurringExpenseDueForMonth(
  template: RecurringExpense,
  monthKey: string
): boolean {
  if (!template.active) return false;
  if (template.amount <= 0) return false;
  const normalizedMonth = getMonthKey(monthKey);
  if (template.startMonth && template.startMonth > normalizedMonth) return false;
  if (template.lastPostedMonth === normalizedMonth) return false;
  if (Array.isArray(template.postedMonths) && template.postedMonths.includes(normalizedMonth)) {
    return false;
  }
  return true;
}

export function buildRecurringExpensePostingDate(monthKey: string, dayOfMonth: number): string {
  const mk = getMonthKey(monthKey);
  const safeDay = Math.min(28, Math.max(1, Math.round(dayOfMonth || 1)));
  return `${mk}-${String(safeDay).padStart(2, '0')}T09:00:00.000Z`;
}

// ==========================================
// 4. Payroll Calculations & Balanced Journal
// ==========================================
export function calculatePayrollLine(input: {
  profileId: string;
  employeeName: string;
  roleTitle: string;
  baseSalary: number;
  bonuses?: number;
  advances?: number;
  deductions?: number;
}): PayrollEmployeeLine {
  const baseSalary = Math.max(0, Math.round(input.baseSalary || 0));
  const bonuses = Math.max(0, Math.round(input.bonuses || 0));
  const advances = Math.max(0, Math.round(input.advances || 0));
  const deductions = Math.max(0, Math.round(input.deductions || 0));

  const netPay = Math.max(0, baseSalary + bonuses - advances - deductions);
  return {
    profileId: input.profileId,
    employeeName: input.employeeName,
    roleTitle: input.roleTitle,
    baseSalary,
    bonuses,
    advances,
    deductions,
    netPay,
  };
}

export function summarizePayrollLines(lines: PayrollEmployeeLine[]): {
  totalBaseSalary: number;
  totalBonuses: number;
  totalAdvances: number;
  totalDeductions: number;
  totalNetPay: number;
} {
  return lines.reduce(
    (acc, line) => ({
      totalBaseSalary: acc.totalBaseSalary + line.baseSalary,
      totalBonuses: acc.totalBonuses + line.bonuses,
      totalAdvances: acc.totalAdvances + line.advances,
      totalDeductions: acc.totalDeductions + line.deductions,
      totalNetPay: acc.totalNetPay + line.netPay,
    }),
    {
      totalBaseSalary: 0,
      totalBonuses: 0,
      totalAdvances: 0,
      totalDeductions: 0,
      totalNetPay: 0,
    }
  );
}

export function buildPayrollJournalLines(
  accounts: Account[],
  totalNetPay: number,
  paidFromCode: '101' | '102'
): JournalLine[] {
  const amount = Math.round(totalNetPay);
  if (amount <= 0) {
    throw new AppError('VALIDATION_ERROR', 'صافي مسير الرواتب يجب أن يكون أكبر من صفر لترحيل القيد.');
  }

  const salaryAcc =
    accounts.find((a) => a.code === '503') ||
    accounts.find((a) => a.type === 'expense' && a.code === '502') ||
    accounts.find((a) => a.type === 'expense' && a.code !== '501');

  const cashOrBankAcc = accounts.find((a) => a.code === paidFromCode);

  if (!salaryAcc || !cashOrBankAcc) {
    throw new AppError(
      'ACCOUNT_NOT_FOUND',
      'حسابات الرواتب (503) أو الصندوق/المصرف غير معرفة في دليل الحسابات.'
    );
  }

  return [
    { accountId: salaryAcc.id, debit: amount, credit: 0 },
    { accountId: cashOrBankAcc.id, debit: 0, credit: amount },
  ];
}
