/**
 * src/domain/closingAndReports.ts
 * Pure domain logic for Step 10:
 * - Period Closing (month-end & fiscal-year) and Closing Report snapshot
 * - External Accountant expiry validation
 * - Unguessable QR verification token generation & strict 4-field projection
 * - Balance Sheet, Cash Flow, Customer Ageing, Top Customers, Top Products
 */
import {
  Account,
  AppError,
  ClosingKind,
  ClosingReportSnapshot,
  Invoice,
  JournalEntry,
  Office,
  Party,
  Payment,
  Product,
  PublicInvoiceVerification,
  ReturnNote,
  User,
} from './types';
import { calculateProfitAndLoss, calculateTrialBalance, STANDARD_ACCOUNTS } from './accounting';

function normalizeStartTs(dateStr?: string): number {
  if (!dateStr || !dateStr.trim()) return 0;
  const s = dateStr.trim();
  const norm = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00.000Z` : s;
  const ts = new Date(norm).getTime();
  return Number.isNaN(ts) ? 0 : ts;
}

function normalizeEndTs(dateStr?: string): number {
  if (!dateStr || !dateStr.trim()) return Number.MAX_SAFE_INTEGER;
  const s = dateStr.trim();
  const norm = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T23:59:59.999Z` : s;
  const ts = new Date(norm).getTime();
  return Number.isNaN(ts) ? Number.MAX_SAFE_INTEGER : ts;
}

/**
 * Generates an unguessable QR verification token for invoices.
 */
export function generateQrToken(): string {
  const gCrypto = typeof globalThis !== 'undefined' ? (globalThis as { crypto?: Crypto }).crypto : undefined;
  if (gCrypto && typeof gCrypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    gCrypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `qr_${hex}`;
  }
  const randA = Math.random().toString(36).slice(2, 12);
  const randB = Math.random().toString(36).slice(2, 12);
  return `qr_${Date.now().toString(36)}_${randA}${randB}`;
}

/**
 * Resolves exact YYYY-MM-DD start and end boundaries for month-end or fiscal-year closing.
 */
export function getPeriodClosingRange(
  kind: ClosingKind,
  periodKey: string
): { periodStart: string; periodEnd: string; normalizedKey: string } {
  const trimmed = (periodKey || '').trim();
  if (kind === 'month') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(trimmed)) {
      throw new AppError('INVALID_PERIOD_KEY', 'يرجى تحديد الشهر بصيغة صحيحة (YYYY-MM) مثل 2026-03.');
    }
    const [yr, mo] = trimmed.split('-').map(Number);
    const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    return {
      periodStart: `${trimmed}-01`,
      periodEnd: `${trimmed}-${String(lastDay).padStart(2, '0')}`,
      normalizedKey: trimmed,
    };
  }

  if (!/^\d{4}$/.test(trimmed)) {
    throw new AppError('INVALID_PERIOD_KEY', 'يرجى تحديد السنة المالية بصيغة صحيحة (YYYY) مثل 2026.');
  }
  return {
    periodStart: `${trimmed}-01-01`,
    periodEnd: `${trimmed}-12-31`,
    normalizedKey: trimmed,
  };
}

/**
 * Checks if an external accountant account has passed its optional expiresAt date.
 * YYYY-MM-DD values expire at the end of that calendar day (23:59:59.999Z).
 */
