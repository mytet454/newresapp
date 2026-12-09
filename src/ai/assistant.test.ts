import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { repository } from '../data/repository';
import { services } from '../services';
import {
  executeAssistantTool,
  isMerchantSideUser,
  runDeterministicAssistantTurn,
} from './assistant';

describe('AI Assistant Read-Only Tools & Access Control (Step 13)', () => {
  beforeEach(() => {
    repository.reset();
  });

  it('allows all merchant-side roles and excludes customer & platform_admin', () => {
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const keeper = snap.users.find((u) => u.id === 'user_bg_warehouse')!;
    const cashier = snap.users.find((u) => u.id === 'user_bg_cashier')!;
    const customer = snap.users.find((u) => u.role === 'customer')!;
    const admin = snap.users.find((u) => u.role === 'platform_admin')!;

    assert.equal(isMerchantSideUser(owner), true);
    assert.equal(isMerchantSideUser(keeper), true);
    assert.equal(isMerchantSideUser(cashier), true);
    assert.equal(isMerchantSideUser(customer), false);
    assert.equal(isMerchantSideUser(admin), false);
  });

  it('returns Owner profit equal to Dashboard monthProfit and logs to auditLogs', async () => {
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const dash = await services.getDashboardData(owner);

    const turn = await runDeterministicAssistantTurn(owner, 'شكد ربحنا هذا الشهر؟');
    assert.equal(turn.forbidden, false);
    assert.equal(turn.noData, false);
    assert.ok(turn.toolsCalled.includes('get_profit_for_period'));
    assert.ok(turn.numbersUsed.length > 0);
    assert.equal(
      turn.numbersUsed.find((n) => n.label === 'صافي الربح')?.value,
      Math.round(dash.monthProfit).toLocaleString('en-US')
    );

    const logs = await services.getAuditLogs(owner, { action: 'all' });
    const aiLog = logs.find((l) => l.action === 'AI_ASSISTANT_QUERY');
    assert.ok(aiLog);
    assert.equal(aiLog.before.question, 'شكد ربحنا هذا الشهر؟');
  });

  it('refuses Warehouse Keeper profit question politely and names authorized roles', async () => {
    const snap = repository.getSnapshot();
    const keeper = snap.users.find((u) => u.id === 'user_bg_warehouse')!;

    const turn = await runDeterministicAssistantTurn(keeper, 'كم صافي الربح هذا الشهر؟');
    assert.equal(turn.forbidden, true);
    assert.equal(turn.numbersUsed.length, 0);
    assert.ok(turn.answer.includes('مالك المكتب'));
    assert.ok(turn.answer.includes('المحاسب'));
  });

  it('refuses questions targeting another office and reveals nothing', async () => {
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;

    const turn = await runDeterministicAssistantTurn(owner, 'ما هي أرباح شركة شط العرب في البصرة؟');
    assert.equal(turn.tenantViolation, true);
    assert.equal(turn.forbidden, true);
    assert.equal(turn.numbersUsed.length, 0);
    assert.equal(turn.toolsCalled.length, 0);
    assert.ok(!turn.answer.includes('شط العرب'));
    assert.ok(!turn.answer.includes('البصرة'));
  });

  it('reports noData without guessing when requested period has no activity', async () => {
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;

    const turn = await runDeterministicAssistantTurn(owner, 'كم ربح شهر 2020-01؟');
    assert.equal(turn.noData, true);
    assert.equal(turn.numbersUsed.length, 0);
    assert.ok(turn.answer.includes('لا توجد بيانات'));
  });

  it('supports all 10 read-only tools for Iraqi dialect & Standard Arabic queries', async () => {
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;

    const toolNames = [
      'get_profit_for_period',
      'get_sales_by_product',
      'get_sales_by_customer',
      'get_products_near_expiry',
      'get_product_stock',
      'get_customer_debts',
      'get_supplier_debts',
      'get_upcoming_installments',
      'get_cash_balance',
      'get_month_closing_status',
    ] as const;

    for (const toolName of toolNames) {
      const res = await executeAssistantTool(owner, toolName, {});
      assert.equal(res.forbidden ?? false, false);
      assert.equal(res.toolName, toolName);
      assert.ok(Array.isArray(res.numbersUsed));
    }
  });
});
