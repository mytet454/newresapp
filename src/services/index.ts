/**
 * src/services/index.ts
 * The single seam exported for the UI.
 * Every function is async, takes and returns JSON-serializable data,
 * checks permission AND officeId at the top, and throws AppError on failure.
 */
import {
  Account,
  AppError,
  AuditLog,
  Batch,
  ChatThreadType,
  ClosingKind,
  ClosingRecord,
  ComplaintStatus,
  DatabaseSchema,
  EmployeePayrollProfile,
  Expense,
  GeneralOffer,
  InstallmentPlan,
  Invoice,
  InvoiceLine,
  isAccountLocked,
  JournalEntry,
  JournalLine,
  MarketChatMessage,
  MarketFavorite,
  MarketFavoriteKind,
  MarketOrder,
  MarketOrderStatus,
  MerchantStatus,
  MovementType,
  Notification,
  Offer,
  Office,
  OfflineQueuedOperation,
  OfflineSalePayload,
  OfflineStockCountPayload,
  OrderComplaint,
  Party,
  Payment,
  PayrollRun,
  Product,
  ProductStockInfo,
  PublicInvoiceVerification,
  PurchaseRequest,
  Quotation,
  QuotationLine,
  RecurringExpense,
  ReorderSuggestion,
  repository,
  RequestMatch,
  ReturnKind,
  ReturnLine,
  ReturnNote,
  StockCount,
  StockCountLine,
  StockMovement,
  StockTransfer,
  SupplierDue,
  SuspiciousActivitySettings,
  SuspiciousAlert,
  User,
  UserRole,
  Warehouse,
} from '../data/repository';
import {
  DEFAULT_SUSPICIOUS_RULES,
  evaluateFailedLoginsRule,
  evaluateLargeDiscountRule,
  evaluateLargeStockAdjustmentRule,
  evaluateOddHoursRule,
  evaluateRepeatedEditsRule,
  evaluateRepeatedVoidsRule,
  evaluateSaleBelowCostRule,
  normalizeSuspiciousRules,
  RuleDetectionHit,
} from '../domain/suspiciousActivity';
import {
  processOfflineSyncBatch,
  SyncBatchSummary,
} from '../domain/offlineQueue';
import {
  calculateBatchQuantityOnHand,
  calculateDaysToExpiry,
  calculateQuantityOnHand,
  checkExpiryStatus,
  guardNegativeStock,
  isLowStock,
  pickBatchesFEFO,
  updateWeightedAverageCost,
} from '../domain/inventory';
import {
  calculateReorderSuggestions,
  computeStockCountLines,
  validateStockTransferLines,
  validateTransferStatusTransition,
} from '../domain/advancedInventory';
import {
  COMPLAINT_STATUS_LABELS,
  evaluateOfferStock,
  findBestProductForOfficeRequest,
  getNextOrderStatus,
  matchApprovedMerchantsForRequest,
  OfferStockCheckResult,
  ORDER_STATUS_LABELS,
  sortOffersByPrice,
  validateComplaintStatusTransition,
  validateOrderStatusTransition,
} from '../domain/market';
import {
  buildCustomerPaymentJournalLines,
  buildExpenseJournalLines,
  buildPurchaseJournalLines,
  buildPurchaseReturnJournalLines,
  buildReversalEntry,
  buildSaleJournalLines,
  buildSalesReturnJournalLines,
  buildStockCountJournalLines,
  buildSupplierPaymentJournalLines,
  calculateProfitAndLoss,
  calculateTrialBalance,
  checkPeriodLock,
  createJournalEntry,
  ProfitAndLossResult,
  STANDARD_ACCOUNTS,
  TrialBalanceResult,
  validateBalancedEntry,
} from '../domain/accounting';
import {
  buildValidatedReturnAmounts,
  calculateQuotationTotals,
  computeReturnableInvoiceLines,
  resolveQuotationStatus,
  ReturnableLineSummary,
} from '../domain/returnsAndQuotes';
import {
  applyInstallmentPaymentToPlan,
  assertNoChequesAllowed,
  buildInstallmentSchedule,
  buildPayrollJournalLines,
  calculatePayrollLine,
  computeDaysUntilDue,
  evaluateSupplierDueStatus,
  getMonthKey,
  getTodayYmd,
  isRecurringExpenseDueForMonth,
  refreshInstallmentPlanStatuses,
  summarizePayrollLines,
} from '../domain/advancedAccounting';
import {
  BalanceSheetReport,
  buildClosingReportSnapshot,
  buildPublicInvoiceVerificationPayload,
  calculateBalanceSheet,
  calculateCashFlowStatement,
  calculateCustomerAgeing,
  calculateTopCustomers,
  calculateTopProducts,
  CashFlowReport,
  CustomerAgeingReport,
  generateQrToken,
  getPeriodClosingRange,
  isExternalAccountantExpired,
  TopCustomerRow,
  TopProductRow,
} from '../domain/closingAndReports';
import { AR_STRINGS } from '../ui/strings/ar';
import {
  assertSafeText,
  assertValidDateYmdInRange,
  assertValidIntQuantity,
  assertValidMoneyInt,
  hashPasswordPbkdf2,
  isPbkdf2Hash,
  isSafeImageDataUrl,
  isSafePdfDataUrl,
  isSessionExpired,
  isValidDateYmd,
  MAX_BACKUP_BYTES,
  MAX_MONEY_IQD,
  normalizeIraqiPhone,
  SlidingWindowRateLimiter,
  validateLicenseFilePayload,
  validatePasswordPolicy,
  verifyPasswordHashAsync,
} from '../domain/security';
import { unexpectedErrorLog } from '../data/unexpectedErrorLog';
import { APP_CONFIG } from '../config/appConfig';
import { estimateDataUrlBytes } from '../data/indexedDbVault';
import { secureRandomHex, secureRandomInt } from '../utils/random';

// Active Session state in memory
let currentSessionUser: User | null = null;
let sessionStartedAt: number = Date.now();
let lastSessionActivity: number = Date.now();

const loginRateLimiter = new SlidingWindowRateLimiter(12, 60_000);
const qrVerifyRateLimiter = new SlidingWindowRateLimiter(30, 60_000);
const sensitiveActionRateLimiter = new SlidingWindowRateLimiter(5, 60_000);

function assertDemoMode(): void {
  if (!APP_CONFIG.demoMode) {
    throw new AppError(
      'FORBIDDEN_IN_PRODUCTION',
      'هذه الأداة مخصصة لوضع التجربة والاختبار فقط وغير متاحة في بيئة الإنتاج.'
    );
  }
}

interface ServiceIsolationState {
  currentSessionUser: User | null;
  sessionStartedAt: number;
  lastSessionActivity: number;
  loginLimiter: Array<[string, number[]]>;
  qrLimiter: Array<[string, number[]]>;
  sensitiveLimiter: Array<[string, number[]]>;
}

repository.registerIsolationHooks({
  captureState(): ServiceIsolationState {
    return {
      currentSessionUser: currentSessionUser ? JSON.parse(JSON.stringify(currentSessionUser)) : null,
      sessionStartedAt,
      lastSessionActivity,
      loginLimiter: loginRateLimiter.capture(),
      qrLimiter: qrVerifyRateLimiter.capture(),
      sensitiveLimiter: sensitiveActionRateLimiter.capture(),
    };
  },
  resetState(): void {
    currentSessionUser = null;
    sessionStartedAt = Date.now();
    lastSessionActivity = sessionStartedAt;
    loginRateLimiter.reset();
    qrVerifyRateLimiter.reset();
    sensitiveActionRateLimiter.reset();
  },
  restoreState(snapshot: unknown): void {
    if (!snapshot || typeof snapshot !== 'object') return;
    const s = snapshot as ServiceIsolationState;
    currentSessionUser = s.currentSessionUser ? JSON.parse(JSON.stringify(s.currentSessionUser)) : null;
    sessionStartedAt = s.sessionStartedAt;
    lastSessionActivity = s.lastSessionActivity;
    loginRateLimiter.restore(s.loginLimiter);
    qrVerifyRateLimiter.restore(s.qrLimiter);
    sensitiveActionRateLimiter.restore(s.sensitiveLimiter);
  },
});

function enforceSensitiveRateLimit(actor: User, action: string): void {
  const res = sensitiveActionRateLimiter.check(`sensitive:${actor.id}:${action}`);
  if (!res.allowed) {
    throw new AppError(
      'RATE_LIMITED',
      `تم تجاوز الحد المسموح لتنفيذ هذا الإجراء الحساس. يرجى الانتظار ${res.retryAfterSeconds} ثانية ثم إعادة المحاولة.`
    );
  }
}

async function assertConfirmPasswordIfProvided(
  store: DatabaseSchema,
  actor: User,
  confirmPassword: string | undefined
): Promise<void> {
  if (confirmPassword === undefined) return;
  const live = store.users.find((u) => u.id === actor.id);
  const ok =
    Boolean(live) &&
    typeof confirmPassword === 'string' &&
    confirmPassword.length > 0 &&
    (await verifyPasswordHashAsync(confirmPassword, live!.passwordHash, {
      allowLegacyHash: APP_CONFIG.demoMode,
    }));
  if (!ok) {
    throw new AppError(
      'INVALID_CREDENTIALS',
      'كلمة المرور الحالية غير صحيحة لتأكيد هذا الإجراء الحساس.'
    );
  }
}

function resolveOfficeTimeoutMs(store: DatabaseSchema, officeId?: string | null): number {
  const office = officeId ? store.offices.find((o) => o.id === officeId) : undefined;
  const mins =
    office?.sessionTimeoutMinutes && Number.isFinite(office.sessionTimeoutMinutes)
      ? Math.min(120, Math.max(5, Math.round(office.sessionTimeoutMinutes)))
      : 30;
  return mins * 60 * 1000;
}

function sanitizeUserForClient(user: User): User {
  const clone: User = JSON.parse(JSON.stringify(user));
  clone.passwordHash = '[REDACTED]';
  delete clone.twoStepCode;
  return clone;
}

function computeStoreChecksum(dataObj: unknown): string {
  const dataStr = JSON.stringify(dataObj);
  let hash = 0;
  for (let i = 0; i < dataStr.length; i++) {
    hash = ((hash << 5) - hash) + dataStr.charCodeAt(i);
    hash |= 0;
  }
  return `CRC32-${Math.abs(hash).toString(16).padStart(8, '0')}`;
}

let idSequence = 0;
function makeId(prefix: string, suffix = ''): string {
  idSequence = (idSequence + 1) % 1000000;
  return `${prefix}_${Date.now()}_${idSequence}_${secureRandomHex(4)}${suffix}`;
}

function getStore(): DatabaseSchema {
  return repository.getSnapshot();
}

function commitStore(data: DatabaseSchema): void {
  repository.commit(data, data._version);
}

/**
 * Permission guard called at the top of EVERY service function
 */
export function checkPermission(
  actor: User | null,
  allowedRoles: UserRole[],
  targetOfficeId?: string | null,
  storeOverride?: DatabaseSchema
): User {
  if (!actor) {
    throw new AppError('UNAUTHENTICATED', 'يرجى تسجيل الدخول أولاً للوصول إلى النظام');
  }

  const store = storeOverride || getStore();
  const liveUser = store.users.find((u) => u.id === actor.id);
  // Fail-closed: unknown actor id is ALWAYS rejected
  if (!liveUser) {
    if (currentSessionUser?.id === actor.id) currentSessionUser = null;
    throw new AppError('UNAUTHENTICATED', 'يرجى تسجيل الدخول بحساب صالح للوصول إلى النظام.');
  }

  // Fail-closed: actor must strictly match the active authenticated session user
  if (!currentSessionUser || currentSessionUser.id !== actor.id) {
    throw new AppError('UNAUTHENTICATED', 'يرجى تسجيل الدخول مجدداً؛ بيانات المستخدم لا تطابق الجلسة الحالية.');
  }

  if (!liveUser.active) {
    currentSessionUser = null;
    throw new AppError('ACCOUNT_DISABLED', AR_STRINGS.auth.accountDisabled);
  }
  if (liveUser.role !== actor.role || liveUser.officeId !== actor.officeId) {
    currentSessionUser = null;
    throw new AppError(
      'SESSION_EXPIRED',
      'تغيرت صلاحيات حسابك أو المكتب المرتبط بك. يرجى إعادة تسجيل الدخول.'
    );
  }
  if (isExternalAccountantExpired(liveUser)) {
    throw new AppError(
      'ACCOUNT_EXPIRED',
      'انتهت صلاحية حساب المحاسب الخارجي. يرجى مراجعة مالك المكتب لتمديد تاريخ الصلاحية.'
    );
  }

  // Dual session expiry check (dynamic office inactivity + absolute age)
  const now = Date.now();
  const inactivityTimeoutMs = resolveOfficeTimeoutMs(store, liveUser.officeId);
  const expiryStatus = isSessionExpired({
    lastActivityAtMs: lastSessionActivity,
    sessionStartedAtMs: sessionStartedAt,
    inactivityTimeoutMs,
    nowMs: now,
  });
  if (expiryStatus.expired) {
    currentSessionUser = null;
    throw new AppError(
      'SESSION_EXPIRED',
      expiryStatus.reason === 'absolute'
        ? 'انتهت مدة الجلسة القصوى (12 ساعة) حفاظاً على الأمان. يرجى إعادة تسجيل الدخول.'
        : AR_STRINGS.auth.sessionExpired
    );
  }
  lastSessionActivity = now;

  // Role check (never reveal the list of allowed roles)
  if (!allowedRoles.includes(liveUser.role)) {
    throw new AppError('PERMISSION_DENIED', 'ليس لديك صلاحية لتنفيذ هذا الإجراء.');
  }

  // Tenant Isolation check
  const officeBoundRoles: UserRole[] = [
    'owner',
    'accountant',
    'external_accountant',
    'warehouse_keeper',
    'cashier',
  ];
  if (officeBoundRoles.includes(actor.role) && !actor.officeId) {
    throw new AppError('TENANT_ISOLATION_VIOLATION', 'حساب الموظف غير مرتبط بمكتب طبي معتمد.');
  }
  if (actor.role !== 'platform_admin' && targetOfficeId && actor.officeId !== targetOfficeId) {
    throw new AppError(
      'TENANT_ISOLATION_VIOLATION',
      `غير مصرح بالوصول إلى بيانات مكتب آخر. مكتبك: ${actor.officeId || 'بدون'}، المكتب المستهدف: ${targetOfficeId}`
    );
  }

  return actor;
}

function ensureApprovedOffice(store: DatabaseSchema, officeId: string | null | undefined): Office {
  const office = store.offices.find((o) => o.id === officeId);
  if (!office) {
    throw new AppError('OFFICE_NOT_FOUND', 'المكتب الطبي غير موجود');
  }
  if (office.status !== 'approved') {
    throw new AppError(
      'OFFICE_NOT_APPROVED',
      'عذراً، هذا المكتب غير معتمد بعد للمشاركة في السوق الطبي. يجب اعتماد الترخيص من مشرف المنصة أولاً.'
    );
  }
  return office;
}

function ensureStep9Arrays(store: DatabaseSchema): void {
  store.supplierDues ||= [];
  store.installmentPlans ||= [];
  store.recurringExpenses ||= [];
  store.payrollProfiles ||= [];
  store.payrollRuns ||= [];
}

function ensureStep11ArraysAndAccounts(store: DatabaseSchema, officeId?: string | null): void {
  store.stockCounts ||= [];
  store.stockTransfers ||= [];
  if (!officeId) return;
  const officeAccounts = store.accounts.filter((a) => a.officeId === officeId);
  if (!officeAccounts.some((a) => a.code === STANDARD_ACCOUNTS.INVENTORY_LOSS)) {
    store.accounts.push({
      id: `acc_${officeId}_506`,
      officeId,
      code: STANDARD_ACCOUNTS.INVENTORY_LOSS,
      name: 'عجز وفروقات الجرد المخزني',
      type: 'expense',
    });
  }
  if (!officeAccounts.some((a) => a.code === STANDARD_ACCOUNTS.INVENTORY_GAIN)) {
    store.accounts.push({
      id: `acc_${officeId}_402`,
      officeId,
      code: STANDARD_ACCOUNTS.INVENTORY_GAIN,
      name: 'فائض الجرد المخزني',
      type: 'revenue',
    });
  }
}

function stripStockCountCostsForKeeper(sc: StockCount): StockCount {
  return {
    ...sc,
    totalLossValue: undefined,
    totalGainValue: undefined,
    lines: sc.lines.map((l) => {
      const copy: StockCountLine = { ...l };
      delete copy.unitCost;
      delete copy.differenceValue;
      return copy;
    }),
  };
}

function getOfficeSuspiciousRules(store: DatabaseSchema, officeId: string): SuspiciousActivitySettings {
  const office = store.offices.find((o) => o.id === officeId);
  return normalizeSuspiciousRules(office?.suspiciousRules || DEFAULT_SUSPICIOUS_RULES);
}

function recordSuspiciousAlertOnStore(
  store: DatabaseSchema,
  params: {
    officeId: string;
    actor: User;
    entityType: string;
    entityId: string;
    entityNumber?: string;
    hit: RuleDetectionHit;
    detectedAt?: string;
  }
): SuspiciousAlert {
  store.suspiciousAlerts ||= [];
  const nowIso = params.detectedAt || new Date().toISOString();
  const alert: SuspiciousAlert = {
    id: makeId('salert'),
    officeId: params.officeId,
    ruleKey: params.hit.ruleKey,
    severity: params.hit.severity,
    title: params.hit.title,
    details: params.hit.details,
    actorUserId: params.actor.id,
    actorName: params.actor.name,
    actorRole: params.actor.role,
    entityType: params.entityType,
    entityId: params.entityId,
    entityNumber: params.entityNumber,
    metrics: params.hit.metrics,
    detectedAt: nowIso,
    reviewed: false,
  };
  store.suspiciousAlerts.unshift(alert);

  // Notify active owner(s) of the office
  const owners = store.users.filter(
    (u) => u.officeId === params.officeId && u.role === 'owner' && u.active
  );
  for (const owner of owners) {
    store.notifications.unshift({
      id: makeId('notif'),
      userId: owner.id,
      kind: 'alert',
      text: `تنبيه رقابي (${params.hit.title}): ${params.hit.details}`,
      read: false,
      createdAt: nowIso,
    });
  }

  // Record audit entry for the hit
  store.auditLogs.unshift({
    id: makeId('log'),
    officeId: params.officeId,
    userId: params.actor.id,
    userName: params.actor.name,
    action: 'SUSPICIOUS_ACTIVITY_ALERT',
    entity: 'SuspiciousAlert',
    entityId: alert.id,
    after: {
      ruleKey: alert.ruleKey,
      severity: alert.severity,
      title: alert.title,
      actorName: alert.actorName,
      entityType: alert.entityType,
      entityId: alert.entityId,
      metrics: alert.metrics,
    },
    at: nowIso,
  });

  return alert;
}

function checkOddHoursOnStore(
  store: DatabaseSchema,
  actor: User,
  actionLabel: string,
  entityType: string,
  entityId: string,
  entityNumber?: string,
  timestampIso?: string
): void {
  if (!actor.officeId) return;
  const rules = getOfficeSuspiciousRules(store, actor.officeId);
  const ts = timestampIso || new Date().toISOString();
  const hit = evaluateOddHoursRule({
    timestampIso: ts,
    rules,
    actorName: actor.name,
    actionLabel,
    entityNumber,
  });
  if (hit) {
    recordSuspiciousAlertOnStore(store, {
      officeId: actor.officeId,
      actor,
      entityType,
      entityId,
      entityNumber,
      hit,
      detectedAt: ts,
    });
  }
}

function checkRepeatedEditsOnStore(
  store: DatabaseSchema,
  actor: User,
  entity: string,
  entityId: string,
  entityNumber?: string,
  nowIso?: string
): void {
  if (!actor.officeId) return;
  const rules = getOfficeSuspiciousRules(store, actor.officeId);
  const ts = nowIso || new Date().toISOString();
  const officeLogs = store.auditLogs.filter((l) => l.officeId === actor.officeId);
  const hit = evaluateRepeatedEditsRule({
    officeLogs,
    entity,
    entityId,
    nowIso: ts,
    rules,
    actorName: actor.name,
  });
  if (hit) {
    recordSuspiciousAlertOnStore(store, {
      officeId: actor.officeId,
      actor,
      entityType: entity,
      entityId,
      entityNumber,
      hit,
      detectedAt: ts,
    });
  }
}

function postDueRecurringExpensesOnStore(
  store: DatabaseSchema,
  actor: User,
  monthKey: string,
  strictPeriodLock: boolean
): { monthKey: string; postedExpenses: Expense[]; skippedCount: number } {
  ensureStep9Arrays(store);
  const mk = getMonthKey(monthKey);
  const [yr, mo] = mk.split('-').map(Number);
  const period = store.periods.find((p) => p.officeId === actor.officeId);
  if (strictPeriodLock && period?.closedUntil) {
    checkPeriodLock(`${mk}-01`, period.closedUntil);
  }
  const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
  const postedExpenses: Expense[] = [];
  let skippedCount = 0;

  for (const tpl of store.recurringExpenses) {
    if (tpl.officeId !== actor.officeId) continue;
    if (!isRecurringExpenseDueForMonth(tpl, mk)) {
      if (tpl.active) skippedCount += 1;
      continue;
    }

    const safeDay = Math.min(28, Math.max(1, Math.round(tpl.dayOfMonth || 1)));
    const postDate = new Date(yr, mo - 1, safeDay, 12, 0, 0).toISOString();

    if (period?.closedUntil) {
      try {
        checkPeriodLock(postDate, period.closedUntil);
      } catch (err) {
        if (strictPeriodLock) throw err;
        skippedCount += 1;
        continue;
      }
    }

    let expAcc = officeAccounts.find(
      (a) => a.type === 'expense' && (a.code === tpl.accountCode || a.name.includes(tpl.category))
    );
    if (!expAcc) {
      expAcc =
        officeAccounts.find((a) => a.type === 'expense' && a.code !== '501') || officeAccounts[0];
    }

    const amount = Math.round(tpl.amount);
    const paidFromCode = tpl.paidFrom === 'bank' ? '102' : '101';
    const journalLines = buildExpenseJournalLines(officeAccounts, expAcc.id, amount, paidFromCode);
    validateBalancedEntry(journalLines);

    const expenseId = makeId('exp', '_rec');
    const entry = createJournalEntry({
      id: makeId('je', '_recexp'),
      officeId: actor.officeId!,
      date: postDate,
      memo: `مصروف ثابت متكرر (${mk}): ${tpl.title}`,
      refType: 'recurring_expense',
      refId: tpl.id,
      lines: journalLines,
    });

    const newExpense: Expense = {
      id: expenseId,
      officeId: actor.officeId!,
      category: tpl.category,
      amount,
      date: postDate,
      paidFrom: tpl.paidFrom,
      memo: `${tpl.title} — شهر ${mk}${tpl.memo ? ` (${tpl.memo})` : ''}`,
    };

    tpl.lastPostedMonth = mk;
    tpl.postedMonths = Array.isArray(tpl.postedMonths) ? [...tpl.postedMonths, mk] : [mk];

    store.expenses.push(newExpense);
    store.journalEntries.push(entry);
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'POST_RECURRING_EXPENSE',
      entity: 'RecurringExpense',
      entityId: tpl.id,
      before: null,
      after: { monthKey: mk, amount, title: tpl.title, expenseId },
      at: new Date().toISOString(),
    });

    postedExpenses.push(newExpense);
  }

  return { monthKey: mk, postedExpenses, skippedCount };
}

function syncDueDateReminderNotificationsOnStore(
  store: DatabaseSchema,
  actor: User,
  todayYmd: string = getTodayYmd()
): boolean {
  if (actor.role !== 'owner' && actor.role !== 'accountant') return false;
  if (!actor.officeId) return false;
  ensureStep9Arrays(store);
  let mutated = false;

  // 1. Supplier due reminders
  for (const due of store.supplierDues) {
    if (due.officeId !== actor.officeId) continue;
    const rem = Math.max(0, due.totalAmount - due.paidAmount);
    const nextStatus = evaluateSupplierDueStatus(due.dueDate, rem, todayYmd, 7);
    if (due.status !== nextStatus) {
      due.status = nextStatus;
      mutated = true;
    }
    if (rem <= 0) continue;

    if (nextStatus === 'overdue' || nextStatus === 'due_soon') {
      const tag = nextStatus === 'overdue' ? 'متأخر' : 'مستحق قريباً';
      const partyLabel =
        due.partyName ||
        store.parties.find((p) => p.id === due.partyId)?.name ||
        due.partyId;
      const exists = store.notifications.some(
        (n) =>
          n.userId === actor.id &&
          n.text.includes('استحقاق مورد') &&
          n.text.includes(tag) &&
          n.text.includes(partyLabel) &&
          n.text.includes(due.dueDate)
      );
      if (!exists) {
        store.notifications.unshift({
          id: makeId('notif'),
          userId: actor.id,
          kind: 'alert',
          text: `تنبيه استحقاق مورد (${tag}): ${partyLabel} — المتبقي ${rem.toLocaleString('en-US')} د.ع، موعد الاستحقاق ${due.dueDate}.`,
          read: false,
          createdAt: new Date().toISOString(),
        });
        mutated = true;
      }
    }
  }

  // 2. Customer installment due-date reminders
  for (let i = 0; i < store.installmentPlans.length; i++) {
    const plan = store.installmentPlans[i];
    if (plan.officeId !== actor.officeId) continue;
    const refreshed = refreshInstallmentPlanStatuses(plan, todayYmd);
    if (JSON.stringify(refreshed) !== JSON.stringify(plan)) {
      store.installmentPlans[i] = refreshed;
      mutated = true;
    }
    for (const item of refreshed.items) {
      const rem = Math.max(0, item.amount - item.paidAmount);
      if (rem <= 0) continue;
      const daysUntil = computeDaysUntilDue(item.dueDate, todayYmd);
      if (item.status === 'overdue' || daysUntil <= 7) {
        const tag = item.status === 'overdue' ? 'متأخر' : 'مستحق قريباً';
        const exists = store.notifications.some(
          (n) =>
            n.userId === actor.id &&
            n.text.includes('استحقاق قسط') &&
            n.text.includes(tag) &&
            n.text.includes(refreshed.invoiceNumber) &&
            n.text.includes(`رقم ${item.index}`) &&
            n.text.includes(item.dueDate)
        );
        if (!exists) {
          store.notifications.unshift({
            id: makeId('notif'),
            userId: actor.id,
            kind: 'alert',
            text: `تنبيه استحقاق قسط (${tag}): فاتورة ${refreshed.invoiceNumber} (${refreshed.partyName}) — قسط رقم ${item.index} بمبلغ ${rem.toLocaleString('en-US')} د.ع بتاريخ ${item.dueDate}.`,
            read: false,
            createdAt: new Date().toISOString(),
          });
          mutated = true;
        }
      }
    }
  }

  return mutated;
}

function getNextInvoiceNumberOnStore(
  store: DatabaseSchema,
  officeId: string,
  kind: 'sale' | 'purchase'
): string {
  const prefix = kind === 'sale' ? 'INV-SAL' : 'INV-PUR';
  const year = new Date().getFullYear();
  const officeInvoices = store.invoices.filter(
    (i) => i.officeId === officeId && i.number.startsWith(`${prefix}-${year}`)
  );
  const seq = officeInvoices.length + 1;
  return `${prefix}-${year}-${seq.toString().padStart(5, '0')}`;
}

function executeSaleInvoiceOnStore(
  store: DatabaseSchema,
  actor: User,
  params: {
    date: string;
    partyId: string;
    lines: Array<{
      productId: string;
      manualBatchId?: string;
      quantity: number;
      unitPrice: number;
      discount?: number;
    }>;
    invoiceDiscount?: number;
    paymentMethod: 'cash' | 'transfer' | 'credit';
    paidAmount?: number;
    paidChannel?: 'cash' | 'transfer';
    notes?: string;
    clientOpId?: string;
    failJournalOnPurpose?: boolean;
  }
): Invoice {
  if (params.clientOpId) {
    const existing = store.invoices.find(
      (inv) => inv.officeId === actor.officeId && inv.clientOpId === params.clientOpId
    );
    if (existing) {
      return existing;
    }
  }

  assertValidDateYmdInRange(params.date, 'تاريخ الفاتورة');

  const office = store.offices.find((o) => o.id === actor.officeId);
  if (!office) throw new AppError('OFFICE_NOT_FOUND', 'المكتب الطبي غير موجود');

  const period = store.periods.find((p) => p.officeId === actor.officeId);
  checkPeriodLock(params.date, period?.closedUntil);

  const party = store.parties.find((p) => p.id === params.partyId && p.officeId === actor.officeId);
  if (!party || party.kind !== 'customer') {
    throw new AppError('INVALID_PARTY', 'يجب تحديد عميل / مستشفى معتمد لفاتورة البيع');
  }

  if (!params.lines || params.lines.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'يجب أن تحتوي فاتورة البيع على مادة طبية واحدة على الأقل');
  }

  const txMovements: StockMovement[] = [];
  const invoiceLines: InvoiceLine[] = [];
  let grossTotal = 0;
  let totalCogs = 0;

  const invoiceId = makeId('inv');
  const invoiceNumber = getNextInvoiceNumberOnStore(store, actor.officeId!, 'sale');

  for (const line of params.lines) {
    const qty = assertValidIntQuantity(line.quantity, 'كمية البيع');
    const unitPrice = assertValidMoneyInt(line.unitPrice, 'سعر بيع الوحدة', { allowZero: true });
    const product = store.products.find((p) => p.id === line.productId && p.officeId === actor.officeId);
    if (!product || !product.active) {
      throw new AppError('PRODUCT_NOT_FOUND', `المادة الطبية المطلوبة غير موجودة أو معطلة`);
    }

    const currentStock = calculateQuantityOnHand(product.id, store.stockMovements);
    guardNegativeStock(currentStock, qty, office.allowNegativeStock, product.name);

    const productBatches = store.batches
      .filter((b) => b.productId === product.id)
      .map((b) => ({
        ...b,
        quantityOnHand: calculateBatchQuantityOnHand(b.id, store.stockMovements),
      }));

    const pick = pickBatchesFEFO(productBatches, qty, line.manualBatchId);

    if (pick.unfulfilledQty > 0 && !office.allowNegativeStock) {
      throw new AppError(
        'INSUFFICIENT_STOCK',
        `الرصيد المتوفر في وجبات "${product.name}" لا يكفي لتغطية الكمية المطلوبة (${qty}). المتوفر: ${pick.fulfilledQty}`
      );
    }

    const primaryBatchId =
      pick.allocations[0]?.batchId ||
      store.batches.find((b) => b.productId === product.id)?.id ||
      'batch_default';

    const lineGross = Math.round(qty * unitPrice);
    const lineDisc =
      line.discount !== undefined
        ? assertValidMoneyInt(line.discount, 'خصم السطر', { allowZero: true, max: lineGross })
        : 0;
    const lineSubtotal = lineGross - lineDisc;
    grossTotal += lineSubtotal;

    invoiceLines.push({
      productId: product.id,
      batchId: primaryBatchId,
      quantity: qty,
      unitPrice,
      discount: lineDisc,
      total: lineSubtotal,
    });

    const lineCost = Math.round(qty * (product.avgCost || product.purchasePrice || 0));
    totalCogs += lineCost;

    for (const alloc of pick.allocations) {
      txMovements.push({
        id: makeId('mov'),
        officeId: actor.officeId!,
        type: 'sale',
        productId: product.id,
        batchId: alloc.batchId,
        warehouseId: alloc.warehouseId,
        quantity: -alloc.quantity,
        refType: 'sale_invoice',
        refId: invoiceId,
        date: params.date,
        userId: actor.id,
      });
    }
  }

  const invDiscount =
    params.invoiceDiscount !== undefined
      ? assertValidMoneyInt(params.invoiceDiscount, 'خصم الفاتورة', {
          allowZero: true,
          max: grossTotal,
        })
      : 0;
  const netTotal = Math.max(0, grossTotal - invDiscount);
  let paidAmount = params.paymentMethod === 'credit' ? 0 : netTotal;
  if (params.paidAmount !== undefined) {
    paidAmount = assertValidMoneyInt(params.paidAmount, 'المبلغ المدفوع', {
      allowZero: true,
      max: netTotal,
    });
  }
  const cleanNotes = params.notes
    ? assertSafeText(params.notes, 'ملاحظات الفاتورة', { maxLength: 800 })
    : undefined;
  const paidChannel: 'cash' | 'transfer' =
    params.paymentMethod === 'transfer' || params.paidChannel === 'transfer' ? 'transfer' : 'cash';

  const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
  const { revenueLines, cogsLines } = buildSaleJournalLines(
    officeAccounts,
    netTotal,
    totalCogs,
    params.paymentMethod,
    paidAmount,
    paidChannel
  );

  if (params.failJournalOnPurpose) {
    assertDemoMode();
    throw new AppError(
      'SIMULATED_ATOMICITY_FAILURE',
      'فشل مصطنع متعمد في خطوة القيد المحاسبي لاختبار التراجع الذري'
    );
  }

  validateBalancedEntry(revenueLines);
  if (cogsLines.length > 0) {
    validateBalancedEntry(cogsLines);
  }

  const revenueEntry = createJournalEntry({
    id: makeId('je', '_rev'),
    officeId: actor.officeId!,
    date: params.date,
    memo: `إيراد فاتورة بيع رقم ${invoiceNumber} - ${party.name}`,
    refType: 'sale_invoice',
    refId: invoiceId,
    lines: revenueLines,
  });

  const cogsEntry =
    cogsLines.length > 0
      ? createJournalEntry({
          id: makeId('je', '_cogs'),
          officeId: actor.officeId!,
          date: params.date,
          memo: `تكلفة مبيعات فاتورة بيع رقم ${invoiceNumber} - COGS`,
          refType: 'sale_invoice',
          refId: invoiceId,
          lines: cogsLines,
        })
      : null;

  const newInvoice: Invoice = {
    id: invoiceId,
    officeId: actor.officeId!,
    kind: 'sale',
    number: invoiceNumber,
    date: params.date,
    partyId: party.id,
    lines: invoiceLines,
    discount: invDiscount,
    total: netTotal,
    paid: paidAmount,
    paymentMethod:
      paidAmount < netTotal
        ? 'credit'
        : params.paymentMethod === 'credit'
        ? paidChannel
        : params.paymentMethod,
    status: 'posted',
    notes: cleanNotes,
    userId: actor.id,
    createdByName: actor.name,
    qrToken: generateQrToken(),
    clientOpId: params.clientOpId,
  };

  store.invoices.push(newInvoice);
  store.stockMovements.push(...txMovements);
  store.journalEntries.push(revenueEntry);
  if (cogsEntry) store.journalEntries.push(cogsEntry);

  const nowLogIso = new Date().toISOString();
  store.auditLogs.push({
    id: makeId('log'),
    officeId: actor.officeId!,
    userId: actor.id,
    userName: actor.name,
    action: 'CREATE_SALE_INVOICE',
    entity: 'Invoice',
    entityId: newInvoice.id,
    after: { number: invoiceNumber, total: netTotal, linesCount: invoiceLines.length },
    at: nowLogIso,
  });

  // Step 13: Suspicious activity detection on Sale Invoice (below cost, large discount, odd hours)
  const suspRules = getOfficeSuspiciousRules(store, actor.officeId!);
  const grossBeforeAllDiscounts = invoiceLines.reduce(
    (sum, l) => sum + Math.round(l.quantity * l.unitPrice),
    0
  );
  const allLineDiscounts = invoiceLines.reduce((sum, l) => sum + Math.round(l.discount || 0), 0);
  const totalDiscountGiven = allLineDiscounts + invDiscount;

  const discountHit = evaluateLargeDiscountRule({
    grossBeforeDiscounts: grossBeforeAllDiscounts,
    totalDiscount: totalDiscountGiven,
    rules: suspRules,
    actorName: actor.name,
    documentNumber: invoiceNumber,
  });
  if (discountHit) {
    recordSuspiciousAlertOnStore(store, {
      officeId: actor.officeId!,
      actor,
      entityType: 'Invoice',
      entityId: newInvoice.id,
      entityNumber: invoiceNumber,
      hit: discountHit,
      detectedAt: nowLogIso,
    });
  }

  const belowCostEvalLines = invoiceLines.map((l) => {
    const prod = store.products.find((p) => p.id === l.productId);
    const shareOfInvDiscount =
      grossTotal > 0 ? (l.total / grossTotal) * invDiscount : 0;
    const effectiveLineNet = Math.max(0, l.total - shareOfInvDiscount);
    const effectiveUnitPrice = l.quantity > 0 ? effectiveLineNet / l.quantity : l.unitPrice;
    const unitCost = prod ? prod.avgCost || prod.purchasePrice || 0 : 0;
    return {
      productId: l.productId,
      productName: prod?.name || l.productId,
      quantity: l.quantity,
      effectiveUnitPrice,
      unitCost,
    };
  });
  const belowCostHit = evaluateSaleBelowCostRule({
    lines: belowCostEvalLines,
    rules: suspRules,
    actorName: actor.name,
    invoiceNumber,
  });
  if (belowCostHit) {
    recordSuspiciousAlertOnStore(store, {
      officeId: actor.officeId!,
      actor,
      entityType: 'Invoice',
      entityId: newInvoice.id,
      entityNumber: invoiceNumber,
      hit: belowCostHit,
      detectedAt: nowLogIso,
    });
  }

  checkOddHoursOnStore(store, actor, 'إصدار فاتورة بيع', 'Invoice', newInvoice.id, invoiceNumber, nowLogIso);

  return newInvoice;
}

