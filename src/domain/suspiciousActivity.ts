/**
 * src/domain/suspiciousActivity.ts
 * Pure suspicious-activity detection rules and thresholds (Step 13).
 * Zero storage, zero UI, zero React dependencies.
 */
import { AuditLog, SuspiciousActivitySettings, SuspiciousAlertSeverity, SuspiciousRuleKey } from './types';

export const DEFAULT_SUSPICIOUS_RULES: SuspiciousActivitySettings = {
  enabled: true,
  repeatedVoidsCount: 3,
  repeatedVoidsWindowHours: 1,
  repeatedEditsCount: 4,
  repeatedEditsWindowHours: 24,
  largeDiscountPercent: 20,
  alertOnSaleBelowCost: true,
  oddHoursStart: 23,
  oddHoursEnd: 5,
  failedLoginsThreshold: 3,
  failedLoginsWindowHours: 1,
  largeStockAdjustmentUnits: 50,
};

export const SUSPICIOUS_RULE_LABELS: Record<SuspiciousRuleKey, string> = {
  repeated_voids: 'تكرار إلغاء الفواتير',
  repeated_edits: 'كثرة التعديلات على نفس السجل',
  large_discount: 'خصم مرتفع غير معتاد',
  sale_below_cost: 'بيع بأقل من التكلفة',
  odd_hours_activity: 'نشاط خارج أوقات الدوام',
  failed_logins: 'محاولات دخول فاشلة متكررة',
  large_stock_adjustment: 'تسوية مخزون كبيرة',
};

