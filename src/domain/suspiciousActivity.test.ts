import test from 'node:test';
import assert from 'node:assert/strict';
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
} from './suspiciousActivity';
import { AuditLog } from './types';

test('Repeated invoice voids rule hits at threshold within window and ignores older voids', () => {
  const now = '2026-12-06T14:30:00.000Z';
  const logs: AuditLog[] = [
    {
      id: 'l0',
      officeId: 'off1',
      userId: 'u1',
      action: 'VOID_INVOICE',
      entity: 'Invoice',
      entityId: 'inv0',
      at: '2026-12-06T12:00:00.000Z', // 2.5h earlier -> outside 1h window
    },
    {
      id: 'l1',
      officeId: 'off1',
      userId: 'u1',
      action: 'VOID_INVOICE',
      entity: 'Invoice',
      entityId: 'inv1',
      at: '2026-12-06T14:00:00.000Z',
    },
    {
      id: 'l2',
      officeId: 'off1',
      userId: 'u1',
      action: 'VOID_INVOICE',
      entity: 'Invoice',
      entityId: 'inv2',
      at: '2026-12-06T14:15:00.000Z',
    },
    {
      id: 'l3',
      officeId: 'off1',
      userId: 'u1',
      action: 'VOID_INVOICE',
      entity: 'Invoice',
      entityId: 'inv3',
      at: now,
    },
  ];

  const hit = evaluateRepeatedVoidsRule({
    officeLogs: logs,
    nowIso: now,
    rules: DEFAULT_SUSPICIOUS_RULES,
    actorName: 'سامر المحاسب',
    latestInvoiceNumber: 'INV-SAL-2026-00010',
  });
  assert.ok(hit);
  assert.equal(hit.ruleKey, 'repeated_voids');
  assert.equal(hit.metrics.voidCount, 3);

  const noHit = evaluateRepeatedVoidsRule({
    officeLogs: logs.slice(0, 3),
    nowIso: now,
    rules: DEFAULT_SUSPICIOUS_RULES,
    actorName: 'سامر المحاسب',
    latestInvoiceNumber: 'INV-SAL-2026-00009',
  });
  assert.equal(noHit, null);
});

test('Repeated edits rule detects multiple edits to same record', () => {
  const now = '2026-12-06T14:00:00.000Z';
  const logs: AuditLog[] = Array.from({ length: 4 }, (_, idx) => ({
    id: `ed_${idx}`,
    officeId: 'off1',
    userId: 'u1',
    action: 'UPDATE_PRODUCT',
    entity: 'product',
    entityId: 'prod_1',
    at: now,
  }));

  const hit = evaluateRepeatedEditsRule({
    officeLogs: logs,
    entity: 'product',
    entityId: 'prod_1',
    nowIso: now,
    rules: DEFAULT_SUSPICIOUS_RULES,
    actorName: 'كرار أمين المستودع',
  });
  assert.ok(hit);
  assert.equal(hit.ruleKey, 'repeated_edits');
  assert.equal(hit.metrics.editCount, 4);
});

test('Large discount and sale below cost rules detect threshold breaches', () => {
  const discHit = evaluateLargeDiscountRule({
    grossBeforeDiscounts: 100000,
    totalDiscount: 25000,
    rules: DEFAULT_SUSPICIOUS_RULES,
    actorName: 'حسين الكاشير',
    documentNumber: 'INV-SAL-2026-00022',
  });
  assert.ok(discHit);
  assert.equal(discHit.ruleKey, 'large_discount');
  assert.equal(discHit.metrics.discountPercent, 25);

  const discNoHit = evaluateLargeDiscountRule({
    grossBeforeDiscounts: 100000,
    totalDiscount: 10000,
    rules: DEFAULT_SUSPICIOUS_RULES,
    actorName: 'حسين الكاشير',
    documentNumber: 'INV-SAL-2026-00023',
  });
  assert.equal(discNoHit, null);

  const belowCostHit = evaluateSaleBelowCostRule({
    lines: [
      {
        productId: 'p1',
        productName: 'قفازات فحص طبية',
        quantity: 10,
        effectiveUnitPrice: 3000,
        unitCost: 4500,
      },
    ],
    rules: DEFAULT_SUSPICIOUS_RULES,
    actorName: 'حسين الكاشير',
    invoiceNumber: 'INV-SAL-2026-00024',
  });
  assert.ok(belowCostHit);
  assert.equal(belowCostHit.ruleKey, 'sale_below_cost');
  assert.equal(belowCostHit.metrics.estimatedLoss, 15000);
});

test('Odd hours, failed logins, and large stock adjustments detect accurately', () => {
  const oddDate = new Date(2026, 11, 6, 2, 15, 0).toISOString();
  const normalDate = new Date(2026, 11, 6, 14, 15, 0).toISOString();

  const oddHit = evaluateOddHoursRule({
    timestampIso: oddDate,
    rules: DEFAULT_SUSPICIOUS_RULES,
    actorName: 'حسين الكاشير',
    actionLabel: 'فاتورة بيع',
    entityNumber: 'INV-SAL-2026-00025',
  });
  assert.ok(oddHit);
  assert.equal(oddHit.ruleKey, 'odd_hours_activity');

  const normalNoHit = evaluateOddHoursRule({
    timestampIso: normalDate,
    rules: DEFAULT_SUSPICIOUS_RULES,
    actorName: 'حسين الكاشير',
    actionLabel: 'فاتورة بيع',
  });
  assert.equal(normalNoHit, null);

  const nowIso = '2026-12-06T12:30:00.000Z';
  const failedRes = evaluateFailedLoginsRule({
    attemptTimestamps: [
      '2026-12-06T12:05:00.000Z',
      '2026-12-06T12:15:00.000Z',
      nowIso,
    ],
    nowIso,
    rules: DEFAULT_SUSPICIOUS_RULES,
    targetUserName: 'حسين الكاشير',
    targetPhone: '07704444444',
  });
  assert.ok(failedRes.hit);
  assert.equal(failedRes.hit.ruleKey, 'failed_logins');

  const stockAdjHit = evaluateLargeStockAdjustmentRule({
    shortageUnits: 55,
    surplusUnits: 0,
    rules: DEFAULT_SUSPICIOUS_RULES,
    actorName: 'د. علي الجبوري',
    countNumber: 'CNT-2026-00001',
    warehouseName: 'المستودع الرئيسي',
  });
  assert.ok(stockAdjHit);
  assert.equal(stockAdjHit.ruleKey, 'large_stock_adjustment');

  const disabledRules = normalizeSuspiciousRules({ enabled: false });
  assert.equal(
    evaluateLargeStockAdjustmentRule({
      shortageUnits: 99,
      surplusUnits: 0,
      rules: disabledRules,
      actorName: 'د. علي الجبوري',
      countNumber: 'CNT-2026-00002',
      warehouseName: 'المستودع الرئيسي',
    }),
    null
  );
});
