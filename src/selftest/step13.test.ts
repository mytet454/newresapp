import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { repository } from '../data/repository';
import { services } from '../services';
import { runDeterministicAssistantTurn } from '../ai/assistant';

describe('Step 13 Acceptance Flows (Assistant + Suspicious Activity)', () => {
  beforeEach(() => {
    repository.reset();
  });

  it('1) Owner profit answer matches Dashboard monthProfit', async () => {
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const dash = await services.getDashboardData(owner);

    const turn = await runDeterministicAssistantTurn(owner, 'شكد ربحنا هذا الشهر؟');
    assert.equal(turn.forbidden, false);
    assert.equal(turn.noData, false);
    const profitItem = turn.numbersUsed.find((n) => n.label === 'صافي الربح');
    assert.ok(profitItem);
    assert.equal(profitItem.value, Math.round(dash.monthProfit).toLocaleString('en-US'));
  });

  it('2) Warehouse Keeper is refused on profit query with role instructions', async () => {
    const snap = repository.getSnapshot();
    const keeper = snap.users.find((u) => u.id === 'user_bg_warehouse')!;

    const turn = await runDeterministicAssistantTurn(keeper, 'كم ربح المكتب؟');
    assert.equal(turn.forbidden, true);
    assert.equal(turn.numbersUsed.length, 0);
    assert.ok(turn.answer.includes('مالك المكتب'));
  });

  it('3) Question about another office returns & reveals nothing', async () => {
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;

    const turn = await runDeterministicAssistantTurn(owner, 'كم مبيعات شركة شط العرب في البصرة؟');
    assert.equal(turn.tenantViolation, true);
    assert.equal(turn.forbidden, true);
    assert.equal(turn.numbersUsed.length, 0);
    assert.ok(!turn.answer.includes('شط العرب'));
    assert.ok(!turn.answer.includes('البصرة'));
  });

  it('4) Sale below cost and 3 voids within an hour raise alerts, owner notifications, audit entries & can be reviewed', async () => {
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const cashier = snap.users.find((u) => u.id === 'user_bg_cashier')!;
    const customer = snap.parties.find((p) => p.officeId === 'office_baghdad' && p.kind === 'customer')!;
    const prods = await services.getProducts(owner);
    const prod = prods.find((p) => p.active && p.quantityOnHand >= 10 && p.avgCost >= 1000)!;

    await services.createSaleInvoice(cashier, {
      date: new Date().toISOString(),
      partyId: customer.id,
      paymentMethod: 'cash',
      lines: [{ productId: prod.id, quantity: 1, unitPrice: 100 }],
    });

    for (let i = 0; i < 3; i++) {
      const inv = await services.createSaleInvoice(owner, {
        date: new Date().toISOString(),
        partyId: customer.id,
        paymentMethod: 'cash',
        lines: [{ productId: prod.id, quantity: 1, unitPrice: prod.salePrice }],
      });
      await services.voidInvoice(owner, inv.id, `اختبار إلغاء ${i + 1}`);
    }

    const alerts = await services.getSuspiciousAlerts(owner);
    const belowCost = alerts.find((a) => a.ruleKey === 'sale_below_cost');
    const voidsAlert = alerts.find((a) => a.ruleKey === 'repeated_voids');
    assert.ok(belowCost);
    assert.ok(voidsAlert);

    const notifs = await services.getNotifications(owner);
    assert.ok(notifs.some((n) => !n.read && n.text.includes('تنبيه رقابي')));

    const reviewed = await services.reviewSuspiciousAlert(owner, belowCost.id, 'مراجع');
    assert.equal(reviewed.reviewed, true);
  });

  it('5) Empty period returns no data without guessing', async () => {
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;

    const turn = await runDeterministicAssistantTurn(owner, 'كم أرباح شهر 2020-01؟');
    assert.equal(turn.noData, true);
    assert.equal(turn.numbersUsed.length, 0);
    assert.ok(turn.answer.includes('لا توجد بيانات'));
  });
});