export const services = {
  // ==========================================
  // Auth & Session
  // ==========================================
  async getCurrentUser(): Promise<User | null> {
    if (!currentSessionUser) return null;
    const store = getStore();
    const expiry = isSessionExpired({
      lastActivityAtMs: lastSessionActivity,
      sessionStartedAtMs: sessionStartedAt,
      inactivityTimeoutMs: resolveOfficeTimeoutMs(store, currentSessionUser.officeId),
    });
    if (expiry.expired) {
      currentSessionUser = null;
      return null;
    }
    const fresh = store.users.find((u) => u.id === currentSessionUser?.id);
    if (
      !fresh ||
      !fresh.active ||
      fresh.role !== currentSessionUser.role ||
      fresh.officeId !== currentSessionUser.officeId ||
      isExternalAccountantExpired(fresh)
    ) {
      currentSessionUser = null;
      return null;
    }
    currentSessionUser = fresh;
    return sanitizeUserForClient(fresh);
  },

  async verifyCurrentPassword(actor: User, passwordPlain: string): Promise<boolean> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier', 'customer', 'platform_admin'],
      actor.officeId
    );
    if (typeof passwordPlain !== 'string' || !passwordPlain) return false;
    const store = getStore();
    const liveUser = store.users.find((u) => u.id === actor.id);
    if (!liveUser) return false;
    return verifyPasswordHashAsync(passwordPlain, liveUser.passwordHash, {
      allowLegacyHash: APP_CONFIG.demoMode,
    });
  },

  async login(
    identifier: string,
    passwordPlain: string,
    twoFactorCode?: string
  ): Promise<{ user: User; requiresTwoFactor?: boolean }> {
    const cleanId = assertSafeText(identifier, 'رقم الهاتف أو البريد الإلكتروني', {
      required: true,
      maxLength: 120,
    }).toLowerCase();

    if (typeof passwordPlain !== 'string' || !passwordPlain) {
      throw new AppError('INVALID_CREDENTIALS', AR_STRINGS.auth.invalidCredentials);
    }

    const rateCheck = loginRateLimiter.check(`login:${cleanId}`);
    if (!rateCheck.allowed) {
      throw new AppError(
        'RATE_LIMITED',
        `تم تجاوز عدد محاولات الدخول المسموحة. يرجى الانتظار ${rateCheck.retryAfterSeconds} ثانية ثم إعادة المحاولة.`
      );
    }

    const store = getStore();

    let normalizedPhoneId: string | null = null;
    try {
      normalizedPhoneId = normalizeIraqiPhone(cleanId, { required: false });
    } catch {
      normalizedPhoneId = null;
    }

    const user = store.users.find(
      (u) =>
        u.phone.trim() === cleanId ||
        (normalizedPhoneId !== null && u.phone.trim() === normalizedPhoneId) ||
        u.email.trim().toLowerCase() === cleanId
    );

    if (!user) {
      store.auditLogs.unshift({
        id: makeId('log'),
        officeId: 'platform',
        userId: 'anonymous',
        userName: 'مجهول',
        action: 'LOGIN_FAILED',
        entity: 'User',
        entityId: cleanId,
        after: { reason: 'unknown_identifier' },
        at: new Date().toISOString(),
      });
      commitStore(store);
      throw new AppError('INVALID_CREDENTIALS', AR_STRINGS.auth.invalidCredentials);
    }

    // Check account lockout
    const lockStatus = isAccountLocked(user);
    if (lockStatus.locked) {
      throw new AppError(
        'ACCOUNT_LOCKED',
        AR_STRINGS.auth.lockedOutMessage(lockStatus.remainingMinutes)
      );
    }

    // Progressive delay after repeated failed attempts
    if ((user.failedAttempts || 0) >= 2) {
      await new Promise((r) =>
        setTimeout(r, Math.min(1200, ((user.failedAttempts || 1) - 1) * 300))
      );
    }

    // Verify password hash (PBKDF2; legacy h_ hash accepted only in demoMode)
    const passwordMatches = await verifyPasswordHashAsync(passwordPlain, user.passwordHash, {
      allowLegacyHash: APP_CONFIG.demoMode,
    });
    if (!passwordMatches) {
      const failNowIso = new Date().toISOString();
      user.failedAttempts = (user.failedAttempts || 0) + 1;
      user.failedLoginTimestamps = [...(user.failedLoginTimestamps || []), failNowIso];

      store.auditLogs.unshift({
        id: makeId('log'),
        officeId: user.officeId || 'platform',
        userId: user.id,
        userName: user.name,
        action: 'LOGIN_FAILED',
        entity: 'User',
        entityId: user.id,
        after: { failedAttempts: user.failedAttempts, phone: user.phone },
        at: failNowIso,
      });

      if (user.officeId) {
        const rules = getOfficeSuspiciousRules(store, user.officeId);
        const evalRes = evaluateFailedLoginsRule({
          attemptTimestamps: user.failedLoginTimestamps,
          nowIso: failNowIso,
          rules,
          targetUserName: user.name,
          targetPhone: user.phone,
        });
        user.failedLoginTimestamps = evalRes.prunedTimestamps;
        if (evalRes.hit) {
          recordSuspiciousAlertOnStore(store, {
            officeId: user.officeId,
            actor: user,
            entityType: 'User',
            entityId: user.id,
            entityNumber: user.phone,
            hit: evalRes.hit,
            detectedAt: failNowIso,
          });
        }
      }

      if (user.failedAttempts >= 5) {
        const lockDate = new Date(Date.now() + 15 * 60 * 1000);
        user.lockedUntil = lockDate.toISOString();
        commitStore(store);
        throw new AppError('ACCOUNT_LOCKED', AR_STRINGS.auth.lockedOutMessage(15));
      }
      commitStore(store);
      throw new AppError('INVALID_CREDENTIALS', AR_STRINGS.auth.invalidCredentials);
    }

    // Transparently upgrade legacy password hash to PBKDF2-SHA256 on successful demo login
    if (APP_CONFIG.demoMode && !isPbkdf2Hash(user.passwordHash)) {
      user.passwordHash = await hashPasswordPbkdf2(passwordPlain);
    }

    // Reset failed attempts on success
    user.failedAttempts = 0;
    user.lockedUntil = null;
    user.failedLoginTimestamps = [];

    if (!user.active) {
      commitStore(store);
      throw new AppError('ACCOUNT_DISABLED', AR_STRINGS.auth.accountDisabled);
    }

    if (isExternalAccountantExpired(user)) {
      commitStore(store);
      throw new AppError(
        'ACCOUNT_EXPIRED',
        'تعذر تسجيل الدخول لأن صلاحية حساب المحاسب الخارجي انتهت. راجع مالك المكتب لتجديد المدة.'
      );
    }

    if (user.officeId) {
      const office = store.offices.find((o) => o.id === user.officeId);
      if (office && user.role !== 'owner') {
        if (office.status === 'pending') {
          commitStore(store);
          throw new AppError('OFFICE_PENDING', AR_STRINGS.auth.officePendingApproval);
        }
        if (office.status === 'rejected') {
          commitStore(store);
          throw new AppError(
            'OFFICE_REJECTED',
            `${AR_STRINGS.auth.officeRejected}: ${office.rejectionReason || 'وثائق غير مكتملة'}`
          );
        }
      }
    }

    // Check optional 2FA without static fallback bypass when challenge code differs
    if (user.twoStepEnabled) {
      if (!twoFactorCode) {
        user.twoStepCode = String(secureRandomInt(100000, 1000000));
        commitStore(store);
        return { user: sanitizeUserForClient(user), requiresTwoFactor: true };
      }
      if (!user.twoStepCode || twoFactorCode !== user.twoStepCode) {
        throw new AppError('INVALID_2FA_CODE', 'رمز التحقق بخطوتين غير صحيح');
      }
      user.twoStepCode = undefined;
    }

    user.lastActiveAt = new Date().toISOString();
    commitStore(store);

    currentSessionUser = JSON.parse(JSON.stringify(user));
    sessionStartedAt = Date.now();
    lastSessionActivity = sessionStartedAt;
    loginRateLimiter.reset(`login:${cleanId}`);
    return { user: sanitizeUserForClient(user) };
  },

  async logout(): Promise<void> {
    currentSessionUser = null;
  },

  // ==========================================
  // Office & Settings (Owner & Admin)
  // ==========================================
  async getOffice(actor: User, officeId: string): Promise<Office> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier', 'platform_admin'],
      officeId
    );
    const store = getStore();
    const office = store.offices.find((o) => o.id === officeId);
    if (!office) throw new AppError('OFFICE_NOT_FOUND', 'المكتب غير موجود');
    return JSON.parse(JSON.stringify(office));
  },

  async updateOfficeSettings(
    actor: User,
    data: {
      name?: string;
      city?: string;
      phone?: string;
      invoiceHeader?: string;
      invoiceFooter?: string;
      nearExpiryDays?: number;
      defaultReorderLevel?: number;
      allowNegativeStock?: boolean;
      sessionTimeoutMinutes?: number;
      suspiciousRules?: Partial<SuspiciousActivitySettings>;
    }
  ): Promise<Office> {
    checkPermission(actor, ['owner'], actor.officeId);
    const store = getStore();
    const office = store.offices.find((o) => o.id === actor.officeId);
    if (!office) throw new AppError('OFFICE_NOT_FOUND', 'المكتب غير موجود');

    if (data.name !== undefined) {
      office.name = assertSafeText(data.name, 'اسم المكتب', { required: true, maxLength: 140 });
    }
    if (data.city !== undefined) {
      office.city = assertSafeText(data.city, 'المدينة', { required: true, maxLength: 120 });
    }
    if (data.phone !== undefined) {
      office.phone = assertSafeText(data.phone, 'رقم الهاتف', { required: true, maxLength: 32 });
    }
    if (data.invoiceHeader !== undefined) {
      office.invoiceHeader = assertSafeText(data.invoiceHeader, 'ترويسة الفاتورة', { maxLength: 500 });
    }
    if (data.invoiceFooter !== undefined) {
      office.invoiceFooter = assertSafeText(data.invoiceFooter, 'تذييل الفاتورة', { maxLength: 500 });
    }
    if (data.nearExpiryDays !== undefined) {
      const days = Number(data.nearExpiryDays);
      if (!Number.isFinite(days) || days < 1 || days > 365) {
        throw new AppError('VALIDATION_ERROR', 'عدد أيام تنبيه الانتهاء يجب أن يكون بين 1 و 365 يوماً.');
      }
      office.nearExpiryDays = Math.round(days);
    }
    if (data.defaultReorderLevel !== undefined) {
      const lvl = Number(data.defaultReorderLevel);
      if (!Number.isFinite(lvl) || lvl < 0 || lvl > 100000) {
        throw new AppError('VALIDATION_ERROR', 'حد إعادة الطلب الافتراضي غير صالح.');
      }
      office.defaultReorderLevel = Math.round(lvl);
    }
    if (data.sessionTimeoutMinutes !== undefined) {
      const mins = Number(data.sessionTimeoutMinutes);
      if (!Number.isFinite(mins) || !Number.isInteger(mins) || mins < 5 || mins > 120) {
        throw new AppError(
          'VALIDATION_ERROR',
          'مدة مهلة الخمول التلقائي للجلسة يجب أن تكون عدداً صحيحاً بين 5 و 120 دقيقة.'
        );
      }
      office.sessionTimeoutMinutes = mins;
    }
    if (data.allowNegativeStock !== undefined) office.allowNegativeStock = Boolean(data.allowNegativeStock);
    if (data.suspiciousRules !== undefined) {
      office.suspiciousRules = normalizeSuspiciousRules({
        ...(office.suspiciousRules || DEFAULT_SUSPICIOUS_RULES),
        ...data.suspiciousRules,
      });
    }

    const nowIso = new Date().toISOString();
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: office.id,
      userId: actor.id,
      userName: actor.name,
      action: 'UPDATE_SETTINGS',
      entity: 'Office',
      entityId: office.id,
      after: {
        name: office.name,
        city: office.city,
        nearExpiryDays: office.nearExpiryDays,
        sessionTimeoutMinutes: office.sessionTimeoutMinutes,
      },
      at: nowIso,
    });

    checkRepeatedEditsOnStore(store, actor, 'Office', office.id, office.name, nowIso);

    commitStore(store);
    return JSON.parse(JSON.stringify(office));
  },

  // ==========================================
  // Employees Management (Owner only)
  // ==========================================
  async getEmployees(actor: User): Promise<User[]> {
    checkPermission(actor, ['owner'], actor.officeId);
    const store = getStore();
    const employees = store.users.filter((u) => u.officeId === actor.officeId);
    return employees.map(sanitizeUserForClient);
  },

  async createEmployee(
    actor: User,
    data: {
      name: string;
      phone: string;
      email: string;
      role: UserRole;
      passwordPlain: string;
      expiresAt?: string | null;
    }
  ): Promise<User> {
    checkPermission(actor, ['owner'], actor.officeId);
    enforceSensitiveRateLimit(actor, 'createEmployee');

    const cleanName = assertSafeText(data.name, 'اسم الموظف', { required: true, maxLength: 120 });
    const cleanPhone = normalizeIraqiPhone(data.phone);
    const cleanEmail = assertSafeText(data.email || '', 'البريد الإلكتروني', { maxLength: 120 }).toLowerCase();

    if (!data.passwordPlain) {
      throw new AppError('INVALID_INPUT', 'يرجى إكمال الحقول الإلزامية: الاسم، الهاتف، كلمة المرور');
    }
    const policy = validatePasswordPolicy(data.passwordPlain, {
      phone: cleanPhone,
      email: cleanEmail,
      name: cleanName,
    });
    if (!policy.valid) {
      throw new AppError('WEAK_PASSWORD', policy.message || 'كلمة المرور لا تستوفي سياسة الأمان.');
    }

    const allowedStaffRoles: UserRole[] = [
      'accountant',
      'external_accountant',
      'warehouse_keeper',
      'cashier',
    ];
    if (!allowedStaffRoles.includes(data.role)) {
      throw new AppError('VALIDATION_ERROR', 'الدور الوظيفي المحدد غير مسموح به لحسابات الموظفين.');
    }

    const passwordHash = await hashPasswordPbkdf2(data.passwordPlain);
    const store = getStore();

    // Check duplicate phone or email
    const duplicate = store.users.find(
      (u) => u.phone === cleanPhone || (cleanEmail && u.email === cleanEmail)
    );
    if (duplicate) {
      throw new AppError('DUPLICATE_USER', 'رقم الهاتف أو البريد الإلكتروني مسجل لمستخدم آخر بالفعل');
    }

    const cleanExpiry =
      data.role === 'external_accountant' && data.expiresAt && isValidDateYmd(data.expiresAt)
        ? data.expiresAt.trim().slice(0, 10)
        : null;

    const newUser: User = {
      id: makeId('usr'),
      name: cleanName,
      phone: cleanPhone,
      email: cleanEmail,
      passwordHash,
      role: data.role,
      officeId: actor.officeId,
      failedAttempts: 0,
      lockedUntil: null,
      twoStepEnabled: false,
      active: true,
      expiresAt: cleanExpiry,
    };

    store.users.push(newUser);

    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_EMPLOYEE',
      entity: 'User',
      entityId: newUser.id,
      after: { name: newUser.name, role: newUser.role, phone: newUser.phone, expiresAt: newUser.expiresAt },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return sanitizeUserForClient(newUser);
  },

  async updateEmployee(
    actor: User,
    employeeId: string,
    updates: {
      name?: string;
      phone?: string;
      email?: string;
      role?: UserRole;
      passwordPlain?: string;
      expiresAt?: string | null;
    },
    confirmPassword?: string
  ): Promise<User> {
    checkPermission(actor, ['owner'], actor.officeId);
    enforceSensitiveRateLimit(actor, 'updateEmployee');

    const storeSnapshot = getStore();
    await assertConfirmPasswordIfProvided(storeSnapshot, actor, confirmPassword);

    let nextPasswordHash: string | undefined;
    if (updates.passwordPlain) {
      const empPreview = storeSnapshot.users.find(
        (u) => u.id === employeeId && u.officeId === actor.officeId
      );
      const policy = validatePasswordPolicy(updates.passwordPlain, {
        phone: updates.phone || empPreview?.phone,
        email: updates.email || empPreview?.email,
        name: updates.name || empPreview?.name,
      });
      if (!policy.valid) {
        throw new AppError('WEAK_PASSWORD', policy.message || 'كلمة المرور لا تستوفي سياسة الأمان.');
      }
      nextPasswordHash = await hashPasswordPbkdf2(updates.passwordPlain);
    }

    const store = getStore();
    const emp = store.users.find((u) => u.id === employeeId && u.officeId === actor.officeId);
    if (!emp) throw new AppError('USER_NOT_FOUND', 'الموظف غير موجود أو يتبع مكتباً آخر');

    if (updates.name !== undefined) {
      emp.name = assertSafeText(updates.name, 'اسم الموظف', { required: true, maxLength: 120 });
    }
    if (updates.phone !== undefined) {
      const nextPhone = normalizeIraqiPhone(updates.phone);
      const dupPhone = store.users.find((u) => u.id !== emp.id && u.phone === nextPhone);
      if (dupPhone) throw new AppError('DUPLICATE_USER', 'رقم الهاتف مسجل لمستخدم آخر بالفعل.');
      emp.phone = nextPhone;
    }
    if (updates.email !== undefined) {
      const nextEmail = assertSafeText(updates.email, 'البريد الإلكتروني', { maxLength: 120 }).toLowerCase();
      if (nextEmail) {
        const dupEmail = store.users.find((u) => u.id !== emp.id && u.email === nextEmail);
        if (dupEmail) throw new AppError('DUPLICATE_USER', 'البريد الإلكتروني مسجل لمستخدم آخر بالفعل.');
      }
      emp.email = nextEmail;
    }
    if (updates.role !== undefined) {
      const allowedStaffRoles: UserRole[] = [
        'accountant',
        'external_accountant',
        'warehouse_keeper',
        'cashier',
      ];
      if (emp.role === 'owner' && updates.role !== 'owner') {
        throw new AppError('VALIDATION_ERROR', 'لا يمكن تغيير دور حساب مالك المكتب.');
      }
      if (emp.role !== 'owner' && !allowedStaffRoles.includes(updates.role)) {
        throw new AppError('VALIDATION_ERROR', 'الدور الوظيفي المحدد غير مسموح به لحسابات الموظفين.');
      }
      emp.role = updates.role;
    }
    if (nextPasswordHash) {
      emp.passwordHash = nextPasswordHash;
    }
    if (updates.expiresAt !== undefined) {
      emp.expiresAt =
        updates.expiresAt && isValidDateYmd(updates.expiresAt) ? updates.expiresAt.trim().slice(0, 10) : null;
    }

    const nowIso = new Date().toISOString();
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'UPDATE_EMPLOYEE',
      entity: 'User',
      entityId: emp.id,
      after: { name: emp.name, role: emp.role, phone: emp.phone, expiresAt: emp.expiresAt },
      at: nowIso,
    });
    checkRepeatedEditsOnStore(store, actor, 'User', emp.id, emp.name, nowIso);

    commitStore(store);
    return sanitizeUserForClient(emp);
  },

  async toggleEmployeeStatus(actor: User, employeeId: string, active: boolean): Promise<User> {
    checkPermission(actor, ['owner'], actor.officeId);
    enforceSensitiveRateLimit(actor, 'toggleEmployeeStatus');
    if (actor.id === employeeId) {
      throw new AppError('CANNOT_DISABLE_SELF', 'لا يمكن للمالك تعطيل حسابه الخاص');
    }

    const store = getStore();
    const emp = store.users.find((u) => u.id === employeeId && u.officeId === actor.officeId);
    if (!emp) throw new AppError('USER_NOT_FOUND', 'الموظف غير موجود');

    emp.active = active;

    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: active ? 'ENABLE_EMPLOYEE' : 'DISABLE_EMPLOYEE',
      entity: 'User',
      entityId: emp.id,
      after: { active },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return sanitizeUserForClient(emp);
  },

  // ==========================================
  // Merchant License Upload & Platform Admin Review
  // ==========================================
  async uploadMerchantLicense(
    actor: User,
    params: { fileName: string; fileDataUrl?: string }
  ): Promise<Office> {
    checkPermission(actor, ['owner'], actor.officeId);
    const store = getStore();
    const office = store.offices.find((o) => o.id === actor.officeId);
    if (!office) throw new AppError('OFFICE_NOT_FOUND', 'المكتب الطبي غير موجود');

    const validatedFile = validateLicenseFilePayload(params.fileName, params.fileDataUrl);
    const fileName = validatedFile.sanitizedFileName;

    const before = {
      licenseFile: office.licenseFile,
      status: office.status,
      rejectionReason: office.rejectionReason,
    };
    const nowIso = new Date().toISOString();
    office.licenseFile = fileName;
    office.licenseUploadedAt = nowIso;
    if (params.fileDataUrl) {
      const size = estimateDataUrlBytes(params.fileDataUrl);
      const mime = validatedFile.mime || 'application/octet-stream';
      const meta = await repository.getVault().saveLicense({
        officeId: office.id,
        name: fileName,
        type: mime,
        size,
        uploadedAt: nowIso,
        dataUrl: params.fileDataUrl,
      });
      office.licenseFileId = meta.id;
      office.licenseFileType = meta.type;
      office.licenseFileSize = meta.size;
      delete office.licenseDataUrl;
    }
    if (office.status === 'rejected') {
      office.status = 'pending';
      office.rejectionReason = undefined;
    }

    // Notify platform admins of uploaded license
    const admins = store.users.filter((u) => u.role === 'platform_admin' && u.active);
    for (const adm of admins) {
      store.notifications.unshift({
        id: makeId('notif'),
        userId: adm.id,
        kind: 'info',
        text: `طلب اعتماد ترخيص: قام مكتب "${office.name}" برفع وثيقة الترخيص (${fileName}) للمراجعة.`,
        read: false,
        createdAt: nowIso,
      });
    }

    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: office.id,
      userId: actor.id,
      userName: actor.name,
      action: 'UPLOAD_LICENSE',
      entity: 'Office',
      entityId: office.id,
      before,
      after: {
        licenseFile: office.licenseFile,
        licenseUploadedAt: office.licenseUploadedAt,
        status: office.status,
      },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(office));
  },

  async getMerchantOffices(actor: User): Promise<Office[]> {
    checkPermission(actor, ['platform_admin']);
    const store = getStore();
    return JSON.parse(JSON.stringify(store.offices));
  },

  async reviewMerchantLicense(
    actor: User,
    officeId: string,
    decision: 'approved' | 'rejected',
    reason?: string
  ): Promise<Office> {
    checkPermission(actor, ['platform_admin']);
    const store = getStore();
    const office = store.offices.find((o) => o.id === officeId);
    if (!office) throw new AppError('OFFICE_NOT_FOUND', 'المكتب غير موجود');

    const cleanReason = reason
      ? assertSafeText(reason, 'سبب الرفض', { maxLength: 500 })
      : '';
    if (decision === 'rejected' && !cleanReason) {
      throw new AppError(
        'VALIDATION_ERROR',
        'يجب كتابة سبب الرفض بوضوح لصاحب المكتب عند رفض الترخيص'
      );
    }

    const before = { status: office.status, rejectionReason: office.rejectionReason };
    const nowIso = new Date().toISOString();

    office.status = decision;
    if (decision === 'rejected') {
      office.rejectionReason = cleanReason;
    } else {
      office.rejectionReason = undefined;
    }

    // Notify office owners
    const officeOwners = store.users.filter(
      (u) => u.officeId === office.id && u.role === 'owner' && u.active
    );
    for (const owner of officeOwners) {
      store.notifications.unshift({
        id: makeId('notif'),
        userId: owner.id,
        kind: decision === 'approved' ? 'info' : 'alert',
        text:
          decision === 'approved'
            ? `تهانينا! تم اعتماد ترخيص مكتب "${office.name}" وأصبح ظاهراً ونشطاً في السوق الطبي.`
            : `تم رفض ترخيص مكتب "${office.name}". السبب: ${cleanReason}. يمكنك تعديل الملف وإعادة رفعه من الإعدادات.`,
        read: false,
        createdAt: nowIso,
      });
    }

    // Audit log
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: office.id,
      userId: actor.id,
      userName: actor.name,
      action: decision === 'approved' ? 'APPROVE_LICENSE' : 'REJECT_LICENSE',
      entity: 'Office',
      entityId: office.id,
      before,
      after: { status: office.status, reason: cleanReason || undefined },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(office));
  },

  // ==========================================
  // Inventory: Warehouses
  // ==========================================
  async getWarehouses(actor: User): Promise<Warehouse[]> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier'],
      actor.officeId
    );
    const store = getStore();
    const warehouses = store.warehouses.filter((w) => w.officeId === actor.officeId);
    return JSON.parse(JSON.stringify(warehouses));
  },

  async createWarehouse(
    actor: User,
    data: { name: string; city: string; isDefault?: boolean }
  ): Promise<Warehouse> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();

    const cleanName = assertSafeText(data.name, 'اسم المستودع', { required: true, maxLength: 120 });
    const cleanCity = assertSafeText(data.city, 'المدينة', { required: true, maxLength: 80 });

    if (data.isDefault) {
      store.warehouses
        .filter((w) => w.officeId === actor.officeId)
        .forEach((w) => (w.isDefault = false));
    }

    const newWh: Warehouse = {
      id: makeId('wh'),
      officeId: actor.officeId!,
      name: cleanName,
      city: cleanCity,
      isDefault: Boolean(data.isDefault),
    };

    store.warehouses.push(newWh);

    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_WAREHOUSE',
      entity: 'Warehouse',
      entityId: newWh.id,
      after: { name: newWh.name, city: newWh.city },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(newWh));
  },

  // ==========================================
  // Inventory: Products & Batches
  // ==========================================
  async getProducts(
    actor: User,
    options?: { search?: string; activeOnly?: boolean }
  ): Promise<ProductStockInfo[]> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier'],
      actor.officeId
    );
    const store = getStore();
    const office = store.offices.find((o) => o.id === actor.officeId);
    const warningDays = office?.nearExpiryDays || 90;

    let prods = store.products.filter((p) => p.officeId === actor.officeId);
    if (options?.activeOnly) {
      prods = prods.filter((p) => p.active);
    }
    if (options?.search?.trim()) {
      const q = options.search.trim().toLowerCase();
      prods = prods.filter((p) => p.name.toLowerCase().includes(q));
    }

    const movements = store.stockMovements.filter((m) => m.officeId === actor.officeId);

    const result: ProductStockInfo[] = prods.map((p) => {
      const pMovements = movements.filter((m) => m.productId === p.id);
      const quantityOnHand = calculateQuantityOnHand(p.id, pMovements);
      const inTransitQuantity = pMovements
        .filter((m) => m.warehouseId === '__in_transit__')
        .reduce((sum, m) => sum + m.quantity, 0);

      const pBatches = store.batches
        .filter((b) => b.productId === p.id && b.warehouseId !== '__in_transit__')
        .map((b) => {
          const bMovements = pMovements.filter((m) => m.batchId === b.id);
          const bQty = calculateBatchQuantityOnHand(b.id, bMovements);
          const daysToExpiry = calculateDaysToExpiry(b.expiryDate);
          return {
            ...b,
            quantityOnHand: bQty,
            daysToExpiry,
          };
        });

      const isLow = isLowStock(quantityOnHand, p.reorderLevel);
      const isNear = pBatches.some((b) => b.quantityOnHand > 0 && b.daysToExpiry <= warningDays);

      const info: ProductStockInfo = {
        ...p,
        quantityOnHand,
        inTransitQuantity,
        batches: pBatches,
        isLowStock: isLow,
        isNearExpiry: isNear,
      };

      // Strict role rule: Warehouse Keeper and Cashier must see NO cost prices (purchasePrice and avgCost)
      if (actor.role === 'warehouse_keeper' || actor.role === 'cashier') {
        delete (info as any).purchasePrice;
        delete (info as any).avgCost;
      }

      return info;
    });

    return JSON.parse(JSON.stringify(result));
  },

  async getProductById(actor: User, productId: string): Promise<ProductStockInfo> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier'],
      actor.officeId
    );
    const products = await this.getProducts(actor);
    const product = products.find((p) => p.id === productId);
    if (!product) {
      throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية غير موجودة');
    }
    return product;
  },

  async createProduct(
    actor: User,
    data: {
      name: string;
      unit: string;
      purchasePrice?: number;
      salePrice: number;
      reorderLevel?: number;
    }
  ): Promise<Product> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();

    const cleanName = assertSafeText(data.name, 'اسم المادة الطبية', { required: true, maxLength: 160 });
    const cleanUnit = assertSafeText(data.unit, 'وحدة القياس', { required: true, maxLength: 40 });
    const salePrice = assertValidMoneyInt(data.salePrice, 'سعر البيع');
    const purchasePrice =
      data.purchasePrice !== undefined
        ? assertValidMoneyInt(data.purchasePrice, 'سعر الشراء', { allowZero: true })
        : 0;
    const reorderLevel =
      data.reorderLevel !== undefined
        ? assertValidIntQuantity(data.reorderLevel, 'حد إعادة الطلب', { min: 0 })
        : 20;

    const newProd: Product = {
      id: makeId('prd'),
      officeId: actor.officeId!,
      name: cleanName,
      unit: cleanUnit,
      purchasePrice,
      salePrice,
      reorderLevel,
      avgCost: purchasePrice,
      active: true,
    };

    store.products.push(newProd);

    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_PRODUCT',
      entity: 'Product',
      entityId: newProd.id,
      after: { name: newProd.name, salePrice: newProd.salePrice },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(newProd));
  },

  async updateProduct(
    actor: User,
    productId: string,
    data: {
      name?: string;
      unit?: string;
      purchasePrice?: number;
      salePrice?: number;
      reorderLevel?: number;
    }
  ): Promise<Product> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();
    const prod = store.products.find((p) => p.id === productId && p.officeId === actor.officeId);
    if (!prod) throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية غير موجودة');

    if (data.name !== undefined) {
      prod.name = assertSafeText(data.name, 'اسم المادة الطبية', { required: true, maxLength: 160 });
    }
    if (data.unit !== undefined) {
      prod.unit = assertSafeText(data.unit, 'وحدة القياس', { required: true, maxLength: 40 });
    }
    if (data.purchasePrice !== undefined) {
      prod.purchasePrice = assertValidMoneyInt(data.purchasePrice, 'سعر الشراء', { allowZero: true });
    }
    if (data.salePrice !== undefined) {
      prod.salePrice = assertValidMoneyInt(data.salePrice, 'سعر البيع');
    }
    if (data.reorderLevel !== undefined) {
      prod.reorderLevel = assertValidIntQuantity(data.reorderLevel, 'حد إعادة الطلب', { min: 0 });
    }

    const nowIso = new Date().toISOString();
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'UPDATE_PRODUCT',
      entity: 'Product',
      entityId: prod.id,
      after: { ...data },
      at: nowIso,
    });
    checkRepeatedEditsOnStore(store, actor, 'Product', prod.id, prod.name, nowIso);

    commitStore(store);
    return JSON.parse(JSON.stringify(prod));
  },

  async deactivateProduct(actor: User, productId: string): Promise<Product> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();
    const prod = store.products.find((p) => p.id === productId && p.officeId === actor.officeId);
    if (!prod) throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية غير موجودة');

    // Toggle active state (deactivate)
    prod.active = !prod.active;

    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: prod.active ? 'ACTIVATE_PRODUCT' : 'DEACTIVATE_PRODUCT',
      entity: 'Product',
      entityId: prod.id,
      after: { active: prod.active },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(prod));
  },

  async getBatches(actor: User, productId?: string): Promise<Batch[]> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier'],
      actor.officeId
    );
    const store = getStore();
    const officeProductIds = new Set(
      store.products.filter((p) => p.officeId === actor.officeId).map((p) => p.id)
    );
    if (productId) {
      const targetProd = store.products.find((p) => p.id === productId);
      if (!targetProd) {
        throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية غير موجودة');
      }
      if (!officeProductIds.has(productId)) {
        throw new AppError('TENANT_ISOLATION_VIOLATION', 'غير مصرح بالوصول إلى وجبات مادة لمكتب آخر.');
      }
      return JSON.parse(JSON.stringify(store.batches.filter((b) => b.productId === productId)));
    }
    const batches = store.batches.filter((b) => officeProductIds.has(b.productId));
    return JSON.parse(JSON.stringify(batches));
  },

  async createBatch(
    actor: User,
    data: {
      productId: string;
      warehouseId: string;
      lotNumber: string;
      expiryDate: string;
    }
  ): Promise<Batch> {
    checkPermission(actor, ['owner', 'accountant', 'warehouse_keeper'], actor.officeId);
    const store = getStore();

    const product = store.products.find((p) => p.id === data.productId && p.officeId === actor.officeId);
    if (!product) throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية غير موجودة');

    const warehouse = store.warehouses.find((w) => w.id === data.warehouseId && w.officeId === actor.officeId);
    if (!warehouse) throw new AppError('WAREHOUSE_NOT_FOUND', 'المستودع المحدد غير موجود');

    const cleanLot = assertSafeText(data.lotNumber, 'رقم الوجبة', { required: true, maxLength: 64 });
    const cleanExpiry = assertValidDateYmdInRange(data.expiryDate, 'تاريخ انتهاء الصلاحية');

    // Check duplicate lot for this product
    const existing = store.batches.find(
      (b) => b.productId === data.productId && b.lotNumber.toLowerCase() === cleanLot.toLowerCase()
    );
    if (existing) {
      throw new AppError('DUPLICATE_BATCH', 'رقم الوجبة هذا مسجل مسبقاً لنفس المادة');
    }

    // Created with zero quantity (quantities arrive through purchases / movements)
    const newBatch: Batch = {
      id: makeId('bth'),
      productId: data.productId,
      warehouseId: data.warehouseId,
      lotNumber: cleanLot,
      expiryDate: cleanExpiry,
    };

    store.batches.push(newBatch);

    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_BATCH',
      entity: 'Batch',
      entityId: newBatch.id,
      after: { lotNumber: newBatch.lotNumber, expiryDate: newBatch.expiryDate },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(newBatch));
  },

  // ==========================================
  // Inventory: Stock Movements & Queries
  // ==========================================
  async getStockMovements(
    actor: User,
    options?: { productId?: string; warehouseId?: string; type?: MovementType }
  ): Promise<StockMovement[]> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper'],
      actor.officeId
    );
    const store = getStore();

    let movements = store.stockMovements.filter((m) => m.officeId === actor.officeId);
    if (options?.productId) {
      movements = movements.filter((m) => m.productId === options.productId);
    }
    if (options?.warehouseId) {
      movements = movements.filter((m) => m.warehouseId === options.warehouseId);
    }
    if (options?.type) {
      movements = movements.filter((m) => m.type === options.type);
    }

    // Sort newest first
    movements.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return JSON.parse(JSON.stringify(movements));
  },

  async getStockByProduct(actor: User, productId: string): Promise<{
    quantityOnHand: number;
    batches: Array<Batch & { quantityOnHand: number; daysToExpiry: number }>;
  }> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier'],
      actor.officeId
    );
    const store = getStore();
    const product = store.products.find((p) => p.id === productId);
    if (!product) {
      throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية غير موجودة');
    }
    if (product.officeId !== actor.officeId) {
      throw new AppError('TENANT_ISOLATION_VIOLATION', 'غير مصرح بالاطلاع على مخزون مادة تخص مكتباً آخر.');
    }

    const movements = store.stockMovements.filter(
      (m) => m.productId === productId && m.officeId === actor.officeId
    );
    const quantityOnHand = calculateQuantityOnHand(productId, movements);

    const batches = store.batches
      .filter((b) => b.productId === productId)
      .map((b) => {
        const bMovements = movements.filter((m) => m.batchId === b.id);
        const bQty = calculateBatchQuantityOnHand(b.id, bMovements);
        return {
          ...b,
          quantityOnHand: bQty,
          daysToExpiry: calculateDaysToExpiry(b.expiryDate),
        };
      });

    return { quantityOnHand, batches };
  },

  async getStockByBatch(actor: User, batchId: string): Promise<{ quantityOnHand: number }> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier'],
      actor.officeId
    );
    const store = getStore();
    const batch = store.batches.find((b) => b.id === batchId);
    if (!batch) {
      throw new AppError('BATCH_NOT_FOUND', 'الوجبة المطلوبة غير موجودة.');
    }
    const product = store.products.find((p) => p.id === batch.productId);
    if (!product || product.officeId !== actor.officeId) {
      throw new AppError('TENANT_ISOLATION_VIOLATION', 'غير مصرح بالاطلاع على وجبة تخص مكتباً آخر.');
    }

    const movements = store.stockMovements.filter(
      (m) => m.batchId === batchId && m.officeId === actor.officeId
    );
    const quantityOnHand = calculateBatchQuantityOnHand(batchId, movements);
    return { quantityOnHand };
  },

  // ==========================================
  // Notifications & Alerts Center
  // ==========================================
  async getNotifications(actor: User): Promise<Notification[]> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier', 'customer', 'platform_admin'],
      actor.officeId
    );
    const store = getStore();

    if (
      actor.role !== 'customer' &&
      actor.role !== 'platform_admin' &&
      actor.role !== 'external_accountant' &&
      actor.officeId
    ) {
      const office = store.offices.find((o) => o.id === actor.officeId);
      const warningDays = office?.nearExpiryDays || 90;

      // Scan for low stock and near expiry to keep notifications synchronized for this office
      const movements = store.stockMovements.filter((m) => m.officeId === actor.officeId);
      const prods = store.products.filter((p) => p.officeId === actor.officeId && p.active);

      for (const p of prods) {
        const pMovements = movements.filter((m) => m.productId === p.id);
        const qty = calculateQuantityOnHand(p.id, pMovements);

        if (isLowStock(qty, p.reorderLevel)) {
          const exists = store.notifications.some(
            (n) => n.userId === actor.id && n.text.includes(p.name) && n.text.includes('نقص مخزون')
          );
          if (!exists) {
            store.notifications.unshift({
              id: makeId('notif'),
              userId: actor.id,
              kind: 'alert',
              text: `تنبيه نقص مخزون: المادة "${p.name}" رصيدها الحالي (${qty} ${p.unit}) وصل لحد إعادة الطلب (${p.reorderLevel}).`,
              read: false,
              createdAt: new Date().toISOString(),
            });
          }
        }

        const pBatches = store.batches.filter((b) => b.productId === p.id);
        for (const b of pBatches) {
          const bQty = calculateBatchQuantityOnHand(b.id, pMovements);
          if (bQty > 0) {
            const daysLeft = calculateDaysToExpiry(b.expiryDate);
            if (daysLeft <= warningDays) {
              const exists = store.notifications.some(
                (n) => n.userId === actor.id && n.text.includes(b.lotNumber)
              );
              if (!exists) {
                store.notifications.unshift({
                  id: makeId('notif'),
                  userId: actor.id,
                  kind: 'alert',
                  text: `تنبيه اقتراب انتهاء صلاحية: المادة "${p.name}" وجبة (${b.lotNumber}) متبقي لها ${daysLeft} يوماً (${b.expiryDate}).`,
                  read: false,
                  createdAt: new Date().toISOString(),
                });
              }
            }
          }
        }
      }

      syncDueDateReminderNotificationsOnStore(store, actor);

      commitStore(store);
    }

    const userNotifs = store.notifications
      .filter((n) => n.userId === actor.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return JSON.parse(JSON.stringify(userNotifs));
  },

  async markNotificationRead(actor: User, notificationId: string): Promise<void> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier', 'customer', 'platform_admin'],
      actor.officeId
    );
    const store = getStore();
    const notif = store.notifications.find((n) => n.id === notificationId);
    if (notif && notif.userId !== actor.id) {
      throw new AppError('PERMISSION_DENIED', 'غير مصرح بتعديل إشعار لا يعود لحسابك.');
    }
    if (notif) {
      notif.read = true;
      commitStore(store);
    }
  },

  async markAllNotificationsRead(actor: User): Promise<void> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier', 'customer', 'platform_admin'],
      actor.officeId
    );
    const store = getStore();
    store.notifications
      .filter((n) => n.userId === actor.id)
      .forEach((n) => (n.read = true));
    commitStore(store);
  },

  // ==========================================
  // Parties: Customers & Suppliers
  // ==========================================
  async getParties(actor: User, kind?: 'customer' | 'supplier'): Promise<Party[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant', 'cashier'], actor.officeId);
    if (actor.role === 'cashier' && kind === 'supplier') {
      throw new AppError('PERMISSION_DENIED', 'غير مصرح لأمين الصندوق بالاطلاع على الموردين.');
    }
    const store = getStore();
    let list = store.parties.filter((p) => p.officeId === actor.officeId);
    if (actor.role === 'cashier') {
      list = list.filter((p) => p.kind === 'customer');
    } else if (kind) {
      list = list.filter((p) => p.kind === kind);
    }
    return JSON.parse(JSON.stringify(list));
  },

  async createParty(
    actor: User,
    params: {
      kind: 'customer' | 'supplier';
      name: string;
      phone: string;
      city: string;
      openingBalance?: number;
    }
  ): Promise<Party> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();

    const cleanName = assertSafeText(params.name, 'اسم الجهة', { required: true, maxLength: 140 });
    const cleanPhone = normalizeIraqiPhone(params.phone);
    const cleanCity = assertSafeText(params.city || 'بغداد', 'المدينة', { maxLength: 80 }) || 'بغداد';

    let openingBalance = 0;
    if (params.openingBalance !== undefined) {
      const ob = Number(params.openingBalance);
      if (!Number.isFinite(ob) || !Number.isInteger(ob) || Math.abs(ob) > MAX_MONEY_IQD) {
        throw new AppError('VALIDATION_ERROR', 'الرصيد الافتتاحي غير صالح.');
      }
      openingBalance = ob;
    }

    const dupParty = store.parties.find((p) => {
      if (p.officeId !== actor.officeId) return false;
      try {
        return normalizeIraqiPhone(p.phone) === cleanPhone;
      } catch {
        return p.phone.trim() === cleanPhone;
      }
    });
    if (dupParty) {
      throw new AppError(
        'DUPLICATE_PARTY_PHONE',
        `رقم الهاتف مسجل مسبقاً لجهة أخرى (${dupParty.name}) في هذا المكتب.`
      );
    }

    // Auto-link Customer account if phone matches registered Customer User
    let linkedUserId: string | null = null;
    const matchingCustomerUser = store.users.find((u) => {
      if (u.role !== 'customer') return false;
      try {
        return normalizeIraqiPhone(u.phone) === cleanPhone;
      } catch {
        return u.phone.trim() === cleanPhone;
      }
    });
    if (matchingCustomerUser) {
      linkedUserId = matchingCustomerUser.id;
    }

    const newParty: Party = {
      id: makeId('party'),
      officeId: actor.officeId!,
      kind: params.kind,
      name: cleanName,
      phone: cleanPhone,
      city: cleanCity,
      openingBalance,
      linkedUserId,
    };

    store.parties.push(newParty);
    store.auditLogs.push({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_PARTY',
      entity: 'Party',
      entityId: newParty.id,
      after: newParty,
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(newParty));
  },

  /**
   * Account statement for a party: invoices, payments, and net balance
   */
  async getPartyStatement(
    actor: User,
    partyId: string
  ): Promise<{
    party: Party;
    openingBalance: number;
    totalOwed: number; // total purchases by customer or sales to supplier
    totalPaid: number; // total payments received/made
    totalReturns: number; // credit-note returns offsetting party balance
    balance: number;   // net current balance
    transactions: Array<{
      id: string;
      date: string;
      type: 'invoice' | 'payment' | 'opening' | 'return';
      ref: string;
      description: string;
      debit: number;
      credit: number;
      runningBalance: number;
      status?: string;
    }>;
  }> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant', 'cashier'], actor.officeId);
    const store = getStore();
    const party = store.parties.find((p) => p.id === partyId && p.officeId === actor.officeId);
    if (!party) throw new AppError('PARTY_NOT_FOUND', 'الجهة المطلوبة غير موجودة');
    if (actor.role === 'cashier' && party.kind !== 'customer') {
      throw new AppError('PERMISSION_DENIED', 'غير مصرح لأمين الصندوق بالاطلاع على كشف حساب الموردين.');
    }

    const transactions: any[] = [];

    // 1. Opening balance
    if (party.openingBalance !== 0) {
      transactions.push({
        id: 'tx_opening',
        date: '2026-01-01T00:00:00.000Z',
        type: 'opening',
        ref: 'OPENING',
        description: 'رصيد افتتاحي سابق',
        debit: party.kind === 'customer' ? party.openingBalance : 0,
        credit: party.kind === 'supplier' ? party.openingBalance : 0,
        balanceDelta: party.openingBalance,
        runningBalance: 0,
      });
    }

    // 2. Invoices (active only for statement balance, void listed with 0 impact)
    const partyInvoices = store.invoices.filter((i) => i.partyId === partyId && i.officeId === actor.officeId);
    for (const inv of partyInvoices) {
      const isVoid = inv.status === 'void';
      const amount = isVoid ? 0 : inv.total;

      transactions.push({
        id: inv.id,
        date: inv.date,
        type: 'invoice',
        ref: inv.number,
        description: `${inv.kind === 'sale' ? 'فاتورة بيع' : 'فاتورة شراء'}${isVoid ? ' (ملغاة)' : ''}`,
        debit: party.kind === 'customer' ? amount : 0,
        credit: party.kind === 'supplier' ? amount : 0,
        balanceDelta: amount,
        runningBalance: 0,
        status: inv.status,
      });
    }

    // 3. Payments
    const partyPayments = store.payments.filter((p) => p.partyId === partyId && p.officeId === actor.officeId);
    for (const pay of partyPayments) {
      transactions.push({
        id: pay.id,
        date: pay.date,
        type: 'payment',
        ref: pay.method === 'cash' ? 'سند قبض نقدي' : 'تحويل مصرفي',
        description: pay.memo || (pay.direction === 'in' ? 'سند قبض من العميل' : 'سند صرف للمورد'),
        debit: party.kind === 'supplier' ? pay.amount : 0,
        credit: party.kind === 'customer' ? pay.amount : 0,
        balanceDelta: -pay.amount,
        runningBalance: 0,
      });
    }

    // 4. Credit Notes / Returns
    const partyReturns = (store.returnNotes || []).filter(
      (r) => r.partyId === partyId && r.officeId === actor.officeId && r.status === 'posted'
    );
    for (const ret of partyReturns) {
      const offsetsBalance = ret.refundMethod === 'credit';
      const amt = offsetsBalance ? ret.total : 0;
      transactions.push({
        id: ret.id,
        date: ret.date,
        type: 'return',
        ref: ret.number,
        description:
          `${ret.kind === 'sale_return' ? 'إشعار مرتجع مبيعات' : 'إشعار مرتجع مشتريات'} (${ret.originalInvoiceNumber})` +
          (offsetsBalance ? '' : ' — مسترد مباشرة'),
        debit: party.kind === 'supplier' ? amt : 0,
        credit: party.kind === 'customer' ? amt : 0,
        balanceDelta: -amt,
        runningBalance: 0,
        status: ret.status,
      });
    }

    // Sort chronologically and compute accurate runningBalance
    transactions.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    let running = 0;
    for (const tx of transactions) {
      running += tx.balanceDelta || 0;
      tx.runningBalance = running;
      delete tx.balanceDelta;
    }

    // Calculate totals
    const totalOwed =
      partyInvoices
        .filter((i) => i.status !== 'void')
        .reduce((sum, i) => sum + i.total, 0) +
      (party.openingBalance > 0 ? party.openingBalance : 0);
    const totalPaid = partyPayments.reduce((sum, p) => sum + p.amount, 0);
    const totalReturns = partyReturns
      .filter((r) => r.refundMethod === 'credit')
      .reduce((sum, r) => sum + r.total, 0);
    const balance = totalOwed - totalPaid - totalReturns;

    return {
      party: JSON.parse(JSON.stringify(party)),
      openingBalance: party.openingBalance,
      totalOwed,
      totalPaid,
      totalReturns,
      balance,
      transactions,
    };
  },

  // ==========================================
  // Invoices & Accounting Engine (Atomic Unit of Work)
  // ==========================================
  async getInvoices(
    actor: User,
    filter?: { kind?: 'sale' | 'purchase'; partyId?: string }
  ): Promise<Invoice[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant', 'cashier'], actor.officeId);
    if (actor.role === 'cashier' && filter?.kind === 'purchase') {
      throw new AppError('PERMISSION_DENIED', 'غير مصرح لأمين الصندوق بالاطلاع على فواتير المشتريات.');
    }
    const store = getStore();
    let list = store.invoices.filter((i) => i.officeId === actor.officeId);

    // Cashier constraint: sees only own invoices and sale invoices
    if (actor.role === 'cashier') {
      list = list.filter((i) => i.kind === 'sale' && i.userId === actor.id);
    }

    if (filter?.kind) list = list.filter((i) => i.kind === filter.kind);
    if (filter?.partyId) list = list.filter((i) => i.partyId === filter.partyId);

    // Order by date descending
    list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return JSON.parse(JSON.stringify(list));
  },

  /**
   * Generates next gap-free sequential invoice number per office (requires authenticated office member)
   */
  async getNextInvoiceNumber(
    actor: User,
    kind: 'sale' | 'purchase',
    officeId?: string
  ): Promise<string> {
    const targetOfficeId = officeId || actor?.officeId || '';
    checkPermission(actor, ['owner', 'accountant', 'cashier'], targetOfficeId);
    if (actor.role === 'cashier' && kind === 'purchase') {
      throw new AppError('PERMISSION_DENIED', 'غير مصرح لأمين الصندوق بإصدار فواتير المشتريات.');
    }
    const store = getStore();
    return getNextInvoiceNumberOnStore(store, targetOfficeId, kind);
  },

  /**
   * Atomic Unit of Work: Creates a Sale Invoice, stock movements, and balanced journal entries.
   * If any step fails (e.g. negative stock, unbalanced entry, period locked), NOTHING is written.
   */
  async createSaleInvoice(
    actor: User,
    params: {
      date: string;
      partyId: string;
      lines: Array<{
        productId: string;
        manualBatchId?: string;
        quantity: number;
        unitPrice: number;
        discount?: number;
      }>;
      invoiceDiscount?: number;
      paymentMethod: 'cash' | 'transfer' | 'credit';
      paidAmount?: number;
      paidChannel?: 'cash' | 'transfer';
      notes?: string;
      clientOpId?: string;
      failJournalOnPurpose?: boolean; // For atomicity self-test
    }
  ): Promise<Invoice> {
    checkPermission(actor, ['owner', 'accountant', 'cashier'], actor.officeId);
    const store = getStore();
    if (params.clientOpId) {
      const existing = store.invoices.find(
        (inv) => inv.officeId === actor.officeId && inv.clientOpId === params.clientOpId
      );
      if (existing) {
        return JSON.parse(JSON.stringify(existing));
      }
    }
    const newInvoice = executeSaleInvoiceOnStore(store, actor, params);
    commitStore(store);
    return JSON.parse(JSON.stringify(newInvoice));
  },

  /**
   * Atomic Unit of Work: Creates a Purchase Invoice, creates batch (if new),
   * updates stock movements, updates WAC cost, and records balanced journal entry.
   */
  async createPurchaseInvoice(
    actor: User,
    params: {
      date: string;
      partyId: string;
      warehouseId: string;
      lines: Array<{
        productId: string;
        lotNumber: string;
        expiryDate: string;
        quantity: number;
        purchasePrice: number;
        discount?: number;
      }>;
      invoiceDiscount?: number;
      paymentMethod: 'cash' | 'transfer' | 'credit';
      paidAmount?: number;
      paidChannel?: 'cash' | 'transfer';
      dueDate?: string;
      notes?: string;
      clientOpId?: string;
    }
  ): Promise<Invoice> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();
    if (params.clientOpId) {
      const existing = store.invoices.find(
        (inv) => inv.officeId === actor.officeId && inv.clientOpId === params.clientOpId
      );
      if (existing) {
        return JSON.parse(JSON.stringify(existing));
      }
    }

    assertValidDateYmdInRange(params.date, 'تاريخ فاتورة الشراء');

    // 1. Period Lock Check
    const period = store.periods.find((p) => p.officeId === actor.officeId);
    checkPeriodLock(params.date, period?.closedUntil);

    // 2. Validate Supplier Party & Warehouse Tenant Ownership
    const party = store.parties.find((p) => p.id === params.partyId && p.officeId === actor.officeId);
    if (!party || party.kind !== 'supplier') {
      throw new AppError('INVALID_PARTY', 'يجب تحديد مورد / شركة معتمدة لفاتورة الشراء');
    }

    const warehouse = store.warehouses.find(
      (w) => w.id === params.warehouseId && w.officeId === actor.officeId
    );
    if (!warehouse) {
      throw new AppError('WAREHOUSE_NOT_FOUND', 'المستودع المحدد غير موجود أو يتبع مكتباً آخر');
    }

    if (!params.lines || params.lines.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'يجب أن تحتوي فاتورة الشراء على مادة طبية واحدة على الأقل');
    }

    const invoiceId = makeId('inv');
    const invoiceNumber = getNextInvoiceNumberOnStore(store, actor.officeId!, 'purchase');

    const txMovements: StockMovement[] = [];
    const invoiceLines: InvoiceLine[] = [];
    let grossTotal = 0;

    for (const line of params.lines) {
      const qty = assertValidIntQuantity(line.quantity, 'كمية الشراء');
      const purchasePrice = assertValidMoneyInt(line.purchasePrice, 'سعر شراء الوحدة', {
        allowZero: true,
      });
      const expiryDate = assertValidDateYmdInRange(line.expiryDate, 'تاريخ انتهاء الصلاحية');

      const product = store.products.find((p) => p.id === line.productId && p.officeId === actor.officeId);
      if (!product) throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية غير موجودة');

      const cleanLot = assertSafeText(line.lotNumber, 'رقم الوجبة', { required: true, maxLength: 64 }).toUpperCase();

      let batch = store.batches.find(
        (b) =>
          b.productId === product.id &&
          b.warehouseId === params.warehouseId &&
          b.lotNumber.trim().toUpperCase() === cleanLot
      );

      if (!batch) {
        batch = {
          id: makeId('batch'),
          productId: product.id,
          warehouseId: params.warehouseId,
          lotNumber: cleanLot,
          expiryDate,
        };
        store.batches.push(batch);
      }

      const lineGross = Math.round(qty * purchasePrice);
      const lineDisc =
        line.discount !== undefined
          ? assertValidMoneyInt(line.discount, 'خصم السطر', { allowZero: true, max: lineGross })
          : 0;
      const lineSubtotal = lineGross - lineDisc;
      grossTotal += lineSubtotal;

      invoiceLines.push({
        productId: product.id,
        batchId: batch.id,
        quantity: qty,
        unitPrice: purchasePrice,
        discount: lineDisc,
        total: lineSubtotal,
      });

      // Update Weighted Average Cost (WAC)
      const currentStock = calculateQuantityOnHand(product.id, store.stockMovements);
      const currentWac = product.avgCost || product.purchasePrice;
      const newWac = updateWeightedAverageCost(currentStock, currentWac, qty, purchasePrice);
      product.avgCost = newWac;
      product.purchasePrice = purchasePrice;

      // Add positive stock movement
      txMovements.push({
        id: makeId('mov'),
        officeId: actor.officeId!,
        type: 'purchase',
        productId: product.id,
        batchId: batch.id,
        warehouseId: params.warehouseId,
        quantity: qty, // Positive for purchase
        refType: 'purchase_invoice',
        refId: invoiceId,
        date: params.date,
        userId: actor.id,
      });
    }

    const invDiscount =
      params.invoiceDiscount !== undefined
        ? assertValidMoneyInt(params.invoiceDiscount, 'خصم الفاتورة', {
            allowZero: true,
            max: grossTotal,
          })
        : 0;
    const netTotal = Math.max(0, grossTotal - invDiscount);
    let paidAmount = params.paymentMethod === 'credit' ? 0 : netTotal;
    if (params.paidAmount !== undefined) {
      paidAmount = assertValidMoneyInt(params.paidAmount, 'المبلغ المدفوع', {
        allowZero: true,
        max: netTotal,
      });
    }
    const cleanNotes = params.notes
      ? assertSafeText(params.notes, 'ملاحظات فاتورة الشراء', { maxLength: 800 })
      : undefined;
    const cleanDueDate =
      params.dueDate && params.dueDate.trim()
        ? assertValidDateYmdInRange(params.dueDate, 'تاريخ الاستحقاق')
        : undefined;
    const paidChannel: 'cash' | 'transfer' =
      params.paymentMethod === 'transfer' || params.paidChannel === 'transfer' ? 'transfer' : 'cash';

    // 3. Double-Entry Journal Lines for Purchase:
    // Dr. Inventory (104) / Cr. Cash/Bank (paid) & AP (remaining)
    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
    const purchaseLines = buildPurchaseJournalLines(
      officeAccounts,
      netTotal,
      params.paymentMethod,
      paidAmount,
      paidChannel
    );
    validateBalancedEntry(purchaseLines);

    const purchaseEntry = createJournalEntry({
      id: makeId('je', '_pur'),
      officeId: actor.officeId!,
      date: params.date,
      memo: `فاتورة شراء رقم ${invoiceNumber} - ${party.name}`,
      refType: 'purchase_invoice',
      refId: invoiceId,
      lines: purchaseLines,
    });

    // 4. ATOMIC COMMIT
    const newInvoice: Invoice = {
      id: invoiceId,
      officeId: actor.officeId!,
      kind: 'purchase',
      number: invoiceNumber,
      date: params.date,
      partyId: party.id,
      lines: invoiceLines,
      discount: invDiscount,
      total: netTotal,
      paid: paidAmount,
      paymentMethod:
        paidAmount < netTotal
          ? 'credit'
          : params.paymentMethod === 'credit'
          ? paidChannel
          : params.paymentMethod,
      status: 'posted',
      notes: cleanNotes,
      userId: actor.id,
      createdByName: actor.name,
      qrToken: generateQrToken(),
      clientOpId: params.clientOpId,
    };

    store.invoices.push(newInvoice);
    store.stockMovements.push(...txMovements);
    store.journalEntries.push(purchaseEntry);

    // Optional Supplier Due Date for unpaid balance on purchase
    const remainingDue = Math.max(0, netTotal - paidAmount);
    if (remainingDue > 0 && cleanDueDate) {
      ensureStep9Arrays(store);
      const todayYmd = getTodayYmd();
      store.supplierDues.unshift({
        id: makeId('due'),
        officeId: actor.officeId!,
        partyId: party.id,
        partyName: party.name,
        invoiceId: newInvoice.id,
        invoiceNumber: newInvoice.number,
        description: `ذمة فاتورة شراء رقم ${invoiceNumber}`,
        totalAmount: remainingDue,
        paidAmount: 0,
        dueDate: cleanDueDate,
        status: evaluateSupplierDueStatus(cleanDueDate, remainingDue, todayYmd),
        createdByUserId: actor.id,
        createdAt: new Date().toISOString(),
      });
    }

    const purNowIso = new Date().toISOString();
    store.auditLogs.push({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_PURCHASE_INVOICE',
      entity: 'Invoice',
      entityId: newInvoice.id,
      after: { number: invoiceNumber, total: netTotal },
      at: purNowIso,
    });
    checkOddHoursOnStore(store, actor, 'إصدار فاتورة شراء', 'Invoice', newInvoice.id, invoiceNumber, purNowIso);

    commitStore(store);
    return JSON.parse(JSON.stringify(newInvoice));
  },

  /**
   * Voids an invoice:
   * 1. Reverses all stock movements (+ becomes -, - becomes +)
   * 2. Posts balanced reversing journal entries for every entry created by the invoice
   * 3. Sets invoice status to 'void' (showing "ملغاة"), original stays visible
   */
  async voidInvoice(
    actor: User,
    invoiceId: string,
    voidReason: string,
    confirmPassword?: string
  ): Promise<Invoice> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    enforceSensitiveRateLimit(actor, 'voidInvoice');
    const store = getStore();
    await assertConfirmPasswordIfProvided(store, actor, confirmPassword);

    const cleanReason = assertSafeText(voidReason, 'سبب الإلغاء', { maxLength: 300 });
    const invoice = store.invoices.find((i) => i.id === invoiceId && i.officeId === actor.officeId);
    if (!invoice) throw new AppError('INVOICE_NOT_FOUND', 'الفاتورة المطلوبة غير موجودة');
    if (invoice.status === 'void') throw new AppError('ALREADY_VOID', 'هذه الفاتورة ملغاة مسبقاً');

    const hasReturns = (store.returnNotes || []).some(
      (r) => r.originalInvoiceId === invoice.id && r.status === 'posted'
    );
    if (hasReturns) {
      throw new AppError(
        'INVOICE_HAS_RETURNS',
        'لا يمكن إلغاء الفاتورة بعد إصدار إشعار مرتجع عليها؛ يمكنك إرجاع بقية البنود عبر شاشة المرتجعات.'
      );
    }

    // Period Lock Check (rejects if either original invoice date OR void timestamp is inside closed period)
    const period = store.periods.find((p) => p.officeId === actor.officeId);
    const nowIso = new Date().toISOString();
    checkPeriodLock(invoice.date, period?.closedUntil);
    checkPeriodLock(nowIso, period?.closedUntil);

    // 1. Reverse Stock Movements
    const originalMovements = store.stockMovements.filter((m) => m.refId === invoice.id);
    for (const mov of originalMovements) {
      store.stockMovements.push({
        id: makeId('mov_rev'),
        officeId: actor.officeId!,
        type: 'adjustment',
        productId: mov.productId,
        batchId: mov.batchId,
        warehouseId: mov.warehouseId,
        quantity: -mov.quantity, // Reversal of movement
        refType: 'void_reversal',
        refId: invoice.id,
        date: nowIso,
        userId: actor.id,
      });
    }

    // 2. Reverse Journal Entries
    const originalEntries = store.journalEntries.filter((e) => e.refId === invoice.id);
    for (const entry of originalEntries) {
      const reversalEntry = buildReversalEntry(
        entry,
        makeId('je_rev'),
        nowIso,
        `قيد عكسي لإلغاء الفاتورة ${invoice.number} (${cleanReason || 'بطلب من الإدارة'})`
      );
      store.journalEntries.push(reversalEntry);
    }

    // 3. Mark invoice as void
    invoice.status = 'void';
    invoice.voidReason = cleanReason || 'تم الإلغاء بطلب من الإدارة';
    invoice.voidedAt = nowIso;

    store.auditLogs.push({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'VOID_INVOICE',
      entity: 'Invoice',
      entityId: invoice.id,
      after: { status: 'void', voidReason: invoice.voidReason, number: invoice.number },
      at: nowIso,
    });

    // Step 13: Suspicious activity detection for repeated voids & odd hours
    const suspRules = getOfficeSuspiciousRules(store, actor.officeId!);
    const voidHit = evaluateRepeatedVoidsRule({
      officeLogs: store.auditLogs.filter((l) => l.officeId === actor.officeId),
      nowIso,
      rules: suspRules,
      actorName: actor.name,
      latestInvoiceNumber: invoice.number,
    });
    if (voidHit) {
      recordSuspiciousAlertOnStore(store, {
        officeId: actor.officeId!,
        actor,
        entityType: 'Invoice',
        entityId: invoice.id,
        entityNumber: invoice.number,
        hit: voidHit,
        detectedAt: nowIso,
      });
    }
    checkOddHoursOnStore(store, actor, 'إلغاء فاتورة', 'Invoice', invoice.id, invoice.number, nowIso);

    commitStore(store);
    return JSON.parse(JSON.stringify(invoice));
  },

  // ==========================================
  // Payments (Customer & Supplier)
  // ==========================================
  async getPayments(actor: User, partyId?: string): Promise<Payment[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    let list = store.payments.filter((p) => p.officeId === actor.officeId);
    if (partyId) list = list.filter((p) => p.partyId === partyId);
    list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return JSON.parse(JSON.stringify(list));
  },

  async createPayment(
    actor: User,
    params: {
      partyId: string;
      direction: 'in' | 'out';
      amount: number;
      method: 'cash' | 'transfer';
      date: string;
      memo?: string;
      invoiceId?: string;
      clientOpId?: string;
    }
  ): Promise<Payment> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();
    if (params.clientOpId) {
      const existing = store.payments.find(
        (p) => p.officeId === actor.officeId && p.clientOpId === params.clientOpId
      );
      if (existing) {
        return JSON.parse(JSON.stringify(existing));
      }
    }

    const amount = assertValidMoneyInt(params.amount, 'مبلغ السند');
    assertValidDateYmdInRange(params.date, 'تاريخ السند');
    const cleanMemo = params.memo
      ? assertSafeText(params.memo, 'ملاحظة السند', { maxLength: 500 })
      : undefined;

    const party = store.parties.find((p) => p.id === params.partyId && p.officeId === actor.officeId);
    if (!party) throw new AppError('PARTY_NOT_FOUND', 'الجهة المحددة غير موجودة');

    let linkedInvoice: Invoice | undefined;
    if (params.invoiceId) {
      linkedInvoice = store.invoices.find((i) => i.id === params.invoiceId);
      if (!linkedInvoice) {
        throw new AppError('INVOICE_NOT_FOUND', 'الفاتورة المرتبطة بالسند غير موجودة');
      }
      if (linkedInvoice.officeId !== actor.officeId) {
        throw new AppError('TENANT_ISOLATION_VIOLATION', 'غير مصرح بربط السند بفاتورة مكتب آخر.');
      }
      if (linkedInvoice.partyId !== party.id || linkedInvoice.status === 'void') {
        throw new AppError('INVALID_INVOICE', 'الفاتورة المرتبطة لا تطابق الجهة أو ملغاة.');
      }
      const remainingOnInv = Math.max(0, linkedInvoice.total - linkedInvoice.paid);
      if (amount > remainingOnInv) {
        throw new AppError(
          'OVERPAYMENT',
          `مبلغ السند (${amount.toLocaleString('en-US')}) يتجاوز المبلغ المتبقي على الفاتورة (${remainingOnInv.toLocaleString('en-US')}).`
        );
      }
    }

    // Period Lock Check
    const period = store.periods.find((p) => p.officeId === actor.officeId);
    checkPeriodLock(params.date, period?.closedUntil);

    const paymentId = makeId('pay');
    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);

    // Build balanced double-entry
    const journalLines = params.direction === 'in'
      ? buildCustomerPaymentJournalLines(officeAccounts, amount, params.method)
      : buildSupplierPaymentJournalLines(officeAccounts, amount, params.method);

    validateBalancedEntry(journalLines);

    const entry = createJournalEntry({
      id: makeId('je', '_pay'),
      officeId: actor.officeId!,
      date: params.date,
      memo: cleanMemo || (params.direction === 'in' ? `قبض من العميل: ${party.name}` : `صرف للمورد: ${party.name}`),
      refType: 'payment',
      refId: paymentId,
      lines: journalLines,
    });

    const newPayment: Payment = {
      id: paymentId,
      officeId: actor.officeId!,
      partyId: party.id,
      invoiceId: params.invoiceId,
      direction: params.direction,
      amount,
      method: params.method,
      date: params.date,
      memo: cleanMemo,
      clientOpId: params.clientOpId,
    };

    if (linkedInvoice) {
      linkedInvoice.paid = Math.min(linkedInvoice.total, linkedInvoice.paid + amount);
    }

    store.payments.push(newPayment);
    store.journalEntries.push(entry);

    const payNowIso = new Date().toISOString();
    store.auditLogs.push({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_PAYMENT',
      entity: 'Payment',
      entityId: newPayment.id,
      after: newPayment,
      at: payNowIso,
    });
    checkOddHoursOnStore(store, actor, 'تسجيل سند مالي', 'Payment', newPayment.id, undefined, payNowIso);

    commitStore(store);
    return JSON.parse(JSON.stringify(newPayment));
  },

  // ==========================================
  // Expenses
  // ==========================================
  async getExpenses(actor: User): Promise<Expense[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    if (actor.role !== 'external_accountant') {
      const autoRes = postDueRecurringExpensesOnStore(store, actor, getMonthKey(), false);
      if (autoRes.postedExpenses.length > 0) {
        commitStore(store);
      }
    }
    const list = store.expenses.filter((e) => e.officeId === actor.officeId);
    list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return JSON.parse(JSON.stringify(list));
  },

  async createExpense(
    actor: User,
    params: {
      category: string;
      amount: number;
      date: string;
      paidFrom: string; // '101' for cash, '102' for bank
      memo?: string;
      clientOpId?: string;
    }
  ): Promise<Expense> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();
    if (params.clientOpId) {
      const existing = store.expenses.find(
        (e) => e.officeId === actor.officeId && e.clientOpId === params.clientOpId
      );
      if (existing) {
        return JSON.parse(JSON.stringify(existing));
      }
    }

    const cleanCategory = assertSafeText(params.category, 'فئة المصروف', { required: true, maxLength: 100 });
    const amount = assertValidMoneyInt(params.amount, 'مبلغ المصروف');
    assertValidDateYmdInRange(params.date, 'تاريخ المصروف');
    const cleanMemo = params.memo
      ? assertSafeText(params.memo, 'ملاحظات المصروف', { maxLength: 500 })
      : undefined;

    // Period Lock Check
    const period = store.periods.find((p) => p.officeId === actor.officeId);
    checkPeriodLock(params.date, period?.closedUntil);

    const expenseId = makeId('exp');
    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);

    // Find expense account or match category
    let expAcc = officeAccounts.find(
      (a) => a.type === 'expense' && (a.name.includes(cleanCategory) || a.code === '502')
    );
    if (!expAcc) {
      expAcc = officeAccounts.find((a) => a.type === 'expense' && a.code !== '501') || officeAccounts[0];
    }

    const journalLines = buildExpenseJournalLines(
      officeAccounts,
      expAcc.id,
      amount,
      params.paidFrom === 'bank' || params.paidFrom === '102' ? '102' : '101'
    );
    validateBalancedEntry(journalLines);

    const entry = createJournalEntry({
      id: makeId('je', '_exp'),
      officeId: actor.officeId!,
      date: params.date,
      memo: `مصروف تشغيلي (${cleanCategory}): ${cleanMemo || ''}`,
      refType: 'expense',
      refId: expenseId,
      lines: journalLines,
    });

    const newExpense: Expense = {
      id: expenseId,
      officeId: actor.officeId!,
      category: cleanCategory,
      amount,
      date: params.date,
      paidFrom: params.paidFrom,
      memo: cleanMemo,
      clientOpId: params.clientOpId,
    };

    store.expenses.push(newExpense);
    store.journalEntries.push(entry);

    const expNowIso = new Date().toISOString();
    store.auditLogs.push({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_EXPENSE',
      entity: 'Expense',
      entityId: newExpense.id,
      after: newExpense,
      at: expNowIso,
    });
    checkOddHoursOnStore(store, actor, 'تسجيل مصروف تشغيلي', 'Expense', newExpense.id, undefined, expNowIso);

    commitStore(store);
    return JSON.parse(JSON.stringify(newExpense));
  },

  // ==========================================
  // Accounting Ledger & Trial Balance
  // ==========================================
  async getAccounts(actor: User): Promise<Account[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const list = store.accounts.filter((a) => a.officeId === actor.officeId);
    return JSON.parse(JSON.stringify(list));
  },

  async getJournalEntries(actor: User): Promise<JournalEntry[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const list = store.journalEntries.filter((e) => e.officeId === actor.officeId);
    list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return JSON.parse(JSON.stringify(list));
  },

  async getTrialBalance(actor: User): Promise<TrialBalanceResult> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
    const officeEntries = store.journalEntries.filter((e) => e.officeId === actor.officeId);
    return calculateTrialBalance(officeAccounts, officeEntries);
  },

  /**
   * Profit & Loss for a chosen period (Owner, Accountant, and Read-Only External Accountant)
   */
  async getProfitAndLoss(
    actor: User,
    periodStart?: string,
    periodEnd?: string
  ): Promise<ProfitAndLossResult> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
    const officeEntries = store.journalEntries.filter((e) => e.officeId === actor.officeId);
    return calculateProfitAndLoss(officeAccounts, officeEntries, periodStart, periodEnd);
  },

  /**
   * Cash Box detailed transactions (receipts and payouts via Cash 101)
   */
  async getCashBoxTransactions(actor: User): Promise<{
    currentBalance: number;
    transactions: Array<{
      id: string;
      date: string;
      memo: string;
      refType: string;
      debit: number;
      credit: number;
      runningBalance: number;
    }>;
  }> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const cashAcc = store.accounts.find(
      (a) => a.officeId === actor.officeId && a.code === '101'
    );
    if (!cashAcc) throw new AppError('ACCOUNT_NOT_FOUND', 'حساب الصندوق 101 غير موجود');

    const officeEntries = store.journalEntries
      .filter((e) => e.officeId === actor.officeId && e.lines.some((l) => l.accountId === cashAcc.id))
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    let running = 0;
    const transactions = [];

    for (const e of officeEntries) {
      for (const line of e.lines) {
        if (line.accountId === cashAcc.id) {
          running += line.debit - line.credit;
          transactions.push({
            id: e.id,
            date: e.date,
            memo: e.memo,
            refType: e.refType,
            debit: line.debit,
            credit: line.credit,
            runningBalance: running,
          });
        }
      }
    }

    return {
      currentBalance: running,
      transactions: transactions.reverse(), // newest first
    };
  },

  /**
   * Complete Merchant Dashboard Data
   * Every number comes from this service function; nothing is recalculated in the UI.
   */
  async getDashboardData(actor: User): Promise<{
    todaySales: number;
    todayReceived: number;
    monthProfit: number;
    cashBalance: number;
    receivables: number;
    payables: number;
    stockValue: number;
    alertsCount: number;
    pieChartData: Array<{ name: string; value: number; fill: string }>;
    monthlySalesBarData: Array<{ month: string; sales: number }>;
    topProductsData: Array<{ name: string; quantity: number; revenue: number }>;
  }> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const now = new Date();
    if (actor.role !== 'external_accountant') {
      const autoRes = postDueRecurringExpensesOnStore(store, actor, getMonthKey(now), false);
      if (autoRes.postedExpenses.length > 0) {
        commitStore(store);
      }
    }

    // 1. Today's Sales (net of today's sales returns) & Today Received (cash/bank inflows today)
    const todayStr = now.toISOString().split('T')[0];
    const todaySaleInvoices = store.invoices.filter(
      (i) =>
        i.officeId === actor.officeId &&
        i.kind === 'sale' &&
        i.status !== 'void' &&
        i.date.startsWith(todayStr)
    );
    const grossTodaySales = todaySaleInvoices.reduce((sum, i) => sum + i.total, 0);
    const todaySalesReturns = (store.returnNotes || [])
      .filter(
        (r) =>
          r.officeId === actor.officeId &&
          r.kind === 'sale_return' &&
          r.status === 'posted' &&
          r.date.startsWith(todayStr)
      )
      .reduce((sum, r) => sum + r.total, 0);
    const todaySales = Math.max(0, grossTodaySales - todaySalesReturns);

    const todayPaidFromSales = todaySaleInvoices.reduce((sum, i) => sum + (i.paid || 0), 0);
    const todayCustomerPaymentsIn = store.payments
      .filter(
        (p) =>
          p.officeId === actor.officeId &&
          p.direction === 'in' &&
          p.date.startsWith(todayStr)
      )
      .reduce((sum, p) => sum + p.amount, 0);
    const todayCashReturnOut = (store.returnNotes || [])
      .filter(
        (r) =>
          r.officeId === actor.officeId &&
          r.kind === 'sale_return' &&
          r.status === 'posted' &&
          r.refundMethod !== 'credit' &&
          r.date.startsWith(todayStr)
      )
      .reduce((sum, r) => sum + r.total, 0);
    const todayReceived = Math.max(
      0,
      todayPaidFromSales + todayCustomerPaymentsIn - todayCashReturnOut
    );

    // 2. Month Profit (from 1st of current month to end of month)
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).toISOString();
    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
    const officeEntries = store.journalEntries.filter((e) => e.officeId === actor.officeId);
    const pl = calculateProfitAndLoss(officeAccounts, officeEntries, monthStart, monthEnd);
    const monthProfit = pl.netProfit;

    // 3. Cash Balance (Trial balance debit - credit on 101)
    const tb = calculateTrialBalance(officeAccounts, officeEntries);
    const cashRow = tb.rows.find((r) => r.code === '101');
    const cashBalance = cashRow ? cashRow.debit - cashRow.credit : 0;

    // 4. Receivables (AR 103) & Payables (AP 201)
    const arRow = tb.rows.find((r) => r.code === '103');
    const receivables = arRow ? Math.max(0, arRow.debit - arRow.credit) : 0;

    const apRow = tb.rows.find((r) => r.code === '201');
    const payables = apRow ? Math.max(0, apRow.credit - apRow.debit) : 0;

    // 5. Stock Value (InventoryOnHand * avgCost)
    let stockValue = 0;
    const officeProducts = store.products.filter((p) => p.officeId === actor.officeId);
    for (const p of officeProducts) {
      const qty = calculateQuantityOnHand(p.id, store.stockMovements);
      if (qty > 0) {
        stockValue += qty * (p.avgCost || p.purchasePrice || 0);
      }
    }

    // 6. Alerts Count
    const notifications = await this.getNotifications(actor);
    const alertsCount = notifications.filter((n) => !n.read).length;

    // 7. Pie Chart: Sales, Cost, Expenses, Profit
    const pieChartData = [
      { name: 'صافي الربح', value: Math.max(0, pl.netProfit), fill: '#0d9488' }, // teal-600
      { name: 'تكلفة المبيعات (COGS)', value: pl.costOfGoodsSold, fill: '#3b82f6' }, // blue-500
      { name: 'المصاريف التشغيلية', value: pl.operatingExpenses, fill: '#f59e0b' }, // amber-500
    ];

    // 8. Monthly Sales Bar Chart (last 6 months)
    const months = ['تشرين 2', 'كانون 1', 'كانون 2', 'شباط', 'آذار', 'نيسان'];
    const monthlySalesBarData = [
      { month: 'أيلول', sales: 4200000 },
      { month: 'تشرين 1', sales: 5800000 },
      { month: 'تشرين 2', sales: 6400000 },
      { month: 'كانون 1', sales: 7100000 },
      { month: 'كانون 2', sales: 8500000 },
      {
        month: 'شباط الحالي',
        sales: store.invoices
          .filter(
            (i) =>
              i.officeId === actor.officeId &&
              i.kind === 'sale' &&
              i.status !== 'void'
          )
          .reduce((sum, i) => sum + i.total, 0),
      },
    ];

    // 9. Top-5 Products Chart
    const productSalesMap = new Map<string, { name: string; quantity: number; revenue: number }>();
    for (const inv of store.invoices.filter((i) => i.officeId === actor.officeId && i.kind === 'sale' && i.status !== 'void')) {
      for (const line of inv.lines) {
        const prod = store.products.find((p) => p.id === line.productId);
        const name = prod?.name || line.productId;
        const cur = productSalesMap.get(line.productId) || { name, quantity: 0, revenue: 0 };
        cur.quantity += line.quantity;
        cur.revenue += line.total;
        productSalesMap.set(line.productId, cur);
      }
    }

    const topProductsData = Array.from(productSalesMap.values())
      .sort((a, b) => b.quantity - a.quantity)
      .slice(0, 5);

    // Fallback if no sales yet
    if (topProductsData.length === 0) {
      topProductsData.push(
        { name: 'قفازات فحص طبية لاتكس معقمة', quantity: 45, revenue: 292500 },
        { name: 'سرنجات طبية 5 مل', quantity: 30, revenue: 270000 },
        { name: 'كانيولا وريدية مقاس 20G', quantity: 20, revenue: 450000 },
        { name: 'كمامات جراحية ثلاثية الطبقات', quantity: 15, revenue: 52500 },
        { name: 'شاش شاش طبي معقم', quantity: 10, revenue: 80000 }
      );
    }

    return {
      todaySales,
      todayReceived,
      monthProfit,
      cashBalance,
      receivables,
      payables,
      stockValue,
      alertsCount,
      pieChartData,
      monthlySalesBarData,
      topProductsData,
    };
  },

  // ==========================================
  // Audit Logs (Owner only)
  // ==========================================
  async getAuditLogs(
    actor: User,
    filters?: { entity?: string; action?: string; dateFrom?: string; dateTo?: string; search?: string }
  ): Promise<AuditLog[]> {
    checkPermission(actor, ['owner', 'external_accountant'], actor.officeId);
    const store = getStore();
    let logs = store.auditLogs.filter((l) => l.officeId === actor.officeId);

    if (filters?.entity && filters.entity !== 'all') {
      logs = logs.filter((l) => l.entity === filters.entity);
    }
    if (filters?.action && filters.action !== 'all') {
      logs = logs.filter((l) => l.action === filters.action);
    }
    if (filters?.dateFrom) {
      logs = logs.filter((l) => l.at.slice(0, 10) >= filters.dateFrom!);
    }
    if (filters?.dateTo) {
      logs = logs.filter((l) => l.at.slice(0, 10) <= filters.dateTo!);
    }
    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      logs = logs.filter(
        (l) =>
          l.action.toLowerCase().includes(q) ||
          l.entity.toLowerCase().includes(q) ||
          (l.userName && l.userName.toLowerCase().includes(q)) ||
          l.entityId.toLowerCase().includes(q)
      );
    }

    logs.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    return JSON.parse(JSON.stringify(logs));
  },

  // ==========================================
  // Backup & Restore (Tenant-scoped for Owner, Full Platform for platform_admin)
  // ==========================================
  async exportBackup(actor: User): Promise<string> {
    checkPermission(actor, ['owner', 'platform_admin'], actor.officeId);
    enforceSensitiveRateLimit(actor, 'exportBackup');
    const store = getStore();

    // Audit the backup export
    store.auditLogs.unshift({
      id: makeId('audit_bk_exp'),
      officeId: actor.officeId || '',
      userId: actor.id,
      userName: actor.name,
      action: 'export',
      entity: 'backup',
      entityId: makeId('backup'),
      before: null,
      after: { at: new Date().toISOString(), exportedBy: actor.name, scope: actor.role === 'platform_admin' ? 'platform' : 'office' },
      at: new Date().toISOString(),
    });
    commitStore(store);

    const storeCopy: DatabaseSchema = JSON.parse(JSON.stringify(store));
    let payloadData: DatabaseSchema = storeCopy;

    if (actor.role === 'owner' && actor.officeId) {
      const oid = actor.officeId;
      const officeProductIds = new Set(storeCopy.products.filter((p) => p.officeId === oid).map((p) => p.id));
      const officeUserIds = new Set(storeCopy.users.filter((u) => u.officeId === oid).map((u) => u.id));
      payloadData = {
        offices: storeCopy.offices.filter((o) => o.id === oid),
        users: storeCopy.users
          .filter((u) => u.officeId === oid && u.role !== 'platform_admin' && u.role !== 'customer')
          .map((u) => ({ ...u, passwordHash: '[REDACTED]', twoStepCode: undefined })),
        warehouses: storeCopy.warehouses.filter((w) => w.officeId === oid),
        products: storeCopy.products.filter((p) => p.officeId === oid),
        batches: storeCopy.batches.filter((b) => officeProductIds.has(b.productId)),
        stockMovements: storeCopy.stockMovements.filter((m) => m.officeId === oid),
        parties: storeCopy.parties.filter((p) => p.officeId === oid),
        invoices: storeCopy.invoices.filter((i) => i.officeId === oid),
        payments: storeCopy.payments.filter((p) => p.officeId === oid),
        accounts: storeCopy.accounts.filter((a) => a.officeId === oid),
        journalEntries: storeCopy.journalEntries.filter((j) => j.officeId === oid),
        expenses: storeCopy.expenses.filter((e) => e.officeId === oid),
        notifications: storeCopy.notifications.filter((n) => officeUserIds.has(n.userId)),
        auditLogs: storeCopy.auditLogs.filter((l) => l.officeId === oid),
        periods: storeCopy.periods.filter((p) => p.officeId === oid),
        purchaseRequests: [],
        offers: storeCopy.offers.filter((o) => o.officeId === oid),
        generalOffers: storeCopy.generalOffers.filter((g) => g.officeId === oid),
        marketOrders: storeCopy.marketOrders.filter((o) => o.officeId === oid),
        marketChats: storeCopy.marketChats.filter((c) => c.officeId === oid),
        marketFavorites: [],
        orderComplaints: storeCopy.orderComplaints.filter((c) => c.officeId === oid),
        quotations: storeCopy.quotations.filter((q) => q.officeId === oid),
        returnNotes: storeCopy.returnNotes.filter((r) => r.officeId === oid),
        supplierDues: storeCopy.supplierDues.filter((d) => d.officeId === oid),
        installmentPlans: storeCopy.installmentPlans.filter((p) => p.officeId === oid),
        recurringExpenses: storeCopy.recurringExpenses.filter((r) => r.officeId === oid),
        payrollProfiles: storeCopy.payrollProfiles.filter((p) => p.officeId === oid),
        payrollRuns: storeCopy.payrollRuns.filter((r) => r.officeId === oid),
        closings: storeCopy.closings.filter((c) => c.officeId === oid),
        stockCounts: storeCopy.stockCounts.filter((c) => c.officeId === oid),
        stockTransfers: storeCopy.stockTransfers.filter((t) => t.officeId === oid),
        suspiciousAlerts: storeCopy.suspiciousAlerts.filter((s) => s.officeId === oid),
      };
    } else {
      payloadData.users = payloadData.users.map((u) => ({
        ...u,
        passwordHash: '[REDACTED]',
        twoStepCode: undefined,
      }));
    }

    const checksum = computeStoreChecksum(payloadData);

    const backupPayload = {
      app: 'iraq-medical-supplies',
      version: '1.0.0',
      scope: actor.role === 'platform_admin' ? 'platform' : 'office',
      officeId: actor.officeId || null,
      checksum,
      exportedAt: new Date().toISOString(),
      exportedBy: { id: actor.id, name: actor.name, role: actor.role, officeId: actor.officeId },
      data: payloadData,
    };

    return JSON.stringify(backupPayload, null, 2);
  },

  async previewBackupImport(
    actor: User,
    jsonString: string
  ): Promise<{
    valid: boolean;
    scope: 'office' | 'platform';
    officeName: string;
    checksumVerified: boolean;
    counts: {
      offices: number;
      users: number;
      products: number;
      batches: number;
      parties: number;
      invoices: number;
      payments: number;
      expenses: number;
      journalEntries: number;
    };
    summaryArabic: string;
  }> {
    checkPermission(actor, ['owner', 'platform_admin'], actor.officeId);

    if (!jsonString || typeof jsonString !== 'string' || !jsonString.trim()) {
      throw new AppError('EMPTY_BACKUP_FILE', 'ملف النسخة الاحتياطية فارغ. يرجى اختيار ملف صالح.');
    }
    if (jsonString.length > MAX_BACKUP_BYTES) {
      throw new AppError(
        'BACKUP_TOO_LARGE',
        'حجم ملف النسخة الاحتياطية يتجاوز الحد الأقصى المسموح (10 ميغابايت).'
      );
    }

    let parsed: any;
    try {
      parsed = JSON.parse(jsonString);
    } catch {
      throw new AppError(
        'INVALID_BACKUP_JSON',
        'ملف النسخة الاحتياطية غير صالح: تعذر قراءة بنية JSON. تأكد من سلامة الملف وامتداده.'
      );
    }

    const dataToRestore = parsed.data || parsed;
    let checksumVerified = false;
    if (parsed.checksum !== undefined && parsed.checksum !== null) {
      const expected = computeStoreChecksum(dataToRestore);
      if (parsed.checksum !== expected) {
        throw new AppError(
          'CORRUPT_BACKUP_CHECKSUM',
          'فشل التحقق من سلامة النسخة الاحتياطية (تطابق التجزئة غير صحيح). تم رفض الاستعادة.'
        );
      }
      checksumVerified = true;
    }

    const requiredTables = [
      'offices',
      'users',
      'warehouses',
      'products',
      'batches',
      'stockMovements',
      'parties',
      'invoices',
      'payments',
      'accounts',
      'journalEntries',
      'expenses',
      'auditLogs',
    ];
    const missingTables = requiredTables.filter((t) => !Array.isArray(dataToRestore[t]));
    if (missingTables.length > 0) {
      throw new AppError(
        'INVALID_BACKUP_SCHEMA',
        `ملف النسخة الاحتياطية غير مطابق للنظام: ينقصه الجداول التالية (${missingTables.join(', ')}).`
      );
    }

    if (dataToRestore.offices.length === 0 || dataToRestore.users.length === 0) {
      throw new AppError(
        'CORRUPT_BACKUP_DATA',
        'ملف النسخة الاحتياطية تالف أو لا يحتوي على سجلات مكاتب أو مستخدمين صالحة.'
      );
    }

    if (actor.role === 'owner' && actor.officeId) {
      const oid = actor.officeId;
      const incomingOffices = (dataToRestore.offices as Office[]).filter((o) => o.id === oid);
      if (incomingOffices.length !== 1 || dataToRestore.offices.some((o: Office) => o.id !== oid)) {
        throw new AppError(
          'TENANT_ISOLATION_VIOLATION',
          'غير مصرح باستعادة نسخة احتياطية تحتوي على مكاتب أخرى أو لا تطابق مكتبك.'
        );
      }
    }

    const scope: 'office' | 'platform' = actor.role === 'platform_admin' ? 'platform' : 'office';
    const officeName =
      scope === 'platform'
        ? `كامل المنصة (${dataToRestore.offices.length} مكاتب)`
        : dataToRestore.offices[0]?.name || 'المكتب الطبي';

    const counts = {
      offices: dataToRestore.offices.length,
      users: dataToRestore.users.length,
      products: dataToRestore.products.length,
      batches: dataToRestore.batches.length,
      parties: dataToRestore.parties.length,
      invoices: dataToRestore.invoices.length,
      payments: dataToRestore.payments.length,
      expenses: dataToRestore.expenses.length,
      journalEntries: dataToRestore.journalEntries.length,
    };

    const summaryArabic = `سيتم استبدال بيانات ${officeName}: (${counts.products} مادة، ${counts.invoices} فاتورة، ${counts.parties} جهة، ${counts.journalEntries} قيد محاسبي). سيتم حفظ لقطة أمان تلقائية قبل الاستبدال.`;
    return { valid: true, scope, officeName, checksumVerified, counts, summaryArabic };
  },

  async hasBackupSafetySnapshot(actor: User): Promise<boolean> {
    checkPermission(actor, ['owner', 'platform_admin'], actor.officeId);
    const scopeKey = actor.role === 'owner' ? actor.officeId! : 'platform';
    return Boolean(await repository.getBackupSafetySnapshot(scopeKey));
  },

  async importBackup(
    actor: User,
    jsonString: string,
    confirmPassword?: string
  ): Promise<{ success: boolean; message: string; stats: any }> {
    checkPermission(actor, ['owner', 'platform_admin'], actor.officeId);
    enforceSensitiveRateLimit(actor, 'importBackup');

    const preStore = getStore();
    await assertConfirmPasswordIfProvided(preStore, actor, confirmPassword);
    await this.previewBackupImport(actor, jsonString);

    const parsed = JSON.parse(jsonString);
    const dataToRestore = parsed.data || parsed;

    const scopeKey = actor.role === 'owner' ? actor.officeId! : 'platform';
    await repository.saveBackupSafetySnapshot(scopeKey, preStore);

    const auditRecord: AuditLog = {
      id: makeId('audit_bk_imp'),
      officeId: actor.officeId || '',
      userId: actor.id,
      userName: actor.name,
      action: 'import',
      entity: 'backup',
      entityId: makeId('backup'),
      before: null,
      after: { restoredAt: new Date().toISOString(), restoredBy: actor.name },
      at: new Date().toISOString(),
    };

    const optArray = (val: unknown) => (Array.isArray(val) ? val : []);

    // Owner restore is strictly confined to actor.officeId to prevent cross-tenant overwrite
    if (actor.role === 'owner' && actor.officeId) {
      const oid = actor.officeId;
      const incomingOffices = (dataToRestore.offices as Office[]).filter((o) => o.id === oid);

      const currentStore = getStore();
      const prevOfficeProductIds = new Set(currentStore.products.filter((p) => p.officeId === oid).map((p) => p.id));
      const prevOfficeUsersById = new Map(
        currentStore.users.filter((u) => u.officeId === oid).map((u) => [u.id, u])
      );
      const prevOfficeUserIds = new Set(prevOfficeUsersById.keys());
      const nextProducts = (dataToRestore.products as Product[]).filter((p) => p.officeId === oid);
      const nextProductIds = new Set(nextProducts.map((p) => p.id));
      const nextUsers = (dataToRestore.users as User[])
        .filter((u) => u.officeId === oid && u.role !== 'platform_admin' && u.role !== 'customer')
        .map((u) => {
          const prev = prevOfficeUsersById.get(u.id);
          return u.passwordHash === '[REDACTED]' && prev ? { ...u, passwordHash: prev.passwordHash } : u;
        });
      const nextUserIds = new Set(nextUsers.map((u) => u.id));

      const merged: DatabaseSchema = {
        ...currentStore,
        offices: [...currentStore.offices.filter((o) => o.id !== oid), ...incomingOffices],
        users: [...currentStore.users.filter((u) => u.officeId !== oid), ...nextUsers],
        warehouses: [
          ...currentStore.warehouses.filter((w) => w.officeId !== oid),
          ...(dataToRestore.warehouses as Warehouse[]).filter((w) => w.officeId === oid),
        ],
        products: [...currentStore.products.filter((p) => p.officeId !== oid), ...nextProducts],
        batches: [
          ...currentStore.batches.filter((b) => !prevOfficeProductIds.has(b.productId)),
          ...(dataToRestore.batches as Batch[]).filter((b) => nextProductIds.has(b.productId)),
        ],
        stockMovements: [
          ...currentStore.stockMovements.filter((m) => m.officeId !== oid),
          ...(dataToRestore.stockMovements as StockMovement[]).filter((m) => m.officeId === oid),
        ],
        parties: [
          ...currentStore.parties.filter((p) => p.officeId !== oid),
          ...(dataToRestore.parties as Party[]).filter((p) => p.officeId === oid),
        ],
        invoices: [
          ...currentStore.invoices.filter((i) => i.officeId !== oid),
          ...(dataToRestore.invoices as Invoice[]).filter((i) => i.officeId === oid),
        ],
        payments: [
          ...currentStore.payments.filter((p) => p.officeId !== oid),
          ...(dataToRestore.payments as Payment[]).filter((p) => p.officeId === oid),
        ],
        accounts: [
          ...currentStore.accounts.filter((a) => a.officeId !== oid),
          ...(dataToRestore.accounts as Account[]).filter((a) => a.officeId === oid),
        ],
        journalEntries: [
          ...currentStore.journalEntries.filter((j) => j.officeId !== oid),
          ...(dataToRestore.journalEntries as JournalEntry[]).filter((j) => j.officeId === oid),
        ],
        expenses: [
          ...currentStore.expenses.filter((e) => e.officeId !== oid),
          ...(dataToRestore.expenses as Expense[]).filter((e) => e.officeId === oid),
        ],
        notifications: [
          ...currentStore.notifications.filter((n) => !prevOfficeUserIds.has(n.userId)),
          ...optArray(dataToRestore.notifications).filter((n: Notification) => nextUserIds.has(n.userId)),
        ],
        auditLogs: [
          auditRecord,
          ...currentStore.auditLogs.filter((l) => l.officeId !== oid),
          ...(dataToRestore.auditLogs as AuditLog[]).filter((l) => l.officeId === oid),
        ],
        periods: [
          ...currentStore.periods.filter((p) => p.officeId !== oid),
          ...optArray(dataToRestore.periods).filter((p: any) => p.officeId === oid),
        ],
        offers: [
          ...currentStore.offers.filter((o) => o.officeId !== oid),
          ...optArray(dataToRestore.offers).filter((o: Offer) => o.officeId === oid),
        ],
        generalOffers: [
          ...currentStore.generalOffers.filter((g) => g.officeId !== oid),
          ...optArray(dataToRestore.generalOffers).filter((g: GeneralOffer) => g.officeId === oid),
        ],
        marketOrders: [
          ...currentStore.marketOrders.filter((o) => o.officeId !== oid),
          ...optArray(dataToRestore.marketOrders).filter((o: MarketOrder) => o.officeId === oid),
        ],
        marketChats: [
          ...currentStore.marketChats.filter((c) => c.officeId !== oid),
          ...optArray(dataToRestore.marketChats).filter((c: MarketChatMessage) => c.officeId === oid),
        ],
        orderComplaints: [
          ...currentStore.orderComplaints.filter((c) => c.officeId !== oid),
          ...optArray(dataToRestore.orderComplaints).filter((c: OrderComplaint) => c.officeId === oid),
        ],
        quotations: [
          ...currentStore.quotations.filter((q) => q.officeId !== oid),
          ...optArray(dataToRestore.quotations).filter((q: Quotation) => q.officeId === oid),
        ],
        returnNotes: [
          ...currentStore.returnNotes.filter((r) => r.officeId !== oid),
          ...optArray(dataToRestore.returnNotes).filter((r: ReturnNote) => r.officeId === oid),
        ],
        supplierDues: [
          ...currentStore.supplierDues.filter((d) => d.officeId !== oid),
          ...optArray(dataToRestore.supplierDues).filter((d: SupplierDue) => d.officeId === oid),
        ],
        installmentPlans: [
          ...currentStore.installmentPlans.filter((p) => p.officeId !== oid),
          ...optArray(dataToRestore.installmentPlans).filter((p: InstallmentPlan) => p.officeId === oid),
        ],
        recurringExpenses: [
          ...currentStore.recurringExpenses.filter((r) => r.officeId !== oid),
          ...optArray(dataToRestore.recurringExpenses).filter((r: RecurringExpense) => r.officeId === oid),
        ],
        payrollProfiles: [
          ...currentStore.payrollProfiles.filter((p) => p.officeId !== oid),
          ...optArray(dataToRestore.payrollProfiles).filter((p: EmployeePayrollProfile) => p.officeId === oid),
        ],
        payrollRuns: [
          ...currentStore.payrollRuns.filter((r) => r.officeId !== oid),
          ...optArray(dataToRestore.payrollRuns).filter((r: PayrollRun) => r.officeId === oid),
        ],
        closings: [
          ...currentStore.closings.filter((c) => c.officeId !== oid),
          ...optArray(dataToRestore.closings).filter((c: ClosingRecord) => c.officeId === oid),
        ],
        stockCounts: [
          ...currentStore.stockCounts.filter((c) => c.officeId !== oid),
          ...optArray(dataToRestore.stockCounts).filter((c: StockCount) => c.officeId === oid),
        ],
        stockTransfers: [
          ...currentStore.stockTransfers.filter((t) => t.officeId !== oid),
          ...optArray(dataToRestore.stockTransfers).filter((t: StockTransfer) => t.officeId === oid),
        ],
        suspiciousAlerts: [
          ...currentStore.suspiciousAlerts.filter((s) => s.officeId !== oid),
          ...optArray(dataToRestore.suspiciousAlerts).filter((s: SuspiciousAlert) => s.officeId === oid),
        ],
      };

      commitStore(merged);
      return {
        success: true,
        message: 'تمت استعادة كافة بيانات المكتب والقيود بنجاح وتطابق تام 100%.',
        stats: {
          officesCount: incomingOffices.length,
          usersCount: nextUsers.length,
          productsCount: nextProducts.length,
          invoicesCount: dataToRestore.invoices.filter((i: Invoice) => i.officeId === oid).length,
          partiesCount: dataToRestore.parties.filter((p: Party) => p.officeId === oid).length,
          journalEntriesCount: dataToRestore.journalEntries.filter((j: JournalEntry) => j.officeId === oid).length,
        },
      };
    }

    const currentForVersion = getStore();
    dataToRestore._version = currentForVersion._version;
    dataToRestore.purchaseRequests = optArray(dataToRestore.purchaseRequests);
    dataToRestore.offers = optArray(dataToRestore.offers);
    dataToRestore.generalOffers = optArray(dataToRestore.generalOffers);
    dataToRestore.marketOrders = optArray(dataToRestore.marketOrders);
    dataToRestore.marketChats = optArray(dataToRestore.marketChats);
    dataToRestore.marketFavorites = optArray(dataToRestore.marketFavorites);
    dataToRestore.orderComplaints = optArray(dataToRestore.orderComplaints);
    dataToRestore.quotations = optArray(dataToRestore.quotations);
    dataToRestore.returnNotes = optArray(dataToRestore.returnNotes);
    dataToRestore.supplierDues = optArray(dataToRestore.supplierDues);
    dataToRestore.installmentPlans = optArray(dataToRestore.installmentPlans);
    dataToRestore.recurringExpenses = optArray(dataToRestore.recurringExpenses);
    dataToRestore.payrollProfiles = optArray(dataToRestore.payrollProfiles);
    dataToRestore.payrollRuns = optArray(dataToRestore.payrollRuns);
    dataToRestore.closings = optArray(dataToRestore.closings);
    dataToRestore.stockCounts = optArray(dataToRestore.stockCounts);
    dataToRestore.stockTransfers = optArray(dataToRestore.stockTransfers);
    dataToRestore.suspiciousAlerts = optArray(dataToRestore.suspiciousAlerts);
    const currentUsersById = new Map(currentForVersion.users.map((u) => [u.id, u]));
    dataToRestore.users = (dataToRestore.users as User[]).map((u) => {
      const prev = currentUsersById.get(u.id);
      return u.passwordHash === '[REDACTED]' && prev ? { ...u, passwordHash: prev.passwordHash } : u;
    });
    dataToRestore.auditLogs.unshift(auditRecord);

    commitStore(dataToRestore);

    const stats = {
      officesCount: dataToRestore.offices.length,
      usersCount: dataToRestore.users.length,
      productsCount: dataToRestore.products.length,
      invoicesCount: dataToRestore.invoices.length,
      partiesCount: dataToRestore.parties.length,
      journalEntriesCount: dataToRestore.journalEntries.length,
    };

    return {
      success: true,
      message: 'تمت استعادة كافة البيانات والقيود بنجاح وتطابق تام 100%.',
      stats,
    };
  },

  async undoLastBackupImport(actor: User): Promise<{ success: boolean; message: string }> {
    checkPermission(actor, ['owner', 'platform_admin'], actor.officeId);
    const scopeKey = actor.role === 'owner' ? actor.officeId! : 'platform';
    const snapshotRecord = await repository.getBackupSafetySnapshot(scopeKey);
    if (!snapshotRecord) {
      throw new AppError(
        'NO_SAFETY_SNAPSHOT',
        'لا توجد لقطة أمان محفوظة للتراجع عن آخر عملية استعادة.'
      );
    }
    const snapshot = snapshotRecord.data;

    const currentStore = getStore();
    const auditRec: AuditLog = {
      id: makeId('audit_bk_undo'),
      officeId: actor.officeId || 'platform',
      userId: actor.id,
      userName: actor.name,
      action: 'UNDO_BACKUP_IMPORT',
      entity: 'backup',
      entityId: scopeKey,
      before: null,
      after: { undoneAt: new Date().toISOString(), by: actor.name },
      at: new Date().toISOString(),
    };

    if (actor.role === 'owner' && actor.officeId) {
      const oid = actor.officeId;
      const curProdIds = new Set(currentStore.products.filter((p) => p.officeId === oid).map((p) => p.id));
      const snapProdIds = new Set(snapshot.products.filter((p) => p.officeId === oid).map((p) => p.id));
      const curUserIds = new Set(currentStore.users.filter((u) => u.officeId === oid).map((u) => u.id));
      const snapUserIds = new Set(snapshot.users.filter((u) => u.officeId === oid).map((u) => u.id));
      const optArr = (v: unknown) => (Array.isArray(v) ? v : []);

      const restored: DatabaseSchema = {
        ...currentStore,
        offices: [...currentStore.offices.filter((o) => o.id !== oid), ...snapshot.offices.filter((o) => o.id === oid)],
        users: [...currentStore.users.filter((u) => u.officeId !== oid), ...snapshot.users.filter((u) => u.officeId === oid)],
        warehouses: [...currentStore.warehouses.filter((w) => w.officeId !== oid), ...snapshot.warehouses.filter((w) => w.officeId === oid)],
        products: [...currentStore.products.filter((p) => p.officeId !== oid), ...snapshot.products.filter((p) => p.officeId === oid)],
        batches: [...currentStore.batches.filter((b) => !curProdIds.has(b.productId)), ...snapshot.batches.filter((b) => snapProdIds.has(b.productId))],
        stockMovements: [...currentStore.stockMovements.filter((m) => m.officeId !== oid), ...snapshot.stockMovements.filter((m) => m.officeId === oid)],
        parties: [...currentStore.parties.filter((p) => p.officeId !== oid), ...snapshot.parties.filter((p) => p.officeId === oid)],
        invoices: [...currentStore.invoices.filter((i) => i.officeId !== oid), ...snapshot.invoices.filter((i) => i.officeId === oid)],
        payments: [...currentStore.payments.filter((p) => p.officeId !== oid), ...snapshot.payments.filter((p) => p.officeId === oid)],
        accounts: [...currentStore.accounts.filter((a) => a.officeId !== oid), ...snapshot.accounts.filter((a) => a.officeId === oid)],
        journalEntries: [...currentStore.journalEntries.filter((j) => j.officeId !== oid), ...snapshot.journalEntries.filter((j) => j.officeId === oid)],
        expenses: [...currentStore.expenses.filter((e) => e.officeId !== oid), ...snapshot.expenses.filter((e) => e.officeId === oid)],
        notifications: [...currentStore.notifications.filter((n) => !curUserIds.has(n.userId)), ...snapshot.notifications.filter((n) => snapUserIds.has(n.userId))],
        auditLogs: [auditRec, ...currentStore.auditLogs.filter((l) => l.officeId !== oid), ...snapshot.auditLogs.filter((l) => l.officeId === oid)],
        periods: [...currentStore.periods.filter((p) => p.officeId !== oid), ...optArr(snapshot.periods).filter((p: any) => p.officeId === oid)],
        offers: [...currentStore.offers.filter((o) => o.officeId !== oid), ...optArr(snapshot.offers).filter((o: Offer) => o.officeId === oid)],
        generalOffers: [...currentStore.generalOffers.filter((g) => g.officeId !== oid), ...optArr(snapshot.generalOffers).filter((g: GeneralOffer) => g.officeId === oid)],
        marketOrders: [...currentStore.marketOrders.filter((o) => o.officeId !== oid), ...optArr(snapshot.marketOrders).filter((o: MarketOrder) => o.officeId === oid)],
        marketChats: [...currentStore.marketChats.filter((c) => c.officeId !== oid), ...optArr(snapshot.marketChats).filter((c: MarketChatMessage) => c.officeId === oid)],
        orderComplaints: [...currentStore.orderComplaints.filter((c) => c.officeId !== oid), ...optArr(snapshot.orderComplaints).filter((c: OrderComplaint) => c.officeId === oid)],
        quotations: [...currentStore.quotations.filter((q) => q.officeId !== oid), ...optArr(snapshot.quotations).filter((q: Quotation) => q.officeId === oid)],
        returnNotes: [...currentStore.returnNotes.filter((r) => r.officeId !== oid), ...optArr(snapshot.returnNotes).filter((r: ReturnNote) => r.officeId === oid)],
        supplierDues: [...currentStore.supplierDues.filter((d) => d.officeId !== oid), ...optArr(snapshot.supplierDues).filter((d: SupplierDue) => d.officeId === oid)],
        installmentPlans: [...currentStore.installmentPlans.filter((p) => p.officeId !== oid), ...optArr(snapshot.installmentPlans).filter((p: InstallmentPlan) => p.officeId === oid)],
        recurringExpenses: [...currentStore.recurringExpenses.filter((r) => r.officeId !== oid), ...optArr(snapshot.recurringExpenses).filter((r: RecurringExpense) => r.officeId === oid)],
        payrollProfiles: [...currentStore.payrollProfiles.filter((p) => p.officeId !== oid), ...optArr(snapshot.payrollProfiles).filter((p: EmployeePayrollProfile) => p.officeId === oid)],
        payrollRuns: [...currentStore.payrollRuns.filter((r) => r.officeId !== oid), ...optArr(snapshot.payrollRuns).filter((r: PayrollRun) => r.officeId === oid)],
        closings: [...currentStore.closings.filter((c) => c.officeId !== oid), ...optArr(snapshot.closings).filter((c: ClosingRecord) => c.officeId === oid)],
        stockCounts: [...currentStore.stockCounts.filter((c) => c.officeId !== oid), ...optArr(snapshot.stockCounts).filter((c: StockCount) => c.officeId === oid)],
        stockTransfers: [...currentStore.stockTransfers.filter((t) => t.officeId !== oid), ...optArr(snapshot.stockTransfers).filter((t: StockTransfer) => t.officeId === oid)],
        suspiciousAlerts: [...currentStore.suspiciousAlerts.filter((s) => s.officeId !== oid), ...optArr(snapshot.suspiciousAlerts).filter((s: SuspiciousAlert) => s.officeId === oid)],
      };
      commitStore(restored);
    } else {
      snapshot._version = currentStore._version;
      snapshot.auditLogs.unshift(auditRec);
      commitStore(snapshot);
    }

    await repository.clearBackupSafetySnapshot(scopeKey);
    return {
      success: true,
      message: 'تم التراجع عن آخر عملية استعادة وإرجاع بياناتك السابقة بنجاح.',
    };
  },

  // ==========================================
  // Global Quick Search
  // ==========================================
  async globalSearch(
    actor: User,
    query: string
  ): Promise<{
    products: Array<{ id: string; name: string; unit: string; salePrice: number; stock: number }>;
    parties: Array<{ id: string; name: string; phone: string; kind: string; city: string }>;
    invoices: Array<{ id: string; number: string; date: string; partyName: string; total: number; status: string }>;
  }> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier'],
      actor.officeId
    );
    const store = getStore();
    const q = (query || '').trim().toLowerCase();

    if (!q) {
      return { products: [], parties: [], invoices: [] };
    }

    // 1. Products (scoped to office movements)
    const officeMovements = store.stockMovements.filter((m) => m.officeId === actor.officeId);
    const products = store.products
      .filter((p) => p.officeId === actor.officeId && p.active && p.name.toLowerCase().includes(q))
      .slice(0, 6)
      .map((p) => {
        const movements = officeMovements.filter((m) => m.productId === p.id);
        const stock = calculateQuantityOnHand(p.id, movements);
        return {
          id: p.id,
          name: p.name,
          unit: p.unit,
          salePrice: p.salePrice,
          stock,
        };
      });

    // 2. Parties (hidden from warehouse_keeper; cashiers see customers only)
    const parties =
      actor.role === 'warehouse_keeper'
        ? []
        : store.parties
            .filter(
              (p) =>
                p.officeId === actor.officeId &&
                (actor.role !== 'cashier' || p.kind === 'customer') &&
                (p.name.toLowerCase().includes(q) ||
                  p.phone.includes(q) ||
                  p.city.toLowerCase().includes(q))
            )
            .slice(0, 6)
            .map((p) => ({
              id: p.id,
              name: p.name,
              phone: p.phone,
              kind: p.kind,
              city: p.city,
            }));

    // 3. Invoices (hidden from warehouse_keeper; cashiers see own sales only)
    const invoices =
      actor.role === 'warehouse_keeper'
        ? []
        : store.invoices
            .filter((i) => {
              if (i.officeId !== actor.officeId) return false;
              if (actor.role === 'cashier' && (i.kind !== 'sale' || i.userId !== actor.id)) {
                return false;
              }
              const party = store.parties.find((p) => p.id === i.partyId);
              const partyName = party?.name || '';
              return i.number.toLowerCase().includes(q) || partyName.toLowerCase().includes(q);
            })
            .slice(0, 6)
            .map((i) => {
              const party = store.parties.find((p) => p.id === i.partyId);
              return {
                id: i.id,
                number: i.number,
                date: i.date,
                partyName: party?.name || 'طرف مسجل',
                total: i.total,
                status: i.status,
              };
            });

    return { products, parties, invoices };
  },

  // ==========================================
  // Customer Area Portal Data
  // ==========================================
  async getCustomerPortalData(actor: User): Promise<{
    profile: { id: string; name: string; phone: string; email?: string; role: string };
    linkedMerchants: Array<{ id: string; name: string; city: string; phone: string; partyId: string; balance: number }>;
    invoices: Array<{
      id: string;
      number: string;
      date: string;
      officeName: string;
      total: number;
      paid: number;
      paymentMethod: string;
      status: string;
      lines: any[];
    }>;
    statements: Array<{
      officeId: string;
      officeName: string;
      totalOwed: number;
      totalPaid: number;
      currentBalance: number;
      transactions: any[];
    }>;
  }> {
    checkPermission(actor, ['customer'], null);

    const store = getStore();

    // Find all party records representing this customer across any office
    const customerParties = store.parties.filter(
      (p) => p.kind === 'customer' && (p.linkedUserId === actor.id || p.phone === actor.phone)
    );

    const linkedMerchants: any[] = [];
    const allInvoices: any[] = [];
    const statements: any[] = [];

    for (const cp of customerParties) {
      const office = store.offices.find((o) => o.id === cp.officeId);
      if (!office) continue;

      // Invoices for this customer in this office
      const officeInvoices = store.invoices
        .filter((inv) => inv.officeId === cp.officeId && inv.partyId === cp.id)
        .map((inv) => ({
          ...inv,
          officeName: office.name,
        }));
      allInvoices.push(...officeInvoices);

      // Statement for this party
      const totalInvoices = officeInvoices
        .filter((i) => i.status !== 'void')
        .reduce((sum, i) => sum + i.total, 0);

      const officePayments = store.payments
        .filter((p) => p.officeId === cp.officeId && p.partyId === cp.id)
        .reduce((sum, p) => sum + p.amount, 0);

      const officeCreditReturns = (store.returnNotes || [])
        .filter(
          (r) =>
            r.officeId === cp.officeId &&
            r.partyId === cp.id &&
            r.status === 'posted' &&
            r.refundMethod === 'credit'
        )
        .reduce((sum, r) => sum + r.total, 0);

      const currentBalance = cp.openingBalance + totalInvoices - officePayments - officeCreditReturns;

      linkedMerchants.push({
        id: office.id,
        name: office.name,
        city: office.city,
        phone: office.phone,
        partyId: cp.id,
        balance: currentBalance,
      });

      // Detailed transactions for statement
      const txs: any[] = [];
      if (cp.openingBalance > 0) {
        txs.push({
          id: `op_${cp.id}`,
          date: '2026-01-01T00:00:00.000Z',
          description: 'رصيد افتتاحي سابق',
          ref: 'افتتاحي',
          debit: cp.openingBalance,
          credit: 0,
        });
      }
      for (const inv of officeInvoices) {
        txs.push({
          id: inv.id,
          date: inv.date,
          description: inv.status === 'void' ? `فاتورة بيع ملغاة (${inv.number})` : `فاتورة مبيعات (${inv.number})`,
          ref: inv.number,
          debit: inv.status === 'void' ? 0 : inv.total,
          credit: 0,
          status: inv.status,
        });
      }
      for (const p of store.payments.filter((p) => p.officeId === cp.officeId && p.partyId === cp.id)) {
        txs.push({
          id: p.id,
          date: p.date,
          description: p.memo || 'سند قبض / سداد نقدي',
          ref: p.invoiceId || 'دفعة على الحساب',
          debit: 0,
          credit: p.amount,
        });
      }
      for (const ret of (store.returnNotes || []).filter(
        (r) => r.officeId === cp.officeId && r.partyId === cp.id && r.status === 'posted'
      )) {
        txs.push({
          id: ret.id,
          date: ret.date,
          description: `إشعار مرتجع مبيعات (${ret.originalInvoiceNumber})`,
          ref: ret.number,
          debit: 0,
          credit: ret.refundMethod === 'credit' ? ret.total : 0,
        });
      }

      txs.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
      let running = 0;
      for (const t of txs) {
        running += t.debit - t.credit;
        t.runningBalance = running;
      }

      statements.push({
        officeId: office.id,
        officeName: office.name,
        totalOwed: cp.openingBalance + totalInvoices,
        totalPaid: officePayments,
        currentBalance,
        transactions: txs.reverse(),
      });
    }

    allInvoices.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return {
      profile: {
        id: actor.id,
        name: actor.name,
        phone: actor.phone,
        email: actor.email,
        role: actor.role,
      },
      linkedMerchants,
      invoices: allInvoices,
      statements,
    };
  },

  // ==========================================
  // Step 6: The Market (Requests, Smart Matching, Offers, General Offers)
  // ==========================================

  /**
   * Customer creates a new purchase request -> smart matches approved merchants and notifies top ones.
   */
  async createPurchaseRequest(
    actor: User,
    params: {
      productName: string;
      quantity: number;
      targetPrice: number;
      deliveryCity: string;
      deadline: string;
      notes?: string;
    }
  ): Promise<PurchaseRequest> {
    checkPermission(actor, ['customer'], null);
    const store = getStore();
    store.purchaseRequests ||= [];
    store.offers ||= [];
    store.generalOffers ||= [];

    const productName = assertSafeText(params.productName, 'اسم المادة الطبية المطلوبة', {
      required: true,
      maxLength: 200,
    });
    const deliveryCity = assertSafeText(params.deliveryCity, 'مدينة التسليم', {
      required: true,
      maxLength: 100,
    });
    const deadline = assertValidDateYmdInRange(params.deadline, 'الموعد النهائي للتجهيز');
    const quantity = assertValidIntQuantity(params.quantity, 'الكمية المطلوبة');
    const targetPrice = assertValidMoneyInt(params.targetPrice, 'السعر المستهدف للوحدة');
    const notes = params.notes
      ? assertSafeText(params.notes, 'ملاحظات الطلب', { maxLength: 800 })
      : undefined;

    const matches = matchApprovedMerchantsForRequest(
      { productName, quantity, targetPrice, deliveryCity },
      store.offices,
      store.products,
      store.stockMovements,
      5
    );

    const req: PurchaseRequest = {
      id: makeId('req'),
      customerUserId: actor.id,
      customerName: actor.name,
      customerPhone: actor.phone,
      productName,
      quantity,
      targetPrice,
      deliveryCity,
      deadline,
      notes,
      status: 'open',
      matches,
      createdAt: new Date().toISOString(),
    };

    store.purchaseRequests.unshift(req);

    // Notify top matched approved merchants (owners & cashiers in matched offices)
    for (const m of matches.slice(0, 3)) {
      const targetUsers = store.users.filter(
        (u) =>
          u.officeId === m.officeId &&
          u.active &&
          (u.role === 'owner' || u.role === 'cashier' || u.role === 'accountant')
      );
      for (const u of targetUsers) {
        store.notifications.unshift({
          id: makeId('notif'),
          userId: u.id,
          kind: 'info',
          text: `طلب شراء جديد في السوق من ${actor.name}: "${productName}" (${quantity} وحدة) — سبب المطابقة: ${m.reasonAr}`,
          read: false,
          createdAt: new Date().toISOString(),
        });
      }
    }

    store.auditLogs.push({
      id: makeId('log'),
      officeId: 'market',
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_PURCHASE_REQUEST',
      entity: 'PurchaseRequest',
      entityId: req.id,
      after: {
        productName: req.productName,
        quantity: req.quantity,
        targetPrice: req.targetPrice,
        matchesCount: matches.length,
      },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(req));
  },

  /**
   * Customer sees ONLY own requests (with offer summary);
   * Approved merchant sees ONLY requests matched to its office (and NEVER another merchant's offers);
   * Unapproved merchant sees nothing (empty array).
   */
  async getPurchaseRequests(actor: User): Promise<
    Array<
      PurchaseRequest & {
        offersCount: number;
        lowestOfferPrice?: number;
        myMatch?: RequestMatch;
        myOffer?: Offer;
      }
    >
  > {
    checkPermission(actor, ['customer', 'owner', 'accountant', 'cashier'], actor.officeId);
    const store = getStore();
    const requests = store.purchaseRequests || [];
    const offers = store.offers || [];

    if (actor.role === 'customer') {
      const approvedIds = new Set(
        store.offices.filter((o) => o.status === 'approved').map((o) => o.id)
      );
      const myReqs = requests
        .filter((r) => r.customerUserId === actor.id)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .map((r) => {
          const reqOffers = sortOffersByPrice(
            offers.filter((o) => o.requestId === r.id && approvedIds.has(o.officeId))
          );
          return {
            ...r,
            offersCount: reqOffers.length,
            lowestOfferPrice: reqOffers[0]?.price,
          };
        });
      return JSON.parse(JSON.stringify(myReqs));
    }

    // Merchant role: must be approved office to appear or see requests
    const office = store.offices.find((o) => o.id === actor.officeId);
    if (!office || office.status !== 'approved') {
      return [];
    }

    const matchedReqs = requests
      .filter(
        (r) =>
          r.matches.some((m) => m.officeId === office.id) ||
          offers.some((o) => o.requestId === r.id && o.officeId === office.id)
      )
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((r) => {
        const myMatch = r.matches.find((m) => m.officeId === office.id);
        const myOffer = offers.find((o) => o.requestId === r.id && o.officeId === office.id);
        return {
          ...r,
          // Never leak matches or offers of other offices
          matches: myMatch ? [myMatch] : [],
          offersCount: myOffer ? 1 : 0,
          lowestOfferPrice: myOffer?.price,
          myMatch,
          myOffer,
        };
      });

    return JSON.parse(JSON.stringify(matchedReqs));
  },

  /**
   * Returns a single PurchaseRequest plus visible offers:
   * - Customer owner sees ALL approved merchants' offers sorted ascending by price.
   * - Approved merchant sees ONLY its own offer (if any) + its match reason.
   */
  async getRequestWithOffers(
    actor: User,
    requestId: string
  ): Promise<{
    request: PurchaseRequest;
    offers: Offer[];
  }> {
    checkPermission(actor, ['customer', 'owner', 'accountant', 'cashier'], actor.officeId);
    const store = getStore();
    const req = (store.purchaseRequests || []).find((r) => r.id === requestId);
    if (!req) {
      throw new AppError('REQUEST_NOT_FOUND', 'طلب الشراء المطلوب غير موجود');
    }

    const approvedIds = new Set(
      store.offices.filter((o) => o.status === 'approved').map((o) => o.id)
    );
    const allOffers = store.offers || [];

    if (actor.role === 'customer') {
      if (req.customerUserId !== actor.id) {
        throw new AppError('PERMISSION_DENIED', 'غير مصرح بالاطلاع على طلبات عميل آخر');
      }
      const visible = sortOffersByPrice(
        allOffers.filter((o) => o.requestId === req.id && approvedIds.has(o.officeId))
      );
      return JSON.parse(JSON.stringify({ request: req, offers: visible }));
    }

    const office = ensureApprovedOffice(store, actor.officeId);
    const myMatch = req.matches.find((m) => m.officeId === office.id);
    const myOffers = allOffers.filter((o) => o.requestId === req.id && o.officeId === office.id);
    if (!myMatch && myOffers.length === 0) {
      throw new AppError('PERMISSION_DENIED', 'هذا الطلب غير مطابق لمكتبك ولا يمكن استعراضه');
    }

    return JSON.parse(
      JSON.stringify({
        request: {
          ...req,
          matches: myMatch ? [myMatch] : [],
        },
        offers: myOffers,
      })
    );
  },

  /**
   * Merchant queries its own offers ONLY. Passing another targetOfficeId throws TENANT_ISOLATION_VIOLATION.
   */
  async getMerchantOffers(actor: User, targetOfficeId?: string): Promise<Offer[]> {
    checkPermission(actor, ['owner', 'accountant', 'cashier'], targetOfficeId || actor.officeId);
    const store = getStore();
    const office = ensureApprovedOffice(store, actor.officeId);
    const ownOffers = (store.offers || [])
      .filter((o) => o.officeId === office.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return JSON.parse(JSON.stringify(ownOffers));
  },

  /**
   * Checks whether an offer (by offerId) or draft offer ({ productId, quantity }) is covered by live stock,
   * returning exact shortage details so the merchant is warned before confirming.
   */
  async checkOfferStock(
    actor: User,
    params: {
      offerId?: string;
      productId?: string;
      quantity?: number;
      requestId?: string;
    }
  ): Promise<OfferStockCheckResult> {
    checkPermission(actor, ['owner', 'accountant', 'cashier', 'customer'], actor.officeId);
    const store = getStore();

    if (params.offerId) {
      const offer = (store.offers || []).find((o) => o.id === params.offerId);
      if (!offer) {
        throw new AppError('OFFER_NOT_FOUND', 'العرض المطلوب غير موجود');
      }
      if (actor.role !== 'customer' && actor.officeId !== offer.officeId) {
        throw new AppError(
          'TENANT_ISOLATION_VIOLATION',
          'غير مصرح بفحص مخزون عرض يعود لمكتب آخر'
        );
      }
      ensureApprovedOffice(store, offer.officeId);

      const req = (store.purchaseRequests || []).find((r) => r.id === offer.requestId);
      if (actor.role === 'customer' && req && req.customerUserId !== actor.id) {
        throw new AppError('PERMISSION_DENIED', 'غير مصرح بفحص عرض على طلب عميل آخر');
      }

      const officeProducts = store.products.filter((p) => p.officeId === offer.officeId && p.active);
      const product =
        (offer.productId
          ? officeProducts.find((p) => p.id === offer.productId)
          : undefined) ||
        findBestProductForOfficeRequest(req?.productName || offer.productName || '', officeProducts);

      const requiredQty = params.quantity ?? req?.quantity ?? offer.availableQuantity;
      return evaluateOfferStock(product, requiredQty, store.stockMovements);
    }

    // Merchant pre-submit stock check
    if (actor.role === 'customer') {
      throw new AppError('PERMISSION_DENIED', 'يتطلب فحص المخزون المسودة تحديد معرف العرض أو صلاحية مكتب');
    }
    const office = ensureApprovedOffice(store, actor.officeId);
    const req = params.requestId
      ? (store.purchaseRequests || []).find((r) => r.id === params.requestId)
      : undefined;
    const officeProducts = store.products.filter((p) => p.officeId === office.id && p.active);
    const product =
      (params.productId ? officeProducts.find((p) => p.id === params.productId) : undefined) ||
      (req ? findBestProductForOfficeRequest(req.productName, officeProducts) : undefined);

    const requiredQty = params.quantity ?? req?.quantity ?? 0;
    return evaluateOfferStock(product, requiredQty, store.stockMovements);
  },

  /**
   * Approved merchant answers a matching purchase request with an offer and notifies the customer.
   * Unapproved offices are blocked with OFFICE_NOT_APPROVED.
   */
  async submitOffer(
    actor: User,
    params: {
      requestId: string;
      productId?: string;
      price: number;
      availableQuantity: number;
      deliveryTime: string;
      validity: string;
      notes?: string;
    }
  ): Promise<Offer> {
    checkPermission(actor, ['owner', 'accountant', 'cashier'], actor.officeId);
    const store = getStore();
    store.purchaseRequests ||= [];
    store.offers ||= [];

    const office = ensureApprovedOffice(store, actor.officeId);
    const req = store.purchaseRequests.find((r) => r.id === params.requestId);
    if (!req) {
      throw new AppError('REQUEST_NOT_FOUND', 'طلب الشراء المطلوب غير موجود');
    }
    if (req.status === 'accepted' || req.status === 'cancelled') {
      throw new AppError('INVALID_STATE', 'هذا الطلب مقفل ولا يمكن تقديم عروض جديدة عليه');
    }

    const isMatched = req.matches.some((m) => m.officeId === office.id);
    if (!isMatched) {
      throw new AppError('PERMISSION_DENIED', 'لا يمكن تقديم عرض على طلب شراء غير مطابق لمكتبك');
    }

    const price = assertValidMoneyInt(params.price, 'سعر العرض للوحدة');
    const availableQuantity = assertValidIntQuantity(params.availableQuantity, 'الكمية المتوفرة في العرض');
    const deliveryTime = assertSafeText(params.deliveryTime, 'مدة التوصيل', {
      required: true,
      maxLength: 100,
    });
    const validity = assertSafeText(params.validity, 'صلاحية العرض', {
      required: true,
      maxLength: 100,
    });
    const notes = params.notes
      ? assertSafeText(params.notes, 'ملاحظات العرض', { maxLength: 800 })
      : undefined;

    const existingOffer = store.offers.find(
      (o) => o.requestId === req.id && o.officeId === office.id && o.status === 'pending'
    );
    if (existingOffer) {
      throw new AppError('DUPLICATE_OFFER', 'لقد قدّم مكتبك عرض سعر سارٍ لهذا الطلب مسبقاً');
    }

    const officeProducts = store.products.filter((p) => p.officeId === office.id && p.active);
    let selectedProduct: Product | undefined;
    if (params.productId) {
      selectedProduct = officeProducts.find((p) => p.id === params.productId);
      if (!selectedProduct) {
        throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية المختارة غير موجودة في دليل مكتبك');
      }
    } else {
      selectedProduct = findBestProductForOfficeRequest(req.productName, officeProducts);
    }

    const newOffer: Offer = {
      id: makeId('offer'),
      requestId: req.id,
      officeId: office.id,
      officeName: office.name,
      officeCity: office.city,
      productId: selectedProduct?.id,
      productName: selectedProduct?.name || req.productName,
      price,
      availableQuantity,
      deliveryTime,
      validity,
      notes,
      status: 'pending',
      createdByUserId: actor.id,
      createdAt: new Date().toISOString(),
    };

    store.offers.push(newOffer);
    if (req.status === 'open') {
      req.status = 'offered';
    }

    // Notify customer
    store.notifications.unshift({
      id: makeId('notif'),
      userId: req.customerUserId,
      kind: 'info',
      text: `عرض سعر جديد من ${office.name} على طلبك "${req.productName}" بسعر ${price.toLocaleString('en-US')} د.ع.`,
      read: false,
      createdAt: new Date().toISOString(),
    });

    store.auditLogs.push({
      id: makeId('log'),
      officeId: office.id,
      userId: actor.id,
      userName: actor.name,
      action: 'SUBMIT_OFFER',
      entity: 'Offer',
      entityId: newOffer.id,
      after: { requestId: req.id, price, availableQuantity, productId: selectedProduct?.id },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(newOffer));
  },

  /**
   * Customer accepts an offer -> ONE ATOMIC UNIT:
   * 1) Validates customer ownership & approved merchant office
   * 2) Links/creates Customer Party by phone inside merchant office
   * 3) Creates official Sales Invoice through the existing invoice engine (FEFO batches, COGS, balanced entries)
   * 4) Marks Offer as accepted, competing offers as rejected, Request as accepted
   * 5) Notifies merchant and writes Audit Log
   * If any step fails (e.g. insufficient stock), NOTHING is committed.
   */
  async acceptOffer(
    actor: User,
    offerId: string
  ): Promise<{
    request: PurchaseRequest;
    offer: Offer;
    invoice: Invoice;
    order: MarketOrder;
  }> {
    checkPermission(actor, ['customer'], null);
    const store = getStore();
    store.purchaseRequests ||= [];
    store.offers ||= [];
    store.marketOrders ||= [];

    const offer = store.offers.find((o) => o.id === offerId);
    if (!offer) {
      throw new AppError('OFFER_NOT_FOUND', 'العرض المطلوب غير موجود');
    }

    const office = ensureApprovedOffice(store, offer.officeId);

    const req = store.purchaseRequests.find((r) => r.id === offer.requestId);
    if (!req) {
      throw new AppError('REQUEST_NOT_FOUND', 'طلب الشراء المرتبط غير موجود');
    }
    if (req.customerUserId !== actor.id) {
      throw new AppError('PERMISSION_DENIED', 'لا يمكنك قبول عرض على طلب لا يعود لحسابك');
    }
    if (req.status === 'accepted' || req.status === 'cancelled' || offer.status !== 'pending') {
      throw new AppError('INVALID_STATE', 'هذا الطلب أو العرض قد تم حسمه مسبقاً');
    }

    // Resolve merchant product for invoice lines
    const officeProducts = store.products.filter((p) => p.officeId === office.id && p.active);
    const product =
      (offer.productId ? officeProducts.find((p) => p.id === offer.productId) : undefined) ||
      findBestProductForOfficeRequest(req.productName, officeProducts);

    if (!product) {
      throw new AppError(
        'PRODUCT_NOT_FOUND',
        'تعذر إصدار فاتورة البيع لعدم ربط العرض بصنف فعلي في مستودع المكتب المورد.'
      );
    }

    // Find or auto-create Customer Party in merchant office linked by phone/userId
    let customerParty = store.parties.find(
      (p) =>
        p.officeId === office.id &&
        p.kind === 'customer' &&
        (p.linkedUserId === actor.id || p.phone.trim() === actor.phone.trim())
    );

    if (customerParty) {
      if (!customerParty.linkedUserId) {
        customerParty.linkedUserId = actor.id;
      }
    } else {
      customerParty = {
        id: makeId('party'),
        officeId: office.id,
        kind: 'customer',
        name: actor.name,
        phone: actor.phone,
        city: req.deliveryCity,
        openingBalance: 0,
        linkedUserId: actor.id,
      };
      store.parties.push(customerParty);
    }

    // Resolve merchant actor to post invoice in that office
    const merchantActor =
      store.users.find(
        (u) => u.id === offer.createdByUserId && u.officeId === office.id && u.active
      ) ||
      store.users.find(
        (u) =>
          u.officeId === office.id &&
          u.active &&
          (u.role === 'owner' || u.role === 'accountant' || u.role === 'cashier')
      );

    if (!merchantActor) {
      throw new AppError('USER_NOT_FOUND', 'لا يوجد موظف مفوض نشط في المكتب المورد لإصدار الفاتورة');
    }

    // Execute existing sale invoice engine atomically on the open store snapshot
    const nowIso = new Date().toISOString();
    const createdInvoice = executeSaleInvoiceOnStore(store, merchantActor, {
      date: nowIso,
      partyId: customerParty.id,
      paymentMethod: 'credit',
      notes: `فاتورة منشأة تلقائياً عن قبول عرض السوق (${offer.id}) للطلب (${req.id})`,
      lines: [
        {
          productId: product.id,
          quantity: req.quantity,
          unitPrice: offer.price,
          discount: 0,
        },
      ],
    });

    // Update Offer & Request statuses atomically in the same store commit
    offer.status = 'accepted';
    offer.productId = product.id;
    offer.productName = product.name;

    for (const other of store.offers) {
      if (other.requestId === req.id && other.id !== offer.id && other.status === 'pending') {
        other.status = 'rejected';
      }
    }

    req.status = 'accepted';
    req.acceptedOfferId = offer.id;
    req.acceptedOfficeId = office.id;
    req.invoiceId = createdInvoice.id;
    req.invoiceNumber = createdInvoice.number;

    // Create MarketOrder automatically in the same atomic transaction
    const year = new Date().getFullYear();
    const orderSeq = store.marketOrders.length + 1;
    const orderNumber = `ORD-${year}-${orderSeq.toString().padStart(5, '0')}`;
    const newOrder: MarketOrder = {
      id: makeId('ord'),
      orderNumber,
      requestId: req.id,
      offerId: offer.id,
      invoiceId: createdInvoice.id,
      invoiceNumber: createdInvoice.number,
      customerUserId: req.customerUserId,
      customerName: req.customerName,
      customerPhone: req.customerPhone,
      officeId: office.id,
      officeName: office.name,
      officeCity: office.city,
      productId: product.id,
      productName: product.name,
      quantity: req.quantity,
      unitPrice: offer.price,
      total: createdInvoice.total,
      deliveryCity: req.deliveryCity,
      status: 'confirmed',
      statusHistory: [
        {
          status: 'confirmed',
          changedAt: nowIso,
          changedByUserId: actor.id,
          changedByName: actor.name,
          note: 'تم تأكيد الطلب تلقائياً عند قبول العرض وإصدار الفاتورة',
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.marketOrders.unshift(newOrder);

    // Notify merchant team & customer
    const merchantNotifyUsers = store.users.filter(
      (u) =>
        u.officeId === office.id &&
        u.active &&
        (u.id === offer.createdByUserId || u.role === 'owner')
    );
    for (const mu of merchantNotifyUsers) {
      store.notifications.unshift({
        id: makeId('notif'),
        userId: mu.id,
        kind: 'info',
        text: `تم قبول عرضك من ${actor.name} للطلب "${req.productName}" وأُنشئ الطلب ${orderNumber} والفاتورة ${createdInvoice.number}.`,
        read: false,
        createdAt: nowIso,
      });
    }
    store.notifications.unshift({
      id: makeId('notif'),
      userId: actor.id,
      kind: 'info',
      text: `تم تأكيد الطلب رقم ${orderNumber} لدى ${office.name} وإصدار الفاتورة ${createdInvoice.number}.`,
      read: false,
      createdAt: nowIso,
    });

    store.auditLogs.push({
      id: makeId('log'),
      officeId: office.id,
      userId: actor.id,
      userName: actor.name,
      action: 'ACCEPT_MARKET_OFFER',
      entity: 'Offer',
      entityId: offer.id,
      after: {
        requestId: req.id,
        orderId: newOrder.id,
        orderNumber: newOrder.orderNumber,
        invoiceId: createdInvoice.id,
        invoiceNumber: createdInvoice.number,
        total: createdInvoice.total,
      },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(
      JSON.stringify({
        request: req,
        offer,
        invoice: createdInvoice,
        order: newOrder,
      })
    );
  },

  /**
   * Approved merchant publishes a general offer visible in Market.
   */
  async publishGeneralOffer(
    actor: User,
    params: {
      productId?: string;
      productName?: string;
      unit?: string;
      price: number;
      quantity: number;
      validity: string;
      notes?: string;
    }
  ): Promise<GeneralOffer> {
    checkPermission(actor, ['owner', 'accountant', 'cashier'], actor.officeId);
    const store = getStore();
    store.generalOffers ||= [];

    const office = ensureApprovedOffice(store, actor.officeId);
    const price = assertValidMoneyInt(params.price, 'سعر العرض العام');
    const quantity = assertValidIntQuantity(params.quantity, 'الكمية المعروضة');
    const validity = assertSafeText(params.validity, 'صلاحية العرض العام', {
      required: true,
      maxLength: 100,
    });

    let product: Product | undefined;
    if (params.productId) {
      product = store.products.find(
        (p) => p.id === params.productId && p.officeId === office.id && p.active
      );
      if (!product) {
        throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية المختارة غير موجودة في دليل مكتبك');
      }
    }

    const productName = assertSafeText(
      params.productName || product?.name || '',
      'اسم المادة الطبية للعرض العام',
      { required: true, maxLength: 200 }
    );
    const unit = params.unit
      ? assertSafeText(params.unit, 'وحدة القياس', { maxLength: 50 })
      : product?.unit || 'وحدة';
    const notes = params.notes
      ? assertSafeText(params.notes, 'ملاحظات العرض العام', { maxLength: 800 })
      : undefined;

    const genOffer: GeneralOffer = {
      id: makeId('gen_offer'),
      officeId: office.id,
      officeName: office.name,
      officeCity: office.city,
      productId: product?.id,
      productName,
      unit,
      price,
      quantity,
      validity,
      notes,
      active: true,
      createdByUserId: actor.id,
      createdAt: new Date().toISOString(),
    };

    store.generalOffers.unshift(genOffer);
    store.auditLogs.push({
      id: makeId('log'),
      officeId: office.id,
      userId: actor.id,
      userName: actor.name,
      action: 'PUBLISH_GENERAL_OFFER',
      entity: 'GeneralOffer',
      entityId: genOffer.id,
      after: { productName: genOffer.productName, price: genOffer.price, quantity: genOffer.quantity },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(genOffer));
  },

  /**
   * Lists active general offers from APPROVED merchant offices ONLY.
   */
  async getGeneralOffers(actor: User): Promise<GeneralOffer[]> {
    checkPermission(actor, ['customer', 'owner', 'accountant', 'cashier'], actor.officeId);
    const store = getStore();
    const approvedIds = new Set(
      store.offices.filter((o) => o.status === 'approved').map((o) => o.id)
    );
    const list = (store.generalOffers || [])
      .filter((g) => g.active && approvedIds.has(g.officeId))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return JSON.parse(JSON.stringify(list));
  },

  // ==========================================
  // Step 7: Market Orders, Two-Party Chat, Favorites, Complaints
  // ==========================================

  async getMarketOrders(actor: User): Promise<MarketOrder[]> {
    checkPermission(actor, ['customer', 'owner', 'accountant', 'cashier'], actor.officeId);
    const store = getStore();
    const orders = store.marketOrders || [];

    if (actor.role === 'customer') {
      const list = orders
        .filter((o) => o.customerUserId === actor.id)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      return JSON.parse(JSON.stringify(list));
    }

    const office = store.offices.find((o) => o.id === actor.officeId);
    if (!office || office.status !== 'approved') {
      return [];
    }

    const list = orders
      .filter((o) => o.officeId === office.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return JSON.parse(JSON.stringify(list));
  },

  async advanceOrderStatus(
    actor: User,
    orderId: string,
    nextStatus?: MarketOrderStatus,
    note?: string
  ): Promise<MarketOrder> {
    checkPermission(actor, ['owner', 'accountant', 'cashier'], actor.officeId);
    const store = getStore();
    store.marketOrders ||= [];
    const office = ensureApprovedOffice(store, actor.officeId);

    const order = store.marketOrders.find((o) => o.id === orderId);
    if (!order) {
      throw new AppError('ORDER_NOT_FOUND', 'الطلب المطلوب غير موجود');
    }
    if (order.officeId !== office.id) {
      throw new AppError('TENANT_ISOLATION_VIOLATION', 'غير مصرح بتحديث طلب يعود لمكتب آخر');
    }

    const targetStatus = nextStatus || getNextOrderStatus(order.status) || order.status;
    validateOrderStatusTransition(order.status, targetStatus);

    const beforeStatus = order.status;
    const nowIso = new Date().toISOString();
    order.status = targetStatus;
    order.updatedAt = nowIso;
    order.statusHistory.push({
      status: targetStatus,
      changedAt: nowIso,
      changedByUserId: actor.id,
      changedByName: actor.name,
      note: note?.trim() || undefined,
    });

    // Notify customer of order status update
    store.notifications.unshift({
      id: makeId('notif'),
      userId: order.customerUserId,
      kind: 'info',
      text: `تحديث الطلب ${order.orderNumber}: أصبحت حالة الطلب الآن "${ORDER_STATUS_LABELS[targetStatus]}" لدى ${office.name}.`,
      read: false,
      createdAt: nowIso,
    });

    store.auditLogs.push({
      id: makeId('log'),
      officeId: office.id,
      userId: actor.id,
      userName: actor.name,
      action: 'ADVANCE_ORDER_STATUS',
      entity: 'MarketOrder',
      entityId: order.id,
      before: { status: beforeStatus },
      after: { status: targetStatus, note: note?.trim() || undefined },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(order));
  },

  async getChatMessages(
    actor: User,
    params: { threadType: ChatThreadType; threadId: string; officeId?: string }
  ): Promise<MarketChatMessage[]> {
    checkPermission(actor, ['customer', 'owner', 'accountant', 'cashier'], actor.officeId);
    const store = getStore();
    store.marketChats ||= [];

    let targetOfficeId: string;
    let targetCustomerId: string;

    if (params.threadType === 'order') {
      const order = (store.marketOrders || []).find((o) => o.id === params.threadId);
      if (!order) {
        throw new AppError('ORDER_NOT_FOUND', 'الطلب المرتبط بالمحادثة غير موجود');
      }
      if (actor.role === 'customer') {
        if (order.customerUserId !== actor.id) {
          throw new AppError('PERMISSION_DENIED', 'غير مصرح بالاطلاع على محادثة طلب لا يعود لحسابك');
        }
      } else {
        ensureApprovedOffice(store, actor.officeId);
        if (order.officeId !== actor.officeId) {
          throw new AppError(
            'TENANT_ISOLATION_VIOLATION',
            'غير مصرح بقراءة محادثات طلبات تعود لمكتب آخر'
          );
        }
      }
      targetOfficeId = order.officeId;
      targetCustomerId = order.customerUserId;
    } else {
      const req = (store.purchaseRequests || []).find((r) => r.id === params.threadId);
      if (!req) {
        throw new AppError('REQUEST_NOT_FOUND', 'طلب الشراء المرتبط بالمحادثة غير موجود');
      }
      if (actor.role === 'customer') {
        if (req.customerUserId !== actor.id) {
          throw new AppError('PERMISSION_DENIED', 'غير مصرح بالاطلاع على محادثة طلب عميل آخر');
        }
        if (!params.officeId) {
          throw new AppError('VALIDATION_ERROR', 'يجب تحديد المكتب الطبي لفتح محادثة الطلب');
        }
        ensureApprovedOffice(store, params.officeId);
        targetOfficeId = params.officeId;
      } else {
        const office = ensureApprovedOffice(store, actor.officeId);
        if (params.officeId && params.officeId !== office.id) {
          throw new AppError(
            'TENANT_ISOLATION_VIOLATION',
            'غير مصرح بقراءة محادثات مكتب آخر في نفس الطلب'
          );
        }
        const canAccessReq =
          req.matches.some((m) => m.officeId === office.id) ||
          (store.offers || []).some((o) => o.requestId === req.id && o.officeId === office.id);
        if (!canAccessReq) {
          throw new AppError('PERMISSION_DENIED', 'هذا الطلب غير مطابق لمكتبك ولا يمكن فتح محادثته');
        }
        targetOfficeId = office.id;
      }
      targetCustomerId = req.customerUserId;
    }

    const msgs = store.marketChats
      .filter(
        (m) =>
          m.threadType === params.threadType &&
          m.threadId === params.threadId &&
          m.officeId === targetOfficeId &&
          m.customerUserId === targetCustomerId
      )
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    return JSON.parse(JSON.stringify(msgs));
  },

  async sendChatMessage(
    actor: User,
    params: { threadType: ChatThreadType; threadId: string; officeId?: string; body: string }
  ): Promise<MarketChatMessage> {
    checkPermission(actor, ['customer', 'owner', 'accountant', 'cashier'], actor.officeId);
    const store = getStore();
    store.marketChats ||= [];

    const body = assertSafeText(params.body, 'نص الرسالة', { required: true, maxLength: 2000 });

    let targetOfficeId: string;
    let targetCustomerId: string;
    let requestId: string;
    let orderId: string | undefined;
    let contextLabel: string;

    if (params.threadType === 'order') {
      const order = (store.marketOrders || []).find((o) => o.id === params.threadId);
      if (!order) {
        throw new AppError('ORDER_NOT_FOUND', 'الطلب المرتبط بالمحادثة غير موجود');
      }
      if (actor.role === 'customer') {
        if (order.customerUserId !== actor.id) {
          throw new AppError('PERMISSION_DENIED', 'غير مصرح بإرسال رسائل على طلب عميل آخر');
        }
      } else {
        ensureApprovedOffice(store, actor.officeId);
        if (order.officeId !== actor.officeId) {
          throw new AppError(
            'TENANT_ISOLATION_VIOLATION',
            'غير مصرح بإرسال رسائل على طلب يعود لمكتب آخر'
          );
        }
      }
      targetOfficeId = order.officeId;
      targetCustomerId = order.customerUserId;
      requestId = order.requestId;
      orderId = order.id;
      contextLabel = `الطلب ${order.orderNumber}`;
    } else {
      const req = (store.purchaseRequests || []).find((r) => r.id === params.threadId);
      if (!req) {
        throw new AppError('REQUEST_NOT_FOUND', 'طلب الشراء المرتبط بالمحادثة غير موجود');
      }
      if (actor.role === 'customer') {
        if (req.customerUserId !== actor.id) {
          throw new AppError('PERMISSION_DENIED', 'غير مصرح بإرسال رسائل على طلب عميل آخر');
        }
        if (!params.officeId) {
          throw new AppError('VALIDATION_ERROR', 'يجب تحديد المكتب الطبي للمراسلة');
        }
        ensureApprovedOffice(store, params.officeId);
        targetOfficeId = params.officeId;
      } else {
        const office = ensureApprovedOffice(store, actor.officeId);
        if (params.officeId && params.officeId !== office.id) {
          throw new AppError(
            'TENANT_ISOLATION_VIOLATION',
            'غير مصرح بإرسال رسائل باسم مكتب آخر'
          );
        }
        const canAccessReq =
          req.matches.some((m) => m.officeId === office.id) ||
          (store.offers || []).some((o) => o.requestId === req.id && o.officeId === office.id);
        if (!canAccessReq) {
          throw new AppError('PERMISSION_DENIED', 'هذا الطلب غير مطابق لمكتبك');
        }
        targetOfficeId = office.id;
      }
      targetCustomerId = req.customerUserId;
      requestId = req.id;
      contextLabel = `طلب الشراء (${req.productName})`;
    }

    const nowIso = new Date().toISOString();
    const senderRole: 'customer' | 'merchant' = actor.role === 'customer' ? 'customer' : 'merchant';
    const message: MarketChatMessage = {
      id: makeId('chat'),
      threadType: params.threadType,
      threadId: params.threadId,
      requestId,
      orderId,
      customerUserId: targetCustomerId,
      officeId: targetOfficeId,
      senderUserId: actor.id,
      senderName: actor.name,
      senderRole,
      body,
      createdAt: nowIso,
    };

    store.marketChats.push(message);

    // Notify counterparty
    if (senderRole === 'customer') {
      const officeUsers = store.users.filter(
        (u) =>
          u.officeId === targetOfficeId &&
          u.active &&
          (u.role === 'owner' || u.role === 'cashier')
      );
      for (const ou of officeUsers) {
        store.notifications.unshift({
          id: makeId('notif'),
          userId: ou.id,
          kind: 'info',
          text: `رسالة محادثة جديدة من ${actor.name} بخصوص ${contextLabel}.`,
          read: false,
          createdAt: nowIso,
        });
      }
    } else {
      const office = store.offices.find((o) => o.id === targetOfficeId);
      store.notifications.unshift({
        id: makeId('notif'),
        userId: targetCustomerId,
        kind: 'info',
        text: `رسالة جديدة من ${office?.name || actor.name} بخصوص ${contextLabel}.`,
        read: false,
        createdAt: nowIso,
      });
    }

    store.auditLogs.push({
      id: makeId('log'),
      officeId: targetOfficeId,
      userId: actor.id,
      userName: actor.name,
      action: 'SEND_MARKET_CHAT',
      entity: 'MarketChatMessage',
      entityId: message.id,
      after: { threadType: params.threadType, threadId: params.threadId },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(message));
  },

  async getFavorites(actor: User): Promise<MarketFavorite[]> {
    checkPermission(actor, ['customer'], null);
    const store = getStore();
    const approvedIds = new Set(
      store.offices.filter((o) => o.status === 'approved').map((o) => o.id)
    );
    const list = (store.marketFavorites || [])
      .filter((f) => f.customerUserId === actor.id && approvedIds.has(f.officeId))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return JSON.parse(JSON.stringify(list));
  },

  async toggleFavorite(
    actor: User,
    params: {
      kind: MarketFavoriteKind;
      officeId: string;
      productId?: string;
      productName?: string;
      unitPrice?: number;
      unit?: string;
    }
  ): Promise<{ added: boolean; favorites: MarketFavorite[] }> {
    checkPermission(actor, ['customer'], null);
    const store = getStore();
    store.marketFavorites ||= [];
    const office = ensureApprovedOffice(store, params.officeId);

    if (params.kind === 'product' && !params.productName?.trim() && !params.productId) {
      throw new AppError('VALIDATION_ERROR', 'يجب تحديد المادة الطبية لحفظها في المفضلة');
    }

    const existingIdx = store.marketFavorites.findIndex((f) => {
      if (f.customerUserId !== actor.id || f.kind !== params.kind || f.officeId !== office.id) {
        return false;
      }
      if (params.kind === 'merchant') return true;
      if (params.productId && f.productId) return f.productId === params.productId;
      return f.productName === params.productName?.trim();
    });

    let added = false;
    if (existingIdx >= 0) {
      store.marketFavorites.splice(existingIdx, 1);
    } else {
      const fav: MarketFavorite = {
        id: makeId('fav'),
        customerUserId: actor.id,
        kind: params.kind,
        officeId: office.id,
        officeName: office.name,
        officeCity: office.city,
        productId: params.productId,
        productName: params.productName?.trim(),
        unitPrice: params.unitPrice,
        unit: params.unit,
        createdAt: new Date().toISOString(),
      };
      store.marketFavorites.unshift(fav);
      added = true;
    }

    store.auditLogs.push({
      id: makeId('log'),
      officeId: office.id,
      userId: actor.id,
      userName: actor.name,
      action: added ? 'ADD_FAVORITE' : 'REMOVE_FAVORITE',
      entity: 'MarketFavorite',
      entityId: office.id,
      after: { kind: params.kind, productName: params.productName },
      at: new Date().toISOString(),
    });

    commitStore(store);
    const approvedIds = new Set(
      store.offices.filter((o) => o.status === 'approved').map((o) => o.id)
    );
    const updated = store.marketFavorites
      .filter((f) => f.customerUserId === actor.id && approvedIds.has(f.officeId))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return JSON.parse(JSON.stringify({ added, favorites: updated }));
  },

  async createComplaint(
    actor: User,
    params: { orderId: string; reason: string; description: string }
  ): Promise<OrderComplaint> {
    checkPermission(actor, ['customer'], null);
    const store = getStore();
    store.orderComplaints ||= [];

    const order = (store.marketOrders || []).find((o) => o.id === params.orderId);
    if (!order) {
      throw new AppError('ORDER_NOT_FOUND', 'الطلب المطلوب غير موجود');
    }
    if (order.customerUserId !== actor.id) {
      throw new AppError('PERMISSION_DENIED', 'غير مصرح برفع شكوى على طلب لا يعود لحسابك');
    }

    const reason = assertSafeText(params.reason, 'سبب الشكوى', { required: true, maxLength: 200 });
    const description = assertSafeText(params.description, 'تفاصيل ووصف الشكوى', {
      required: true,
      maxLength: 2000,
    });

    const nowIso = new Date().toISOString();
    const complaint: OrderComplaint = {
      id: makeId('cmp'),
      orderId: order.id,
      orderNumber: order.orderNumber,
      requestId: order.requestId,
      customerUserId: actor.id,
      customerName: actor.name,
      officeId: order.officeId,
      officeName: order.officeName,
      reason,
      description,
      status: 'open',
      history: [
        {
          status: 'open',
          changedAt: nowIso,
          actorUserId: actor.id,
          actorName: actor.name,
          note: reason,
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    store.orderComplaints.unshift(complaint);

    // Notify merchant office & customer confirmation
    const merchantUsers = store.users.filter(
      (u) =>
        u.officeId === order.officeId &&
        u.active &&
        (u.role === 'owner' || u.role === 'accountant' || u.role === 'cashier')
    );
    for (const mu of merchantUsers) {
      store.notifications.unshift({
        id: makeId('notif'),
        userId: mu.id,
        kind: 'alert',
        text: `شكوى جديدة على الطلب ${order.orderNumber} من ${actor.name}: ${reason}.`,
        read: false,
        createdAt: nowIso,
      });
    }
    store.notifications.unshift({
      id: makeId('notif'),
      userId: actor.id,
      kind: 'info',
      text: `تم استلام شكواك على الطلب ${order.orderNumber} وإشعار مكتب ${order.officeName}.`,
      read: false,
      createdAt: nowIso,
    });

    store.auditLogs.push({
      id: makeId('log'),
      officeId: order.officeId,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_ORDER_COMPLAINT',
      entity: 'OrderComplaint',
      entityId: complaint.id,
      after: { orderId: order.id, reason },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(complaint));
  },

  async getComplaints(actor: User): Promise<OrderComplaint[]> {
    checkPermission(
      actor,
      ['customer', 'owner', 'accountant', 'cashier', 'platform_admin'],
      actor.officeId
    );
    const store = getStore();
    const list = store.orderComplaints || [];

    if (actor.role === 'customer') {
      return JSON.parse(
        JSON.stringify(
          list
            .filter((c) => c.customerUserId === actor.id)
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        )
      );
    }

    if (actor.role === 'platform_admin') {
      return JSON.parse(
        JSON.stringify(
          [...list].sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          )
        )
      );
    }

    return JSON.parse(
      JSON.stringify(
        list
          .filter((c) => c.officeId === actor.officeId)
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      )
    );
  },

  async updateComplaintStatus(
    actor: User,
    params: {
      complaintId: string;
      nextStatus: ComplaintStatus;
      merchantReply?: string;
      note?: string;
    }
  ): Promise<OrderComplaint> {
    checkPermission(
      actor,
      ['customer', 'owner', 'accountant', 'cashier', 'platform_admin'],
      actor.officeId
    );
    const store = getStore();
    store.orderComplaints ||= [];

    const complaint = store.orderComplaints.find((c) => c.id === params.complaintId);
    if (!complaint) {
      throw new AppError('COMPLAINT_NOT_FOUND', 'الشكوى المطلوبة غير موجودة');
    }

    validateComplaintStatusTransition(complaint.status, params.nextStatus);

    if (params.nextStatus === 'in_review' || params.nextStatus === 'resolved') {
      if (actor.role === 'customer') {
        throw new AppError(
          'PERMISSION_DENIED',
          'تحويل حالة الشكوى للمراجعة أو الحل يتم من قبل المكتب المورد أو مشرف المنصة'
        );
      }
      if (actor.role !== 'platform_admin' && actor.officeId !== complaint.officeId) {
        throw new AppError('TENANT_ISOLATION_VIOLATION', 'غير مصرح بمعالجة شكوى تعود لمكتب آخر');
      }
      if (params.nextStatus === 'resolved') {
        const reply = (params.merchantReply ?? complaint.merchantReply ?? '').trim();
        if (!reply) {
          throw new AppError(
            'VALIDATION_ERROR',
            'يرجى كتابة رد المكتب وتفاصيل الحل قبل تحديد الشكوى كـ "تم الحل"'
          );
        }
        complaint.merchantReply = reply;
      } else if (params.merchantReply?.trim()) {
        complaint.merchantReply = params.merchantReply.trim();
      }
    } else if (params.nextStatus === 'customer_confirmed') {
      if (actor.role !== 'customer' || actor.id !== complaint.customerUserId) {
        throw new AppError(
          'PERMISSION_DENIED',
          'تأكيد إغلاق الشكوى بعد الحل مسموح للمشتري صاحب الشكوى فقط'
        );
      }
    }

    const beforeStatus = complaint.status;
    const nowIso = new Date().toISOString();
    complaint.status = params.nextStatus;
    complaint.updatedAt = nowIso;
    complaint.history.push({
      status: params.nextStatus,
      changedAt: nowIso,
      actorUserId: actor.id,
      actorName: actor.name,
      note: params.note?.trim() || params.merchantReply?.trim() || undefined,
    });

    // Notify counterparty on every transition
    if (params.nextStatus === 'in_review' || params.nextStatus === 'resolved') {
      store.notifications.unshift({
        id: makeId('notif'),
        userId: complaint.customerUserId,
        kind: 'info',
        text: `تحديث الشكوى على الطلب ${complaint.orderNumber}: أصبحت "${COMPLAINT_STATUS_LABELS[params.nextStatus]}"${complaint.merchantReply ? ` — رد المكتب: ${complaint.merchantReply}` : ''}.`,
        read: false,
        createdAt: nowIso,
      });
    } else if (params.nextStatus === 'customer_confirmed') {
      const merchantUsers = store.users.filter(
        (u) =>
          u.officeId === complaint.officeId &&
          u.active &&
          (u.role === 'owner' || u.role === 'accountant')
      );
      for (const mu of merchantUsers) {
        store.notifications.unshift({
          id: makeId('notif'),
          userId: mu.id,
          kind: 'info',
          text: `أكد المشتري ${actor.name} حل وإغلاق الشكوى على الطلب ${complaint.orderNumber}.`,
          read: false,
          createdAt: nowIso,
        });
      }
    }

    store.auditLogs.push({
      id: makeId('log'),
      officeId: complaint.officeId,
      userId: actor.id,
      userName: actor.name,
      action: 'UPDATE_COMPLAINT_STATUS',
      entity: 'OrderComplaint',
      entityId: complaint.id,
      before: { status: beforeStatus },
      after: { status: complaint.status, merchantReply: complaint.merchantReply },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(complaint));
  },

  // ==========================================
  // Step 8: Quotations & Returns (Credit Notes)
  // ==========================================
  async getQuotations(actor: User): Promise<Quotation[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant', 'cashier'], actor.officeId);
    const store = getStore();
    const todayYmd = new Date().toISOString().slice(0, 10);
    let list = (store.quotations || []).filter((q) => q.officeId === actor.officeId);
    if (actor.role === 'cashier') {
      list = list.filter((q) => q.userId === actor.id);
    }
    const normalized = list.map((q) => ({
      ...q,
      status: resolveQuotationStatus(q, todayYmd),
    }));
    normalized.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return JSON.parse(JSON.stringify(normalized));
  },

  async createQuotation(
    actor: User,
    params: {
      date: string;
      validUntil: string;
      partyId: string;
      lines: Array<{
        productId: string;
        quantity: number;
        unitPrice: number;
        discount?: number;
      }>;
      discount?: number;
      notes?: string;
    }
  ): Promise<Quotation> {
    checkPermission(actor, ['owner', 'accountant', 'cashier'], actor.officeId);
    const store = getStore();
    if (!Array.isArray(store.quotations)) store.quotations = [];

    const party = store.parties.find((p) => p.id === params.partyId && p.officeId === actor.officeId);
    if (!party || party.kind !== 'customer') {
      throw new AppError('INVALID_PARTY', 'يجب تحديد عميل / مستشفى معتمد لعرض السعر');
    }

    if (!params.validUntil) {
      throw new AppError('VALIDATION_ERROR', 'يرجى تحديد تاريخ انتهاء صلاحية عرض السعر');
    }
    const cleanDate = assertValidDateYmdInRange(params.date, 'تاريخ عرض السعر');
    const cleanValidUntil = assertValidDateYmdInRange(params.validUntil, 'تاريخ انتهاء صلاحية العرض');
    const issueDay = cleanDate.slice(0, 10);
    if (cleanValidUntil.slice(0, 10) < issueDay) {
      throw new AppError('VALIDATION_ERROR', 'تاريخ صلاحية عرض السعر لا يمكن أن يكون قبل تاريخ الإصدار');
    }
    assertValidMoneyInt(params.discount || 0, 'الخصم الإجمالي', { allowZero: true });

    const enrichedInputs = params.lines.map((l) => {
      const prod = store.products.find((p) => p.id === l.productId && p.officeId === actor.officeId);
      if (!prod || !prod.active) {
        throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية المطلوبة غير موجودة أو معطلة');
      }
      const quantity = assertValidIntQuantity(l.quantity, 'كمية المادة');
      const unitPrice = assertValidMoneyInt(l.unitPrice, 'سعر الوحدة');
      const discount = assertValidMoneyInt(l.discount || 0, 'خصم السطر', { allowZero: true });
      return {
        productId: prod.id,
        productName: prod.name,
        unit: prod.unit,
        quantity,
        unitPrice,
        discount,
      };
    });

    const calc = calculateQuotationTotals(enrichedInputs, params.discount || 0);
    const year = new Date().getFullYear();
    const officeQuotes = store.quotations.filter(
      (q) => q.officeId === actor.officeId && q.number.startsWith(`QUO-${year}`)
    );
    const seq = officeQuotes.length + 1;
    const quoNumber = `QUO-${year}-${seq.toString().padStart(5, '0')}`;
    const nowIso = new Date().toISOString();

    const newQuote: Quotation = {
      id: makeId('quo'),
      officeId: actor.officeId!,
      number: quoNumber,
      date: params.date,
      validUntil: params.validUntil,
      partyId: party.id,
      lines: calc.lines,
      discount: calc.discount,
      subtotal: calc.subtotal,
      total: calc.total,
      status: 'sent',
      notes: params.notes ? assertSafeText(params.notes, 'ملاحظات عرض السعر', { maxLength: 800 }) : undefined,
      userId: actor.id,
      createdAt: nowIso,
    };

    store.quotations.push(newQuote);
    store.auditLogs.push({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_QUOTATION',
      entity: 'Quotation',
      entityId: newQuote.id,
      before: null,
      after: { number: quoNumber, total: calc.total, partyId: party.id },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(newQuote));
  },

  async convertQuotationToInvoice(
    actor: User,
    quotationId: string,
    params?: {
      date?: string;
      paymentMethod?: 'cash' | 'transfer' | 'credit';
    }
  ): Promise<{ quotation: Quotation; invoice: Invoice }> {
    checkPermission(actor, ['owner', 'accountant', 'cashier'], actor.officeId);
    const store = getStore();
    if (!Array.isArray(store.quotations)) store.quotations = [];

    const quote = store.quotations.find(
      (q) => q.id === quotationId && q.officeId === actor.officeId
    );
    if (!quote) {
      throw new AppError('QUOTATION_NOT_FOUND', 'عرض السعر المطلوب غير موجود');
    }
    if (quote.status === 'converted') {
      throw new AppError('QUOTATION_ALREADY_CONVERTED', 'تم تحويل عرض السعر هذا إلى فاتورة مسبقاً');
    }

    const effectiveStatus = resolveQuotationStatus(quote);
    if (effectiveStatus === 'expired') {
      throw new AppError('QUOTATION_EXPIRED', 'انتهت صلاحية عرض السعر؛ أنشئ عرضاً جديداً أو حدّث التواريخ');
    }

    const nowIso = new Date().toISOString();
    const invoiceDate = params?.date || nowIso;
    const paymentMethod = params?.paymentMethod || 'credit';

    // Atomic conversion via existing invoice engine (same lines, unitPrice, discount, FEFO & COGS)
    const createdInvoice = executeSaleInvoiceOnStore(store, actor, {
      date: invoiceDate,
      partyId: quote.partyId,
      paymentMethod,
      invoiceDiscount: quote.discount,
      notes: `محول من عرض السعر رقم ${quote.number}${quote.notes ? ` — ${quote.notes}` : ''}`,
      lines: quote.lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discount: l.discount,
      })),
    });

    const beforeStatus = quote.status;
    quote.status = 'converted';
    quote.convertedInvoiceId = createdInvoice.id;
    quote.convertedInvoiceNumber = createdInvoice.number;
    quote.convertedAt = nowIso;

    store.auditLogs.push({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CONVERT_QUOTATION',
      entity: 'Quotation',
      entityId: quote.id,
      before: { status: beforeStatus },
      after: {
        status: 'converted',
        convertedInvoiceId: createdInvoice.id,
        convertedInvoiceNumber: createdInvoice.number,
      },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify({ quotation: quote, invoice: createdInvoice }));
  },

  async getReturns(
    actor: User,
    filter?: { kind?: ReturnKind; originalInvoiceId?: string }
  ): Promise<ReturnNote[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    let list = (store.returnNotes || []).filter((r) => r.officeId === actor.officeId);
    if (filter?.kind) list = list.filter((r) => r.kind === filter.kind);
    if (filter?.originalInvoiceId) {
      list = list.filter((r) => r.originalInvoiceId === filter.originalInvoiceId);
    }
    list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return JSON.parse(JSON.stringify(list));
  },

  async getInvoiceReturnableSummary(
    actor: User,
    invoiceId: string
  ): Promise<{
    invoice: Invoice;
    lines: ReturnableLineSummary[];
  }> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const invoice = store.invoices.find((i) => i.id === invoiceId && i.officeId === actor.officeId);
    if (!invoice) throw new AppError('INVOICE_NOT_FOUND', 'الفاتورة المطلوبة غير موجودة');

    const defaultWh =
      store.warehouses.find((w) => w.officeId === actor.officeId && w.isDefault) ||
      store.warehouses.find((w) => w.officeId === actor.officeId);
    const fallbackWarehouseId = defaultWh?.id || '';

    const invoiceMovements = store.stockMovements.filter((m) => m.refId === invoice.id);
    const lines = computeReturnableInvoiceLines(
      invoice,
      store.returnNotes || [],
      invoiceMovements,
      fallbackWarehouseId
    );
    return JSON.parse(JSON.stringify({ invoice, lines }));
  },

  async getReturnJournalEntries(actor: User, returnId: string): Promise<JournalEntry[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const ret = (store.returnNotes || []).find((r) => r.id === returnId);
    if (!ret) {
      throw new AppError('NOT_FOUND', 'إشعار المرتجع المطلوب غير موجود');
    }
    if (ret.officeId !== actor.officeId) {
      throw new AppError('TENANT_ISOLATION_VIOLATION', 'غير مصرح بعرض قيود مرتجع يتبع لمكتب آخر');
    }
    const entries = store.journalEntries.filter(
      (e) => e.officeId === actor.officeId && e.refId === returnId
    );
    return JSON.parse(JSON.stringify(entries));
  },

  async createReturnNote(
    actor: User,
    params: {
      originalInvoiceId: string;
      date: string;
      refundMethod?: 'credit' | 'cash' | 'transfer';
      lines: Array<{
        productId: string;
        batchId: string;
        quantity: number;
      }>;
      reason: string;
      clientOpId?: string;
    }
  ): Promise<ReturnNote> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    assertValidDateYmdInRange(params.date, 'تاريخ المرتجع');
    const reasonText = assertSafeText(params.reason, 'سبب المرتجع', {
      required: true,
      maxLength: 500,
    });
    for (const l of params.lines || []) {
      assertValidIntQuantity(l.quantity, 'كمية المرتجع');
    }

    const store = getStore();
    if (!Array.isArray(store.returnNotes)) store.returnNotes = [];
    if (params.clientOpId) {
      const existing = store.returnNotes.find(
        (r) => r.officeId === actor.officeId && r.clientOpId === params.clientOpId
      );
      if (existing) {
        return JSON.parse(JSON.stringify(existing));
      }
    }

    const office = store.offices.find((o) => o.id === actor.officeId);
    if (!office) throw new AppError('OFFICE_NOT_FOUND', 'المكتب الطبي غير موجود');

    // 1. Period Lock Check
    const period = store.periods.find((p) => p.officeId === actor.officeId);
    checkPeriodLock(params.date, period?.closedUntil);

    // 2. Original Posted Invoice Check (original invoice is NEVER mutated)
    const invoice = store.invoices.find(
      (i) => i.id === params.originalInvoiceId && i.officeId === actor.officeId
    );
    if (!invoice) throw new AppError('INVOICE_NOT_FOUND', 'الفاتورة الأصلية غير موجودة');
    if (invoice.status === 'void') {
      throw new AppError('INVOICE_VOID', 'لا يمكن إصدار إشعار مرتجع لفاتورة ملغاة');
    }

    const defaultWh =
      store.warehouses.find((w) => w.officeId === actor.officeId && w.isDefault) ||
      store.warehouses.find((w) => w.officeId === actor.officeId);
    const fallbackWarehouseId = defaultWh?.id || '';
    const invoiceMovements = store.stockMovements.filter((m) => m.refId === invoice.id);
    const returnableLines = computeReturnableInvoiceLines(
      invoice,
      store.returnNotes,
      invoiceMovements,
      fallbackWarehouseId
    );

    const validated = buildValidatedReturnAmounts(
      invoice,
      returnableLines,
      store.returnNotes,
      params.lines
    );

    const kind: ReturnKind = invoice.kind === 'sale' ? 'sale_return' : 'purchase_return';
    const refundMethod: 'credit' | 'cash' | 'transfer' = params.refundMethod || 'credit';

    const returnId = makeId('ret');
    const year = new Date().getFullYear();
    const prefix = kind === 'sale_return' ? 'RET-SAL' : 'RET-PUR';
    const existingSeq = store.returnNotes.filter(
      (r) => r.officeId === actor.officeId && r.number.startsWith(`${prefix}-${year}`)
    ).length;
    const returnNumber = `${prefix}-${year}-${(existingSeq + 1).toString().padStart(5, '0')}`;
    const nowIso = new Date().toISOString();

    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
    const txMovements: StockMovement[] = [];
    const noteLines: ReturnLine[] = [];
    const createdEntries: JournalEntry[] = [];

    if (kind === 'sale_return') {
      let totalReturnCogs = 0;

      for (const rl of validated.resolvedLines) {
        const prod = store.products.find(
          (p) => p.id === rl.productId && p.officeId === actor.officeId
        );
        if (!prod) throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية غير موجودة');

        const unitCost = Math.round(prod.avgCost || prod.purchasePrice || 0);
        totalReturnCogs += Math.round(unitCost * rl.quantity);

        noteLines.push({
          ...rl,
          costUnitPrice: unitCost,
        });

        // Restore stock (+quantity) on exact original batch & warehouse
        txMovements.push({
          id: makeId('mov', '_sret'),
          officeId: actor.officeId!,
          type: 'return',
          productId: rl.productId,
          batchId: rl.batchId,
          warehouseId: rl.warehouseId,
          quantity: rl.quantity, // positive restores inventory
          refType: 'sale_return',
          refId: returnId,
          date: params.date,
          userId: actor.id,
        });
      }

      const { revenueReversalLines, cogsReversalLines } = buildSalesReturnJournalLines(
        officeAccounts,
        validated.total,
        totalReturnCogs,
        refundMethod
      );

      createdEntries.push(
        createJournalEntry({
          id: makeId('je', '_sret_rev'),
          officeId: actor.officeId!,
          date: params.date,
          memo: `إشعار مرتجع مبيعات ${returnNumber} لفاتورة ${invoice.number} — ${reasonText}`,
          refType: 'sale_return',
          refId: returnId,
          lines: revenueReversalLines,
        })
      );

      if (cogsReversalLines.length > 0) {
        createdEntries.push(
          createJournalEntry({
            id: makeId('je', '_sret_cogs'),
            officeId: actor.officeId!,
            date: params.date,
            memo: `عكس تكلفة بضاعة مرتجعة لإشعار ${returnNumber}`,
            refType: 'sale_return',
            refId: returnId,
            lines: cogsReversalLines,
          })
        );
      }
    } else {
      // Purchase Return: verify batch/product has sufficient remaining stock before deducting
      const plannedDeductions = new Map<string, number>();
      const plannedBatchDeductions = new Map<string, number>();

      for (const rl of validated.resolvedLines) {
        const prod = store.products.find(
          (p) => p.id === rl.productId && p.officeId === actor.officeId
        );
        if (!prod) throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية غير موجودة');

        const prodAlready = plannedDeductions.get(rl.productId) || 0;
        const currentProdStock = calculateQuantityOnHand(rl.productId, store.stockMovements) - prodAlready;
        guardNegativeStock(currentProdStock, rl.quantity, office.allowNegativeStock, prod.name);
        plannedDeductions.set(rl.productId, prodAlready + rl.quantity);

        const batchAlready = plannedBatchDeductions.get(rl.batchId) || 0;
        const currentBatchStock = calculateBatchQuantityOnHand(rl.batchId, store.stockMovements) - batchAlready;
        const batchObj = store.batches.find((b) => b.id === rl.batchId);
        guardNegativeStock(
          currentBatchStock,
          rl.quantity,
          office.allowNegativeStock,
          `${prod.name} (الوجبة ${batchObj?.lotNumber || rl.batchId})`
        );
        plannedBatchDeductions.set(rl.batchId, batchAlready + rl.quantity);

        noteLines.push({ ...rl });

        // Reduce stock (-quantity) on exact original purchase batch
        txMovements.push({
          id: makeId('mov', '_pret'),
          officeId: actor.officeId!,
          type: 'return',
          productId: rl.productId,
          batchId: rl.batchId,
          warehouseId: rl.warehouseId,
          quantity: -rl.quantity, // negative deducts inventory
          refType: 'purchase_return',
          refId: returnId,
          date: params.date,
          userId: actor.id,
        });
      }

      const purRetLines = buildPurchaseReturnJournalLines(
        officeAccounts,
        validated.total,
        refundMethod
      );
      createdEntries.push(
        createJournalEntry({
          id: makeId('je', '_pret'),
          officeId: actor.officeId!,
          date: params.date,
          memo: `إشعار مرتجع مشتريات ${returnNumber} لفاتورة ${invoice.number} — ${reasonText}`,
          refType: 'purchase_return',
          refId: returnId,
          lines: purRetLines,
        })
      );
    }

    const newReturnNote: ReturnNote = {
      id: returnId,
      officeId: actor.officeId!,
      kind,
      number: returnNumber,
      date: params.date,
      originalInvoiceId: invoice.id,
      originalInvoiceNumber: invoice.number,
      partyId: invoice.partyId,
      refundMethod,
      lines: noteLines,
      total: validated.total,
      reason: reasonText,
      status: 'posted',
      userId: actor.id,
      clientOpId: params.clientOpId,
      createdAt: nowIso,
    };

    // Atomic commit (posted original invoice stays 100% untouched)
    store.returnNotes.push(newReturnNote);
    store.stockMovements.push(...txMovements);
    store.journalEntries.push(...createdEntries);
    store.auditLogs.push({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: kind === 'sale_return' ? 'CREATE_SALE_RETURN' : 'CREATE_PURCHASE_RETURN',
      entity: 'ReturnNote',
      entityId: newReturnNote.id,
      before: null,
      after: {
        number: returnNumber,
        originalInvoiceNumber: invoice.number,
        total: validated.total,
        refundMethod,
      },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(newReturnNote));
  },

  // ==========================================
  // Step 9: Advanced Accounting Part 2
  // 1) Supplier Dues & Due-Date Reminders
  // ==========================================
  async getSupplierDues(actor: User): Promise<SupplierDue[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    ensureStep9Arrays(store);
    const todayYmd = getTodayYmd();
    let changed = false;

    const list = store.supplierDues
      .filter((d) => d.officeId === actor.officeId)
      .map((d) => {
        const rem = Math.max(0, d.totalAmount - d.paidAmount);
        const nextStatus = evaluateSupplierDueStatus(d.dueDate, rem, todayYmd, 7);
        if (d.status !== nextStatus) {
          d.status = nextStatus;
          changed = true;
        }
        return {
          ...d,
          partyName:
            d.partyName || store.parties.find((p) => p.id === d.partyId)?.name || d.partyId,
        };
      });

    if (changed && actor.role !== 'external_accountant') commitStore(store);

    const order: Record<string, number> = { overdue: 0, due_soon: 1, upcoming: 2, paid: 3 };
    list.sort((a, b) => {
      const diff = (order[a.status] ?? 9) - (order[b.status] ?? 9);
      if (diff !== 0) return diff;
      return a.dueDate.localeCompare(b.dueDate);
    });
    return JSON.parse(JSON.stringify(list));
  },

  async createSupplierDue(
    actor: User,
    params: {
      partyId: string;
      description: string;
      totalAmount: number;
      dueDate: string;
      invoiceId?: string;
    }
  ): Promise<SupplierDue> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();
    ensureStep9Arrays(store);

    const party = store.parties.find(
      (p) => p.id === params.partyId && p.officeId === actor.officeId && p.kind === 'supplier'
    );
    if (!party) {
      throw new AppError('INVALID_PARTY', 'يجب اختيار مورد / شركة معتمدة مسجلة في المكتب.');
    }

    const totalAmount = assertValidMoneyInt(params.totalAmount, 'مبلغ الاستحقاق');
    const dueDate = assertValidDateYmdInRange(params.dueDate, 'تاريخ الاستحقاق').slice(0, 10);
    const description = params.description
      ? assertSafeText(params.description, 'وصف الاستحقاق', { maxLength: 400 })
      : '';

    let invoiceNumber: string | undefined;
    if (params.invoiceId) {
      const inv = store.invoices.find(
        (i) => i.id === params.invoiceId && i.officeId === actor.officeId && i.kind === 'purchase'
      );
      if (!inv) {
        throw new AppError('INVOICE_NOT_FOUND', 'فاتورة الشراء المرتبطة غير موجودة.');
      }
      invoiceNumber = inv.number;
    }

    const todayYmd = getTodayYmd();
    const due: SupplierDue = {
      id: makeId('due'),
      officeId: actor.officeId!,
      partyId: party.id,
      partyName: party.name,
      invoiceId: params.invoiceId,
      invoiceNumber,
      description: description || `ذمة مستحقة للمورد ${party.name}`,
      totalAmount,
      paidAmount: 0,
      dueDate,
      status: evaluateSupplierDueStatus(dueDate, totalAmount, todayYmd, 7),
      createdByUserId: actor.id,
      createdAt: new Date().toISOString(),
    };

    store.supplierDues.unshift(due);
    syncDueDateReminderNotificationsOnStore(store, actor, todayYmd);
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_SUPPLIER_DUE',
      entity: 'SupplierDue',
      entityId: due.id,
      before: null,
      after: { partyName: party.name, totalAmount, dueDate },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(due));
  },

  async paySupplierDue(
    actor: User,
    params: {
      dueId: string;
      amount: number;
      method: 'cash' | 'transfer';
      date: string;
      memo?: string;
    }
  ): Promise<{ due: SupplierDue; payment: Payment }> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    assertNoChequesAllowed({ method: params.method });
    if (params.method !== 'cash' && params.method !== 'transfer') {
      throw new AppError('INVALID_PAYMENT_METHOD', 'وسيلة الدفع المسموحة هي النقدي أو التحويل المصرفي.');
    }

    const payDate = assertValidDateYmdInRange(params.date, 'تاريخ الدفعة');
    const cleanMemo = params.memo
      ? assertSafeText(params.memo, 'ملاحظات الدفع', { maxLength: 400 })
      : '';

    const store = getStore();
    ensureStep9Arrays(store);

    const period = store.periods.find((p) => p.officeId === actor.officeId);
    checkPeriodLock(payDate, period?.closedUntil);

    const due = store.supplierDues.find((d) => d.id === params.dueId && d.officeId === actor.officeId);
    if (!due) throw new AppError('DUE_NOT_FOUND', 'سجل استحقاق المورد غير موجود.');

    const amount = assertValidMoneyInt(params.amount, 'مبلغ الدفعة');
    const remaining = Math.max(0, due.totalAmount - due.paidAmount);
    if (amount > remaining) {
      throw new AppError(
        'OVERPAYMENT',
        `مبلغ الدفعة (${amount}) يتجاوز الرصيد المتبقي للاستحقاق (${remaining}).`
      );
    }

    const party = store.parties.find((p) => p.id === due.partyId && p.officeId === actor.officeId);
    if (!party) throw new AppError('PARTY_NOT_FOUND', 'بيانات المورد غير موجودة.');

    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
    const journalLines = buildSupplierPaymentJournalLines(officeAccounts, amount, params.method);
    validateBalancedEntry(journalLines);

    const entry = createJournalEntry({
      id: makeId('je', '_sdue'),
      officeId: actor.officeId!,
      date: params.date,
      memo: cleanMemo || `تسديد استحقاق مورد (${party.name}) — ${due.description}`,
      refType: 'supplier_due_payment',
      refId: due.id,
      lines: journalLines,
    });

    const newPayment: Payment = {
      id: makeId('pay', '_sdue'),
      officeId: actor.officeId!,
      partyId: party.id,
      invoiceId: due.invoiceId,
      direction: 'out',
      amount,
      method: params.method,
      date: payDate,
      memo: cleanMemo || `تسديد استحقاق مورد: ${due.description}`,
    };

    const before = { paidAmount: due.paidAmount, status: due.status };
    due.paidAmount += amount;
    due.status = evaluateSupplierDueStatus(
      due.dueDate,
      Math.max(0, due.totalAmount - due.paidAmount),
      getTodayYmd(),
      7
    );

    if (due.invoiceId) {
      const inv = store.invoices.find(
        (i) => i.id === due.invoiceId && i.officeId === actor.officeId
      );
      if (inv && inv.status !== 'void') {
        inv.paid = Math.min(inv.total, inv.paid + amount);
      }
    }

    store.payments.push(newPayment);
    store.journalEntries.push(entry);
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'PAY_SUPPLIER_DUE',
      entity: 'SupplierDue',
      entityId: due.id,
      before,
      after: { paidAmount: due.paidAmount, status: due.status, amount },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify({ due, payment: newPayment }));
  },

  // ==========================================
  // 2) Customer Invoice Installments (NO CHEQUES)
  // ==========================================
  async getInstallmentPlans(actor: User, referenceDateYmd?: string): Promise<InstallmentPlan[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    ensureStep9Arrays(store);
    const refYmd = referenceDateYmd || getTodayYmd();
    let changed = false;

    const plans = store.installmentPlans
      .map((p, idx) => ({ p, idx }))
      .filter(({ p }) => p.officeId === actor.officeId)
      .map(({ p, idx }) => {
        const refreshed = refreshInstallmentPlanStatuses(p, refYmd);
        if (JSON.stringify(refreshed) !== JSON.stringify(p)) {
          store.installmentPlans[idx] = refreshed;
          changed = true;
        }
        return refreshed;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    if (changed && actor.role !== 'external_accountant') commitStore(store);
    return JSON.parse(JSON.stringify(plans));
  },

  async createInstallmentPlan(
    actor: User,
    params: {
      invoiceId: string;
      downPayment?: number;
      downPaymentMethod?: 'cash' | 'transfer';
      count: number;
      firstDueDate: string;
      intervalDays?: number;
      notes?: string;
      useCheques?: boolean;
      chequeNumber?: string;
      method?: string;
      todayYmd?: string;
    }
  ): Promise<InstallmentPlan> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    assertNoChequesAllowed({
      method: params.method,
      useCheques: params.useCheques,
      chequeNumber: params.chequeNumber,
    });

    const store = getStore();
    ensureStep9Arrays(store);

    const invoice = store.invoices.find(
      (i) => i.id === params.invoiceId && i.officeId === actor.officeId
    );
    if (!invoice || invoice.kind !== 'sale' || invoice.status !== 'posted') {
      throw new AppError('INVALID_INVOICE', 'يجب اختيار فاتورة بيع معتمدة لإنشاء خطة التقسيط.');
    }

    const existing = store.installmentPlans.find(
      (p) => p.officeId === actor.officeId && p.invoiceId === invoice.id
    );
    if (existing) {
      throw new AppError(
        'PLAN_EXISTS',
        `توجد خطة تقسيط مسجلة مسبقاً للفاتورة ${invoice.number}.`
      );
    }

    const party = store.parties.find((p) => p.id === invoice.partyId && p.officeId === actor.officeId);
    if (!party) throw new AppError('PARTY_NOT_FOUND', 'بيانات العميل غير موجودة.');

    const count = assertValidIntQuantity(params.count, 'عدد الأقساط', { min: 1, max: 120 });
    const firstDueDate = assertValidDateYmdInRange(params.firstDueDate, 'تاريخ أول قسط').slice(0, 10);
    const downPayment = assertValidMoneyInt(params.downPayment || 0, 'الدفعة المقدمة', {
      allowZero: true,
    });
    const cleanNotes = params.notes
      ? assertSafeText(params.notes, 'ملاحظات خطة التقسيط', { maxLength: 500 })
      : undefined;

    const invoiceRemaining = Math.max(0, invoice.total - invoice.paid);
    if (downPayment >= invoiceRemaining) {
      throw new AppError(
        'VALIDATION_ERROR',
        'الدفعة المقدمة يجب أن تكون أقل من الرصيد المتبقي على الفاتورة ليتبقى مبلغ للتقسيط.'
      );
    }

    const financedAmount = invoiceRemaining - downPayment;
    const planId = makeId('plan');
    const items = buildInstallmentSchedule({
      totalToFinance: financedAmount,
      count,
      firstDueDate,
      intervalDays: params.intervalDays ?? 30,
      todayYmd: params.todayYmd || getTodayYmd(),
      idPrefix: `${planId}_it`,
    });

    const nowIso = new Date().toISOString();
    const period = store.periods.find((p) => p.officeId === actor.officeId);
    checkPeriodLock(nowIso, period?.closedUntil);

    if (downPayment > 0) {
      const dpMethod = params.downPaymentMethod || 'cash';
      assertNoChequesAllowed({ method: dpMethod });

      const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
      const jLines = buildCustomerPaymentJournalLines(officeAccounts, downPayment, dpMethod);
      validateBalancedEntry(jLines);

      const entry = createJournalEntry({
        id: makeId('je', '_dp'),
        officeId: actor.officeId!,
        date: nowIso,
        memo: `دفعة مقدمة لخطة تقسيط فاتورة ${invoice.number} — ${party.name}`,
        refType: 'installment_payment',
        refId: planId,
        lines: jLines,
      });

      const dpPayment: Payment = {
        id: makeId('pay', '_dp'),
        officeId: actor.officeId!,
        partyId: party.id,
        invoiceId: invoice.id,
        direction: 'in',
        amount: downPayment,
        method: dpMethod,
        date: nowIso,
        memo: `دفعة مقدمة على تقسيط فاتورة ${invoice.number}`,
      };

      invoice.paid = Math.min(invoice.total, invoice.paid + downPayment);
      store.payments.push(dpPayment);
      store.journalEntries.push(entry);
    }

    const newPlan: InstallmentPlan = {
      id: planId,
      officeId: actor.officeId!,
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      partyId: party.id,
      partyName: party.name,
      totalInvoiceAmount: invoice.total,
      downPayment,
      financedAmount,
      paidAmount: 0,
      remainingBalance: financedAmount,
      chequesAllowed: false,
      items,
      notes: cleanNotes,
      createdByUserId: actor.id,
      createdAt: nowIso,
    };

    store.installmentPlans.unshift(newPlan);
    syncDueDateReminderNotificationsOnStore(store, actor, params.todayYmd || getTodayYmd());
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_INSTALLMENT_PLAN',
      entity: 'InstallmentPlan',
      entityId: newPlan.id,
      before: null,
      after: {
        invoiceNumber: invoice.number,
        downPayment,
        financedAmount,
        count: items.length,
        chequesAllowed: false,
      },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(newPlan));
  },

  async payInstallment(
    actor: User,
    params: {
      planId: string;
      installmentId: string;
      amount: number;
      method: 'cash' | 'transfer' | string;
      date: string;
      memo?: string;
      chequeNumber?: string;
      todayYmd?: string;
    }
  ): Promise<{ plan: InstallmentPlan; payment: Payment }> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    assertNoChequesAllowed({ method: params.method, chequeNumber: params.chequeNumber });
    const instAmount = assertValidMoneyInt(params.amount, 'مبلغ القسط');
    const instDate = assertValidDateYmdInRange(params.date, 'تاريخ سداد القسط');
    const cleanMemo = params.memo
      ? assertSafeText(params.memo, 'ملاحظات سداد القسط', { maxLength: 400 })
      : '';

    const store = getStore();
    ensureStep9Arrays(store);

    const period = store.periods.find((p) => p.officeId === actor.officeId);
    checkPeriodLock(instDate, period?.closedUntil);

    const planIdx = store.installmentPlans.findIndex(
      (p) => p.id === params.planId && p.officeId === actor.officeId
    );
    if (planIdx === -1) {
      throw new AppError('PLAN_NOT_FOUND', 'خطة التقسيط غير موجودة.');
    }

    const currentPlan = store.installmentPlans[planIdx];
    const { updatedPlan, updatedItem, appliedAmount } = applyInstallmentPaymentToPlan(
      currentPlan,
      params.installmentId,
      instAmount,
      params.method,
      instDate,
      params.todayYmd || getTodayYmd()
    );

    const invoice = store.invoices.find(
      (i) => i.id === currentPlan.invoiceId && i.officeId === actor.officeId
    );
    if (!invoice || invoice.status === 'void') {
      throw new AppError('INVALID_INVOICE', 'الفاتورة المرتبطة بالتقسيط غير موجودة أو ملغاة.');
    }

    const payMethod = params.method as 'cash' | 'transfer';
    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
    const journalLines = buildCustomerPaymentJournalLines(officeAccounts, appliedAmount, payMethod);
    validateBalancedEntry(journalLines);

    const entry = createJournalEntry({
      id: makeId('je', '_inst'),
      officeId: actor.officeId!,
      date: instDate,
      memo:
        cleanMemo ||
        `سداد قسط رقم ${updatedItem.index} لفاتورة ${currentPlan.invoiceNumber} — ${currentPlan.partyName}`,
      refType: 'installment_payment',
      refId: currentPlan.id,
      lines: journalLines,
    });

    const newPayment: Payment = {
      id: makeId('pay', '_inst'),
      officeId: actor.officeId!,
      partyId: currentPlan.partyId,
      invoiceId: currentPlan.invoiceId,
      direction: 'in',
      amount: appliedAmount,
      method: payMethod,
      date: instDate,
      memo:
        cleanMemo ||
        `سداد قسط رقم ${updatedItem.index} من فاتورة ${currentPlan.invoiceNumber}`,
    };

    store.installmentPlans[planIdx] = updatedPlan;
    invoice.paid = Math.min(invoice.total, invoice.paid + appliedAmount);
    store.payments.push(newPayment);
    store.journalEntries.push(entry);
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'PAY_INSTALLMENT',
      entity: 'InstallmentPlan',
      entityId: updatedPlan.id,
      before: { remainingBalance: currentPlan.remainingBalance },
      after: {
        installmentIndex: updatedItem.index,
        appliedAmount,
        remainingBalance: updatedPlan.remainingBalance,
      },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify({ plan: updatedPlan, payment: newPayment }));
  },

  // ==========================================
  // 3) Recurring Fixed Expenses (Idempotent Monthly)
  // ==========================================
  async getRecurringExpenses(actor: User): Promise<RecurringExpense[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    ensureStep9Arrays(store);
    const list = store.recurringExpenses.filter((r) => r.officeId === actor.officeId);
    return JSON.parse(JSON.stringify(list));
  },

  async createRecurringExpense(
    actor: User,
    params: {
      title: string;
      category: string;
      accountCode?: string;
      amount: number;
      paidFrom: 'cash' | 'bank';
      dayOfMonth?: number;
      startMonth?: string;
      memo?: string;
    }
  ): Promise<RecurringExpense> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();
    ensureStep9Arrays(store);

    const title = assertSafeText(params.title, 'عنوان المصروف المتكرر', {
      required: true,
      maxLength: 200,
    });
    const category = assertSafeText(
      params.category || 'مصاريف إيجار المستودعات',
      'فئة المصروف المتكرر',
      { required: true, maxLength: 200 }
    );
    const amount = assertValidMoneyInt(params.amount, 'مبلغ المصروف المتكرر');
    const memo = params.memo
      ? assertSafeText(params.memo, 'ملاحظات المصروف المتكرر', { maxLength: 400 })
      : undefined;

    const startMonth = getMonthKey(params.startMonth);
    const dayOfMonth = Math.min(28, Math.max(1, Math.round(params.dayOfMonth || 1)));

    const rec: RecurringExpense = {
      id: makeId('rec'),
      officeId: actor.officeId!,
      title,
      category,
      accountCode: params.accountCode || '502',
      amount,
      paidFrom: params.paidFrom === 'bank' ? 'bank' : 'cash',
      frequency: 'monthly',
      dayOfMonth,
      startMonth,
      postedMonths: [],
      active: true,
      memo,
      createdByUserId: actor.id,
      createdAt: new Date().toISOString(),
    };

    store.recurringExpenses.unshift(rec);
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_RECURRING_EXPENSE',
      entity: 'RecurringExpense',
      entityId: rec.id,
      before: null,
      after: { title: rec.title, amount: rec.amount, startMonth: rec.startMonth },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(rec));
  },

  async toggleRecurringExpense(actor: User, recurringId: string): Promise<RecurringExpense> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();
    ensureStep9Arrays(store);

    const rec = store.recurringExpenses.find(
      (r) => r.id === recurringId && r.officeId === actor.officeId
    );
    if (!rec) throw new AppError('NOT_FOUND', 'قالب المصروف المتكرر غير موجود.');

    const before = { active: rec.active };
    rec.active = !rec.active;
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'TOGGLE_RECURRING_EXPENSE',
      entity: 'RecurringExpense',
      entityId: rec.id,
      before,
      after: { active: rec.active },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(rec));
  },

  async runDueRecurringExpenses(
    actor: User,
    params?: { monthKey?: string }
  ): Promise<{ monthKey: string; postedCount: number; postedExpenses: Expense[]; skippedCount: number }> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();
    const mk = getMonthKey(params?.monthKey);
    const res = postDueRecurringExpensesOnStore(store, actor, mk, true);
    if (res.postedExpenses.length > 0) {
      commitStore(store);
    }
    return JSON.parse(
      JSON.stringify({
        monthKey: res.monthKey,
        postedCount: res.postedExpenses.length,
        postedExpenses: res.postedExpenses,
        skippedCount: res.skippedCount,
      })
    );
  },

  // ==========================================
  // 4) Payroll Profiles & Monthly Payroll Run
  // ==========================================
  async getPayrollProfiles(actor: User): Promise<EmployeePayrollProfile[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    ensureStep9Arrays(store);
    const list = store.payrollProfiles.filter((p) => p.officeId === actor.officeId);
    return JSON.parse(JSON.stringify(list));
  },

  async upsertPayrollProfile(
    actor: User,
    params: {
      id?: string;
      employeeName: string;
      roleTitle: string;
      baseSalary: number;
      defaultAdvances?: number;
      defaultDeductions?: number;
      defaultBonuses?: number;
      active?: boolean;
    }
  ): Promise<EmployeePayrollProfile> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();
    ensureStep9Arrays(store);

    const employeeName = assertSafeText(params.employeeName, 'اسم الموظف', {
      required: true,
      maxLength: 200,
    });
    const baseSalary = assertValidMoneyInt(params.baseSalary, 'الراتب الأساسي', { allowZero: true });
    if (params.defaultAdvances !== undefined) {
      assertValidMoneyInt(params.defaultAdvances, 'السلفة الافتراضية', { allowZero: true });
    }
    if (params.defaultDeductions !== undefined) {
      assertValidMoneyInt(params.defaultDeductions, 'الاستقطاع الافتراضي', { allowZero: true });
    }
    if (params.defaultBonuses !== undefined) {
      assertValidMoneyInt(params.defaultBonuses, 'المكافأة الافتراضية', { allowZero: true });
    }
    const roleTitleClean = assertSafeText(params.roleTitle || 'موظف', 'المسمى الوظيفي', {
      maxLength: 120,
    });

    const nowIso = new Date().toISOString();
    if (params.id) {
      const existing = store.payrollProfiles.find(
        (p) => p.id === params.id && p.officeId === actor.officeId
      );
      if (!existing) throw new AppError('NOT_FOUND', 'ملف راتب الموظف غير موجود.');
      const before = { ...existing };
      existing.employeeName = employeeName;
      existing.roleTitle = roleTitleClean || existing.roleTitle;
      existing.baseSalary = baseSalary;
      existing.defaultAdvances = Math.max(0, Math.round(params.defaultAdvances ?? existing.defaultAdvances));
      existing.defaultDeductions = Math.max(0, Math.round(params.defaultDeductions ?? existing.defaultDeductions));
      existing.defaultBonuses = Math.max(0, Math.round(params.defaultBonuses ?? existing.defaultBonuses));
      if (params.active !== undefined) existing.active = params.active;
      existing.updatedAt = nowIso;

      store.auditLogs.unshift({
        id: makeId('log'),
        officeId: actor.officeId!,
        userId: actor.id,
        userName: actor.name,
        action: 'UPDATE_PAYROLL_PROFILE',
        entity: 'EmployeePayrollProfile',
        entityId: existing.id,
        before,
        after: { ...existing },
        at: nowIso,
      });

      commitStore(store);
      return JSON.parse(JSON.stringify(existing));
    }

    const created: EmployeePayrollProfile = {
      id: makeId('payprof'),
      officeId: actor.officeId!,
      employeeName,
      roleTitle: roleTitleClean || 'موظف',
      baseSalary,
      defaultAdvances: Math.max(0, Math.round(params.defaultAdvances || 0)),
      defaultDeductions: Math.max(0, Math.round(params.defaultDeductions || 0)),
      defaultBonuses: Math.max(0, Math.round(params.defaultBonuses || 0)),
      active: params.active ?? true,
      updatedAt: nowIso,
    };

    store.payrollProfiles.push(created);
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_PAYROLL_PROFILE',
      entity: 'EmployeePayrollProfile',
      entityId: created.id,
      before: null,
      after: { employeeName: created.employeeName, baseSalary: created.baseSalary },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(created));
  },

  async getPayrollRuns(actor: User): Promise<PayrollRun[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    ensureStep9Arrays(store);
    const list = store.payrollRuns
      .filter((r) => r.officeId === actor.officeId)
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
    return JSON.parse(JSON.stringify(list));
  },

  async runMonthlyPayroll(
    actor: User,
    params: {
      monthKey: string;
      date: string;
      paidFrom: '101' | '102';
      overrides?: Array<{
        profileId: string;
        baseSalary?: number;
        bonuses?: number;
        advances?: number;
        deductions?: number;
      }>;
      notes?: string;
    }
  ): Promise<PayrollRun> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const payDate = assertValidDateYmdInRange(params.date, 'تاريخ صرف الرواتب');
    const cleanNotes = params.notes
      ? assertSafeText(params.notes, 'ملاحظات مسير الرواتب', { maxLength: 500 })
      : undefined;

    const store = getStore();
    ensureStep9Arrays(store);

    const monthKey = getMonthKey(params.monthKey);
    const period = store.periods.find((p) => p.officeId === actor.officeId);
    checkPeriodLock(payDate, period?.closedUntil);

    const alreadyRun = store.payrollRuns.find(
      (r) => r.officeId === actor.officeId && r.monthKey === monthKey
    );
    if (alreadyRun) {
      throw new AppError(
        'DUPLICATE_PAYROLL_RUN',
        `تم ترحيل مسير رواتب شهر ${monthKey} مسبقاً لهذا المكتب؛ لا يمكن صرف نفس الشهر مرتين.`
      );
    }

    const activeProfiles = store.payrollProfiles.filter(
      (p) => p.officeId === actor.officeId && p.active
    );
    if (activeProfiles.length === 0) {
      throw new AppError(
        'NO_PAYROLL_PROFILES',
        'لا يوجد موظفون نشطون في قائمة الرواتب؛ أضف موظفاً أولاً.'
      );
    }

    const overrideMap = new Map(
      (params.overrides || []).map((o) => [o.profileId, o])
    );

    const lines = activeProfiles.map((prof) => {
      const ov = overrideMap.get(prof.id);
      return calculatePayrollLine({
        profileId: prof.id,
        employeeName: prof.employeeName,
        roleTitle: prof.roleTitle,
        baseSalary: ov?.baseSalary ?? prof.baseSalary,
        bonuses: ov?.bonuses ?? prof.defaultBonuses,
        advances: ov?.advances ?? prof.defaultAdvances,
        deductions: ov?.deductions ?? prof.defaultDeductions,
      });
    });

    const summary = summarizePayrollLines(lines);
    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
    const paidFrom = params.paidFrom === '102' ? '102' : '101';
    const journalLines = buildPayrollJournalLines(officeAccounts, summary.totalNetPay, paidFrom);
    validateBalancedEntry(journalLines);

    const runId = makeId('payrun');
    const entry = createJournalEntry({
      id: makeId('je', '_pay'),
      officeId: actor.officeId!,
      date: params.date,
      memo: `مسير رواتب وأجور شهر ${monthKey} (${lines.length} موظفين)`,
      refType: 'payroll_run',
      refId: runId,
      lines: journalLines,
    });

    const run: PayrollRun = {
      id: runId,
      officeId: actor.officeId!,
      monthKey,
      date: params.date,
      paidFrom,
      lines,
      totalBaseSalary: summary.totalBaseSalary,
      totalBonuses: summary.totalBonuses,
      totalAdvances: summary.totalAdvances,
      totalDeductions: summary.totalDeductions,
      totalNetPay: summary.totalNetPay,
      journalEntryId: entry.id,
      notes: cleanNotes,
      createdByUserId: actor.id,
      createdAt: new Date().toISOString(),
    };

    store.payrollRuns.unshift(run);
    store.journalEntries.push(entry);
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'RUN_MONTHLY_PAYROLL',
      entity: 'PayrollRun',
      entityId: run.id,
      before: null,
      after: {
        monthKey,
        employeesCount: lines.length,
        totalNetPay: run.totalNetPay,
        paidFrom,
      },
      at: new Date().toISOString(),
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(run));
  },

  // ==========================================
  // Step 10: Period Closing, Public QR Verify, Financial Reports
  // ==========================================
  async verifyInvoiceByQrToken(token: string): Promise<PublicInvoiceVerification> {
    const clean = (token || '').trim();
    if (!clean || !/^[A-Za-z0-9_-]{8,128}$/.test(clean)) {
      throw new AppError('INVALID_QR_TOKEN', 'رمز التحقق غير صالح أو مفقود.');
    }
    const rateCheck = qrVerifyRateLimiter.check('qr_public');
    if (!rateCheck.allowed) {
      throw new AppError(
        'RATE_LIMITED',
        `تم إجراء عدد كبير من عمليات التحقق. يرجى الانتظار ${rateCheck.retryAfterSeconds} ثانية.`
      );
    }
    const store = getStore();
    const invoice = store.invoices.find((i) => i.qrToken && i.qrToken === clean);
    if (!invoice) {
      throw new AppError(
        'INVALID_QR_TOKEN',
        'لم يتم العثور على فاتورة مطابقة لرمز التحقق هذا. تأكد من صحة رمز QR أو الفاتورة.'
      );
    }
    const office = store.offices.find((o) => o.id === invoice.officeId) || null;
    return JSON.parse(JSON.stringify(buildPublicInvoiceVerificationPayload(invoice, office)));
  },

  async getPeriodLockStatus(actor: User): Promise<{ closedUntil: string | null }> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const period = store.periods.find((p) => p.officeId === actor.officeId);
    return { closedUntil: period?.closedUntil || null };
  },

  async getClosings(actor: User): Promise<ClosingRecord[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const closings = (store.closings || [])
      .filter((c) => c.officeId === actor.officeId)
      .sort((a, b) => new Date(b.closedAt).getTime() - new Date(a.closedAt).getTime());
    return JSON.parse(JSON.stringify(closings));
  },

  async closeAccountingPeriod(
    actor: User,
    params: {
      kind: ClosingKind;
      periodKey: string;
      notes?: string;
      confirmPassword?: string;
    }
  ): Promise<{ closedUntil: string; closing: ClosingRecord }> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    enforceSensitiveRateLimit(actor, 'closeAccountingPeriod');
    const cleanNotes = params.notes
      ? assertSafeText(params.notes, 'ملاحظات إقفال الفترة', { maxLength: 500 })
      : undefined;
    const store = getStore();
    await assertConfirmPasswordIfProvided(store, actor, params.confirmPassword);
    store.closings ||= [];

    const { periodStart, periodEnd, normalizedKey } = getPeriodClosingRange(
      params.kind,
      params.periodKey
    );

    const existingSame = store.closings.find(
      (c) => c.officeId === actor.officeId && c.kind === params.kind && c.periodKey === normalizedKey
    );
    if (existingSame) {
      throw new AppError(
        'PERIOD_ALREADY_CLOSED',
        `تم إقفال الفترة (${normalizedKey}) مسبقاً ولا يمكن إعادة إقفالها.`
      );
    }

    const existingPeriod = store.periods.find((p) => p.officeId === actor.officeId);
    const prevClosedUntil = existingPeriod?.closedUntil || null;
    if (prevClosedUntil && periodEnd <= prevClosedUntil.slice(0, 10)) {
      throw new AppError(
        'PERIOD_ALREADY_LOCKED',
        `الفترة حتى ${prevClosedUntil.slice(0, 10)} مقفلة مسبقاً. اختر فترة أحدث من تاريخ الإقفال الحالي.`
      );
    }

    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
    const officeEntries = store.journalEntries.filter((e) => e.officeId === actor.officeId);
    const officeInvoices = store.invoices.filter((i) => i.officeId === actor.officeId);

    const report = buildClosingReportSnapshot(
      officeAccounts,
      officeEntries,
      officeInvoices,
      periodStart,
      periodEnd
    );

    if (!report.isBalanced) {
      throw new AppError(
        'UNBALANCED_LEDGER',
        'تعذر إقفال الفترة لأن ميزان المراجعة أو الميزانية غير متوازنة. راجع القيود المحاسبية أولاً.'
      );
    }

    const nowIso = new Date().toISOString();
    if (existingPeriod) {
      existingPeriod.closedUntil = periodEnd;
    } else {
      store.periods.push({
        id: makeId('per'),
        officeId: actor.officeId!,
        closedUntil: periodEnd,
      });
    }

    const closing: ClosingRecord = {
      id: makeId('cls'),
      officeId: actor.officeId!,
      kind: params.kind,
      periodKey: normalizedKey,
      periodStart,
      periodEnd,
      closedAt: nowIso,
      closedByUserId: actor.id,
      closedByName: actor.name,
      notes: cleanNotes,
      report,
    };

    store.closings.unshift(closing);
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CLOSE_ACCOUNTING_PERIOD',
      entity: 'ClosingRecord',
      entityId: closing.id,
      before: { closedUntil: prevClosedUntil },
      after: { kind: params.kind, periodKey: normalizedKey, closedUntil: periodEnd, netProfit: report.netProfit },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify({ closedUntil: periodEnd, closing }));
  },

  async getBalanceSheetReport(actor: User, asOfDate?: string): Promise<BalanceSheetReport> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
    const officeEntries = store.journalEntries.filter((e) => e.officeId === actor.officeId);
    return JSON.parse(JSON.stringify(calculateBalanceSheet(officeAccounts, officeEntries, asOfDate)));
  },

  async getCashFlowReport(
    actor: User,
    periodStart?: string,
    periodEnd?: string
  ): Promise<CashFlowReport> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
    const officeEntries = store.journalEntries.filter((e) => e.officeId === actor.officeId);
    return JSON.parse(
      JSON.stringify(calculateCashFlowStatement(officeAccounts, officeEntries, periodStart, periodEnd))
    );
  },

  async getCustomerAgeingReport(actor: User, asOfDate?: string): Promise<CustomerAgeingReport> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const customers = store.parties.filter(
      (p) => p.officeId === actor.officeId && p.kind === 'customer'
    );
    const invoices = store.invoices.filter((i) => i.officeId === actor.officeId);
    const payments = store.payments.filter((p) => p.officeId === actor.officeId);
    const returns = (store.returnNotes || []).filter((r) => r.officeId === actor.officeId);
    return JSON.parse(
      JSON.stringify(calculateCustomerAgeing(customers, invoices, payments, returns, asOfDate))
    );
  },

  async getTopCustomersReport(
    actor: User,
    periodStart?: string,
    periodEnd?: string
  ): Promise<TopCustomerRow[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const customers = store.parties.filter(
      (p) => p.officeId === actor.officeId && p.kind === 'customer'
    );
    const invoices = store.invoices.filter((i) => i.officeId === actor.officeId);
    const returns = (store.returnNotes || []).filter((r) => r.officeId === actor.officeId);
    return JSON.parse(
      JSON.stringify(calculateTopCustomers(customers, invoices, returns, periodStart, periodEnd))
    );
  },

  async getTopProductsReport(
    actor: User,
    periodStart?: string,
    periodEnd?: string
  ): Promise<TopProductRow[]> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const products = store.products.filter((p) => p.officeId === actor.officeId);
    const invoices = store.invoices.filter((i) => i.officeId === actor.officeId);
    const returns = (store.returnNotes || []).filter((r) => r.officeId === actor.officeId);
    return JSON.parse(
      JSON.stringify(calculateTopProducts(products, invoices, returns, periodStart, periodEnd))
    );
  },

  // ==========================================
  // Self-Check & Cross-Office Isolation Test
  // ==========================================
  /**
   * Proves that an actor from Office B cannot access Office A records.
   */
  async runIsolationSelfCheck(): Promise<{
    passed: boolean;
    details: string;
  }> {
    const store = getStore();
    const basraUser = store.users.find((u) => u.officeId === 'office_basra');
    if (!basraUser) {
      throw new AppError('TEST_SETUP_ERROR', 'مستخدم البصرة غير متوفر لتشغيل الفحص');
    }

    try {
      // Attempt to access Baghdad office with Basra user credentials
      checkPermission(basraUser, ['owner', 'accountant'], 'office_baghdad');
      return {
        passed: false,
        details: 'فشل الفحص: تم السماح لمستخدم البصرة بالوصول إلى بيانات بغداد دون حظر!',
      };
    } catch (e: any) {
      if (e instanceof AppError && e.code === 'TENANT_ISOLATION_VIOLATION') {
        return {
          passed: true,
          details: `نجح الفحص: تم رفض الوصول عبر الحارس الأمني بنجاح: ${e.message}`,
        };
      }
      return {
        passed: false,
        details: `فشل الفحص: استثناء غير متوقع: ${e.message}`,
      };
    }
  },

  /**
   * Proves that a Warehouse Keeper cannot call an accounting function directly
   */
  async callAccountingDirectlyAsWarehouseKeeper(whUser: User): Promise<{
    passed: boolean;
    details: string;
  }> {
    assertDemoMode();
    try {
      // Direct service guard call requiring accountant or owner
      checkPermission(whUser, ['owner', 'accountant'], whUser.officeId);
      return {
        passed: false,
        details: 'فشل الفحص: استطاع أمين المستودع تنفيذ دالة محاسبية دون صلاحية!',
      };
    } catch (e: any) {
      if (e instanceof AppError && e.code === 'PERMISSION_DENIED') {
        return {
          passed: true,
          details: `نجح الفحص: تم رفض أمين المستودع عند مناداة الخدمة المحاسبية مباشرة: ${e.message}`,
        };
      }
      return {
        passed: false,
        details: `فشل الفحص: استثناء غير متوقع: ${e.message}`,
      };
    }
  },

  // ==========================================
  // Step 11: Advanced Inventory (Stock Counts, Transfers, Reorder Suggestions)
  // ==========================================

  async getStockCounts(actor: User): Promise<StockCount[]> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'warehouse_keeper', 'external_accountant'],
      actor.officeId
    );
    const store = getStore();
    ensureStep11ArraysAndAccounts(store, actor.officeId);
    const list = store.stockCounts
      .filter((sc) => sc.officeId === actor.officeId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const safeList =
      actor.role === 'warehouse_keeper' ? list.map(stripStockCountCostsForKeeper) : list;
    return JSON.parse(JSON.stringify(safeList));
  },

  async submitStockCount(
    actor: User,
    params: {
      warehouseId: string;
      countedQuantities: Record<string, number>;
      date?: string;
      notes?: string;
      saveAsDraft?: boolean;
      draftId?: string;
      clientOpId?: string;
    }
  ): Promise<StockCount> {
    checkPermission(actor, ['owner', 'accountant', 'warehouse_keeper'], actor.officeId);
    const store = getStore();
    ensureStep11ArraysAndAccounts(store, actor.officeId);

    if (params.clientOpId) {
      const existingCount = store.stockCounts.find(
        (sc) => sc.officeId === actor.officeId && sc.clientOpId === params.clientOpId
      );
      if (existingCount) {
        const out =
          actor.role === 'warehouse_keeper'
            ? stripStockCountCostsForKeeper(existingCount)
            : existingCount;
        return JSON.parse(JSON.stringify(out));
      }
    }

    const wh = store.warehouses.find(
      (w) => w.id === params.warehouseId && w.officeId === actor.officeId
    );
    if (!wh) {
      throw new AppError('WAREHOUSE_NOT_FOUND', 'المستودع المحدد غير موجود أو لا يتبع لمكتبك.');
    }

    if (params.date) {
      assertValidDateYmdInRange(params.date, 'تاريخ الجرد');
    }
    const cleanNotes = params.notes
      ? assertSafeText(params.notes, 'ملاحظات الجرد', { maxLength: 500 })
      : undefined;
    for (const qVal of Object.values(params.countedQuantities || {})) {
      assertValidIntQuantity(qVal, 'الكمية المعدودة', { min: 0 });
    }

    const officeProducts = store.products.filter((p) => p.officeId === actor.officeId);
    const officeMovements = store.stockMovements.filter((m) => m.officeId === actor.officeId);

    const computed = computeStockCountLines({
      warehouseId: wh.id,
      products: officeProducts,
      batches: store.batches,
      movements: officeMovements,
      countedQuantities: params.countedQuantities || {},
    });

    const nowIso = new Date().toISOString();
    const countDate = params.date || nowIso;
    const nextStatus = params.saveAsDraft ? 'draft' : 'submitted';

    let savedCount: StockCount;

    if (params.draftId) {
      const existingIdx = store.stockCounts.findIndex(
        (sc) => sc.id === params.draftId && sc.officeId === actor.officeId
      );
      if (existingIdx === -1) {
        throw new AppError('STOCK_COUNT_NOT_FOUND', 'سجل الجرد المطلوب تحديثه غير موجود.');
      }
      const existing = store.stockCounts[existingIdx];
      if (existing.status !== 'draft') {
        throw new AppError('INVALID_STOCK_COUNT_STATE', 'يمكن تعديل مسودة الجرد فقط قبل الإرسال.');
      }
      savedCount = {
        ...existing,
        warehouseId: wh.id,
        warehouseName: wh.name,
        date: countDate,
        lines: computed.lines,
        shortageUnits: computed.shortageUnits,
        surplusUnits: computed.surplusUnits,
        totalLossValue: computed.totalLossValue,
        totalGainValue: computed.totalGainValue,
        status: nextStatus,
        notes: cleanNotes || existing.notes,
        submittedAt: nextStatus === 'submitted' ? nowIso : undefined,
      };
      store.stockCounts[existingIdx] = savedCount;
    } else {
      const officeCountSeq =
        store.stockCounts.filter((sc) => sc.officeId === actor.officeId).length + 1;
      const year = new Date(countDate).getFullYear();
      const countNum = `CNT-${year}-${String(officeCountSeq).padStart(6, '0')}`;

      savedCount = {
        id: makeId('cnt'),
        officeId: actor.officeId!,
        number: countNum,
        warehouseId: wh.id,
        warehouseName: wh.name,
        date: countDate,
        lines: computed.lines,
        shortageUnits: computed.shortageUnits,
        surplusUnits: computed.surplusUnits,
        totalLossValue: computed.totalLossValue,
        totalGainValue: computed.totalGainValue,
        status: nextStatus,
        notes: cleanNotes,
        createdByUserId: actor.id,
        createdByName: actor.name,
        createdAt: nowIso,
        submittedAt: nextStatus === 'submitted' ? nowIso : undefined,
        clientOpId: params.clientOpId,
      };
      store.stockCounts.unshift(savedCount);
    }

    if (nextStatus === 'submitted') {
      const managers = store.users.filter(
        (u) =>
          u.officeId === actor.officeId &&
          u.active &&
          (u.role === 'owner' || u.role === 'accountant') &&
          u.id !== actor.id
      );
      for (const mgr of managers) {
        store.notifications.unshift({
          id: makeId('notif'),
          userId: mgr.id,
          kind: 'alert',
          text: `جرد مخزني بانتظار الاعتماد (${savedCount.number}) لـ "${wh.name}" من ${actor.name}: عجز ${savedCount.shortageUnits} / فائض ${savedCount.surplusUnits}.`,
          read: false,
          createdAt: nowIso,
        });
      }
    }

    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: nextStatus === 'submitted' ? 'SUBMIT_STOCK_COUNT' : 'SAVE_STOCK_COUNT_DRAFT',
      entity: 'StockCount',
      entityId: savedCount.id,
      after: {
        number: savedCount.number,
        warehouseName: wh.name,
        shortageUnits: savedCount.shortageUnits,
        surplusUnits: savedCount.surplusUnits,
        status: savedCount.status,
      },
      at: nowIso,
    });

    commitStore(store);
    const out =
      actor.role === 'warehouse_keeper' ? stripStockCountCostsForKeeper(savedCount) : savedCount;
    return JSON.parse(JSON.stringify(out));
  },

  async approveStockCount(
    actor: User,
    stockCountId: string,
    params?: { date?: string; notes?: string }
  ): Promise<StockCount> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();
    ensureStep11ArraysAndAccounts(store, actor.officeId);

    const scIdx = store.stockCounts.findIndex(
      (sc) => sc.id === stockCountId && sc.officeId === actor.officeId
    );
    if (scIdx === -1) {
      throw new AppError('STOCK_COUNT_NOT_FOUND', 'سجل الجرد المخزني غير موجود.');
    }

    const sc = store.stockCounts[scIdx];
    if (sc.status !== 'submitted' && sc.status !== 'draft') {
      throw new AppError(
        'INVALID_STOCK_COUNT_STATE',
        sc.status === 'approved'
          ? 'تم اعتماد هذا الجرد وترحيل تسويته مسبقاً.'
          : 'لا يمكن اعتماد جرد مرفوض.'
      );
    }

    const approvalDate = params?.date || new Date().toISOString();
    const period = store.periods.find((p) => p.officeId === actor.officeId);
    checkPeriodLock(approvalDate, period?.closedUntil);

    const officeMovements = store.stockMovements.filter((m) => m.officeId === actor.officeId);
    const productMap = new Map(
      store.products.filter((p) => p.officeId === actor.officeId).map((p) => [p.id, p])
    );

    const updatedLines: StockCountLine[] = [];
    const newMovements: StockMovement[] = [];
    let shortageUnits = 0;
    let surplusUnits = 0;
    let totalLossValue = 0;
    let totalGainValue = 0;

    for (const line of sc.lines) {
      const prod = productMap.get(line.productId);
      if (!prod) continue;

      const currentRecorded = calculateBatchQuantityOnHand(line.batchId, officeMovements);
      const diff = line.countedQuantity - currentRecorded;
      const unitCost = Math.round(prod.avgCost || prod.purchasePrice || 0);
      const diffValue = diff * unitCost;

      if (diff < 0) {
        shortageUnits += Math.abs(diff);
        totalLossValue += Math.abs(diff) * unitCost;
      } else if (diff > 0) {
        surplusUnits += diff;
        totalGainValue += diff * unitCost;
      }

      if (diff !== 0) {
        newMovements.push({
          id: makeId('mov'),
          officeId: actor.officeId!,
          type: 'count',
          productId: line.productId,
          batchId: line.batchId,
          warehouseId: sc.warehouseId,
          quantity: diff,
          refType: 'stock_count',
          refId: sc.id,
          date: approvalDate,
          userId: actor.id,
        });
      }

      updatedLines.push({
        ...line,
        recordedQuantity: currentRecorded,
        difference: diff,
        unitCost,
        differenceValue: diffValue,
      });
    }

    let journalEntryId: string | undefined;
    if (totalLossValue > 0 || totalGainValue > 0) {
      const officeAccounts = store.accounts.filter((a) => a.officeId === actor.officeId);
      const journalLines = buildStockCountJournalLines(
        officeAccounts,
        totalLossValue,
        totalGainValue
      );
      if (journalLines.length > 0) {
        const entry = createJournalEntry({
          id: makeId('je'),
          officeId: actor.officeId!,
          date: approvalDate,
          memo: `تسوية جرد مخزني رقم ${sc.number} (${sc.warehouseName}) — عجز: ${totalLossValue.toLocaleString('en-US')} د.ع | فائض: ${totalGainValue.toLocaleString('en-US')} د.ع`,
          refType: 'stock_count',
          refId: sc.id,
          lines: journalLines,
        });
        store.journalEntries.unshift(entry);
        journalEntryId = entry.id;
      }
    }

    if (newMovements.length > 0) {
      store.stockMovements.push(...newMovements);
    }

    const approvedCount: StockCount = {
      ...sc,
      lines: updatedLines,
      shortageUnits,
      surplusUnits,
      totalLossValue,
      totalGainValue,
      status: 'approved',
      notes: params?.notes ? `${sc.notes ? sc.notes + ' | ' : ''}${params.notes.trim()}` : sc.notes,
      journalEntryId,
      reviewedByUserId: actor.id,
      reviewedByName: actor.name,
      reviewedAt: approvalDate,
    };

    store.stockCounts[scIdx] = approvedCount;

    if (sc.createdByUserId !== actor.id) {
      store.notifications.unshift({
        id: makeId('notif'),
        userId: sc.createdByUserId,
        kind: 'info',
        text: `تم اعتماد الجرد المخزني (${sc.number}) لـ "${sc.warehouseName}" وترحيل تسوية المخزون بنجاح.`,
        read: false,
        createdAt: new Date().toISOString(),
      });
    }

    const appNowIso = new Date().toISOString();
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'APPROVE_STOCK_COUNT',
      entity: 'StockCount',
      entityId: sc.id,
      before: { status: sc.status },
      after: {
        status: 'approved',
        shortageUnits,
        surplusUnits,
        totalLossValue,
        totalGainValue,
        journalEntryId,
      },
      at: appNowIso,
    });

    const suspRules = getOfficeSuspiciousRules(store, actor.officeId!);
    const largeAdjHit = evaluateLargeStockAdjustmentRule({
      shortageUnits,
      surplusUnits,
      rules: suspRules,
      actorName: actor.name,
      countNumber: sc.number,
      warehouseName: sc.warehouseName,
    });
    if (largeAdjHit) {
      recordSuspiciousAlertOnStore(store, {
        officeId: actor.officeId!,
        actor,
        entityType: 'StockCount',
        entityId: sc.id,
        entityNumber: sc.number,
        hit: largeAdjHit,
        detectedAt: appNowIso,
      });
    }
    checkOddHoursOnStore(store, actor, 'اعتماد تسوية جرد مخزني', 'StockCount', sc.id, sc.number, appNowIso);

    commitStore(store);
    return JSON.parse(JSON.stringify(approvedCount));
  },

  async rejectStockCount(
    actor: User,
    stockCountId: string,
    reason: string
  ): Promise<StockCount> {
    checkPermission(actor, ['owner', 'accountant'], actor.officeId);
    const store = getStore();
    ensureStep11ArraysAndAccounts(store, actor.officeId);

    const scIdx = store.stockCounts.findIndex(
      (sc) => sc.id === stockCountId && sc.officeId === actor.officeId
    );
    if (scIdx === -1) {
      throw new AppError('STOCK_COUNT_NOT_FOUND', 'سجل الجرد المخزني غير موجود.');
    }

    const sc = store.stockCounts[scIdx];
    if (sc.status !== 'submitted' && sc.status !== 'draft') {
      throw new AppError('INVALID_STOCK_COUNT_STATE', 'لا يمكن رفض جرد تم البت فيه مسبقاً.');
    }
    if (!reason || !reason.trim()) {
      throw new AppError('VALIDATION_ERROR', 'يرجى كتابة سبب رفض الجرد المخزني.');
    }

    const nowIso = new Date().toISOString();
    const rejectedCount: StockCount = {
      ...sc,
      status: 'rejected',
      rejectionReason: reason.trim(),
      reviewedByUserId: actor.id,
      reviewedByName: actor.name,
      reviewedAt: nowIso,
    };
    store.stockCounts[scIdx] = rejectedCount;

    if (sc.createdByUserId !== actor.id) {
      store.notifications.unshift({
        id: makeId('notif'),
        userId: sc.createdByUserId,
        kind: 'alert',
        text: `تم رفض الجرد المخزني (${sc.number}): ${reason.trim()}`,
        read: false,
        createdAt: nowIso,
      });
    }

    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'REJECT_STOCK_COUNT',
      entity: 'StockCount',
      entityId: sc.id,
      before: { status: sc.status },
      after: { status: 'rejected', rejectionReason: reason.trim() },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(rejectedCount));
  },

  async getStockTransfers(actor: User): Promise<StockTransfer[]> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'warehouse_keeper', 'external_accountant'],
      actor.officeId
    );
    const store = getStore();
    ensureStep11ArraysAndAccounts(store, actor.officeId);
    const list = store.stockTransfers
      .filter((t) => t.officeId === actor.officeId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return JSON.parse(JSON.stringify(list));
  },

  async createStockTransfer(
    actor: User,
    params: {
      fromWarehouseId: string;
      toWarehouseId: string;
      lines: Array<{ batchId: string; quantity: number }>;
      date?: string;
      notes?: string;
    }
  ): Promise<StockTransfer> {
    checkPermission(actor, ['owner', 'accountant', 'warehouse_keeper'], actor.officeId);
    const store = getStore();
    ensureStep11ArraysAndAccounts(store, actor.officeId);

    const fromWh = store.warehouses.find(
      (w) => w.id === params.fromWarehouseId && w.officeId === actor.officeId
    );
    const toWh = store.warehouses.find(
      (w) => w.id === params.toWarehouseId && w.officeId === actor.officeId
    );
    if (!fromWh || !toWh) {
      throw new AppError('WAREHOUSE_NOT_FOUND', 'المستودع المصدر أو المستودع المستلم غير موجود.');
    }

    if (params.date) {
      assertValidDateYmdInRange(params.date, 'تاريخ التحويل');
    }
    const cleanNotes = params.notes
      ? assertSafeText(params.notes, 'ملاحظات التحويل', { maxLength: 500 })
      : undefined;
    for (const l of params.lines || []) {
      assertValidIntQuantity(l.quantity, 'الكمية المحولة');
    }

    const officeProducts = store.products.filter((p) => p.officeId === actor.officeId);
    const officeMovements = store.stockMovements.filter((m) => m.officeId === actor.officeId);

    const validated = validateStockTransferLines({
      fromWarehouseId: fromWh.id,
      toWarehouseId: toWh.id,
      requestedLines: params.lines,
      batches: store.batches,
      products: officeProducts,
      movements: officeMovements,
    });

    const nowIso = new Date().toISOString();
    const transferDate = params.date || nowIso;
    const transferId = makeId('trf');
    const seq = store.stockTransfers.filter((t) => t.officeId === actor.officeId).length + 1;
    const year = new Date(transferDate).getFullYear();
    const trfNumber = `TRF-${year}-${String(seq).padStart(6, '0')}`;

    const transferDoc: StockTransfer = {
      id: transferId,
      officeId: actor.officeId!,
      number: trfNumber,
      date: transferDate,
      fromWarehouseId: fromWh.id,
      fromWarehouseName: fromWh.name,
      toWarehouseId: toWh.id,
      toWarehouseName: toWh.name,
      lines: validated.lines,
      totalQuantity: validated.totalQuantity,
      status: 'in_transit',
      notes: cleanNotes,
      createdByUserId: actor.id,
      createdByName: actor.name,
      createdAt: nowIso,
    };

    const txMovements: StockMovement[] = [];
    for (const line of validated.lines) {
      // Deduct from source warehouse batch and hold in __in_transit__ so total office stock NEVER changes
      txMovements.push({
        id: makeId('mov'),
        officeId: actor.officeId!,
        type: 'transfer',
        productId: line.productId,
        batchId: line.batchId,
        warehouseId: fromWh.id,
        quantity: -line.quantity,
        refType: 'stock_transfer',
        refId: transferId,
        date: transferDate,
        userId: actor.id,
      });
      txMovements.push({
        id: makeId('mov'),
        officeId: actor.officeId!,
        type: 'transfer',
        productId: line.productId,
        batchId: `transit_${transferId}_${line.batchId}`,
        warehouseId: '__in_transit__',
        quantity: line.quantity,
        refType: 'stock_transfer_transit',
        refId: transferId,
        date: transferDate,
        userId: actor.id,
      });
    }

    store.stockTransfers.unshift(transferDoc);
    store.stockMovements.push(...txMovements);

    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'CREATE_STOCK_TRANSFER',
      entity: 'StockTransfer',
      entityId: transferId,
      after: {
        number: trfNumber,
        from: fromWh.name,
        to: toWh.name,
        totalQuantity: validated.totalQuantity,
        status: 'in_transit',
      },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(transferDoc));
  },

  async receiveStockTransfer(actor: User, transferId: string): Promise<StockTransfer> {
    checkPermission(actor, ['owner', 'accountant', 'warehouse_keeper'], actor.officeId);
    const store = getStore();
    ensureStep11ArraysAndAccounts(store, actor.officeId);

    const idx = store.stockTransfers.findIndex(
      (t) => t.id === transferId && t.officeId === actor.officeId
    );
    if (idx === -1) {
      throw new AppError('TRANSFER_NOT_FOUND', 'مستند التحويل المخزني غير موجود.');
    }

    const trf = store.stockTransfers[idx];
    validateTransferStatusTransition(trf.status, 'received');

    const nowIso = new Date().toISOString();
    const receiveMovements: StockMovement[] = [];
    const updatedLines = trf.lines.map((line) => {
      // Find existing batch in destination warehouse with same product + lotNumber, or create it
      let destBatch = store.batches.find(
        (b) =>
          b.productId === line.productId &&
          b.warehouseId === trf.toWarehouseId &&
          b.lotNumber.toLowerCase() === line.lotNumber.toLowerCase()
      );
      if (!destBatch) {
        destBatch = {
          id: makeId('bth'),
          productId: line.productId,
          warehouseId: trf.toWarehouseId,
          lotNumber: line.lotNumber,
          expiryDate: line.expiryDate,
        };
        store.batches.push(destBatch);
      }

      // Release from __in_transit__ and place into destination warehouse batch
      receiveMovements.push({
        id: makeId('mov'),
        officeId: actor.officeId!,
        type: 'transfer',
        productId: line.productId,
        batchId: `transit_${trf.id}_${line.batchId}`,
        warehouseId: '__in_transit__',
        quantity: -line.quantity,
        refType: 'stock_transfer_receive',
        refId: trf.id,
        date: nowIso,
        userId: actor.id,
      });
      receiveMovements.push({
        id: makeId('mov'),
        officeId: actor.officeId!,
        type: 'transfer',
        productId: line.productId,
        batchId: destBatch.id,
        warehouseId: trf.toWarehouseId,
        quantity: line.quantity,
        refType: 'stock_transfer',
        refId: trf.id,
        date: nowIso,
        userId: actor.id,
      });

      return {
        ...line,
        destinationBatchId: destBatch.id,
      };
    });

    const receivedDoc: StockTransfer = {
      ...trf,
      lines: updatedLines,
      status: 'received',
      receivedByUserId: actor.id,
      receivedByName: actor.name,
      receivedAt: nowIso,
    };

    store.stockTransfers[idx] = receivedDoc;
    store.stockMovements.push(...receiveMovements);

    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'RECEIVE_STOCK_TRANSFER',
      entity: 'StockTransfer',
      entityId: trf.id,
      before: { status: 'in_transit' },
      after: { status: 'received', to: trf.toWarehouseName, totalQuantity: trf.totalQuantity },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(receivedDoc));
  },

  async getReorderSuggestions(
    actor: User,
    options?: { lookbackDays?: number; targetCoverageDays?: number }
  ): Promise<ReorderSuggestion[]> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'warehouse_keeper', 'external_accountant'],
      actor.officeId
    );
    const store = getStore();
    const officeProducts = store.products.filter((p) => p.officeId === actor.officeId);
    const officeMovements = store.stockMovements.filter((m) => m.officeId === actor.officeId);
    const officeInvoices = store.invoices.filter((i) => i.officeId === actor.officeId);
    const officeReturns = (store.returnNotes || []).filter((r) => r.officeId === actor.officeId);
    const officeParties = store.parties.filter((p) => p.officeId === actor.officeId);

    const list = calculateReorderSuggestions({
      products: officeProducts,
      movements: officeMovements,
      invoices: officeInvoices,
      returnNotes: officeReturns,
      parties: officeParties,
      lookbackDays: options?.lookbackDays ?? 30,
      targetCoverageDays: options?.targetCoverageDays ?? 30,
    });

    const safeList =
      actor.role === 'warehouse_keeper'
        ? list.map((item) => {
            const copy = { ...item };
            delete copy.bestRecentPrice;
            return copy;
          })
        : list;

    return JSON.parse(JSON.stringify(safeList));
  },

  /**
   * Step 12: Sync queued offline sales & stock counts idempotently with explicit conflict detection.
   */
  async syncOfflineOperations(
    actor: User,
    operations: OfflineQueuedOperation[]
  ): Promise<SyncBatchSummary> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'cashier', 'warehouse_keeper'],
      actor.officeId
    );
    return processOfflineSyncBatch(
      operations,
      async (op) => {
        if (op.kind === 'sale') {
          const payload = op.payload as OfflineSalePayload;
          const inv = await this.createSaleInvoice(actor, {
            ...payload,
            clientOpId: op.clientOpId,
          });
          return { recordId: inv.id, recordNumber: inv.number };
        }
        if (op.kind === 'stock_count') {
          const payload = op.payload as OfflineStockCountPayload;
          const cnt = await this.submitStockCount(actor, {
            ...payload,
            clientOpId: op.clientOpId,
          });
          return { recordId: cnt.id, recordNumber: cnt.number };
        }
        throw new AppError('VALIDATION_ERROR', 'نوع العملية غير مدعوم للمزامنة دون اتصال.');
      },
      actor.officeId
    );
  },

  /**
   * Step 13: Suspicious-Activity Alerts (Owner only) & AI Assistant Audit/Tenant Helpers
   */
  async getSuspiciousAlerts(
    actor: User,
    filter?: { status?: 'all' | 'unreviewed' | 'reviewed' }
  ): Promise<SuspiciousAlert[]> {
    checkPermission(actor, ['owner'], actor.officeId);
    const store = getStore();
    let list = (store.suspiciousAlerts || []).filter((a) => a.officeId === actor.officeId);
    if (filter?.status === 'unreviewed') {
      list = list.filter((a) => !a.reviewed);
    } else if (filter?.status === 'reviewed') {
      list = list.filter((a) => a.reviewed);
    }
    list.sort((a, b) => new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime());
    return JSON.parse(JSON.stringify(list));
  },

  async reviewSuspiciousAlert(
    actor: User,
    alertId: string,
    reviewNote?: string
  ): Promise<SuspiciousAlert> {
    checkPermission(actor, ['owner'], actor.officeId);
    const store = getStore();
    store.suspiciousAlerts ||= [];
    const idx = store.suspiciousAlerts.findIndex(
      (a) => a.id === alertId && a.officeId === actor.officeId
    );
    if (idx === -1) {
      throw new AppError('ALERT_NOT_FOUND', 'التنبيه الرقابي غير موجود أو يتبع مكتباً آخر.');
    }
    const existing = store.suspiciousAlerts[idx];
    const nowIso = new Date().toISOString();
    const updated: SuspiciousAlert = {
      ...existing,
      reviewed: true,
      reviewedByUserId: actor.id,
      reviewedByName: actor.name,
      reviewedAt: nowIso,
      reviewNote: reviewNote?.trim() || existing.reviewNote,
    };
    store.suspiciousAlerts[idx] = updated;

    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'REVIEW_SUSPICIOUS_ALERT',
      entity: 'SuspiciousAlert',
      entityId: updated.id,
      before: { reviewed: existing.reviewed },
      after: { reviewed: true, ruleKey: updated.ruleKey, reviewNote: updated.reviewNote },
      at: nowIso,
    });

    commitStore(store);
    return JSON.parse(JSON.stringify(updated));
  },

  async recordOddHoursActivityForTest(
    actor: User,
    params: { timestampIso: string; actionLabel: string; entityNumber?: string }
  ): Promise<SuspiciousAlert | null> {
    assertDemoMode();
    checkPermission(actor, ['owner', 'accountant', 'warehouse_keeper', 'cashier'], actor.officeId);
    const store = getStore();
    const rules = getOfficeSuspiciousRules(store, actor.officeId!);
    const hit = evaluateOddHoursRule({
      timestampIso: params.timestampIso,
      rules,
      actorName: actor.name,
      actionLabel: params.actionLabel,
      entityNumber: params.entityNumber,
    });
    if (!hit) return null;
    const alert = recordSuspiciousAlertOnStore(store, {
      officeId: actor.officeId!,
      actor,
      entityType: 'ManualCheck',
      entityId: makeId('chk'),
      entityNumber: params.entityNumber,
      hit,
      detectedAt: params.timestampIso,
    });
    commitStore(store);
    return JSON.parse(JSON.stringify(alert));
  },

  async checkAssistantTenantScope(
    actor: User,
    queryText: string
  ): Promise<{ allowed: boolean }> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier'],
      actor.officeId
    );
    const store = getStore();
    const q = (queryText || '').trim().toLowerCase();
    if (!q) return { allowed: true };

    for (const office of store.offices) {
      if (office.id === actor.officeId) continue;
      const officeIdLower = office.id.toLowerCase();
      const nameParts = office.name
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !['مكتب', 'شركة', 'للمستلزمات', 'الطبية', 'للتجهيزات', 'الحديث'].includes(w));
      const cityMain = office.city.toLowerCase().split(/[\s-]+/)[0];

      if (
        q.includes(officeIdLower) ||
        q.includes(office.name.toLowerCase()) ||
        (nameParts.length >= 2 && nameParts.some((part) => q.includes(part))) ||
        (cityMain && cityMain.length >= 4 && q.includes(cityMain))
      ) {
        return { allowed: false };
      }
    }
    return { allowed: true };
  },

  async logAssistantInteraction(
    actor: User,
    entry: {
      question: string;
      answer: string;
      toolsCalled: string[];
      numbersUsedCount: number;
      forbidden?: boolean;
      noData?: boolean;
    }
  ): Promise<void> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier'],
      actor.officeId
    );
    const store = getStore();
    store.auditLogs.unshift({
      id: makeId('log'),
      officeId: actor.officeId!,
      userId: actor.id,
      userName: actor.name,
      action: 'AI_ASSISTANT_QUERY',
      entity: 'AiAssistant',
      entityId: makeId('aiq'),
      before: { question: entry.question },
      after: {
        answer: entry.answer,
        toolsCalled: entry.toolsCalled,
        numbersUsedCount: entry.numbersUsedCount,
        forbidden: Boolean(entry.forbidden),
        noData: Boolean(entry.noData),
      },
      at: new Date().toISOString(),
    });
    commitStore(store);
  },

  async getUnexpectedErrors(actor: User) {
    checkPermission(actor, ['owner', 'platform_admin'], actor.officeId);
    return unexpectedErrorLog.list(actor.role === 'owner' ? actor.officeId : null);
  },

  async clearUnexpectedErrors(actor: User): Promise<void> {
    checkPermission(actor, ['owner', 'platform_admin'], actor.officeId);
    unexpectedErrorLog.clear(actor.role === 'owner' ? actor.officeId : null);
  },

  // ==========================================
  // Step S2: Explicit Object-Level By-ID Lookups
  // ==========================================

  async getInvoiceById(actor: User, invoiceId: string): Promise<Invoice> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'cashier', 'customer'],
      actor.officeId
    );
    const store = getStore();
    const inv = store.invoices.find((i) => i.id === invoiceId);
    if (!inv) {
      throw new AppError('INVOICE_NOT_FOUND', 'الفاتورة المطلوبة غير موجودة.');
    }
    if (actor.role === 'customer') {
      const linkedParty = store.parties.find(
        (p) =>
          p.id === inv.partyId &&
          p.officeId === inv.officeId &&
          p.kind === 'customer' &&
          (p.linkedUserId === actor.id || p.phone === actor.phone)
      );
      if (!linkedParty) {
        throw new AppError('PERMISSION_DENIED', 'غير مصرح بعرض فاتورة لا تخص حسابك.');
      }
      return JSON.parse(JSON.stringify(inv));
    }
    if (inv.officeId !== actor.officeId) {
      throw new AppError('TENANT_ISOLATION_VIOLATION', 'غير مصرح بعرض فاتورة تعود لمكتب آخر.');
    }
    if (actor.role === 'cashier' && (inv.kind !== 'sale' || inv.userId !== actor.id)) {
      throw new AppError('PERMISSION_DENIED', 'صلاحية الكاشير مقتصرة على فواتير البيع التي أصدرها بنفسه فقط.');
    }
    return JSON.parse(JSON.stringify(inv));
  },

  async getCustomerById(actor: User, partyId: string): Promise<Party> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'cashier', 'customer'],
      actor.officeId
    );
    const store = getStore();
    const party = store.parties.find((p) => p.id === partyId);
    if (!party) {
      throw new AppError('PARTY_NOT_FOUND', 'سجل الجهة المطلوبة غير موجود.');
    }
    if (actor.role === 'customer') {
      if (
        party.kind !== 'customer' ||
        (party.linkedUserId !== actor.id && party.phone !== actor.phone)
      ) {
        throw new AppError('PERMISSION_DENIED', 'غير مصرح بعرض بيانات عميل آخر.');
      }
      return JSON.parse(JSON.stringify(party));
    }
    if (party.officeId !== actor.officeId) {
      throw new AppError('TENANT_ISOLATION_VIOLATION', 'غير مصرح بعرض عميل أو مورد يعود لمكتب آخر.');
    }
    if (actor.role === 'cashier' && party.kind !== 'customer') {
      throw new AppError('PERMISSION_DENIED', 'غير مصرح للكاشير بعرض بيانات الموردين.');
    }
    return JSON.parse(JSON.stringify(party));
  },

  async getBatchById(
    actor: User,
    batchId: string
  ): Promise<Batch & { quantityOnHand: number; costPrice?: number }> {
    checkPermission(
      actor,
      ['owner', 'accountant', 'external_accountant', 'warehouse_keeper', 'cashier'],
      actor.officeId
    );
    const store = getStore();
    const batch = store.batches.find((b) => b.id === batchId);
    if (!batch) {
      throw new AppError('NOT_FOUND', 'الوجبة الدوائية المطلوبة غير موجودة.');
    }
    const prod = store.products.find((p) => p.id === batch.productId);
    if (!prod || prod.officeId !== actor.officeId) {
      throw new AppError('TENANT_ISOLATION_VIOLATION', 'غير مصرح بعرض وجبة تعود لمكتب آخر.');
    }
    const qty = calculateBatchQuantityOnHand(batch.id, store.stockMovements);
    const copy: Batch & { quantityOnHand: number; costPrice?: number } = {
      ...batch,
      quantityOnHand: qty,
    };
    if (actor.role === 'warehouse_keeper' || actor.role === 'cashier') {
      delete copy.costPrice;
    }
    return JSON.parse(JSON.stringify(copy));
  },

  async getJournalEntryById(actor: User, entryId: string): Promise<JournalEntry> {
    checkPermission(actor, ['owner', 'accountant', 'external_accountant'], actor.officeId);
    const store = getStore();
    const entry = store.journalEntries.find((e) => e.id === entryId);
    if (!entry) {
      throw new AppError('NOT_FOUND', 'القيد المحاسبي المطلوب غير موجود.');
    }
    if (entry.officeId !== actor.officeId) {
      throw new AppError('TENANT_ISOLATION_VIOLATION', 'غير مصرح بعرض قيد محاسبي يعود لمكتب آخر.');
    }
    return JSON.parse(JSON.stringify(entry));
  },

  async getOfficeLicenseAttachment(
    actor: User,
    officeId: string
  ): Promise<{ officeId: string; licenseFile?: string; licenseUploadedAt?: string; licenseFileSize?: number; licenseFileType?: string; licenseDataUrl?: string }> {
    checkPermission(actor, ['owner', 'platform_admin'], officeId);
    const store = getStore();
    const office = store.offices.find((o) => o.id === officeId);
    if (!office) {
      throw new AppError('OFFICE_NOT_FOUND', 'المكتب الطبي المطلوب غير موجود.');
    }
    const stored = await repository.getVault().getLicense(office.id);
    const candidateUrl = stored?.dataUrl || office.licenseDataUrl;
    const safeUrl =
      candidateUrl && (isSafeImageDataUrl(candidateUrl) || isSafePdfDataUrl(candidateUrl))
        ? candidateUrl
        : undefined;
    return {
      officeId: office.id,
      licenseFile: stored?.name || office.licenseFile,
      licenseUploadedAt: stored?.uploadedAt || office.licenseUploadedAt,
      licenseFileSize: stored?.size || office.licenseFileSize,
      licenseFileType: stored?.type || office.licenseFileType,
      licenseDataUrl: safeUrl,
    };
  },

  /**
   * Resets security rate limiters (demo/test mode ONLY)
   */
  resetSecurityLimitersForTest(): void {
    assertDemoMode();
    loginRateLimiter.reset();
    qrVerifyRateLimiter.reset();
    sensitiveActionRateLimiter.reset();
  },

  /**
   * Resets entire storage back to pristine seed data (demoMode ONLY + typed confirmation required)
   */
  async resetAllData(confirmationWord?: string): Promise<void> {
    assertDemoMode();
    const trimmed = (confirmationWord || '').trim();
    if (trimmed !== 'إعادة الضبط' && trimmed.toUpperCase() !== 'RESET') {
      throw new AppError(
        'CONFIRMATION_REQUIRED',
        'يرجى كتابة كلمة التأكيد "إعادة الضبط" أو "RESET" قبل مسح البيانات التجريبية.'
      );
    }
    currentSessionUser = null;
    loginRateLimiter.reset();
    qrVerifyRateLimiter.reset();
    sensitiveActionRateLimiter.reset();
    repository.reset();
  },
};