export interface RuleDetectionHit {
  ruleKey: SuspiciousRuleKey;
  severity: SuspiciousAlertSeverity;
  title: string;
  details: string;
  metrics: Record<string, number | string>;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function normalizeSuspiciousRules(
  input?: Partial<SuspiciousActivitySettings> | null
): SuspiciousActivitySettings {
  const src = input || {};
  return {
    enabled: src.enabled !== undefined ? Boolean(src.enabled) : DEFAULT_SUSPICIOUS_RULES.enabled,
    repeatedVoidsCount: clampInt(
      src.repeatedVoidsCount,
      DEFAULT_SUSPICIOUS_RULES.repeatedVoidsCount,
      2,
      50
    ),
    repeatedVoidsWindowHours: clampInt(
      src.repeatedVoidsWindowHours,
      DEFAULT_SUSPICIOUS_RULES.repeatedVoidsWindowHours,
      1,
      168
    ),
    repeatedEditsCount: clampInt(
      src.repeatedEditsCount,
      DEFAULT_SUSPICIOUS_RULES.repeatedEditsCount,
      2,
      50
    ),
    repeatedEditsWindowHours: clampInt(
      src.repeatedEditsWindowHours,
      DEFAULT_SUSPICIOUS_RULES.repeatedEditsWindowHours,
      1,
      168
    ),
    largeDiscountPercent: clampInt(
      src.largeDiscountPercent,
      DEFAULT_SUSPICIOUS_RULES.largeDiscountPercent,
      5,
      95
    ),
    alertOnSaleBelowCost:
      src.alertOnSaleBelowCost !== undefined
        ? Boolean(src.alertOnSaleBelowCost)
        : DEFAULT_SUSPICIOUS_RULES.alertOnSaleBelowCost,
    oddHoursStart: clampInt(src.oddHoursStart, DEFAULT_SUSPICIOUS_RULES.oddHoursStart, 0, 23),
    oddHoursEnd: clampInt(src.oddHoursEnd, DEFAULT_SUSPICIOUS_RULES.oddHoursEnd, 0, 23),
    failedLoginsThreshold: clampInt(
      src.failedLoginsThreshold,
      DEFAULT_SUSPICIOUS_RULES.failedLoginsThreshold,
      2,
      20
    ),
    failedLoginsWindowHours: clampInt(
      src.failedLoginsWindowHours,
      DEFAULT_SUSPICIOUS_RULES.failedLoginsWindowHours,
      1,
      72
    ),
    largeStockAdjustmentUnits: clampInt(
      src.largeStockAdjustmentUnits,
      DEFAULT_SUSPICIOUS_RULES.largeStockAdjustmentUnits,
      5,
      100000
    ),
  };
}

/**
 * Rule 1: Repeated invoice voids within configured hours window
 */
export function evaluateRepeatedVoidsRule(params: {
  officeLogs: AuditLog[];
  nowIso: string;
  rules: SuspiciousActivitySettings;
  actorName: string;
  latestInvoiceNumber: string;
}): RuleDetectionHit | null {
  if (!params.rules.enabled) return null;
  const nowMs = new Date(params.nowIso).getTime();
  const windowMs = params.rules.repeatedVoidsWindowHours * 60 * 60 * 1000;
  const recentVoids = params.officeLogs.filter((l) => {
    if (l.action !== 'VOID_INVOICE') return false;
    const t = new Date(l.at).getTime();
    return Number.isFinite(t) && t >= nowMs - windowMs && t <= nowMs + 1000;
  });

  if (recentVoids.length < params.rules.repeatedVoidsCount) return null;

  return {
    ruleKey: 'repeated_voids',
    severity: 'high',
    title: `تكرار إلغاء الفواتير (${recentVoids.length} مرات خلال ${params.rules.repeatedVoidsWindowHours} ساعة)`,
    details: `قام ${params.actorName} بإلغاء الفاتورة ${params.latestInvoiceNumber} ليصل إجمالي الإلغاءات في المكتب إلى ${recentVoids.length} فواتير خلال آخر ${params.rules.repeatedVoidsWindowHours} ساعة (الحد المضبوط: ${params.rules.repeatedVoidsCount}).`,
    metrics: {
      voidCount: recentVoids.length,
      windowHours: params.rules.repeatedVoidsWindowHours,
      threshold: params.rules.repeatedVoidsCount,
      latestInvoiceNumber: params.latestInvoiceNumber,
    },
  };
}

/**
 * Rule 2: Many edits to the same record within configured hours window
 */
export function evaluateRepeatedEditsRule(params: {
  officeLogs: AuditLog[];
  entity: string;
  entityId: string;
  nowIso: string;
  rules: SuspiciousActivitySettings;
  actorName: string;
}): RuleDetectionHit | null {
  if (!params.rules.enabled) return null;
  const nowMs = new Date(params.nowIso).getTime();
  const windowMs = params.rules.repeatedEditsWindowHours * 60 * 60 * 1000;
  const editLogs = params.officeLogs.filter((l) => {
    if (l.entity !== params.entity || l.entityId !== params.entityId) return false;
    const act = l.action.toUpperCase();
    const isEdit =
      act.startsWith('UPDATE') ||
      act.startsWith('EDIT') ||
      act.startsWith('UPSERT') ||
      act.startsWith('TOGGLE');
    if (!isEdit) return false;
    const t = new Date(l.at).getTime();
    return Number.isFinite(t) && t >= nowMs - windowMs && t <= nowMs + 1000;
  });

  if (editLogs.length < params.rules.repeatedEditsCount) return null;

  return {
    ruleKey: 'repeated_edits',
    severity: 'medium',
    title: `تعديلات متكررة على نفس السجل (${editLogs.length} تعديلات)`,
    details: `نفّذ ${params.actorName} تعديلاً متكرراً على السجل (${params.entity}: ${params.entityId}) ليبلغ ${editLogs.length} تعديلاً خلال آخر ${params.rules.repeatedEditsWindowHours} ساعة (الحد المضبوط: ${params.rules.repeatedEditsCount}).`,
    metrics: {
      editCount: editLogs.length,
      windowHours: params.rules.repeatedEditsWindowHours,
      threshold: params.rules.repeatedEditsCount,
      entity: params.entity,
      entityId: params.entityId,
    },
  };
}

/**
 * Rule 3: Unusually large discount percentage
 */
export function evaluateLargeDiscountRule(params: {
  grossBeforeDiscounts: number;
  totalDiscount: number;
  rules: SuspiciousActivitySettings;
  actorName: string;
  documentNumber: string;
}): RuleDetectionHit | null {
  if (!params.rules.enabled) return null;
  if (params.grossBeforeDiscounts <= 0 || params.totalDiscount <= 0) return null;

  const discountPercent = Math.round((params.totalDiscount / params.grossBeforeDiscounts) * 1000) / 10;
  if (discountPercent < params.rules.largeDiscountPercent) return null;

  return {
    ruleKey: 'large_discount',
    severity: discountPercent >= params.rules.largeDiscountPercent * 1.5 ? 'high' : 'medium',
    title: `خصم مرتفع غير معتاد (${discountPercent}%)`,
    details: `منح ${params.actorName} خصماً إجمالياً قدره ${params.totalDiscount.toLocaleString('en-US')} د.ع (${discountPercent}% من أصل ${params.grossBeforeDiscounts.toLocaleString('en-US')} د.ع) في المستند ${params.documentNumber} متجاوزاً الحد (${params.rules.largeDiscountPercent}%).`,
    metrics: {
      discountPercent,
      discountAmount: params.totalDiscount,
      grossAmount: params.grossBeforeDiscounts,
      thresholdPercent: params.rules.largeDiscountPercent,
      documentNumber: params.documentNumber,
    },
  };
}

/**
 * Rule 4: Sale below cost
 */
export function evaluateSaleBelowCostRule(params: {
  lines: Array<{
    productId: string;
    productName: string;
    quantity: number;
    effectiveUnitPrice: number;
    unitCost: number;
  }>;
  rules: SuspiciousActivitySettings;
  actorName: string;
  invoiceNumber: string;
}): RuleDetectionHit | null {
  if (!params.rules.enabled || !params.rules.alertOnSaleBelowCost) return null;

  const belowCostItems = params.lines.filter(
    (l) => l.unitCost > 0 && l.quantity > 0 && l.effectiveUnitPrice < l.unitCost
  );
  if (belowCostItems.length === 0) return null;

  const totalLoss = belowCostItems.reduce(
    (sum, item) => sum + Math.round((item.unitCost - item.effectiveUnitPrice) * item.quantity),
    0
  );
  const first = belowCostItems[0];

  return {
    ruleKey: 'sale_below_cost',
    severity: 'high',
    title: `بيع بأقل من سعر التكلفة (${first.productName})`,
    details: `أصدر ${params.actorName} فاتورة البيع ${params.invoiceNumber} بسعر بيع (${Math.round(
      first.effectiveUnitPrice
    ).toLocaleString('en-US')} د.ع) أقل من التكلفة (${Math.round(first.unitCost).toLocaleString(
      'en-US'
    )} د.ع) لمادة "${first.productName}"${
      belowCostItems.length > 1 ? ` و(${belowCostItems.length - 1}) أصناف أخرى` : ''
    } بخسارة مقدرة ${totalLoss.toLocaleString('en-US')} د.ع.`,
    metrics: {
      affectedLines: belowCostItems.length,
      productName: first.productName,
      effectiveUnitPrice: Math.round(first.effectiveUnitPrice),
      unitCost: Math.round(first.unitCost),
      estimatedLoss: totalLoss,
      invoiceNumber: params.invoiceNumber,
    },
  };
}

/**
 * Rule 5: Activity during odd hours (e.g., 23:00 to 05:00)
 */
export function isHourWithinOddWindow(hour: number, startHour: number, endHour: number): boolean {
  if (startHour === endHour) return false;
  if (startHour > endHour) {
    return hour >= startHour || hour < endHour;
  }
  return hour >= startHour && hour < endHour;
}

export function evaluateOddHoursRule(params: {
  timestampIso: string;
  rules: SuspiciousActivitySettings;
  actorName: string;
  actionLabel: string;
  entityNumber?: string;
}): RuleDetectionHit | null {
  if (!params.rules.enabled) return null;
  const d = new Date(params.timestampIso);
  if (Number.isNaN(d.getTime())) return null;
  const hour = d.getHours();
  if (!isHourWithinOddWindow(hour, params.rules.oddHoursStart, params.rules.oddHoursEnd)) {
    return null;
  }

  return {
    ruleKey: 'odd_hours_activity',
    severity: 'medium',
    title: `نشاط خارج أوقات العمل المعتادة (الساعة ${hour}:00)`,
    details: `نفّذ ${params.actorName} إجراء "${params.actionLabel}"${
      params.entityNumber ? ` (${params.entityNumber})` : ''
    } عند الساعة ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} ضمن نطاق الساعات غير المعتادة (${params.rules.oddHoursStart}:00 – ${params.rules.oddHoursEnd}:00).`,
    metrics: {
      hour,
      oddHoursStart: params.rules.oddHoursStart,
      oddHoursEnd: params.rules.oddHoursEnd,
      actionLabel: params.actionLabel,
    },
  };
}

/**
 * Rule 6: Many failed login attempts within window
 */
export function evaluateFailedLoginsRule(params: {
  attemptTimestamps: string[];
  nowIso: string;
  rules: SuspiciousActivitySettings;
  targetUserName: string;
  targetPhone: string;
}): { hit: RuleDetectionHit | null; prunedTimestamps: string[] } {
  const nowMs = new Date(params.nowIso).getTime();
  const windowMs = params.rules.failedLoginsWindowHours * 60 * 60 * 1000;
  const pruned = params.attemptTimestamps.filter((ts) => {
    const t = new Date(ts).getTime();
    return Number.isFinite(t) && t >= nowMs - windowMs && t <= nowMs + 1000;
  });

  if (!params.rules.enabled || pruned.length < params.rules.failedLoginsThreshold) {
    return { hit: null, prunedTimestamps: pruned };
  }

  return {
    prunedTimestamps: pruned,
    hit: {
      ruleKey: 'failed_logins',
      severity: 'high',
      title: `محاولات دخول فاشلة متكررة (${pruned.length} محاولات)`,
      details: `تم تسجيل ${pruned.length} محاولات دخول فاشلة على حساب ${params.targetUserName} (${params.targetPhone}) خلال آخر ${params.rules.failedLoginsWindowHours} ساعة (الحد المضبوط: ${params.rules.failedLoginsThreshold}).`,
      metrics: {
        failedCount: pruned.length,
        windowHours: params.rules.failedLoginsWindowHours,
        threshold: params.rules.failedLoginsThreshold,
        targetPhone: params.targetPhone,
      },
    },
  };
}

/**
 * Rule 7: Large stock adjustment (shortage + surplus units >= threshold)
 */
export function evaluateLargeStockAdjustmentRule(params: {
  shortageUnits: number;
  surplusUnits: number;
  rules: SuspiciousActivitySettings;
  actorName: string;
  countNumber: string;
  warehouseName: string;
}): RuleDetectionHit | null {
  if (!params.rules.enabled) return null;
  const totalAdjusted = Math.abs(params.shortageUnits) + Math.abs(params.surplusUnits);
  if (totalAdjusted < params.rules.largeStockAdjustmentUnits) return null;

  return {
    ruleKey: 'large_stock_adjustment',
    severity: 'high',
    title: `تسوية مخزون كبيرة (${totalAdjusted} وحدة)`,
    details: `تم ترحيل تسوية مخزون كبيرة في الجرد ${params.countNumber} (${params.warehouseName}) بإجمالي ${totalAdjusted} وحدة (عجز: ${params.shortageUnits}، فائض: ${params.surplusUnits}) بواسطة ${params.actorName} متجاوزة الحد (${params.rules.largeStockAdjustmentUnits} وحدة).`,
    metrics: {
      totalAdjusted,
      shortageUnits: params.shortageUnits,
      surplusUnits: params.surplusUnits,
      thresholdUnits: params.rules.largeStockAdjustmentUnits,
      countNumber: params.countNumber,
    },
  };
}