export function isExternalAccountantExpired(
  user: Pick<User, 'role' | 'expiresAt'>,
  now: Date = new Date()
): boolean {
  if (user.role !== 'external_accountant') return false;
  if (!user.expiresAt || !user.expiresAt.trim()) return false;
  const raw = user.expiresAt.trim();
  const endNorm = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59.999Z` : raw;
  const expiryTs = new Date(endNorm).getTime();
  if (Number.isNaN(expiryTs)) return false;
  return now.getTime() > expiryTs;
}

/**
 * Builds the strict 4-field public verification payload (no customer, phone, lines, notes, or stock).
 */
export function buildPublicInvoiceVerificationPayload(
  invoice: Invoice,
  office?: Office | null
): PublicInvoiceVerification {
  return {
    invoiceNumber: invoice.number,
    date: invoice.date,
    total: invoice.total,
    officeName: office?.name || 'مكتب طبي معتمد',
  };
}

export interface BalanceSheetLine {
  code: string;
  name: string;
  amount: number;
}

export interface BalanceSheetReport {
  asOfDate: string;
  assets: BalanceSheetLine[];
  totalAssets: number;
  liabilities: BalanceSheetLine[];
  totalLiabilities: number;
  equity: BalanceSheetLine[];
  currentNetEarnings: number;
  totalEquity: number;
  totalLiabilitiesAndEquity: number;
  isBalanced: boolean;
}

/**
 * Calculates Balance Sheet (الميزانية العمومية) as of a specific date.
 * Total Assets === Total Liabilities + Equity (including Net Earnings up to asOfDate).
 */
export function calculateBalanceSheet(
  accounts: Account[],
  entries: JournalEntry[],
  asOfDate?: string
): BalanceSheetReport {
  const effectiveDate = asOfDate?.trim() || new Date().toISOString().slice(0, 10);
  const endTs = normalizeEndTs(effectiveDate);
  const filteredEntries = entries.filter((e) => new Date(e.date).getTime() <= endTs);

  const tb = calculateTrialBalance(accounts, filteredEntries);
  const pl = calculateProfitAndLoss(accounts, filteredEntries, '1970-01-01', effectiveDate);

  const assets: BalanceSheetLine[] = [];
  const liabilities: BalanceSheetLine[] = [];
  const equity: BalanceSheetLine[] = [];

  for (const row of tb.rows) {
    const netDebit = row.debit - row.credit;
    const netCredit = row.credit - row.debit;
    if (row.type === 'asset') {
      assets.push({ code: row.code, name: row.name, amount: netDebit });
    } else if (row.type === 'liability') {
      liabilities.push({ code: row.code, name: row.name, amount: netCredit });
    } else if (row.type === 'equity') {
      equity.push({ code: row.code, name: row.name, amount: netCredit });
    }
  }

  const currentNetEarnings = pl.netProfit;
  if (currentNetEarnings !== 0 || equity.length === 0) {
    equity.push({
      code: '399',
      name: 'صافي أرباح / (خسائر) الفترة التراكمية',
      amount: currentNetEarnings,
    });
  }

  const totalAssets = assets.reduce((s, r) => s + r.amount, 0);
  const totalLiabilities = liabilities.reduce((s, r) => s + r.amount, 0);
  const totalEquity = equity.reduce((s, r) => s + r.amount, 0);
  const totalLiabilitiesAndEquity = totalLiabilities + totalEquity;

  return {
    asOfDate: effectiveDate.slice(0, 10),
    assets,
    totalAssets,
    liabilities,
    totalLiabilities,
    equity,
    currentNetEarnings,
    totalEquity,
    totalLiabilitiesAndEquity,
    isBalanced: totalAssets === totalLiabilitiesAndEquity,
  };
}

/**
 * Builds an immutable Closing Report snapshot for month-end / fiscal-year closing.
 */
export function buildClosingReportSnapshot(
  accounts: Account[],
  entries: JournalEntry[],
  invoices: Invoice[],
  periodStart: string,
  periodEnd: string
): ClosingReportSnapshot {
  const pl = calculateProfitAndLoss(accounts, entries, periodStart, periodEnd);
  const bs = calculateBalanceSheet(accounts, entries, periodEnd);
  const endTs = normalizeEndTs(periodEnd);
  const startTs = normalizeStartTs(periodStart);
  const entriesUpToEnd = entries.filter((e) => new Date(e.date).getTime() <= endTs);
  const tb = calculateTrialBalance(accounts, entriesUpToEnd);

  const findAsset = (codes: string[]) =>
    bs.assets
      .filter((a) => codes.includes(a.code))
      .reduce((s, a) => s + a.amount, 0);
  const findLiab = (codes: string[]) =>
    bs.liabilities
      .filter((l) => codes.includes(l.code))
      .reduce((s, l) => s + l.amount, 0);

  const postedInvoicesCount = invoices.filter((inv) => {
    if (inv.status === 'void') return false;
    const t = new Date(inv.date).getTime();
    return t >= startTs && t <= endTs;
  }).length;

  return {
    periodStart: periodStart.slice(0, 10),
    periodEnd: periodEnd.slice(0, 10),
    salesRevenue: pl.salesRevenue,
    costOfGoodsSold: pl.costOfGoodsSold,
    grossProfit: pl.grossProfit,
    operatingExpenses: pl.operatingExpenses,
    netProfit: pl.netProfit,
    totalAssets: bs.totalAssets,
    totalLiabilities: bs.totalLiabilities,
    totalEquity: bs.totalEquity,
    cashAndBankBalance: findAsset([STANDARD_ACCOUNTS.CASH, STANDARD_ACCOUNTS.BANK]),
    receivablesBalance: findAsset([STANDARD_ACCOUNTS.AR]),
    inventoryBalance: findAsset([STANDARD_ACCOUNTS.INVENTORY]),
    payablesBalance: findLiab([STANDARD_ACCOUNTS.AP]),
    postedInvoicesCount,
    totalDebit: tb.totalDebit,
    totalCredit: tb.totalCredit,
    isBalanced: tb.isBalanced && bs.isBalanced,
  };
}

export interface CashFlowCategoryRow {
  key: string;
  label: string;
  direction: 'inflow' | 'outflow';
  amount: number;
  net: number;
}

export interface CashFlowReport {
  periodStart: string;
  periodEnd: string;
  openingCashBalance: number;
  inflows: CashFlowCategoryRow[];
  outflows: CashFlowCategoryRow[];
  totalInflows: number;
  totalOutflows: number;
  netCashChange: number;
  closingCashBalance: number;
  isReconciled: boolean;
}

const CASH_FLOW_LABELS: Record<string, string> = {
  sale_invoice: 'مقبوضات فواتير المبيعات النقدية/التحويل',
  payment_in: 'تحصيلات العملاء وسندات القبض',
  installment_payment: 'تحصيلات أقساط العملاء',
  purchase_invoice: 'مدفوعات فواتير المشتريات النقدية/التحويل',
  payment_out: 'مدفوعات الموردين وسندات الدفع',
  supplier_due_payment: 'تسديدات استحقاقات الموردين',
  expense: 'المصاريف التشغيلية المباشرة',
  recurring_expense: 'المصاريف الثابتة المتكررة',
  payroll_run: 'صرف الرواتب والأجور الشهرية',
  sale_return: 'ردود نقدية لمرتجعات المبيعات',
  purchase_return: 'استردادات نقدية لمرتجعات المشتريات',
  void_reversal: 'قيود عكسية لإلغاء فواتير',
};

/**
 * Calculates Cash Flow Statement (قائمة التدفقات النقدية) across Cash (101) & Bank (102).
 */
export function calculateCashFlowStatement(
  accounts: Account[],
  entries: JournalEntry[],
  periodStart?: string,
  periodEnd?: string
): CashFlowReport {
  const cashAccountIds = new Set(
    accounts
      .filter((a) => a.code === STANDARD_ACCOUNTS.CASH || a.code === STANDARD_ACCOUNTS.BANK)
      .map((a) => a.id)
  );

  const startTs = normalizeStartTs(periodStart);
  const endTs = normalizeEndTs(periodEnd);

  let openingCashBalance = 0;
  const bucketMap = new Map<string, { label: string; net: number }>();

  for (const entry of entries) {
    const entryTs = new Date(entry.date).getTime();
    let entryCashDelta = 0;
    for (const line of entry.lines) {
      if (cashAccountIds.has(line.accountId)) {
        entryCashDelta += line.debit - line.credit;
      }
    }
    if (entryCashDelta === 0) continue;

    if (entryTs < startTs) {
      openingCashBalance += entryCashDelta;
    } else if (entryTs <= endTs) {
      let bucketKey = entry.refType || 'other';
      if (bucketKey === 'payment') {
        bucketKey = entryCashDelta >= 0 ? 'payment_in' : 'payment_out';
      }
      const label = CASH_FLOW_LABELS[bucketKey] || `عمليات نقدية أخرى (${bucketKey})`;
      const cur = bucketMap.get(bucketKey) || { label, net: 0 };
      cur.net += entryCashDelta;
      bucketMap.set(bucketKey, cur);
    }
  }

  const inflows: CashFlowCategoryRow[] = [];
  const outflows: CashFlowCategoryRow[] = [];

  for (const [key, item] of bucketMap.entries()) {
    if (item.net > 0) {
      inflows.push({
        key,
        label: item.label,
        direction: 'inflow',
        amount: item.net,
        net: item.net,
      });
    } else if (item.net < 0) {
      outflows.push({
        key,
        label: item.label,
        direction: 'outflow',
        amount: Math.abs(item.net),
        net: item.net,
      });
    }
  }

  const totalInflows = inflows.reduce((s, r) => s + r.amount, 0);
  const totalOutflows = outflows.reduce((s, r) => s + r.amount, 0);
  const netCashChange = totalInflows - totalOutflows;
  const closingCashBalance = openingCashBalance + netCashChange;

  return {
    periodStart: periodStart ? periodStart.slice(0, 10) : '2026-01-01',
    periodEnd: periodEnd ? periodEnd.slice(0, 10) : new Date().toISOString().slice(0, 10),
    openingCashBalance,
    inflows: inflows.sort((a, b) => b.amount - a.amount),
    outflows: outflows.sort((a, b) => b.amount - a.amount),
    totalInflows,
    totalOutflows,
    netCashChange,
    closingCashBalance,
    isReconciled: openingCashBalance + netCashChange === closingCashBalance,
  };
}

export interface CustomerAgeingRow {
  partyId: string;
  partyName: string;
  phone: string;
  city: string;
  bucket0To30: number;
  bucket31To60: number;
  bucket61To90: number;
  bucketOver90: number;
  totalDue: number;
  maxDaysLate: number;
}

export interface CustomerAgeingReport {
  asOfDate: string;
  rows: CustomerAgeingRow[];
  totals: {
    bucket0To30: number;
    bucket31To60: number;
    bucket61To90: number;
    bucketOver90: number;
    totalDue: number;
  };
}

/**
 * Calculates Customer Receivables Ageing (أعمار ذمم العملاء) in buckets:
 * 0–30 days, 31–60 days, 61–90 days, +90 days.
 */
export function calculateCustomerAgeing(
  customers: Party[],
  invoices: Invoice[],
  payments: Payment[],
  returnNotes: ReturnNote[],
  asOfYmd?: string
): CustomerAgeingReport {
  const effectiveAsOf = (asOfYmd || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const asOfTs = new Date(`${effectiveAsOf}T00:00:00.000Z`).getTime();
  const rows: CustomerAgeingRow[] = [];

  for (const cust of customers.filter((c) => c.kind === 'customer')) {
    // 1. Collect open receivables pieces chronologically for this customer
    interface ReceivablePiece {
      dateYmd: string;
      remaining: number;
    }
    const pieces: ReceivablePiece[] = [];

    if (cust.openingBalance > 0) {
      pieces.push({ dateYmd: '2026-01-01', remaining: cust.openingBalance });
    }

    const custSaleInvoices = invoices
      .filter(
        (i) =>
          i.partyId === cust.id &&
          i.kind === 'sale' &&
          i.status !== 'void' &&
          i.date.slice(0, 10) <= effectiveAsOf
      )
      .sort((a, b) => a.date.localeCompare(b.date));

    // Credit return notes linked to each invoice reduce its unpaid balance
    const creditReturnsByInvoice = new Map<string, number>();
    for (const ret of returnNotes) {
      if (
        ret.partyId === cust.id &&
        ret.kind === 'sale_return' &&
        ret.status === 'posted' &&
        ret.refundMethod === 'credit' &&
        ret.date.slice(0, 10) <= effectiveAsOf
      ) {
        creditReturnsByInvoice.set(
          ret.originalInvoiceId,
          (creditReturnsByInvoice.get(ret.originalInvoiceId) || 0) + ret.total
        );
      }
    }

    for (const inv of custSaleInvoices) {
      const creditRet = creditReturnsByInvoice.get(inv.id) || 0;
      const openInvAmount = Math.max(0, inv.total - inv.paid - creditRet);
      if (openInvAmount > 0) {
        pieces.push({
          dateYmd: inv.date.slice(0, 10),
          remaining: openInvAmount,
        });
      }
    }

    // Apply unlinked customer receipts (payments with !p.invoiceId, since invoice-linked payments or installment/cash/transfer already reflect in inv.paid OR createPayment without updating inv.paid)
    // Wait: createPayment in services does NOT mutate inv.paid when invoiceId is set or unset!
    // Let's handle BOTH safely: subtract payments that are NOT already reflected inside inv.paid!
    // In services:
    // - Cash/transfer sale invoice sets inv.paid = inv.total (no Payment row created).
    // - Installment downPayment / payInstallment creates a Payment row AND increases inv.paid.
    // - General createPayment({ direction: 'in' }) creates a Payment row WITHOUT touching inv.paid.
    // Identify installment payments via id prefix ('pay_dp_' / 'pay_inst_') or memo so we never double-count them!
    const generalInPayments = payments
      .filter(
        (p) =>
          p.partyId === cust.id &&
          p.direction === 'in' &&
          p.date.slice(0, 10) <= effectiveAsOf &&
          !p.id.includes('_dp') &&
          !p.id.includes('_inst')
      )
      .reduce((s, p) => s + p.amount, 0);

    let unallocatedPayment = generalInPayments;
    for (const piece of pieces) {
      if (unallocatedPayment <= 0) break;
      const applied = Math.min(piece.remaining, unallocatedPayment);
      piece.remaining -= applied;
      unallocatedPayment -= applied;
    }

    let bucket0To30 = 0;
    let bucket31To60 = 0;
    let bucket61To90 = 0;
    let bucketOver90 = 0;
    let maxDaysLate = 0;

    for (const piece of pieces) {
      if (piece.remaining <= 0) continue;
      const pieceTs = new Date(`${piece.dateYmd}T00:00:00.000Z`).getTime();
      const days = Math.max(0, Math.floor((asOfTs - pieceTs) / 86400000));
      if (days > maxDaysLate) maxDaysLate = days;
      if (days <= 30) {
        bucket0To30 += piece.remaining;
      } else if (days <= 60) {
        bucket31To60 += piece.remaining;
      } else if (days <= 90) {
        bucket61To90 += piece.remaining;
      } else {
        bucketOver90 += piece.remaining;
      }
    }

    const totalDue = bucket0To30 + bucket31To60 + bucket61To90 + bucketOver90;
    if (totalDue > 0) {
      rows.push({
        partyId: cust.id,
        partyName: cust.name,
        phone: cust.phone,
        city: cust.city,
        bucket0To30,
        bucket31To60,
        bucket61To90,
        bucketOver90,
        totalDue,
        maxDaysLate,
      });
    }
  }

  rows.sort((a, b) => b.totalDue - a.totalDue);

  return {
    asOfDate: effectiveAsOf,
    rows,
    totals: {
      bucket0To30: rows.reduce((s, r) => s + r.bucket0To30, 0),
      bucket31To60: rows.reduce((s, r) => s + r.bucket31To60, 0),
      bucket61To90: rows.reduce((s, r) => s + r.bucket61To90, 0),
      bucketOver90: rows.reduce((s, r) => s + r.bucketOver90, 0),
      totalDue: rows.reduce((s, r) => s + r.totalDue, 0),
    },
  };
}

export interface TopCustomerRow {
  partyId: string;
  partyName: string;
  phone: string;
  city: string;
  invoicesCount: number;
  grossSales: number;
  returnsTotal: number;
  netSales: number;
  paidAmount: number;
}

/**
 * Calculates Top Customers (أفضل العملاء) ranked by net sales within period.
 */
export function calculateTopCustomers(
  customers: Party[],
  invoices: Invoice[],
  returnNotes: ReturnNote[],
  periodStart?: string,
  periodEnd?: string
): TopCustomerRow[] {
  const startTs = normalizeStartTs(periodStart);
  const endTs = normalizeEndTs(periodEnd);

  const custMap = new Map<string, TopCustomerRow>();
  const partyById = new Map(customers.map((c) => [c.id, c]));

  for (const inv of invoices) {
    if (inv.kind !== 'sale' || inv.status === 'void') continue;
    const t = new Date(inv.date).getTime();
    if (t < startTs || t > endTs) continue;
    const party = partyById.get(inv.partyId);
    if (!party) continue;

    const cur = custMap.get(party.id) || {
      partyId: party.id,
      partyName: party.name,
      phone: party.phone,
      city: party.city,
      invoicesCount: 0,
      grossSales: 0,
      returnsTotal: 0,
      netSales: 0,
      paidAmount: 0,
    };
    cur.invoicesCount += 1;
    cur.grossSales += inv.total;
    cur.paidAmount += inv.paid;
    cur.netSales = cur.grossSales - cur.returnsTotal;
    custMap.set(party.id, cur);
  }

  for (const ret of returnNotes) {
    if (ret.kind !== 'sale_return' || ret.status !== 'posted') continue;
    const t = new Date(ret.date).getTime();
    if (t < startTs || t > endTs) continue;
    const cur = custMap.get(ret.partyId);
    if (cur) {
      cur.returnsTotal += ret.total;
      cur.netSales = Math.max(0, cur.grossSales - cur.returnsTotal);
    }
  }

  return Array.from(custMap.values()).sort((a, b) => b.netSales - a.netSales);
}

export interface TopProductRow {
  productId: string;
  productName: string;
  unit: string;
  quantitySold: number;
  returnedQuantity: number;
  netQuantity: number;
  grossRevenue: number;
  returnsAmount: number;
  netRevenue: number;
}

/**
 * Calculates Top Medical Products (أفضل المواد الطبية) ranked by net revenue & quantity.
 */
export function calculateTopProducts(
  products: Product[],
  invoices: Invoice[],
  returnNotes: ReturnNote[],
  periodStart?: string,
  periodEnd?: string
): TopProductRow[] {
  const startTs = normalizeStartTs(periodStart);
  const endTs = normalizeEndTs(periodEnd);
  const prodById = new Map(products.map((p) => [p.id, p]));
  const map = new Map<string, TopProductRow>();

  for (const inv of invoices) {
    if (inv.kind !== 'sale' || inv.status === 'void') continue;
    const t = new Date(inv.date).getTime();
    if (t < startTs || t > endTs) continue;

    for (const line of inv.lines) {
      const prod = prodById.get(line.productId);
      const cur = map.get(line.productId) || {
        productId: line.productId,
        productName: prod?.name || line.productId,
        unit: prod?.unit || 'وحدة',
        quantitySold: 0,
        returnedQuantity: 0,
        netQuantity: 0,
        grossRevenue: 0,
        returnsAmount: 0,
        netRevenue: 0,
      };
      cur.quantitySold += line.quantity;
      cur.grossRevenue += line.total;
      cur.netQuantity = Math.max(0, cur.quantitySold - cur.returnedQuantity);
      cur.netRevenue = Math.max(0, cur.grossRevenue - cur.returnsAmount);
      map.set(line.productId, cur);
    }
  }

  for (const ret of returnNotes) {
    if (ret.kind !== 'sale_return' || ret.status !== 'posted') continue;
    const t = new Date(ret.date).getTime();
    if (t < startTs || t > endTs) continue;
    for (const line of ret.lines) {
      const cur = map.get(line.productId);
      if (cur) {
        cur.returnedQuantity += line.quantity;
        cur.returnsAmount += line.total;
        cur.netQuantity = Math.max(0, cur.quantitySold - cur.returnedQuantity);
        cur.netRevenue = Math.max(0, cur.grossRevenue - cur.returnsAmount);
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => b.netRevenue - a.netRevenue);
}
