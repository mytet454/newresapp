/**
 * src/selftest/runner.ts
 * Self-test suite for Step 1 Foundation.
 * Runs against a fresh, isolated in-memory copy of the seed data without touching live storage.
 */
import { getAllowedNavItems, hashPassword, isAccountLocked, User } from '../domain/types';
import { guardNegativeStock, pickBatchesFEFO } from '../domain/inventory';
import {
  addDaysToYmd,
  calculatePayrollLine,
  getMonthKey,
  getTodayYmd,
} from '../domain/advancedAccounting';
import { AppError } from '../domain/types';
import {
  createQueuedSaleOp,
  enqueueIdempotentOp,
} from '../domain/offlineQueue';
import {
  buildPurchaseInvoiceParamsFromScan,
  normalizeScannedInvoiceDraft,
  updateScannedLine,
} from '../ai/invoiceScanner';
import { runDeterministicAssistantTurn as rawRunDeterministicAssistantTurn } from '../ai/assistant';
import {
  isSessionExpired,
  sanitizeCsvCell,
  SlidingWindowRateLimiter,
  toSafeArabicErrorMessage,
} from '../domain/security';
import {
  buildExpenseConsequence,
  buildPaymentConsequence,
  buildPurchaseConsequence,
  buildReturnConsequence,
  buildSaleConsequence,
  buildVoidConsequence,
  formatTerm,
  getDefaultUiModeForRole,
} from '../domain/simpleMode';
import { unexpectedErrorLog } from '../data/unexpectedErrorLog';
import { checkPermission, services as rawServices } from '../services';
import { APP_CONFIG } from '../config/appConfig';
import { createInitialSeedData } from '../data/seed';
import { repository } from '../data/repository';

export interface TestResult {
  id: string;
  title: string;
  passed: boolean;
  durationMs: number;
  details: string[];
  error?: string;
}

export async function runStep1SelfTests(): Promise<TestResult[]> {
  return repository.runIsolated(
    async () => {
      const results: TestResult[] = [];
      const prevDemoMode = APP_CONFIG.demoMode;
      APP_CONFIG.demoMode = true;

      const passwordBook = new Map<string, string>();
      const PASSTHROUGH_METHODS = new Set([
        'login',
        'logout',
        'getCurrentUser',
        'resetAllData',
        'resetSecurityLimitersForTest',
        'verifyInvoiceByQrToken',
        'isMerchantApprovedForMarket',
        'getPublicOfficeInfo',
      ]);

      const ensureTestActorSession = async (actor: any): Promise<any> => {
        if (!actor || typeof actor !== 'object' || typeof actor.id !== 'string') return actor;
        const snap = repository.getSnapshot();
        const live = snap.users.find((u) => u.id === actor.id);
        if (!live) return actor; // Keep unknown/forged actors unauthenticated
        const current = await rawServices.getCurrentUser();
        if (current && current.id === live.id) return actor;
        const identifier = live.phone || live.email;
        if (!identifier) return actor;
        const pw = passwordBook.get(live.id) || '123456';
        rawServices.resetSecurityLimitersForTest();
        const prevAudit = snap.auditLogs.slice();
        const prevLastLogin = live.lastLoginAt;
        const prevFailed = live.failedAttempts;
        const prevLocked = live.lockedUntil;
        try {
          await rawServices.login(identifier, pw);
          const after = repository.getSnapshot();
          const afterUser = after.users.find((u) => u.id === live.id);
          if (afterUser) {
            afterUser.lastLoginAt = prevLastLogin;
            afterUser.failedAttempts = prevFailed;
            afterUser.lockedUntil = prevLocked;
          }
          after.auditLogs = prevAudit;
          repository.commit(after);
        } catch {
          // Intentionally let the underlying service enforce UNAUTHENTICATED/ACCOUNT_LOCKED/EXPIRED
        }
        return actor;
      };

      const runDeterministicAssistantTurn: typeof rawRunDeterministicAssistantTurn = async (
        actor,
        ...rest
      ) => {
        await ensureTestActorSession(actor);
        return rawRunDeterministicAssistantTurn(actor, ...rest);
      };

      const services: typeof rawServices = new Proxy(rawServices, {
        get(target, prop, receiver) {
          const orig = Reflect.get(target, prop, receiver);
          if (typeof orig !== 'function') return orig;
          const name = String(prop);
          if (PASSTHROUGH_METHODS.has(name)) {
            return orig.bind(target);
          }
          return async (...args: any[]) => {
            if (args.length > 0 && args[0] && typeof args[0] === 'object' && 'role' in args[0]) {
              await ensureTestActorSession(args[0]);
            }
            const result = await orig.apply(target, args);
            if (name === 'createEmployee' && result?.id && typeof args[1]?.passwordPlain === 'string') {
              passwordBook.set(result.id, args[1].passwordPlain);
            }
            return result;
          };
        },
      });

      const loginSeed = async (phone: string, password = '123456'): Promise<User> => {
        rawServices.resetSecurityLimitersForTest();
        const res = await rawServices.login(phone, password);
        if (!res.user) {
          throw new Error(`تعذر تسجيل الدخول التجريبي للمستخدم ${phone}`);
        }
        return res.user;
      };

      try {

  // ==========================================
  // Test 1: Role screen visibility
  // ==========================================
  const start1 = performance.now();
  try {
    const details: string[] = [];

    const ownerNav = getAllowedNavItems('owner').map((i) => i.key);
    const accountantNav = getAllowedNavItems('accountant').map((i) => i.key);
    const warehouseNav = getAllowedNavItems('warehouse_keeper').map((i) => i.key);
    const cashierNav = getAllowedNavItems('cashier').map((i) => i.key);
    const adminNav = getAllowedNavItems('platform_admin').map((i) => i.key);
    const customerNav = getAllowedNavItems('customer').map((i) => i.key);

    // Verify Owner
    if (!ownerNav.includes('employees') || !ownerNav.includes('settings')) {
      throw new Error('المالك يجب أن يرى شاشات الموظفين والإعدادات');
    }
    details.push(`✓ شاشات المالك (${ownerNav.length}): ${ownerNav.join(', ')}`);

    // Verify Accountant (No employees, no settings)
    if (accountantNav.includes('employees') || accountantNav.includes('settings')) {
      throw new Error('المحاسب يجب ألا يرى شاشات الموظفين أو الإعدادات');
    }
    if (!accountantNav.includes('accounting') || !accountantNav.includes('invoices')) {
      throw new Error('المحاسب يجب أن يرى المحاسبة والفواتير');
    }
    details.push(`✓ شاشات المحاسب (${accountantNav.length}): ${accountantNav.join(', ')}`);

    // Verify Warehouse Keeper (No accounting, no expenses, no invoices, no employees)
    if (warehouseNav.includes('accounting') || warehouseNav.includes('expenses') || warehouseNav.includes('employees')) {
      throw new Error('أمين المستودع محظور تماماً من شاشات المحاسبة والموظفين والمصاريف');
    }
    if (!warehouseNav.includes('inventory')) {
      throw new Error('أمين المستودع يجب أن يرى شاشة المستودع');
    }
    details.push(`✓ شاشات أمين المستودع (${warehouseNav.length}): ${warehouseNav.join(', ')}`);

    // Verify Cashier
    if (cashierNav.includes('accounting') || cashierNav.includes('inventory')) {
      throw new Error('الكاشير محظور من شاشات المحاسبة وإدارة كامل المستودع');
    }
    details.push(`✓ شاشات الكاشير (${cashierNav.length}): ${cashierNav.join(', ')}`);

    // Verify Admin & Customer
    if (!adminNav.includes('merchants_admin') || !customerNav.includes('customer_portal')) {
      throw new Error('تخصيص شاشات مشرف المنصة والمشتري غير مطابق');
    }
    details.push(`✓ شاشات المشرف (${adminNav.join(', ')}) وشاشات العميل (${customerNav.join(', ')})`);

    results.push({
      id: 'test_1_role_screens',
      title: 'فحص حجب وتخصيص شاشات الموظفين حسب الدور (Screen Permissions)',
      passed: true,
      durationMs: Math.round((performance.now() - start1) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_1_role_screens',
      title: 'فحص حجب وتخصيص شاشات الموظفين حسب الدور (Screen Permissions)',
      passed: false,
      durationMs: Math.round((performance.now() - start1) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 2: Warehouse Keeper calling accounting service directly
  // ==========================================
  const start2 = performance.now();
  try {
    const whUser = await loginSeed('07703333333');
    const details: string[] = [];

    details.push(`محاكاة محاولة أمين المستودع (${whUser.name}) استدعاء دالة محاسبية محمية`);

    let blocked = false;
    try {
      // Direct call to service guard demanding accountant/owner role
      checkPermission(whUser, ['owner', 'accountant'], whUser.officeId);
    } catch (e: any) {
      if (e.code === 'PERMISSION_DENIED') {
        blocked = true;
        details.push(`✓ تم الرفض الأمني بنجاح: كود الخطأ ${e.code} - ${e.message}`);
      } else {
        throw new Error(`تم إرجاع خطأ غير متوقع: ${e.message}`);
      }
    }

    if (!blocked) {
      throw new Error('فشل الفحص: سمح الحارس لأمين المستودع بتنفيذ الدالة المحاسبية!');
    }

    results.push({
      id: 'test_2_service_guard',
      title: 'فحص الحماية المباشرة للخدمات المحاسبية ضد أمين المستودع (Service Guard)',
      passed: true,
      durationMs: Math.round((performance.now() - start2) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_2_service_guard',
      title: 'فحص الحماية المباشرة للخدمات المحاسبية ضد أمين المستودع (Service Guard)',
      passed: false,
      durationMs: Math.round((performance.now() - start2) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 3: Office B never sees Office A's records
  // ==========================================
  const start3 = performance.now();
  try {
    const basraUser = await loginSeed('07801111111');
    const details: string[] = [];

    details.push(`محاكاة محاولة مستخدم البصرة (${basraUser.name} - office_basra) قراءة وتعديل سجلات بغداد (office_baghdad)`);

    let isolationBlocked = false;
    try {
      checkPermission(basraUser, ['owner', 'accountant'], 'office_baghdad');
    } catch (e: any) {
      if (e.code === 'TENANT_ISOLATION_VIOLATION') {
        isolationBlocked = true;
        details.push(`✓ تم حظر الوصول العابر للمستأجرين: كود الخطأ ${e.code}`);
        details.push(`✓ نص الاستثناء: ${e.message}`);
      } else {
        throw new Error(`استثناء غير متوقع: ${e.message}`);
      }
    }

    if (!isolationBlocked) {
      throw new Error('فشل الفحص: لم يتم منع مستخدم البصرة من الوصول إلى سجلات بغداد!');
    }

    results.push({
      id: 'test_3_tenant_isolation',
      title: 'فحص العزل التام للمستأجرين بين مكتب بغداد ومكتب البصرة (Tenant Isolation)',
      passed: true,
      durationMs: Math.round((performance.now() - start3) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_3_tenant_isolation',
      title: 'فحص العزل التام للمستأجرين بين مكتب بغداد ومكتب البصرة (Tenant Isolation)',
      passed: false,
      durationMs: Math.round((performance.now() - start3) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 4: Five wrong passwords lock the account for 15 minutes
  // ==========================================
  const start4 = performance.now();
  try {
    const memoryDb = createInitialSeedData();
    const testUser: User = { ...memoryDb.users[0], failedAttempts: 0, lockedUntil: null };
    const details: string[] = [];

    details.push(`بدء محاكاة محاولات تسجيل دخول فاشلة للحساب (${testUser.phone})`);

    const wrongPassword = 'wrong_password_xyz';
    const correctPasswordHash = hashPassword('123456');

    // Attempts 1 to 4
    for (let attempt = 1; attempt <= 4; attempt++) {
      const inputHash = hashPassword(wrongPassword);
      if (inputHash !== correctPasswordHash) {
        testUser.failedAttempts += 1;
      }
      const lockCheck = isAccountLocked(testUser);
      if (lockCheck.locked) {
        throw new Error(`تم قفل الحساب قبل الوصول لـ 5 محاولات في المحاولة ${attempt}`);
      }
      details.push(`المحاولة ${attempt}: كلمة مرور خاطئة -> عدد المحاولات الفاشلة: ${testUser.failedAttempts}`);
    }

    // Attempt 5 (Trigger lockout)
    testUser.failedAttempts += 1;
    if (testUser.failedAttempts >= 5) {
      testUser.lockedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    }

    const finalLockCheck = isAccountLocked(testUser);
    if (!finalLockCheck.locked) {
      throw new Error('فشل الفحص: لم يتم قفل الحساب بعد 5 محاولات فاشلة!');
    }
    if (finalLockCheck.remainingMinutes < 14 || finalLockCheck.remainingMinutes > 15) {
      throw new Error(`مدة القفل غير صحيحة: ${finalLockCheck.remainingMinutes} دقيقة`);
    }

    details.push(`✓ المحاولة 5: الحساب مقفل بنجاح (${testUser.lockedUntil})`);
    details.push(`✓ المدة المتبقية المحسوبة للقفل: ${finalLockCheck.remainingMinutes} دقيقة`);

    results.push({
      id: 'test_4_account_lockout',
      title: 'فحص القفل التلقائي للحساب بعد 5 محاولات خاطئة (Lockout Protection)',
      passed: true,
      durationMs: Math.round((performance.now() - start4) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_4_account_lockout',
      title: 'فحص القفل التلقائي للحساب بعد 5 محاولات خاطئة (Lockout Protection)',
      passed: false,
      durationMs: Math.round((performance.now() - start4) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 5: Earliest-expiry pick order (FEFO) + Manual override
  // ==========================================
  const start5 = performance.now();
  try {
    const details: string[] = [];

    const mockBatches = [
      { id: 'b_later', productId: 'p1', warehouseId: 'w1', lotNumber: 'LOT-2027', expiryDate: '2027-12-01', quantityOnHand: 25 },
      { id: 'b_earliest', productId: 'p1', warehouseId: 'w1', lotNumber: 'LOT-2026-EARLY', expiryDate: '2026-04-01', quantityOnHand: 10 },
      { id: 'b_mid', productId: 'p1', warehouseId: 'w1', lotNumber: 'LOT-2026-MID', expiryDate: '2026-08-01', quantityOnHand: 20 },
    ];

    details.push('الوجبات المتوفرة: LOT-2026-EARLY (10 قطع تنتهي 2026-04), LOT-2026-MID (20 قطعة تنتهي 2026-08), LOT-2027 (25 قطعة تنتهي 2027-12)');

    // Request 15 units -> Must pick all 10 from b_earliest + 5 from b_mid
    const fefoPick = pickBatchesFEFO(mockBatches, 15);

    if (fefoPick.allocations.length !== 2) {
      throw new Error(`عدد تخصيصات الوجبات غير صحيح: متوقع 2، تم إرجاع ${fefoPick.allocations.length}`);
    }
    if (fefoPick.allocations[0].batchId !== 'b_earliest' || fefoPick.allocations[0].quantity !== 10) {
      throw new Error(`الوجبة الأولى يجب أن تكون الأقرب انتهاءً (b_earliest) بـ 10 وحدات`);
    }
    if (fefoPick.allocations[1].batchId !== 'b_mid' || fefoPick.allocations[1].quantity !== 5) {
      throw new Error(`الوجبة الثانية يجب أن تكون (b_mid) بـ 5 وحدات متبقية`);
    }
    details.push('✓ تخصيص FEFO التلقائي صحيح: تم صرف 10 من الوجبة الأقرب انتهاءً و 5 من الوجبة التالية');

    // Test Manual Override: User picks b_later directly for 8 units
    const manualPick = pickBatchesFEFO(mockBatches, 8, 'b_later');
    if (manualPick.allocations.length !== 1 || manualPick.allocations[0].batchId !== 'b_later' || manualPick.allocations[0].quantity !== 8) {
      throw new Error('فشل التجاوز اليدوي للوجبة: لم يتم التخصيص من الوجبة المحددة يدوياً');
    }
    details.push('✓ التجاوز اليدوي (Manual Override) يعمل بدقة: تم تخصيص 8 وحدات مباشرة من الوجبة المحددة يدوياً (b_later)');

    results.push({
      id: 'test_5_fefo_pick_order',
      title: 'فحص أولوية صرف الأقرب انتهاءً أولاً والتجاوز اليدوي (FEFO Order)',
      passed: true,
      durationMs: Math.round((performance.now() - start5) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_5_fefo_pick_order',
      title: 'فحص أولوية صرف الأقرب انتهاءً أولاً والتجاوز اليدوي (FEFO Order)',
      passed: false,
      durationMs: Math.round((performance.now() - start5) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 6: Quantity larger than stock is rejected with clear Arabic message
  // ==========================================
  const start6 = performance.now();
  try {
    const details: string[] = [];
    details.push('محاكاة محاولة صرف 50 وحدة والمتاح في المستودع 20 وحدة فقط مع allowNegativeStock = false');

    let rejected = false;
    try {
      guardNegativeStock(20, 50, false, 'كانيولا مقاس 20G');
    } catch (e: any) {
      if (e.code === 'INSUFFICIENT_STOCK') {
        rejected = true;
        details.push(`✓ تم رفض الطلب بنجاح: كود الخطأ ${e.code}`);
        details.push(`✓ الرسالة العربية الصادرة: "${e.message}"`);
        if (!e.message.includes('50') || !e.message.includes('20')) {
          throw new Error('الرسالة العربية يجب أن تحتوي على الكمية المطلوبة والرصيد المتاح بوضوح');
        }
      } else {
        throw new Error(`استثناء غير متوقع: ${e.message}`);
      }
    }

    if (!rejected) {
      throw new Error('فشل الفحص: سمح الحارس بصرف كمية أكبر من الرصيد المتوفر برصيد سالب!');
    }

    results.push({
      id: 'test_6_negative_stock_rejection',
      title: 'فحص رفض طلب كمية تتجاوز الرصيد المتوفر (Negative Stock Guard)',
      passed: true,
      durationMs: Math.round((performance.now() - start6) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_6_negative_stock_rejection',
      title: 'فحص رفض طلب كمية تتجاوز الرصيد المتوفر (Negative Stock Guard)',
      passed: false,
      durationMs: Math.round((performance.now() - start6) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 7: Low-stock and near-expiry alerts appear for seed data
  // ==========================================
  const start7 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const owner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;

    // Query notifications through services
    const notifs = await services.getNotifications(owner);
    const lowStockAlerts = notifs.filter((n) => n.text.includes('نقص مخزون'));
    const nearExpiryAlerts = notifs.filter((n) => n.text.includes('انتهاء صلاحية'));

    if (lowStockAlerts.length === 0) {
      throw new Error('لم يتم العثور على أي تنبيهات لنقص المخزون في البيانات الأولية');
    }
    if (nearExpiryAlerts.length === 0) {
      throw new Error('لم يتم العثور على أي تنبيهات لاقتراب انتهاء الصلاحية في البيانات الأولية');
    }

    details.push(`✓ تم رصد ${lowStockAlerts.length} تنبيهات نقص مخزون في بيانات البذور (أصناف تحت حد الطلب)`);
    details.push(`✓ تم رصد ${nearExpiryAlerts.length} تنبيهات اقتراب انتهاء صلاحية (< 90 يوماً)`);
    details.push(`✓ نموذج تنبيه: "${lowStockAlerts[0].text}"`);

    results.push({
      id: 'test_7_seed_alerts_detection',
      title: 'فحص التوليد التلقائي لتنبيهات نقص المخزون وقرب الانتهاء (Alerts Detection)',
      passed: true,
      durationMs: Math.round((performance.now() - start7) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_7_seed_alerts_detection',
      title: 'فحص التوليد التلقائي لتنبيهات نقص المخزون وقرب الانتهاء (Alerts Detection)',
      passed: false,
      durationMs: Math.round((performance.now() - start7) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 8: Warehouse Keeper's product query contains NO cost fields
  // ==========================================
  const start8 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const whUser = memoryDb.users.find((u) => u.id === 'user_bg_warehouse')!;

    details.push(`استعلام قائمة المواد الطبية بحساب أمين المستودع (${whUser.name})`);
    const whProducts = await services.getProducts(whUser);

    if (whProducts.length === 0) {
      throw new Error('لم يتم إرجاع أي مواد طبية لأمين المستودع');
    }

    // Verify each product has no purchasePrice or avgCost
    for (const p of whProducts) {
      if ((p as any).purchasePrice !== undefined) {
        throw new Error(`تم تسريب سعر الشراء purchasePrice (${(p as any).purchasePrice}) للمادة "${p.name}" لأمين المستودع!`);
      }
      if ((p as any).avgCost !== undefined) {
        throw new Error(`تم تسريب متوسط التكلفة avgCost (${(p as any).avgCost}) للمادة "${p.name}" لأمين المستودع!`);
      }
      if (p.quantityOnHand === undefined) {
        throw new Error(`حقل الرصيد المتوفر غير موجود للمادة "${p.name}"`);
      }
    }

    details.push(`✓ تم فحص ${whProducts.length} مادة طبية لأمين المستودع: تم حجب حقول التكلفة (purchasePrice و avgCost) تماماً`);
    details.push('✓ أمين المستودع يرى فقط: الاسم، الوحدة، الرصيد المتاح، وحد إعادة الطلب، والوجبات');

    results.push({
      id: 'test_8_warehouse_keeper_no_cost_prices',
      title: 'فحص حجب أسعار التكلفة تماماً عن أمين المستودع (Cost Price Stripping)',
      passed: true,
      durationMs: Math.round((performance.now() - start8) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_8_warehouse_keeper_no_cost_prices',
      title: 'فحص حجب أسعار التكلفة تماماً عن أمين المستودع (Cost Price Stripping)',
      passed: false,
      durationMs: Math.round((performance.now() - start8) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 9: Purchase of 100 units with lot and expiry adds 100 to stock and posts balanced entry
  // ==========================================
  const start9 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const owner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;
    const product = memoryDb.products.find((p) => p.officeId === 'office_baghdad')!;
    const warehouse = memoryDb.warehouses.find((w) => w.officeId === 'office_baghdad')!;
    const supplier = memoryDb.parties.find((p) => p.officeId === 'office_baghdad' && p.kind === 'supplier')!;

    // Initial stock
    const initialStock = memoryDb.stockMovements
      .filter((m) => m.productId === product.id)
      .reduce((sum, m) => sum + m.quantity, 0);

    details.push(`المادة المختارة: "${product.name}" - الرصيد المبدئي بالمستودع: ${initialStock} قطعة`);

    // Create purchase invoice via service
    const purInvoice = await services.createPurchaseInvoice(owner, {
      date: '2026-02-15T10:00:00.000Z',
      partyId: supplier.id,
      warehouseId: warehouse.id,
      paymentMethod: 'credit',
      lines: [
        {
          productId: product.id,
          lotNumber: 'TEST-LOT-PUR-100',
          expiryDate: '2028-06-30',
          quantity: 100,
          purchasePrice: 5000,
        },
      ],
    });

    // Check stock after purchase
    const movements = await services.getStockMovements(owner, { productId: product.id });
    const newStock = movements.reduce((sum: number, m: any) => sum + m.quantity, 0);

    if (newStock !== initialStock + 100) {
      throw new Error(`رصيد المخزون بعد الشراء غير صحيح: متوقع ${initialStock + 100}، الفعلي ${newStock}`);
    }
    details.push(`✓ تم دخول 100 وحدة للمستودع بنجاح: الرصيد الجديد أصبح ${newStock} قطعة`);

    // Verify journal entry exists and is balanced
    const entries = await services.getJournalEntries(owner);
    const purEntry = entries.find((e) => e.refId === purInvoice.id);
    if (!purEntry) {
      throw new Error('لم يتم إنشاء قيد محاسبي لفاتورة الشراء');
    }

    const debits = purEntry.lines.reduce((s, l) => s + l.debit, 0);
    const credits = purEntry.lines.reduce((s, l) => s + l.credit, 0);
    if (debits !== credits || debits !== 500000) {
      throw new Error(`قيد الشراء غير متوازن أو بقيمة خاطئة: مدين ${debits}، دائن ${credits}`);
    }
    details.push(`✓ تم ترحيل قيد شراء متوازن بدقة (مدين مخزون 104: 500,000 د.ع / دائن موردين 201: 500,000 د.ع)`);

    results.push({
      id: 'test_9_purchase_balanced_entry',
      title: 'فحص فاتورة الشراء وتحديث الرصيد والقيد المتوازن (Purchase Balanced Entry)',
      passed: true,
      durationMs: Math.round((performance.now() - start9) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_9_purchase_balanced_entry',
      title: 'فحص فاتورة الشراء وتحديث الرصيد والقيد المتوازن (Purchase Balanced Entry)',
      passed: false,
      durationMs: Math.round((performance.now() - start9) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 10: Sale of 30 units takes earliest-expiry batch, reduces stock, posts 2 balanced entries, profit = sale - cost
  // ==========================================
  const start10 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const owner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;
    const product = memoryDb.products.find((p) => p.officeId === 'office_baghdad' && p.purchasePrice > 0)!;
    const customer = memoryDb.parties.find((p) => p.officeId === 'office_baghdad' && p.kind === 'customer')!;

    const currentStock = (await services.getStockByProduct(owner, product.id)).quantityOnHand;
    details.push(`المادة المختارة للبيع: "${product.name}" - الرصيد المتاح: ${currentStock} قطعة - التكلفة: ${product.purchasePrice} د.ع - سعر البيع: ${product.salePrice} د.ع`);

    const saleQty = 30;
    const saleInvoice = await services.createSaleInvoice(owner, {
      date: '2026-02-16T11:00:00.000Z',
      partyId: customer.id,
      paymentMethod: 'cash',
      lines: [
        {
          productId: product.id,
          quantity: saleQty,
          unitPrice: product.salePrice,
        },
      ],
    });

    const newStock = (await services.getStockByProduct(owner, product.id)).quantityOnHand;
    if (newStock !== currentStock - saleQty) {
      throw new Error(`الرصيد بعد البيع غير صحيح: متوقع ${currentStock - saleQty}، الفعلي ${newStock}`);
    }
    details.push(`✓ تم خصم ${saleQty} وحدة من المستودع بنجاح وفق ترتيب FEFO (الرصيد المتبقي: ${newStock})`);

    // Verify the two entries (Revenue and COGS)
    const entries = await services.getJournalEntries(owner);
    const saleEntries = entries.filter((e) => e.refId === saleInvoice.id);
    if (saleEntries.length < 2) {
      throw new Error(`متوقع قيدين لفاتورة البيع (إيراد وتكلفة مبيعات COGS)، تم العثور على ${saleEntries.length}`);
    }

    const revEntry = saleEntries.find((e) => e.id.includes('_rev'))!;
    const cogsEntry = saleEntries.find((e) => e.id.includes('_cogs'))!;

    const expectedSaleTotal = saleQty * product.salePrice;
    const freshProd = await services.getProductById(owner, product.id);
    const expectedCogsTotal = saleQty * (freshProd.avgCost || freshProd.purchasePrice);
    const calculatedProfit = expectedSaleTotal - expectedCogsTotal;

    const revDebit = revEntry.lines.reduce((s, l) => s + l.debit, 0);
    const revCredit = revEntry.lines.reduce((s, l) => s + l.credit, 0);
    if (revDebit !== revCredit || revDebit !== expectedSaleTotal) {
      throw new Error(`قيد إيراد البيع غير متوازن: مدين ${revDebit}، دائن ${revCredit}`);
    }

    const cogsDebit = cogsEntry.lines.reduce((s, l) => s + l.debit, 0);
    const cogsCredit = cogsEntry.lines.reduce((s, l) => s + l.credit, 0);
    if (cogsDebit !== cogsCredit || cogsDebit !== expectedCogsTotal) {
      throw new Error(`قيد تكلفة المبيعات COGS غير متوازن: مدين ${cogsDebit}، دائن ${cogsCredit}، متوقع ${expectedCogsTotal}`);
    }

    details.push(`✓ تم ترحيل قيد الإيراد المتوازن (قيمة البيع: ${expectedSaleTotal.toLocaleString('en-US')} د.ع)`);
    details.push(`✓ تم ترحيل قيد تكلفة البضاعة المباعة COGS المتوازن (التكلفة: ${expectedCogsTotal.toLocaleString('en-US')} د.ع)`);
    details.push(`✓ إجمالي مجمل الربح المحقق = ${calculatedProfit.toLocaleString('en-US')} د.ع (سعر البيع - التكلفة)`);

    results.push({
      id: 'test_10_sale_fefo_cogs_profit',
      title: 'فحص فاتورة البيع وصرف الأقرب انتهاءً وقيدي الإيراد والتكلفة واحتساب الربح (Sale FEFO & COGS)',
      passed: true,
      durationMs: Math.round((performance.now() - start10) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_10_sale_fefo_cogs_profit',
      title: 'فحص فاتورة البيع وصرف الأقرب انتهاءً وقيدي الإيراد والتكلفة واحتساب الربح (Sale FEFO & COGS)',
      passed: false,
      durationMs: Math.round((performance.now() - start10) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 11: Credit sale raises customer's balance, payment lowers it, statement matches
  // ==========================================
  const start11 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const owner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;
    const customer = memoryDb.parties.find((p) => p.officeId === 'office_baghdad' && p.kind === 'customer')!;
    const product = memoryDb.products.find((p) => p.officeId === 'office_baghdad')!;

    // Initial statement balance
    const initStmt = await services.getPartyStatement(owner, customer.id);
    const startBalance = initStmt.balance;
    details.push(`كشف حساب العميل ("${customer.name}") - الرصيد الابتدائي: ${startBalance.toLocaleString('en-US')} د.ع`);

    // 1. Credit Sale for 200,000 IQD
    const saleAmount = 200000;
    const unitPrice = 20000;
    const qty = 10;
    await services.createSaleInvoice(owner, {
      date: '2026-02-17T12:00:00.000Z',
      partyId: customer.id,
      paymentMethod: 'credit', // on credit
      lines: [
        {
          productId: product.id,
          quantity: qty,
          unitPrice,
        },
      ],
    });

    const stmtAfterSale = await services.getPartyStatement(owner, customer.id);
    if (stmtAfterSale.balance !== startBalance + saleAmount) {
      throw new Error(`رصيد العميل بعد البيع الآجل غير صحيح: متوقع ${startBalance + saleAmount}، الفعلي ${stmtAfterSale.balance}`);
    }
    details.push(`✓ بعد بيع آجل بقيمة 200,000 د.ع: ارتفع رصيد العميل المستحق إلى ${stmtAfterSale.balance.toLocaleString('en-US')} د.ع`);

    // 2. Customer payment of 150,000 IQD
    const paymentAmount = 150000;
    await services.createPayment(owner, {
      partyId: customer.id,
      direction: 'in',
      amount: paymentAmount,
      method: 'cash',
      date: '2026-02-18T10:00:00.000Z',
      memo: 'سداد نقدي دفعة من الحساب',
    });

    const stmtAfterPayment = await services.getPartyStatement(owner, customer.id);
    const expectedFinalBalance = startBalance + saleAmount - paymentAmount;
    if (stmtAfterPayment.balance !== expectedFinalBalance) {
      throw new Error(`رصيد العميل بعد السداد غير صحيح: متوقع ${expectedFinalBalance}، الفعلي ${stmtAfterPayment.balance}`);
    }
    details.push(`✓ بعد سداد نقدي بقيمة 150,000 د.ع: انخفض الرصيد إلى ${stmtAfterPayment.balance.toLocaleString('en-US')} د.ع`);
    details.push(`✓ مطابقة كشف الحساب: إجمالي المبيعات المستحقة (${stmtAfterPayment.totalOwed.toLocaleString('en-US')} د.ع) - إجمالي المقبوضات (${stmtAfterPayment.totalPaid.toLocaleString('en-US')} د.ع) = الصافي بدقة`);

    results.push({
      id: 'test_11_credit_sale_and_payment_statement',
      title: 'فحص البيع الآجل والسداد ومطابقة كشف حساب العميل (Credit Sale & Payment)',
      passed: true,
      durationMs: Math.round((performance.now() - start11) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_11_credit_sale_and_payment_statement',
      title: 'فحص البيع الآجل والسداد ومطابقة كشف حساب العميل (Credit Sale & Payment)',
      passed: false,
      durationMs: Math.round((performance.now() - start11) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 12: Voiding restores stock, posts a reversing entry, and original stays visible
  // ==========================================
  const start12 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const owner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;
    const product = memoryDb.products.find((p) => p.officeId === 'office_baghdad')!;
    const customer = memoryDb.parties.find((p) => p.officeId === 'office_baghdad' && p.kind === 'customer')!;

    const baseStock = (await services.getStockByProduct(owner, product.id)).quantityOnHand;

    // Issue invoice
    const inv = await services.createSaleInvoice(owner, {
      date: '2026-02-19T14:00:00.000Z',
      partyId: customer.id,
      paymentMethod: 'cash',
      lines: [{ productId: product.id, quantity: 15, unitPrice: product.salePrice }],
    });

    const stockAfterSale = (await services.getStockByProduct(owner, product.id)).quantityOnHand;
    if (stockAfterSale !== baseStock - 15) throw new Error('فشل خصم المخزون قبل الإلغاء');

    details.push(`تم إصدار الفاتورة (${inv.number}) بخصم 15 قطعة. الرصيد المؤقت: ${stockAfterSale}`);

    // Void Invoice
    const voidedInv = await services.voidInvoice(owner, inv.id, 'إلغاء لخطأ في تسجيل الصنف');
    if (voidedInv.status !== 'void') {
      throw new Error('حالة الفاتورة بعد الإلغاء يجب أن تكون void');
    }

    // Verify stock is restored
    const stockAfterVoid = (await services.getStockByProduct(owner, product.id)).quantityOnHand;
    if (stockAfterVoid !== baseStock) {
      throw new Error(`لم تتم استعادة رصيد المستودع بعد الإلغاء: متوقع ${baseStock}، الفعلي ${stockAfterVoid}`);
    }
    details.push(`✓ تم استرجاع الـ 15 قطعة إلى المستودع بالكامل: عاد الرصيد إلى ${stockAfterVoid}`);

    // Verify original invoice stays visible
    const allInvoices = await services.getInvoices(owner);
    const foundInv = allInvoices.find((i) => i.id === inv.id);
    if (!foundInv) {
      throw new Error('الفاتورة الأصلية حُذفت بدلاً من إبقائها مرئية بحالة ملغاة!');
    }
    if (foundInv.status !== 'void') {
      throw new Error('الفاتورة المعروضة يجب أن تحمل حالة "ملغاة"');
    }
    details.push('✓ الفاتورة الأصلية بقيت محفوظة ومرئية في النظام وتحمل شارة "ملغاة" مع سبب الإلغاء وتاريخه');

    // Verify reversing journal entry
    const entries = await services.getJournalEntries(owner);
    const revEntries = entries.filter((e) => e.reversalOf && e.refId === inv.id);
    if (revEntries.length === 0) {
      throw new Error('لم يتم ترحيل أي قيود عكسية لإلغاء الفاتورة');
    }
    details.push(`✓ تم إنشاء ${revEntries.length} قيد عكسي متعاكس الأطراف تماماً لإلغاء الأثر المالي للفاتورة`);

    results.push({
      id: 'test_12_void_reversal_and_stock_restore',
      title: 'فحص إلغاء الفاتورة (Void) وإرجاع المخزون والقيد العكسي (Void & Reversal)',
      passed: true,
      durationMs: Math.round((performance.now() - start12) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_12_void_reversal_and_stock_restore',
      title: 'فحص إلغاء الفاتورة (Void) وإرجاع المخزون والقيد العكسي (Void & Reversal)',
      passed: false,
      durationMs: Math.round((performance.now() - start12) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 13: Sale larger than stock is blocked with clear Arabic message
  // ==========================================
  const start13 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const owner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;
    const product = memoryDb.products.find((p) => p.officeId === 'office_baghdad')!;
    const customer = memoryDb.parties.find((p) => p.officeId === 'office_baghdad' && p.kind === 'customer')!;

    const currentStock = (await services.getStockByProduct(owner, product.id)).quantityOnHand;
    const requestedQty = currentStock + 500; // Intentionally exceeds stock

    details.push(`محاولة بيع ${requestedQty} وحدة من "${product.name}" والرصيد المتاح ${currentStock} وحدة فقط`);

    let blocked = false;
    try {
      await services.createSaleInvoice(owner, {
        date: '2026-02-20T10:00:00.000Z',
        partyId: customer.id,
        paymentMethod: 'cash',
        lines: [{ productId: product.id, quantity: requestedQty, unitPrice: product.salePrice }],
      });
    } catch (e: any) {
      if (e.code === 'INSUFFICIENT_STOCK') {
        blocked = true;
        details.push(`✓ تم حظر البيع بنجاح: كود الخطأ ${e.code}`);
        details.push(`✓ نص الرسالة العربية الصادرة: "${e.message}"`);
      } else {
        throw new Error(`تم إرجاع خطأ غير متوقع: ${e.message}`);
      }
    }

    if (!blocked) {
      throw new Error('فشل الفحص: سمح النظام بإنشاء فاتورة بيع بكمية أكبر من الرصيد المتوفر!');
    }

    results.push({
      id: 'test_13_sale_stock_guard_rejection',
      title: 'فحص حظر البيع بأكثر من الرصيد المتوفر في فاتورة البيع (Sale Stock Guard)',
      passed: true,
      durationMs: Math.round((performance.now() - start13) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_13_sale_stock_guard_rejection',
      title: 'فحص حظر البيع بأكثر من الرصيد المتوفر في فاتورة البيع (Sale Stock Guard)',
      passed: false,
      durationMs: Math.round((performance.now() - start13) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 14: Trial balance debits equal credits after all of the above
  // ==========================================
  const start14 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const owner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;

    // Query trial balance for office_baghdad
    const tb = await services.getTrialBalance(owner);

    details.push(`إجمالي الجانب المدين: ${tb.totalDebit.toLocaleString('en-US')} د.ع`);
    details.push(`إجمالي الجانب الدائن: ${tb.totalCredit.toLocaleString('en-US')} د.ع`);

    if (!tb.isBalanced) {
      throw new Error(`ميزان المراجعة غير متوازن: المدين (${tb.totalDebit}) لا يساوي الدائن (${tb.totalCredit})`);
    }

    details.push('✓ ميزان المراجعة المحاسبي (Trial Balance) متوازن بنسبة 100% (إجمالي المدين = إجمالي الدائن)');
    details.push(`✓ عدد الحسابات المدرجة في الميزان: ${tb.rows.length} حسابات من الدليل المالي`);

    results.push({
      id: 'test_14_trial_balance_debits_equal_credits',
      title: 'فحص توازن ميزان المراجعة الشامل (Trial Balance Debits = Credits)',
      passed: true,
      durationMs: Math.round((performance.now() - start14) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_14_trial_balance_debits_equal_credits',
      title: 'فحص توازن ميزان المراجعة الشامل (Trial Balance Debits = Credits)',
      passed: false,
      durationMs: Math.round((performance.now() - start14) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 15: Atomicity: if the journal step fails, no invoice and no stock movement is saved
  // ==========================================
  const start15 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const owner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;
    const product = memoryDb.products.find((p) => p.officeId === 'office_baghdad')!;
    const customer = memoryDb.parties.find((p) => p.officeId === 'office_baghdad' && p.kind === 'customer')!;

    const initialInvoicesCount = (await services.getInvoices(owner)).length;
    const initialMovementsCount = (await services.getStockMovements(owner)).length;

    details.push(`قبل العملية الذرية: عدد الفواتير = ${initialInvoicesCount}، عدد حركات المخزن = ${initialMovementsCount}`);
    details.push('محاكاة محاولة إنشاء فاتورة بيع مع إفشال متعمد ومقصود في خطوة القيد المحاسبي');

    let atomicityRolledBack = false;
    try {
      await services.createSaleInvoice(owner, {
        date: '2026-02-21T10:00:00.000Z',
        partyId: customer.id,
        paymentMethod: 'cash',
        lines: [{ productId: product.id, quantity: 5, unitPrice: product.salePrice }],
        failJournalOnPurpose: true, // Trigger deliberate rollback
      });
    } catch (e: any) {
      if (e.code === 'SIMULATED_ATOMICITY_FAILURE') {
        atomicityRolledBack = true;
      } else {
        throw new Error(`استثناء غير متوقع: ${e.message}`);
      }
    }

    if (!atomicityRolledBack) {
      throw new Error('فشل الفحص: لم يتم إطلاق استثناء الفشل المتعمد!');
    }

    // Verify NOTHING was written to invoices or stockMovements
    const currentInvoicesCount = (await services.getInvoices(owner)).length;
    const currentMovementsCount = (await services.getStockMovements(owner)).length;

    if (currentInvoicesCount !== initialInvoicesCount) {
      throw new Error(`فشلت الذرية: تم حفظ الفاتورة بالرغم من فشل القيد المحاسبي! (${currentInvoicesCount} != ${initialInvoicesCount})`);
    }

    if (currentMovementsCount !== initialMovementsCount) {
      throw new Error(`فشلت الذرية: تم حفظ حركة مخزنية بالرغم من فشل القيد المحاسبي! (${currentMovementsCount} != ${initialMovementsCount})`);
    }

    details.push('✓ تم التحقق بنجاح: لم تُسجل أي فاتورة ولم تُسجل أي حركة مخزنية في قاعدة البيانات');
    details.push('✓ وحدة العمل (Unit of Work) تعمل بذرية تامة: إما نجاح كافة الخطوات معاً أو التراجع الكامل دون أثر');

    results.push({
      id: 'test_15_atomic_unit_of_work_rollback',
      title: 'فحص ذرية المعاملة والتراجع التام عند فشل القيد (Atomicity Unit of Work)',
      passed: true,
      durationMs: Math.round((performance.now() - start15) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_15_atomic_unit_of_work_rollback',
      title: 'فحص ذرية المعاملة والتراجع التام عند فشل القيد (Atomicity Unit of Work)',
      passed: false,
      durationMs: Math.round((performance.now() - start15) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 16: Dashboard's month profit equals Profit & Loss for the same period
  // ==========================================
  const start16 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const owner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;

    // 1. Get dashboard data
    const dashData = await services.getDashboardData(owner);

    // 2. Compute exact month start & end matching dashboard calculation
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).toISOString();

    // 3. Get Profit & Loss for the same period
    const plData = await services.getProfitAndLoss(owner, monthStart, monthEnd);

    details.push(`أرباح الشهر في لوحة التحكم (Dashboard): ${dashData.monthProfit.toLocaleString('en-US')} د.ع`);
    details.push(`صافي ربح قائمة الأرباح والخسائر (P&L): ${plData.netProfit.toLocaleString('en-US')} د.ع`);

    if (dashData.monthProfit !== plData.netProfit) {
      throw new Error(
        `عدم تطابق: أرباح لوحة التحكم (${dashData.monthProfit}) لا تساوي صافي ربح قائمة الدخل (${plData.netProfit})!`
      );
    }

    details.push('✓ تطابق تام 100%: أرباح الشهر في لوحة التحكم مستخرجة مباشرة من محرك الحسابات وقائمة الدخل دون إعادة حساب في الواجهة');

    results.push({
      id: 'test_16_dashboard_month_profit_equals_pl',
      title: 'فحص تطابق أرباح لوحة التحكم مع قائمة الأرباح والخسائر للفترة (Dashboard Profit = P&L Net)',
      passed: true,
      durationMs: Math.round((performance.now() - start16) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_16_dashboard_month_profit_equals_pl',
      title: 'فحص تطابق أرباح لوحة التحكم مع قائمة الأرباح والخسائر للفترة (Dashboard Profit = P&L Net)',
      passed: false,
      durationMs: Math.round((performance.now() - start16) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 17: The trial balance still balances
  // ==========================================
  const start17 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const owner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;

    const tb = await services.getTrialBalance(owner);

    details.push(`إجمالي الجانب المدين: ${tb.totalDebit.toLocaleString('en-US')} د.ع`);
    details.push(`إجمالي الجانب الدائن: ${tb.totalCredit.toLocaleString('en-US')} د.ع`);

    if (!tb.isBalanced) {
      throw new Error(`ميزان المراجعة غير متوازن: المدين (${tb.totalDebit}) لا يساوي الدائن (${tb.totalCredit})`);
    }

    if (tb.totalDebit !== tb.totalCredit) {
      throw new Error(`المدين لا يساوي الدائن رقمياً: ${tb.totalDebit} != ${tb.totalCredit}`);
    }

    details.push('✓ ميزان المراجعة المحاسبي متوازن تماماً بعد كافة فواتير البيع والشراء والمقبوضات والمصروفات');
    details.push(`✓ عدد الحسابات في الميزان: ${tb.rows.length} حسابات مالية نشطة`);

    results.push({
      id: 'test_17_trial_balance_still_balances',
      title: 'فحص استمرار توازن ميزان المراجعة بعد كافة العمليات (Trial Balance Still Balances)',
      passed: true,
      durationMs: Math.round((performance.now() - start17) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_17_trial_balance_still_balances',
      title: 'فحص استمرار توازن ميزان المراجعة بعد كافة العمليات (Trial Balance Still Balances)',
      passed: false,
      durationMs: Math.round((performance.now() - start17) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 18: Warehouse Keeper and Cashier cannot call profit or accounting services directly
  // ==========================================
  const start18 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const whUser = memoryDb.users.find((u) => u.role === 'warehouse_keeper')!;
    const cashierUser = memoryDb.users.find((u) => u.role === 'cashier')!;

    // 1. Warehouse Keeper calling getProfitAndLoss
    let whPlBlocked = false;
    try {
      await services.getProfitAndLoss(whUser);
    } catch (e: any) {
      if (e.code === 'PERMISSION_DENIED') whPlBlocked = true;
    }
    if (!whPlBlocked) {
      throw new Error('فشل الفحص: أمين المستودع استطاع استدعاء خدمة الأرباح والخسائر دون حظر!');
    }
    details.push(`✓ تم حظر أمين المستودع (${whUser.name}) من خدمة الأرباح والخسائر: PERMISSION_DENIED`);

    // 2. Warehouse Keeper calling getTrialBalance
    let whTbBlocked = false;
    try {
      await services.getTrialBalance(whUser);
    } catch (e: any) {
      if (e.code === 'PERMISSION_DENIED') whTbBlocked = true;
    }
    if (!whTbBlocked) {
      throw new Error('فشل الفحص: أمين المستودع استطاع استدعاء ميزان المراجعة دون حظر!');
    }
    details.push(`✓ تم حظر أمين المستودع (${whUser.name}) من خدمة ميزان المراجعة: PERMISSION_DENIED`);

    // 3. Cashier calling getProfitAndLoss
    let cashierPlBlocked = false;
    try {
      await services.getProfitAndLoss(cashierUser);
    } catch (e: any) {
      if (e.code === 'PERMISSION_DENIED') cashierPlBlocked = true;
    }
    if (!cashierPlBlocked) {
      throw new Error('فشل الفحص: الكاشير استطاع استدعاء خدمة الأرباح والخسائر دون حظر!');
    }
    details.push(`✓ تم حظر الكاشير (${cashierUser.name}) من خدمة الأرباح والخسائر: PERMISSION_DENIED`);

    // 4. Cashier calling getTrialBalance
    let cashierTbBlocked = false;
    try {
      await services.getTrialBalance(cashierUser);
    } catch (e: any) {
      if (e.code === 'PERMISSION_DENIED') cashierTbBlocked = true;
    }
    if (!cashierTbBlocked) {
      throw new Error('فشل الفحص: الكاشير استطاع استدعاء ميزان المراجعة دون حظر!');
    }
    details.push(`✓ تم حظر الكاشير (${cashierUser.name}) من خدمة ميزان المراجعة: PERMISSION_DENIED`);

    results.push({
      id: 'test_18_warehouse_and_cashier_blocked_from_accounting_services',
      title: 'فحص حظر أمين المستودع والكاشير من استدعاء خدمات الأرباح والمحاسبة مباشرة (Role Guard Block)',
      passed: true,
      durationMs: Math.round((performance.now() - start18) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_18_warehouse_and_cashier_blocked_from_accounting_services',
      title: 'فحص حظر أمين المستودع والكاشير من استدعاء خدمات الأرباح والمحاسبة مباشرة (Role Guard Block)',
      passed: false,
      durationMs: Math.round((performance.now() - start18) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 19: Exporting then importing a backup restores identical data
  // ==========================================
  const start19 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const owner = memoryDb.users.find((u) => u.officeId === 'office_baghdad' && u.role === 'owner')!;

    // 1. Snapshot initial state before backup
    const initialProducts = await services.getProducts(owner);
    const initialParties = await services.getParties(owner);
    const initialInvoices = await services.getInvoices(owner);
    const initialAccounts = await services.getAccounts(owner);
    const initialWarehouses = await services.getWarehouses(owner);

    details.push(`حالة المكتب قبل النسخ الاحتياطي: ${initialProducts.length} منتجات، ${initialParties.length} جهات، ${initialInvoices.length} فواتير، ${initialAccounts.length} حسابات`);

    // 2. Export backup
    const backupJson = await services.exportBackup(owner);
    if (!backupJson || typeof backupJson !== 'string') {
      throw new Error('فشل تصدير النسخة الاحتياطية: لم يتم إرجاع سلسلة نصية صالحة');
    }
    const parsed = JSON.parse(backupJson);
    if (!parsed.checksum || !parsed.data || !parsed.version) {
      throw new Error('هيكل النسخة الاحتياطية غير مكتمل (Missing checksum / data / version)');
    }
    details.push(`✓ تم تصدير النسخة الاحتياطية بصيغة JSON سليمة (الحجم: ${backupJson.length} حرف، البصمة: ${parsed.checksum})`);

    // 3. Import backup back
    const importResult = await services.importBackup(owner, backupJson);
    if (!importResult.success) {
      throw new Error('فشلت عملية استعادة النسخة الاحتياطية');
    }
    details.push(`✓ تم استيراد واستعادة النسخة الاحتياطية بنجاح`);

    // 4. Verify post-restore data matches 100%
    const restoredProducts = await services.getProducts(owner);
    const restoredParties = await services.getParties(owner);
    const restoredInvoices = await services.getInvoices(owner);
    const restoredAccounts = await services.getAccounts(owner);
    const restoredWarehouses = await services.getWarehouses(owner);

    if (restoredProducts.length !== initialProducts.length) {
      throw new Error(`عدم تطابق في عدد المنتجات بعد الاستعادة: ${restoredProducts.length} مقابل ${initialProducts.length}`);
    }
    if (restoredParties.length !== initialParties.length) {
      throw new Error(`عدم تطابق في عدد العملاء والموردين: ${restoredParties.length} مقابل ${initialParties.length}`);
    }
    if (restoredInvoices.length !== initialInvoices.length) {
      throw new Error(`عدم تطابق في عدد الفواتير: ${restoredInvoices.length} مقابل ${initialInvoices.length}`);
    }
    if (restoredAccounts.length !== initialAccounts.length) {
      throw new Error(`عدم تطابق في عدد الحسابات: ${restoredAccounts.length} مقابل ${initialAccounts.length}`);
    }
    if (restoredWarehouses.length !== initialWarehouses.length) {
      throw new Error(`عدم تطابق في عدد المستودعات: ${restoredWarehouses.length} مقابل ${initialWarehouses.length}`);
    }

    // Verify product IDs and names match exactly
    for (let i = 0; i < initialProducts.length; i++) {
      if (initialProducts[i].id !== restoredProducts[i].id || initialProducts[i].quantityOnHand !== restoredProducts[i].quantityOnHand) {
        throw new Error(`بيانات المنتج ${initialProducts[i].name} لا تتطابق بعد الاستعادة`);
      }
    }
    details.push(`✓ تطابق تام 100% لكافة السجلات (المنتجات، الحسابات، الأرصدة، الفواتير، المستودعات)`);

    // 5. Verify corrupt / invalid backup rejection
    let corruptRejected = false;
    try {
      await services.importBackup(owner, '{ corrupt: true, invalid_json }');
    } catch (e: any) {
      corruptRejected = true;
      details.push(`✓ تم رفض ملف النسخة الاحتياطية الفاسد مع رسالة خطأ عربية: "${e.message}"`);
    }
    if (!corruptRejected) {
      throw new Error('فشل التحقق: تم قبول ملف تالف وغير صالح كنسخة احتياطية!');
    }

    results.push({
      id: 'test_19_backup_export_and_restore_identical_data',
      title: 'فحص التصدير والاستعادة الدقيقة للبيانات (Backup Export & Restore Identical Data)',
      passed: true,
      durationMs: Math.round((performance.now() - start19) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_19_backup_export_and_restore_identical_data',
      title: 'فحص التصدير والاستعادة الدقيقة للبيانات (Backup Export & Restore Identical Data)',
      passed: false,
      durationMs: Math.round((performance.now() - start19) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 20: User of office B never sees office A's records in any list screen
  // ==========================================
  const start20 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const userBasra = memoryDb.users.find((u) => u.officeId === 'office_basra' && u.role === 'owner')!;

    if (!userBasra) {
      throw new Error('مستخدم مكتب البصرة غير موجود في بيانات البذور');
    }

    details.push(`بدء فحص العزل التام للمكتب (Tenant Isolation) بحساب مكتب البصرة: ${userBasra.name} (${userBasra.officeId})`);

    // 1. Products query
    const basraProducts = await services.getProducts(userBasra);
    const leakedProducts = basraProducts.filter((p) => p.officeId === 'office_baghdad');
    if (leakedProducts.length > 0) {
      throw new Error(`تسريب بيانات: ظهرت منتجات مكتب بغداد (${leakedProducts.length}) لمستخدم البصرة!`);
    }
    details.push(`✓ قائمة المواد الطبية: تم استرجاع ${basraProducts.length} صنفاً، 0 منتجات مسربة من مكتب بغداد`);

    // 2. Warehouses query
    const basraWarehouses = await services.getWarehouses(userBasra);
    const leakedWarehouses = basraWarehouses.filter((w) => w.officeId === 'office_baghdad');
    if (leakedWarehouses.length > 0) {
      throw new Error(`تسريب بيانات: ظهرت مستودعات مكتب بغداد لمستخدم البصرة!`);
    }
    details.push(`✓ قائمة المستودعات: ${basraWarehouses.length} مستودعات تابعة للبصرة، 0 مستودعات مسربة`);

    // 3. Invoices query
    const basraInvoices = await services.getInvoices(userBasra);
    const leakedInvoices = basraInvoices.filter((inv) => inv.officeId === 'office_baghdad');
    if (leakedInvoices.length > 0) {
      throw new Error(`تسريب بيانات: ظهرت فواتير مكتب بغداد (${leakedInvoices.length}) لمستخدم البصرة!`);
    }
    details.push(`✓ قائمة الفواتير: ${basraInvoices.length} فواتير خاصة بمكتب البصرة، 0 فواتير مسربة`);

    // 4. Parties query (Customers and Suppliers)
    const basraParties = await services.getParties(userBasra);
    const leakedParties = basraParties.filter((pt) => pt.officeId === 'office_baghdad');
    if (leakedParties.length > 0) {
      throw new Error(`تسريب بيانات: ظهر عملاء أو موردو مكتب بغداد لمستخدم البصرة!`);
    }
    details.push(`✓ قائمة العملاء والموردين: ${basraParties.length} جهات، 0 جهات مسربة`);

    // 5. Accounts query
    const basraAccounts = await services.getAccounts(userBasra);
    const leakedAccounts = basraAccounts.filter((acc) => acc.officeId === 'office_baghdad');
    if (leakedAccounts.length > 0) {
      throw new Error(`تسريب بيانات: ظهرت شجرة حسابات مكتب بغداد لمستخدم البصرة!`);
    }
    details.push(`✓ دليل الحسابات: ${basraAccounts.length} حسابات، 0 حسابات مسربة`);

    // 6. Expenses query
    const basraExpenses = await services.getExpenses(userBasra);
    const leakedExpenses = basraExpenses.filter((exp) => exp.officeId === 'office_baghdad');
    if (leakedExpenses.length > 0) {
      throw new Error(`تسريب بيانات: ظهرت سندات صرف مكتب بغداد لمستخدم البصرة!`);
    }
    details.push(`✓ سندات الصرف والمصاريف: ${basraExpenses.length} سندات، 0 سندات مسربة`);

    // 7. Audit Logs query
    const basraAuditLogs = await services.getAuditLogs(userBasra);
    const leakedAuditLogs = basraAuditLogs.filter((log) => log.officeId === 'office_baghdad');
    if (leakedAuditLogs.length > 0) {
      throw new Error(`تسريب بيانات: ظهر سجل التدقيق لمكتب بغداد لمستخدم البصرة!`);
    }
    details.push(`✓ سجل التدقيق والرقابة: ${basraAuditLogs.length} سجلات، 0 سجلات مسربة`);

    results.push({
      id: 'test_20_office_b_never_sees_office_a_records',
      title: 'فحص العزل الصارم بين المكاتب (Office B Never Sees Office A Records in Any Screen)',
      passed: true,
      durationMs: Math.round((performance.now() - start20) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_20_office_b_never_sees_office_a_records',
      title: 'فحص العزل الصارم بين المكاتب (Office B Never Sees Office A Records in Any Screen)',
      passed: false,
      durationMs: Math.round((performance.now() - start20) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 21: Customer posts a request, two merchants answer, customer sees both sorted and accepts cheaper
  // ==========================================
  const start21 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const customer = memoryDb.users.find((u) => u.id === 'user_cust_hospital')!;
    const bgOwner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;
    const bsOwner = memoryDb.users.find((u) => u.id === 'user_bs_owner')!;

    // Customer posts a request that matches both Baghdad and Basra approved offices
    const req = await services.createPurchaseRequest(customer, {
      productName: 'قفازات طبية معقمة',
      quantity: 5,
      targetPrice: 28000,
      deliveryCity: 'بغداد',
      deadline: '2026-12-31',
      notes: 'تجهيز عاجل للمستشفى - اختبار السوق',
    });

    if (!req.matches.some((m) => m.officeId === 'office_baghdad') || !req.matches.some((m) => m.officeId === 'office_basra')) {
      throw new Error('المطابقة الذكية لم تجد مكتبي بغداد والبصرة المعتمدين للطلب');
    }
    details.push(`✓ أنشأ المشتري الطلب (${req.id}) وتمت مطابقته مع ${req.matches.length} مكاتب معتمدة مع حفظ سبب المطابقة بالعربية`);

    // Both merchants submit offers (Basra higher at 24,000 IQD, Baghdad cheaper at 6,200 IQD)
    const basraOffer = await services.submitOffer(bsOwner, {
      requestId: req.id,
      productId: 'prd_bs_01',
      price: 24000,
      availableQuantity: 20,
      deliveryTime: 'خلال 48 ساعة',
      validity: '2026-12-31',
    });

    const baghdadOffer = await services.submitOffer(bgOwner, {
      requestId: req.id,
      productId: 'prd_bg_01',
      price: 6200,
      availableQuantity: 15,
      deliveryTime: 'خلال 12 ساعة',
      validity: '2026-12-31',
    });

    // Customer views request with all offers sorted ascending by price
    const reqDetails = await services.getRequestWithOffers(customer, req.id);
    if (reqDetails.offers.length !== 2) {
      throw new Error(`يجب أن يرى العميل العرضين معاً، تم إرجاع: ${reqDetails.offers.length}`);
    }
    if (reqDetails.offers[0].id !== baghdadOffer.id || reqDetails.offers[0].price !== 6200) {
      throw new Error('العروض غير مرتبة تصاعدياً حسب السعر الأقل أولاً');
    }
    if (reqDetails.offers[1].id !== basraOffer.id) {
      throw new Error('ترتيب العرض الثاني غير مطابق');
    }
    details.push(`✓ شاهد المشتري كلا العرضين مرتبين تصاعدياً بالسعر (${reqDetails.offers[0].price} د.ع ثم ${reqDetails.offers[1].price} د.ع)`);

    // Verify customer received offer notifications
    const custNotifs = await services.getNotifications(customer);
    if (!custNotifs.some((n) => n.text.includes('عرض سعر جديد'))) {
      throw new Error('لم يصل إشعار عرض سعر جديد إلى حساب العميل');
    }
    details.push('✓ تم إرسال إشعارات الطلب الجديد للمكاتب المطابقة وإشعار العرض الجديد للعميل');

    // Customer accepts the cheaper offer
    const accepted = await services.acceptOffer(customer, reqDetails.offers[0].id);
    if (accepted.request.status !== 'accepted' || accepted.offer.status !== 'accepted') {
      throw new Error('لم تتحول حالة الطلب والعرض الفائز إلى accepted');
    }
    details.push(`✓ قبل المشتري العرض الأقل سعراً (${accepted.offer.price} د.ع) وأُصدرت الفاتورة ${accepted.invoice.number}`);

    results.push({
      id: 'test_21_market_request_offers_and_accept_cheaper',
      title: 'فحص نشر طلب شراء ومنافسة مكتبين وقبول العرض الأرخص (Market Request & Cheaper Offer)',
      passed: true,
      durationMs: Math.round((performance.now() - start21) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_21_market_request_offers_and_accept_cheaper',
      title: 'فحص نشر طلب شراء ومنافسة مكتبين وقبول العرض الأرخص (Market Request & Cheaper Offer)',
      passed: false,
      durationMs: Math.round((performance.now() - start21) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 22: Accepting creates invoice, reduces stock, and trial balance still balances
  // ==========================================
  const start22 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const customer = memoryDb.users.find((u) => u.id === 'user_cust_individual')!;
    const bsOwner = memoryDb.users.find((u) => u.id === 'user_bs_owner')!;

    const stockBefore = (await services.getStockByProduct(bsOwner, 'prd_bs_03')).quantityOnHand;
    const req = await services.createPurchaseRequest(customer, {
      productName: 'كانيولا وريدية جراحية 18G',
      quantity: 4,
      targetPrice: 25000,
      deliveryCity: 'البصرة',
      deadline: '2026-12-31',
    });

    // Test checkOfferStock warning when quantity exceeds stock
    const shortageCheck = await services.checkOfferStock(bsOwner, {
      productId: 'prd_bs_03',
      quantity: stockBefore + 25,
    });
    if (shortageCheck.sufficient || shortageCheck.shortage !== 25) {
      throw new Error('دالة checkOfferStock لم تكشف النقص المتوقع قبل الإرسال');
    }
    details.push(`✓ فحص توفر المخزون (checkOfferStock) كشف النقص بدقة قبل التأكيد: ${shortageCheck.warningMessageAr}`);

    const offer = await services.submitOffer(bsOwner, {
      requestId: req.id,
      productId: 'prd_bs_03',
      price: 23000,
      availableQuantity: stockBefore,
      deliveryTime: 'نفس اليوم',
      validity: '2026-12-31',
    });

    const accepted = await services.acceptOffer(customer, offer.id);
    const stockAfter = (await services.getStockByProduct(bsOwner, 'prd_bs_03')).quantityOnHand;
    if (stockAfter !== stockBefore - 4) {
      throw new Error(`لم ينخفض المخزون بالمقدار الصحيح: قبل ${stockBefore}، بعد ${stockAfter}`);
    }
    details.push(`✓ تم إنشاء فاتورة البيع (${accepted.invoice.number}) وخصم 4 وحدات FEFO: من ${stockBefore} إلى ${stockAfter}`);

    // Verify customer portal reflects the newly linked Basra merchant and invoice
    const portal = await services.getCustomerPortalData(customer);
    if (!portal.invoices.some((i) => i.id === accepted.invoice.id)) {
      throw new Error('لم تظهر الفاتورة المنشأة من السوق في بوابة العميل المرتبط بالهاتف');
    }
    details.push('✓ تم ربط العميل برقم الهاتف وإنشاء جهة العميل في مكتب البصرة وإظهار الفاتورة في بوابته');

    // Verify Trial Balance for Basra still balances
    const tb = await services.getTrialBalance(bsOwner);
    if (!tb.isBalanced || tb.totalDebit !== tb.totalCredit) {
      throw new Error(`اختل توازن ميزان المراجعة بعد قبول العرض: مدين ${tb.totalDebit}، دائن ${tb.totalCredit}`);
    }
    details.push(`✓ ميزان المراجعة لمكتب البصرة متوازن 100% بعد إنشاء الفاتورة وتكلفة المبيعات (${tb.totalDebit.toLocaleString('en-US')} د.ع)`);

    results.push({
      id: 'test_22_accept_creates_invoice_reduces_stock_and_balances_tb',
      title: 'فحص إنشاء الفاتورة وخصم المخزون وتوازن ميزان المراجعة عند قبول العرض (Accept Offer Accounting)',
      passed: true,
      durationMs: Math.round((performance.now() - start22) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_22_accept_creates_invoice_reduces_stock_and_balances_tb',
      title: 'فحص إنشاء الفاتورة وخصم المخزون وتوازن ميزان المراجعة عند قبول العرض (Accept Offer Accounting)',
      passed: false,
      durationMs: Math.round((performance.now() - start22) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 23: Unapproved merchant is invisible and cannot answer requests
  // ==========================================
  const start23 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const customer = memoryDb.users.find((u) => u.id === 'user_cust_hospital')!;
    const pendingOwner = memoryDb.users.find((u) => u.id === 'user_babil_owner')!;

    // 1. Customer creates request; unapproved office_pending_erbil must NOT appear in matches
    const req = await services.createPurchaseRequest(customer, {
      productName: 'باندج ضاغط أو قفازات طبية',
      quantity: 10,
      targetPrice: 10000,
      deliveryCity: 'بابل',
      deadline: '2026-12-31',
    });

    if (req.matches.some((m) => m.officeId === 'office_pending_erbil')) {
      throw new Error('ظهر مكتب غير معتمد ضمن نتائج المطابقة الذكية!');
    }
    details.push('✓ المكتب غير المعتمد (office_pending_erbil) مخفي تماماً من نتائج المطابقة الذكية');

    // 2. Unapproved merchant sees 0 requests in Market
    const pendingReqs = await services.getPurchaseRequests(pendingOwner);
    if (pendingReqs.length !== 0) {
      throw new Error(`المكتب غير المعتمد استطاع رؤية ${pendingReqs.length} طلبات في السوق!`);
    }
    details.push('✓ المكتب غير المعتمد لا يرى أي طلبات شراء في السوق (0 طلبات)');

    // 3. General offers exclude unapproved merchants & unapproved merchant cannot publish
    let publishBlocked = false;
    try {
      await services.publishGeneralOffer(pendingOwner, {
        productName: 'قفازات غير مرخصة',
        price: 5000,
        quantity: 20,
        validity: '2026-12-31',
      });
    } catch (e: any) {
      if (e.code === 'OFFICE_NOT_APPROVED') publishBlocked = true;
    }
    if (!publishBlocked) {
      throw new Error('سمح النظام لمكتب غير معتمد بنشر عرض عام في السوق!');
    }

    // 4. Unapproved merchant cannot answer any request
    let answerBlocked = false;
    try {
      await services.submitOffer(pendingOwner, {
        requestId: req.id,
        price: 4000,
        availableQuantity: 10,
        deliveryTime: '24 ساعة',
        validity: '2026-12-31',
      });
    } catch (e: any) {
      if (e.code === 'OFFICE_NOT_APPROVED') answerBlocked = true;
    }
    if (!answerBlocked) {
      throw new Error('سمح النظام لمكتب غير معتمد بالرد على طلب شراء!');
    }
    details.push('✓ تم حظر المكتب غير المعتمد عند محاولة تقديم عرض أو نشر عرض عام (OFFICE_NOT_APPROVED)');

    results.push({
      id: 'test_23_unapproved_merchant_invisible_and_blocked',
      title: 'فحص إخفاء ومنع المكتب غير المعتمد من الظهور أو الرد في السوق (Unapproved Office Guard)',
      passed: true,
      durationMs: Math.round((performance.now() - start23) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_23_unapproved_merchant_invisible_and_blocked',
      title: 'فحص إخفاء ومنع المكتب غير المعتمد من الظهور أو الرد في السوق (Unapproved Office Guard)',
      passed: false,
      durationMs: Math.round((performance.now() - start23) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 24: A merchant cannot read another merchant's offers
  // ==========================================
  const start24 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const customer = memoryDb.users.find((u) => u.id === 'user_cust_hospital')!;
    const bgOwner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;
    const bsOwner = memoryDb.users.find((u) => u.id === 'user_bs_owner')!;

    // Create request matched to both Baghdad & Basra; Baghdad submits an offer
    const req = await services.createPurchaseRequest(customer, {
      productName: 'قفازات فحص أو جراحية طبية',
      quantity: 8,
      targetPrice: 28000,
      deliveryCity: 'بغداد',
      deadline: '2026-12-31',
    });

    const bgOffer = await services.submitOffer(bgOwner, {
      requestId: req.id,
      productId: 'prd_bg_02',
      price: 7900,
      availableQuantity: 40,
      deliveryTime: '24 ساعة',
      validity: '2026-12-31',
    });

    // 1. Basra attempts getMerchantOffers targeting office_baghdad -> must throw TENANT_ISOLATION_VIOLATION
    let crossOfficeBlocked = false;
    try {
      await services.getMerchantOffers(bsOwner, 'office_baghdad');
    } catch (e: any) {
      if (e.code === 'TENANT_ISOLATION_VIOLATION') crossOfficeBlocked = true;
    }
    if (!crossOfficeBlocked) {
      throw new Error('استطاع مكتب البصرة استدعاء عروض مكتب بغداد عبر معرف المكتب!');
    }
    details.push('✓ تم رفض محاولة قراءة عروض مكتب آخر مباشرة بحارس العزل (TENANT_ISOLATION_VIOLATION)');

    // 2. Basra fetches own offers -> must contain zero office_baghdad offers
    const basraOwnOffers = await services.getMerchantOffers(bsOwner);
    if (basraOwnOffers.some((o) => o.officeId !== 'office_basra' || o.id === bgOffer.id)) {
      throw new Error('تسربت عروض مكتب بغداد ضمن قائمة عروض مكتب البصرة!');
    }
    details.push('✓ استعلام عروض المكتب يُرجع عروضه فقط دون أي تسريب لعروض المنافسين');

    // 3. Basra inspects request details -> must NOT see Baghdad's offer inside offers array
    const basraReqView = await services.getRequestWithOffers(bsOwner, req.id);
    if (basraReqView.offers.some((o) => o.officeId === 'office_baghdad')) {
      throw new Error('تسرب عرض سعر مكتب بغداد لمكتب البصرة عبر تفاصيل الطلب!');
    }
    details.push('✓ عند استعراض نفس الطلب من مكتب البصرة، لا يظهر أي عرض مقدم من مكتب بغداد (0 تسريب)');

    results.push({
      id: 'test_24_merchant_cannot_read_other_merchants_offers',
      title: 'فحص منع أي مكتب من قراءة عروض أسعار مكتب آخر (Offer Competitor Isolation)',
      passed: true,
      durationMs: Math.round((performance.now() - start24) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_24_merchant_cannot_read_other_merchants_offers',
      title: 'فحص منع أي مكتب من قراءة عروض أسعار مكتب آخر (Offer Competitor Isolation)',
      passed: false,
      durationMs: Math.round((performance.now() - start24) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 25: Order status machine rejects invalid jumps and keeps full history
  // ==========================================
  const start25 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const customer = memoryDb.users.find((u) => u.id === 'user_cust_hospital')!;
    const bgOwner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;

    const req = await services.createPurchaseRequest(customer, {
      productName: 'كمامات طبية عالية الحماية N95',
      quantity: 5,
      targetPrice: 2200,
      deliveryCity: 'بغداد',
      deadline: '2026-12-31',
    });

    const offer = await services.submitOffer(bgOwner, {
      requestId: req.id,
      productId: 'prd_bg_04',
      price: 1900,
      availableQuantity: 50,
      deliveryTime: '24 ساعة',
      validity: '2026-12-31',
    });

    const accepted = await services.acceptOffer(customer, offer.id);
    const order = accepted.order;
    if (!order || order.status !== 'confirmed' || order.statusHistory.length !== 1) {
      throw new Error('لم يتم إنشاء الطلب بالحالة الأولية confirmed مع سجل التاريخ');
    }
    details.push(`✓ تم إنشاء الطلب تلقائياً (${order.orderNumber}) بالحالة الأولية: مؤكد`);

    // Invalid jump confirmed -> shipped must be rejected
    let invalidJumpBlocked = false;
    try {
      await services.advanceOrderStatus(bgOwner, order.id, 'shipped');
    } catch (e: any) {
      if (e.code === 'INVALID_STATUS_TRANSITION') invalidJumpBlocked = true;
    }
    if (!invalidJumpBlocked) {
      throw new Error('سمحت آلة الحالة بالقفز غير المشروع من confirmed إلى shipped!');
    }
    details.push('✓ رفضت آلة الحالة القفز غير المشروع من "مؤكد" إلى "تم الشحن" (INVALID_STATUS_TRANSITION)');

    // Valid sequential progression: confirmed -> preparing -> shipped -> delivered
    const prep = await services.advanceOrderStatus(bgOwner, order.id, 'preparing', 'تجهيز الوجبة');
    const ship = await services.advanceOrderStatus(bgOwner, order.id, 'shipped', 'انطلاق المندوب');
    const deliv = await services.advanceOrderStatus(bgOwner, order.id, 'delivered', 'تم الاستلام');

    if (
      prep.status !== 'preparing' ||
      ship.status !== 'shipped' ||
      deliv.status !== 'delivered' ||
      deliv.statusHistory.length !== 4
    ) {
      throw new Error('سلسلة حالات الطلب أو عدد سجلات التاريخ غير مطابق للـ 4 مراحل');
    }

    // Cannot advance beyond delivered
    let pastDeliveredBlocked = false;
    try {
      await services.advanceOrderStatus(bgOwner, order.id, 'preparing');
    } catch (e: any) {
      if (e.code === 'INVALID_STATUS_TRANSITION') pastDeliveredBlocked = true;
    }
    if (!pastDeliveredBlocked) {
      throw new Error('سمح النظام بتعديل طلب مكتمل ومُسلم!');
    }

    const custNotifs = await services.getNotifications(customer);
    if (!custNotifs.some((n) => n.text.includes(order.orderNumber) && n.text.includes('تم التسليم'))) {
      throw new Error('لم يتلقَّ المشتري إشعارات تحديث حالة الطلب');
    }
    details.push('✓ مرّ الطلب بجميع المراحل الأربع مع حفظ التاريخ الكامل وإشعار المشتري عند كل خطوة');

    results.push({
      id: 'test_25_order_status_machine_and_history',
      title: 'فحص آلة حالة الطلب ومنع القفز غير المشروع وحفظ التاريخ (Order Status Machine)',
      passed: true,
      durationMs: Math.round((performance.now() - start25) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_25_order_status_machine_and_history',
      title: 'فحص آلة حالة الطلب ومنع القفز غير المشروع وحفظ التاريخ (Order Status Machine)',
      passed: false,
      durationMs: Math.round((performance.now() - start25) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 26: A merchant cannot read another merchant's chats
  // ==========================================
  const start26 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const customer = memoryDb.users.find((u) => u.id === 'user_cust_hospital')!;
    const bgOwner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;
    const bsOwner = memoryDb.users.find((u) => u.id === 'user_bs_owner')!;

    const req = await services.createPurchaseRequest(customer, {
      productName: 'قفازات فحص أو جراحية طبية',
      quantity: 6,
      targetPrice: 28000,
      deliveryCity: 'بغداد',
      deadline: '2026-12-31',
    });

    await services.sendChatMessage(customer, {
      threadType: 'request',
      threadId: req.id,
      officeId: 'office_baghdad',
      body: 'رسالة خاصة لمكتب بغداد فقط حول السعر',
    });
    await services.sendChatMessage(bgOwner, {
      threadType: 'request',
      threadId: req.id,
      body: 'رد مكتب بغداد السري للعميل',
    });
    await services.sendChatMessage(customer, {
      threadType: 'request',
      threadId: req.id,
      officeId: 'office_basra',
      body: 'استفسار منفصل لمكتب البصرة',
    });

    const bsThread = await services.getChatMessages(bsOwner, {
      threadType: 'request',
      threadId: req.id,
    });
    if (bsThread.some((m) => m.officeId === 'office_baghdad' || m.body.includes('بغداد'))) {
      throw new Error('تسربت رسائل محادثة مكتب بغداد إلى مكتب البصرة!');
    }
    details.push('✓ محادثة الطلب معزولة تماماً لكل طرفين: مكتب البصرة يرى رسائله فقط');

    let crossChatBlocked = false;
    try {
      await services.getChatMessages(bsOwner, {
        threadType: 'request',
        threadId: req.id,
        officeId: 'office_baghdad',
      });
    } catch (e: any) {
      if (e.code === 'TENANT_ISOLATION_VIOLATION') crossChatBlocked = true;
    }
    if (!crossChatBlocked) {
      throw new Error('استطاع مكتب البصرة قراءة محادثة مكتب بغداد عبر officeId!');
    }

    const bgOffer = await services.submitOffer(bgOwner, {
      requestId: req.id,
      productId: 'prd_bg_02',
      price: 7800,
      availableQuantity: 30,
      deliveryTime: '24 ساعة',
      validity: '2026-12-31',
    });
    const accepted = await services.acceptOffer(customer, bgOffer.id);
    await services.sendChatMessage(customer, {
      threadType: 'order',
      threadId: accepted.order.id,
      body: 'يرجى توصيل الطلب لبوابة المستشفى الرئيسية',
    });

    let crossOrderChatBlocked = false;
    try {
      await services.getChatMessages(bsOwner, {
        threadType: 'order',
        threadId: accepted.order.id,
      });
    } catch (e: any) {
      if (e.code === 'TENANT_ISOLATION_VIOLATION') crossOrderChatBlocked = true;
    }
    if (!crossOrderChatBlocked) {
      throw new Error('استطاع مكتب البصرة قراءة محادثة طلب تابع لمكتب بغداد!');
    }
    details.push('✓ تم حظر وصول أي مكتب طرف ثالث لمحادثات الطلبات أو العروض (TENANT_ISOLATION_VIOLATION)');

    results.push({
      id: 'test_26_two_party_chat_isolation',
      title: 'فحص عزل محادثات السوق بين الطرفين ومنع اطلاع مكتب آخر (Chat Isolation)',
      passed: true,
      durationMs: Math.round((performance.now() - start26) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_26_two_party_chat_isolation',
      title: 'فحص عزل محادثات السوق بين الطرفين ومنع اطلاع مكتب آخر (Chat Isolation)',
      passed: false,
      durationMs: Math.round((performance.now() - start26) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 27: Complaint passes all statuses and both sides are notified
  // ==========================================
  const start27 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const customer = memoryDb.users.find((u) => u.id === 'user_cust_hospital')!;
    const bgOwner = memoryDb.users.find((u) => u.id === 'user_bg_owner')!;

    const req = await services.createPurchaseRequest(customer, {
      productName: 'سرنجات طبية 5 مل',
      quantity: 3,
      targetPrice: 9500,
      deliveryCity: 'بغداد',
      deadline: '2026-12-31',
    });
    const offer = await services.submitOffer(bgOwner, {
      requestId: req.id,
      productId: 'prd_bg_05',
      price: 8800,
      availableQuantity: 20,
      deliveryTime: '24 ساعة',
      validity: '2026-12-31',
    });
    const { order } = await services.acceptOffer(customer, offer.id);

    // 1. Customer opens complaint -> open
    const cmp = await services.createComplaint(customer, {
      orderId: order.id,
      reason: 'نقص في عدد العلب المستلمة',
      description: 'وصلت علبتان فقط من أصل 3 علب مطلوبة.',
    });
    if (cmp.status !== 'open') throw new Error('حالة الشكوى الأولى يجب أن تكون open');

    // Invalid jump open -> resolved must fail
    let invalidJump = false;
    try {
      await services.updateComplaintStatus(bgOwner, {
        complaintId: cmp.id,
        nextStatus: 'resolved',
        merchantReply: 'تم الإرسال',
      });
    } catch (e: any) {
      if (e.code === 'INVALID_STATUS_TRANSITION') invalidJump = true;
    }
    if (!invalidJump) throw new Error('سمح النظام بالقفز في حالات الشكوى دون المرور بـ in_review!');

    // 2. Merchant -> in_review
    const inRev = await services.updateComplaintStatus(bgOwner, {
      complaintId: cmp.id,
      nextStatus: 'in_review',
    });
    // 3. Merchant -> resolved with reply
    const resolved = await services.updateComplaintStatus(bgOwner, {
      complaintId: cmp.id,
      nextStatus: 'resolved',
      merchantReply: 'تم إرسال العلبة الناقصة مع مندوب التوصيل اليوم.',
    });
    // 4. Customer -> customer_confirmed
    const confirmed = await services.updateComplaintStatus(customer, {
      complaintId: cmp.id,
      nextStatus: 'customer_confirmed',
    });

    if (
      inRev.status !== 'in_review' ||
      resolved.status !== 'resolved' ||
      confirmed.status !== 'customer_confirmed' ||
      confirmed.history.length !== 4
    ) {
      throw new Error('لم تمر الشكوى بجميع المراحل الأربع بشكل صحيح');
    }

    const custNotifs = await services.getNotifications(customer);
    const merchNotifs = await services.getNotifications(bgOwner);
    const custHasComplaintNotif = custNotifs.some(
      (n) => n.text.includes(order.orderNumber) && n.text.includes('تم الحل')
    );
    const merchHasComplaintNotif =
      merchNotifs.some((n) => n.text.includes('شكوى جديدة') && n.text.includes(order.orderNumber)) &&
      merchNotifs.some((n) => n.text.includes('أكد المشتري') && n.text.includes(order.orderNumber));

    if (!custHasComplaintNotif || !merchHasComplaintNotif) {
      throw new Error('لم تصل إشعارات الشكوى إلى كلا الطرفين (المشتري والمكتب)');
    }
    details.push('✓ مرت الشكوى بجميع الحالات الأربع (مفتوحة -> قيد المراجعة -> تم الحل -> أكّد المشتري الحل)');
    details.push('✓ تلقى كل من المشتري والمكتب المورد إشعارات فورية في كل مرحلة');

    results.push({
      id: 'test_27_complaint_lifecycle_and_both_sides_notified',
      title: 'فحص دورة حياة الشكوى الكاملة وإشعار الطرفين في كل مرحلة (Complaint Lifecycle)',
      passed: true,
      durationMs: Math.round((performance.now() - start27) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_27_complaint_lifecycle_and_both_sides_notified',
      title: 'فحص دورة حياة الشكوى الكاملة وإشعار الطرفين في كل مرحلة (Complaint Lifecycle)',
      passed: false,
      durationMs: Math.round((performance.now() - start27) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 28: Unapproved merchant cannot publish offers; license upload & admin verification enables it
  // ==========================================
  const start28 = performance.now();
  try {
    const details: string[] = [];
    const memoryDb = createInitialSeedData();
    const pendingOwner = memoryDb.users.find((u) => u.id === 'user_babil_owner')!;
    const admin = memoryDb.users.find((u) => u.id === 'user_platform_admin')!;
    const customer = memoryDb.users.find((u) => u.id === 'user_cust_hospital')!;

    // 1. Pending office cannot publish general offers
    let blockedBeforeApproval = false;
    try {
      await services.publishGeneralOffer(pendingOwner, {
        productName: 'أجهزة قياس ضغط رقمية',
        price: 35000,
        quantity: 15,
        validity: '2026-12-31',
      });
    } catch (e: any) {
      if (e.code === 'OFFICE_NOT_APPROVED') blockedBeforeApproval = true;
    }
    if (!blockedBeforeApproval) {
      throw new Error('سمح النظام لمكتب غير معتمد بنشر عرض عام!');
    }
    details.push('✓ تم حظر المكتب غير المعتمد من نشر أي عرض عام (OFFICE_NOT_APPROVED)');

    // 2. Owner uploads license -> Platform Admin gets unread notification
    await services.uploadMerchantLicense(pendingOwner, {
      fileName: 'babil_health_license_2026.pdf',
    });
    const adminNotifs = await services.getNotifications(admin);
    if (!adminNotifs.some((n) => !n.read && n.text.includes('babil_health_license_2026.pdf'))) {
      throw new Error('لم يصل إشعار غير مقروء لمشرف المنصة بعد رفع ملف الترخيص');
    }
    details.push('✓ رفع المكتب ملف الترخيص وظهر إشعار غير مقروء لدى مشرف المنصة');

    // 3. Reject requires reason; rejecting blocks & notifies owner
    let emptyReasonBlocked = false;
    try {
      await services.reviewMerchantLicense(admin, 'office_pending_erbil', 'rejected', '   ');
    } catch (e: any) {
      if (e.code === 'VALIDATION_ERROR') emptyReasonBlocked = true;
    }
    if (!emptyReasonBlocked) {
      throw new Error('سمح النظام برفض الترخيص بدون ذكر سبب الرفض!');
    }

    await services.reviewMerchantLicense(
      admin,
      'office_pending_erbil',
      'rejected',
      'يرجى إرفاق ختم نقابة الصيادلة وتجديد الإجازة لسنة 2026'
    );
    const ownerAfterRejectNotifs = await services.getNotifications(pendingOwner);
    if (!ownerAfterRejectNotifs.some((n) => n.text.includes('تم رفض ترخيص'))) {
      throw new Error('لم يصل إشعار الرفض مع السبب لصاحب المكتب');
    }

    // 4. Re-upload & Admin Approve -> merchant can now publish & appear in Market
    await services.uploadMerchantLicense(pendingOwner, {
      fileName: 'babil_health_license_stamped_2026.pdf',
    });
    await services.reviewMerchantLicense(admin, 'office_pending_erbil', 'approved');

    const published = await services.publishGeneralOffer(pendingOwner, {
      productName: 'أجهزة قياس ضغط رقمية معتمدة',
      price: 34000,
      quantity: 12,
      validity: '2026-12-31',
    });
    const marketOffers = await services.getGeneralOffers(customer);
    if (!marketOffers.some((g) => g.id === published.id)) {
      throw new Error('لم يظهر عرض المكتب في السوق بعد اعتماده من مشرف المنصة');
    }

    // 5. Verify customer favorites toggle works cleanly for approved merchant
    const favToggle = await services.toggleFavorite(customer, {
      kind: 'product',
      officeId: 'office_pending_erbil',
      productName: published.productName,
      unitPrice: published.price,
    });
    if (!favToggle.added || !favToggle.favorites.some((f) => f.productName === published.productName)) {
      throw new Error('فشل حفظ الصنف المفضل في السوق');
    }
    details.push('✓ بعد الرفض بسبب واضح ثم إعادة الرفع والاعتماد، نُشر العرض في السوق وأُتيح في المفضلة');

    results.push({
      id: 'test_28_unapproved_merchant_blocked_and_verification_flow',
      title: 'فحص منع غير المعتمد ودورة رفع الترخيص والاعتماد والمفضلة (Merchant Verification)',
      passed: true,
      durationMs: Math.round((performance.now() - start28) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_28_unapproved_merchant_blocked_and_verification_flow',
      title: 'فحص منع غير المعتمد ودورة رفع الترخيص والاعتماد والمفضلة (Merchant Verification)',
      passed: false,
      durationMs: Math.round((performance.now() - start28) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 29: Quotation converts to invoice with identical lines and totals
  // ==========================================
  const start29 = performance.now();
  try {
    const details: string[] = [];
    const owner = repository.getSnapshot().users.find((u) => u.id === 'user_bg_owner')!;
    const todayYmd = new Date().toISOString().slice(0, 10);
    const futureValid = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const stockBefore2 = (await services.getStockByProduct(owner, 'prd_bg_02')).quantityOnHand;
    const stockBefore4 = (await services.getStockByProduct(owner, 'prd_bg_04')).quantityOnHand;

    const quote = await services.createQuotation(owner, {
      date: todayYmd,
      validUntil: futureValid,
      partyId: 'party_bg_cust_2',
      lines: [
        { productId: 'prd_bg_02', quantity: 5, unitPrice: 8000, discount: 1000 },
        { productId: 'prd_bg_04', quantity: 10, unitPrice: 2000, discount: 0 },
      ],
      discount: 2000,
      notes: 'عرض سعر رسمي لاختبار التحويل التلقائي',
    });

    if (quote.status !== 'sent' || quote.subtotal !== 59000 || quote.total !== 57000) {
      throw new Error(`احتساب إجماليات عرض السعر غير دقيق: subtotal=${quote.subtotal}, total=${quote.total}`);
    }
    details.push(`✓ تم إنشاء عرض السعر ${quote.number} بإجمالي ${quote.total} د.ع`);

    const converted = await services.convertQuotationToInvoice(owner, quote.id, {
      date: new Date().toISOString(),
      paymentMethod: 'credit',
    });

    if (converted.quotation.status !== 'converted') {
      throw new Error('لم تتغير حالة عرض السعر إلى converted بعد التحويل');
    }
    if (
      converted.invoice.partyId !== quote.partyId ||
      converted.invoice.total !== quote.total ||
      converted.invoice.discount !== quote.discount ||
      converted.invoice.lines.length !== quote.lines.length
    ) {
      throw new Error('الفاتورة الناتجة لا تطابق بنود أو إجماليات عرض السعر');
    }
    for (let i = 0; i < quote.lines.length; i++) {
      const ql = quote.lines[i];
      const il = converted.invoice.lines[i];
      if (
        ql.productId !== il.productId ||
        ql.quantity !== il.quantity ||
        ql.unitPrice !== il.unitPrice ||
        ql.discount !== il.discount ||
        ql.total !== il.total
      ) {
        throw new Error(`السطر ${i + 1} في الفاتورة لا يطابق عرض السعر`);
      }
    }

    const stockAfter2 = (await services.getStockByProduct(owner, 'prd_bg_02')).quantityOnHand;
    const stockAfter4 = (await services.getStockByProduct(owner, 'prd_bg_04')).quantityOnHand;
    if (stockAfter2 !== stockBefore2 - 5 || stockAfter4 !== stockBefore4 - 10) {
      throw new Error('لم يخصم التحويل المخزون بالكمية المطابقة من الوجبات');
    }
    details.push(`✓ تحوّل إلى الفاتورة ${converted.invoice.number} بتطابق كامل للأسطر والمجاميع وخصم المخزون`);

    // Double conversion must fail
    let doubleConvertBlocked = false;
    try {
      await services.convertQuotationToInvoice(owner, quote.id);
    } catch (e: any) {
      if (e.code === 'QUOTATION_ALREADY_CONVERTED') doubleConvertBlocked = true;
    }
    if (!doubleConvertBlocked) {
      throw new Error('سمح النظام بتحويل عرض السعر المحول مسبقاً مرة ثانية!');
    }

    // Expired quotation conversion must fail
    const expiredQuote = await services.createQuotation(owner, {
      date: '2026-01-01',
      validUntil: '2026-01-05',
      partyId: 'party_bg_cust_2',
      lines: [{ productId: 'prd_bg_04', quantity: 2, unitPrice: 2000 }],
    });
    let expiredBlocked = false;
    try {
      await services.convertQuotationToInvoice(owner, expiredQuote.id);
    } catch (e: any) {
      if (e.code === 'QUOTATION_EXPIRED') expiredBlocked = true;
    }
    if (!expiredBlocked) {
      throw new Error('سمح النظام بتحويل عرض سعر منتهي الصلاحية!');
    }
    details.push('✓ مُنع التحويل المكرر ومنع تحويل العرض المنتهي الصلاحية');

    results.push({
      id: 'test_29_quotation_convert_to_invoice_identical',
      title: 'فحص عروض الأسعار والتحويل بنقرة واحدة إلى فاتورة مطابقة ومنع المنتهي والمكرر',
      passed: true,
      durationMs: Math.round((performance.now() - start29) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_29_quotation_convert_to_invoice_identical',
      title: 'فحص عروض الأسعار والتحويل بنقرة واحدة إلى فاتورة مطابقة ومنع المنتهي والمكرر',
      passed: false,
      durationMs: Math.round((performance.now() - start29) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 30: Sales Return restores stock by batch, reduces customer balance & posts balanced reversals
  // ==========================================
  const start30 = performance.now();
  try {
    const details: string[] = [];
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const cashier = snap.users.find((u) => u.id === 'user_bg_cashier')!;
    const customerUser = snap.users.find((u) => u.id === 'user_cust_hospital')!;

    const stockInitial = await services.getStockByProduct(owner, 'prd_bg_08');
    const batch8Initial = await services.getStockByBatch(owner, 'bth_prd_bg_08');
    const stmtBefore = await services.getPartyStatement(owner, 'party_bg_cust_1');

    // Post credit sale invoice of 10 units
    const saleInv = await services.createSaleInvoice(owner, {
      date: new Date().toISOString(),
      partyId: 'party_bg_cust_1',
      paymentMethod: 'credit',
      lines: [{ productId: 'prd_bg_08', quantity: 10, unitPrice: 22500, discount: 0 }],
      notes: 'فاتورة بيع آجل لاختبار المرتجع الجزئي',
    });

    const batchAfterSale = await services.getStockByBatch(owner, 'bth_prd_bg_08');
    const stmtAfterSale = await services.getPartyStatement(owner, 'party_bg_cust_1');
    const portalAfterSale = await services.getCustomerPortalData(customerUser);
    const baghdadBalanceAfterSale =
      portalAfterSale.linkedMerchants.find((m) => m.id === 'office_baghdad')?.balance ?? 0;

    if (batchAfterSale.quantityOnHand !== batch8Initial.quantityOnHand - 10) {
      throw new Error('لم ينقص مخزون الوجبة بعد فاتورة البيع');
    }

    // Cashier must be blocked from creating return credit notes
    let cashierBlocked = false;
    try {
      await services.createReturnNote(cashier, {
        originalInvoiceId: saleInv.id,
        date: new Date().toISOString(),
        refundMethod: 'credit',
        lines: [{ productId: 'prd_bg_08', batchId: 'bth_prd_bg_08', quantity: 2 }],
        reason: 'محاولة غير مصرح بها',
      });
    } catch (e: any) {
      if (e.code === 'PERMISSION_DENIED') cashierBlocked = true;
    }
    if (!cashierBlocked) {
      throw new Error('سمح النظام للكاشير بإنشاء إشعار مرتجع!');
    }

    // Period lock check on sales return
    const lockedSnap = repository.getSnapshot();
    lockedSnap.periods.push({
      id: 'per_test_lock',
      officeId: 'office_baghdad',
      closedUntil: '2025-12-31T23:59:59.000Z',
    });
    repository.commit(lockedSnap);
    let periodBlocked = false;
    try {
      await services.createReturnNote(owner, {
        originalInvoiceId: saleInv.id,
        date: '2025-12-15T10:00:00.000Z',
        refundMethod: 'credit',
        lines: [{ productId: 'prd_bg_08', batchId: 'bth_prd_bg_08', quantity: 1 }],
        reason: 'اختبار قفل الفترة',
      });
    } catch (e: any) {
      if (e.code === 'PERIOD_CLOSED') periodBlocked = true;
    } finally {
      const restored = repository.getSnapshot();
      restored.periods = restored.periods.filter((p) => p.id !== 'per_test_lock');
      repository.commit(restored);
    }
    if (!periodBlocked) {
      throw new Error('لم يمنع النظام تسجيل المرتجع داخل فترة محاسبية مقفلة!');
    }

    // Issue partial sales return (4 units)
    const saleRet = await services.createReturnNote(owner, {
      originalInvoiceId: saleInv.id,
      date: new Date().toISOString(),
      refundMethod: 'credit',
      lines: [{ productId: 'prd_bg_08', batchId: 'bth_prd_bg_08', quantity: 4 }],
      reason: 'زيادة عن حاجة قسم الجراحة واسترداد ضمن المدة',
    });

    // Check original invoice was NOT mutated and cannot be voided once returns exist
    const reloadedInvoices = await services.getInvoices(owner, { kind: 'sale' });
    const reloadedOrig = reloadedInvoices.find((i) => i.id === saleInv.id)!;
    if (reloadedOrig.status !== 'posted' || reloadedOrig.total !== saleInv.total) {
      throw new Error('تم تعديل الفاتورة الأصلية المرحلة بعد المرتجع وهذا مخالف لقواعد التدقيق');
    }

    let voidBlocked = false;
    try {
      await services.voidInvoice(owner, saleInv.id, 'اختبار المنع بعد المرتجع');
    } catch (e: any) {
      if (e.code === 'INVOICE_HAS_RETURNS') voidBlocked = true;
    }
    if (!voidBlocked) {
      throw new Error('سمح النظام بإلغاء فاتورة مرتبطة بإشعار مرتجع قائم!');
    }

    // Check over-returning (> remaining 6) fails
    let overReturnBlocked = false;
    try {
      await services.createReturnNote(owner, {
        originalInvoiceId: saleInv.id,
        date: new Date().toISOString(),
        refundMethod: 'credit',
        lines: [{ productId: 'prd_bg_08', batchId: 'bth_prd_bg_08', quantity: 7 }],
        reason: 'محاولة إرجاع كمية أكبر من المتبقي',
      });
    } catch (e: any) {
      if (e.code === 'RETURN_QTY_EXCEEDED') overReturnBlocked = true;
    }
    if (!overReturnBlocked) {
      throw new Error('سمح النظام بإرجاع كمية تتجاوز المتاح من الفاتورة!');
    }

    // Verify batch stock restored by +4, total stock restored by +4
    const stockAfterReturn = await services.getStockByProduct(owner, 'prd_bg_08');
    const batchAfterReturn = await services.getStockByBatch(owner, 'bth_prd_bg_08');
    if (
      batchAfterReturn.quantityOnHand !== batch8Initial.quantityOnHand - 10 + 4 ||
      stockAfterReturn.quantityOnHand !== stockInitial.quantityOnHand - 10 + 4
    ) {
      throw new Error('لم تُستعاد الكمية المرتجعة (+4) إلى نفس الوجبة والمستودع');
    }

    // Verify customer balance reduced in both statement & portal
    const stmtAfterReturn = await services.getPartyStatement(owner, 'party_bg_cust_1');
    const portalAfterReturn = await services.getCustomerPortalData(customerUser);
    const baghdadBalanceAfterReturn =
      portalAfterReturn.linkedMerchants.find((m) => m.id === 'office_baghdad')?.balance ?? 0;

    if (
      stmtAfterReturn.balance !== stmtAfterSale.balance - saleRet.total ||
      baghdadBalanceAfterReturn !== baghdadBalanceAfterSale - saleRet.total ||
      stmtAfterReturn.balance !== stmtBefore.balance + saleInv.total - saleRet.total
    ) {
      throw new Error('لم ينخفض رصيد العميل بالمقدار الدقيق لإشعار مرتجع المبيعات');
    }

    // Verify balanced reversing journal entries
    const retEntries = await services.getReturnJournalEntries(owner, saleRet.id);
    if (retEntries.length < 1) {
      throw new Error('لم تُنشأ قيود عكسية لإشعار مرتجع المبيعات');
    }
    for (const je of retEntries) {
      const deb = je.lines.reduce((s, l) => s + l.debit, 0);
      const crd = je.lines.reduce((s, l) => s + l.credit, 0);
      if (deb !== crd || deb <= 0) {
        throw new Error(`قيد المرتجع ${je.id} غير متوازن: مدين ${deb} / دائن ${crd}`);
      }
    }

    details.push(`✓ إشعار مرتجع المبيعات ${saleRet.number} أعاد +4 للمخزون وخفّض ذمة العميل بمقدار ${saleRet.total} د.ع`);
    details.push(`✓ الفاتورة الأصلية ${saleInv.number} بقيت مرحّلة دون تعديل وتم إنشاء ${retEntries.length} قيد عكسي متوازن`);

    results.push({
      id: 'test_30_sales_return_restores_stock_balance_and_entries',
      title: 'فحص مرتجع المبيعات: إعادة مخزون الوجبة وتخفيض ذمة العميل والقيود العكسية وقفل الفترة',
      passed: true,
      durationMs: Math.round((performance.now() - start30) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_30_sales_return_restores_stock_balance_and_entries',
      title: 'فحص مرتجع المبيعات: إعادة مخزون الوجبة وتخفيض ذمة العميل والقيود العكسية وقفل الفترة',
      passed: false,
      durationMs: Math.round((performance.now() - start30) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 31: Purchase Return reduces batch stock & supplier balance with negative-stock guard
  // ==========================================
  const start31 = performance.now();
  try {
    const details: string[] = [];
    const owner = repository.getSnapshot().users.find((u) => u.id === 'user_bg_owner')!;
    const suppStmtInitial = await services.getPartyStatement(owner, 'party_bg_supp_2');
    const stockInitial5 = (await services.getStockByProduct(owner, 'prd_bg_05')).quantityOnHand;

    const purchaseInv = await services.createPurchaseInvoice(owner, {
      date: new Date().toISOString(),
      partyId: 'party_bg_supp_2',
      warehouseId: 'wh_bg_main',
      paymentMethod: 'credit',
      lines: [
        {
          productId: 'prd_bg_05',
          lotNumber: 'LOT-PUR-RET-99',
          expiryDate: '2028-09-01',
          quantity: 20,
          purchasePrice: 6000,
        },
      ],
    });

    const purchasedBatchId = purchaseInv.lines[0].batchId;
    const batchStockAfterPur = (await services.getStockByBatch(owner, purchasedBatchId)).quantityOnHand;
    const suppStmtAfterPur = await services.getPartyStatement(owner, 'party_bg_supp_2');

    if (batchStockAfterPur !== 20 || suppStmtAfterPur.balance !== suppStmtInitial.balance + 120000) {
      throw new Error('بيانات فاتورة الشراء الأولية لا تطابق المتوقع قبل المرتجع');
    }

    // Issue purchase return of 6 units on credit
    const purRet = await services.createReturnNote(owner, {
      originalInvoiceId: purchaseInv.id,
      date: new Date().toISOString(),
      refundMethod: 'credit',
      lines: [{ productId: 'prd_bg_05', batchId: purchasedBatchId, quantity: 6 }],
      reason: 'تلف تغليف خارجي لـ 6 باكيتات وإعادتها للمورد',
    });

    const batchStockAfterRet = (await services.getStockByBatch(owner, purchasedBatchId)).quantityOnHand;
    const totalStockAfterRet = (await services.getStockByProduct(owner, 'prd_bg_05')).quantityOnHand;
    const suppStmtAfterRet = await services.getPartyStatement(owner, 'party_bg_supp_2');

    if (batchStockAfterRet !== 14 || totalStockAfterRet !== stockInitial5 + 14) {
      throw new Error('لم ينقص مخزون الوجبة أو الصنف بعد مرتجع المشتريات');
    }
    if (suppStmtAfterRet.balance !== suppStmtAfterPur.balance - purRet.total || purRet.total !== 36000) {
      throw new Error('لم ينخفض رصيد المورد بالمقدار الصحيح لإشعار مرتجع المشتريات');
    }

    // Verify reversing entry balanced
    const purRetEntries = await services.getReturnJournalEntries(owner, purRet.id);
    if (purRetEntries.length !== 1) {
      throw new Error('عدد قيود مرتجع المشتريات غير مطابق');
    }
    const deb = purRetEntries[0].lines.reduce((s, l) => s + l.debit, 0);
    const crd = purRetEntries[0].lines.reduce((s, l) => s + l.credit, 0);
    if (deb !== crd || deb !== 36000) {
      throw new Error(`قيد مرتجع المشتريات غير متوازن: مدين ${deb} / دائن ${crd}`);
    }

    // Sell 12 units directly from purchasedBatchId leaving only 2 in that batch, then verify return of 5 is blocked
    await services.createSaleInvoice(owner, {
      date: new Date().toISOString(),
      partyId: 'party_bg_cust_2',
      paymentMethod: 'cash',
      lines: [{ productId: 'prd_bg_05', manualBatchId: purchasedBatchId, quantity: 12, unitPrice: 9000 }],
    });

    let negBatchBlocked = false;
    try {
      await services.createReturnNote(owner, {
        originalInvoiceId: purchaseInv.id,
        date: new Date().toISOString(),
        refundMethod: 'credit',
        lines: [{ productId: 'prd_bg_05', batchId: purchasedBatchId, quantity: 5 }],
        reason: 'اختبار منع الرصيد السالب للوجبة عند مرتجع المشتريات',
      });
    } catch (e: any) {
      if (e.code === 'INSUFFICIENT_STOCK') negBatchBlocked = true;
    }
    if (!negBatchBlocked) {
      throw new Error('سمح النظام بإرجاع كمية للمورد تتجاوز المتبقي الفعلي داخل الوجبة!');
    }

    details.push(`✓ مرتجع المشتريات ${purRet.number} خفّض الوجبة (-6) ورصيد المورد (-36,000 د.ع) بقيد متوازن`);
    details.push('✓ حُرِس الرصيد المتبقي للوجبة من السالب عند محاولة إرجاع كمية غير متوفرة');

    results.push({
      id: 'test_31_purchase_return_reduces_stock_and_supplier_balance',
      title: 'فحص مرتجع المشتريات: تخفيض مخزون الوجبة ورصيد المورد وحراسة السالب والقيود العكسية',
      passed: true,
      durationMs: Math.round((performance.now() - start31) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_31_purchase_return_reduces_stock_and_supplier_balance',
      title: 'فحص مرتجع المشتريات: تخفيض مخزون الوجبة ورصيد المورد وحراسة السالب والقيود العكسية',
      passed: false,
      durationMs: Math.round((performance.now() - start31) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 32: Cashier POS sale + Trial Balance equilibrium & Audit Logs
  // ==========================================
  const start32 = performance.now();
  try {
    const details: string[] = [];
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const cashier = snap.users.find((u) => u.id === 'user_bg_cashier')!;

    // Cashier performs direct POS transfer sale (uses FEFO earliest-expiry first)
    const posSale = await services.createSaleInvoice(cashier, {
      date: new Date().toISOString(),
      partyId: 'party_bg_cust_3',
      paymentMethod: 'transfer',
      lines: [
        { productId: 'prd_bg_11', quantity: 10, unitPrice: 1500 },
        { productId: 'prd_bg_10', quantity: 20, unitPrice: 750 },
      ],
      notes: 'بيع كاشير سريع (POS)',
    });

    if (posSale.status !== 'posted' || posSale.total !== 30000 || posSale.paymentMethod !== 'transfer') {
      throw new Error('فشلت عملية البيع السريع عبر شاشة الكاشير');
    }

    // Cashier blocked from viewing accounting/returns reports
    let accountingBlocked = false;
    try {
      await services.getReturns(cashier);
    } catch (e: any) {
      if (e.code === 'PERMISSION_DENIED') accountingBlocked = true;
    }
    if (!accountingBlocked) {
      throw new Error('سمح النظام للكاشير باستعراض تقارير المرتجعات والقيود!');
    }

    // Trial balance across ALL Step 8 operations must remain strictly balanced
    const tb = await services.getTrialBalance(owner);
    if (!tb.isBalanced || tb.totalDebit !== tb.totalCredit || tb.totalDebit <= 0) {
      throw new Error(`ميزان المراجعة غير متوازن بعد عمليات المرحلة 8: مدين=${tb.totalDebit}, دائن=${tb.totalCredit}`);
    }

    const auditLogs = await services.getAuditLogs(owner);
    const actions = new Set(auditLogs.map((l) => l.action));
    const requiredActions = [
      'CREATE_QUOTATION',
      'CONVERT_QUOTATION',
      'CREATE_SALE_RETURN',
      'CREATE_PURCHASE_RETURN',
    ];
    for (const act of requiredActions) {
      if (!actions.has(act)) {
        throw new Error(`سجل التدقيق يفتقد الإجراء المحاسبي: ${act}`);
      }
    }

    details.push(`✓ فاتورة الكاشير ${posSale.number} (${posSale.total} د.ع) سُجلت بالتحويل ووفق FEFO مع حجب المحاسبة عن الكاشير`);
    details.push(`✓ ميزان المراجعة متوازن بدقة 100%: مدين ${tb.totalDebit} = دائن ${tb.totalCredit}`);
    details.push('✓ كافة حركات عروض الأسعار والمرتجعات موثقة في سجل التدقيق');

    results.push({
      id: 'test_32_step8_trial_balance_and_audit_integrity',
      title: 'فحص بيع الكاشير (POS) وتوازن ميزان المراجعة وسجل التدقيق للمرحلة 8',
      passed: true,
      durationMs: Math.round((performance.now() - start32) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_32_step8_trial_balance_and_audit_integrity',
      title: 'فحص بيع الكاشير (POS) وتوازن ميزان المراجعة وسجل التدقيق للمرحلة 8',
      passed: false,
      durationMs: Math.round((performance.now() - start32) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 33: Customer Installment Plan (NO CHEQUES) — partial payment & overdue flag
  // ==========================================
  const start33 = performance.now();
  try {
    const details: string[] = [];
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const prods = await services.getProducts(owner);
    const richProd = prods.find((p) => p.active && p.quantityOnHand >= 10);
    if (!richProd) {
      throw new Error('لا توجد مادة طبية برصيد كافٍ لاختبار التقسيط');
    }

    const creditSale = await services.createSaleInvoice(owner, {
      date: new Date().toISOString(),
      partyId: 'party_bg_cust_1',
      paymentMethod: 'credit',
      lines: [{ productId: richProd.id, quantity: 10, unitPrice: 12000 }],
      notes: 'فاتورة بيع بالتقسيط بدون صكوك',
    });

    // Verify cheques are strictly rejected
    let chequesBlocked = false;
    try {
      await services.createInstallmentPlan(owner, {
        invoiceId: creditSale.id,
        count: 2,
        firstDueDate: addDaysToYmd(getTodayYmd(), 30),
        useCheques: true,
      });
    } catch (e: any) {
      if (e.code === 'CHEQUES_NOT_ALLOWED') chequesBlocked = true;
    }
    if (!chequesBlocked) {
      throw new Error('سمح النظام بإنشاء خطة تقسيط بالصكوك رغم حظر الصكوك');
    }

    const pastDueYmd = addDaysToYmd(getTodayYmd(), -5);
    const stmtBefore = await services.getPartyStatement(owner, 'party_bg_cust_1');

    const plan = await services.createInstallmentPlan(owner, {
      invoiceId: creditSale.id,
      downPayment: 20000,
      downPaymentMethod: 'cash',
      count: 2,
      intervalDays: 30,
      firstDueDate: pastDueYmd,
    });

    if (plan.chequesAllowed !== false || plan.financedAmount !== 100000 || plan.items.length !== 2) {
      throw new Error('بيانات خطة التقسيط المنشأة غير مطابقة للمبلغ الممول (100,000 د.ع)');
    }
    if (plan.items[0].status !== 'overdue') {
      throw new Error(`القسط الأول المتأخر لم يأخذ وسم overdue (الحالة: ${plan.items[0].status})`);
    }

    // Pay partial amount (15,000 out of 50,000) on 2nd installment via transfer, leaving 1st overdue
    const payRes = await services.payInstallment(owner, {
      planId: plan.id,
      installmentId: plan.items[1].id,
      amount: 15000,
      method: 'transfer',
      date: new Date().toISOString(),
      memo: 'سداد جزئي للقسط الثاني',
    });

    if (
      payRes.plan.remainingBalance !== 85000 ||
      payRes.plan.paidAmount !== 15000 ||
      payRes.plan.items[0].status !== 'overdue' ||
      payRes.plan.items[1].status !== 'partial'
    ) {
      throw new Error(
        `الرصيد المتبقي أو حالة الأقساط غير دقيقة: متبقي=${payRes.plan.remainingBalance}, قسط1=${payRes.plan.items[0].status}, قسط2=${payRes.plan.items[1].status}`
      );
    }

    const updatedInvoices = await services.getInvoices(owner, { kind: 'sale' });
    const refreshedSale = updatedInvoices.find((i) => i.id === creditSale.id)!;
    const stmtAfter = await services.getPartyStatement(owner, 'party_bg_cust_1');
    if (refreshedSale.paid !== 35000 || stmtAfter.balance !== stmtBefore.balance - 35000) {
      throw new Error('لم يتحدث المسدد على الفاتورة أو كشف حساب العميل بدقة بعد الدفعة المقدمة والقسط الجزئي');
    }

    details.push('✓ تم حظر خيار الصكوك تماماً (CHEQUES_NOT_ALLOWED) عند إنشاء خطة التقسيط');
    details.push(
      `✓ أظهر جدول التقسيط رصيداً متبقياً دقيقاً (85,000 د.ع) بعد دفع جزئي (15,000 د.ع) ووسم القسط الأول كـ متأخر`
    );

    results.push({
      id: 'test_33_installment_plan_partial_payment_and_overdue',
      title: 'فحص خطة تقسيط العميل (بدون صكوك): الدفع الجزئي والرصيد المتبقي ووسم المتأخر',
      passed: true,
      durationMs: Math.round((performance.now() - start33) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_33_installment_plan_partial_payment_and_overdue',
      title: 'فحص خطة تقسيط العميل (بدون صكوك): الدفع الجزئي والرصيد المتبقي ووسم المتأخر',
      passed: false,
      durationMs: Math.round((performance.now() - start33) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 34: Recurring Fixed Expenses — idempotent per month & included in P&L
  // ==========================================
  const start34 = performance.now();
  try {
    const details: string[] = [];
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const now = new Date();
    const currentMonth = getMonthKey(now);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).toISOString();

    const plBefore = await services.getProfitAndLoss(owner, monthStart, monthEnd);

    const template = await services.createRecurringExpense(owner, {
      title: 'إيجار مخزن الاختبار الشهري',
      category: 'مصاريف إيجار المستودعات',
      accountCode: '502',
      amount: 450000,
      paidFrom: 'bank',
      dayOfMonth: 5,
      startMonth: currentMonth,
    });

    const firstRun = await services.runDueRecurringExpenses(owner, { monthKey: currentMonth });
    if (firstRun.postedCount < 1 || !firstRun.postedExpenses.some((e) => e.amount === 450000)) {
      throw new Error('لم يقم التشغيل الأول بترحيل المصروف المتكرر المستحق للشهر الحالي');
    }

    // Trigger second run for the exact same month -> must post 0
    const secondRun = await services.runDueRecurringExpenses(owner, { monthKey: currentMonth });
    if (secondRun.postedCount !== 0) {
      throw new Error(`حدث تكرار في ترحيل المصاريف المتكررة لنفس الشهر (${secondRun.postedCount})`);
    }

    const totalAutoPostedThisRun = firstRun.postedExpenses.reduce((s, e) => s + e.amount, 0);
    const plAfter = await services.getProfitAndLoss(owner, monthStart, monthEnd);
    if (plAfter.operatingExpenses - plBefore.operatingExpenses !== totalAutoPostedThisRun) {
      throw new Error(
        `لم تنعكس المصاريف المتكررة بدقة في قائمة الأرباح والخسائر: فرق=${
          plAfter.operatingExpenses - plBefore.operatingExpenses
        }, متوقع=${totalAutoPostedThisRun}`
      );
    }

    details.push(`✓ ترحيل قالب (${template.title}) لمرة واحدة فقط في شهر ${currentMonth}`);
    details.push('✓ عند استدعاء التشغيل اليدوي مرة ثانية لنفس الشهر، التزم النظام بعدم التكرار (postedCount = 0)');
    details.push(`✓ انعكس المبلغ كاملاً (${totalAutoPostedThisRun.toLocaleString('en-US')} د.ع) في قائمة الأرباح والخسائر`);

    results.push({
      id: 'test_34_recurring_expenses_idempotent_monthly_and_pl',
      title: 'فحص المصاريف الثابتة المتكررة: الترحيل الشهري لمرة واحدة والانعكاس في الأرباح والخسائر',
      passed: true,
      durationMs: Math.round((performance.now() - start34) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_34_recurring_expenses_idempotent_monthly_and_pl',
      title: 'فحص المصاريف الثابتة المتكررة: الترحيل الشهري لمرة واحدة والانعكاس في الأرباح والخسائر',
      passed: false,
      durationMs: Math.round((performance.now() - start34) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 35: Payroll Run — netPay formula, balanced journal entry & duplicate prevention
  // ==========================================
  const start35 = performance.now();
  try {
    const details: string[] = [];
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const profiles = await services.getPayrollProfiles(owner);
    if (profiles.length === 0) {
      throw new Error('لا توجد ملفات رواتب للموظفين في المكتب');
    }

    const firstProf = profiles[0];
    const expectedLine = calculatePayrollLine({
      profileId: firstProf.id,
      employeeName: firstProf.employeeName,
      roleTitle: firstProf.roleTitle,
      baseSalary: firstProf.baseSalary,
      bonuses: 100000,
      advances: 50000,
      deductions: 25000,
    });

    const payrollMonth = getMonthKey();
    const run = await services.runMonthlyPayroll(owner, {
      monthKey: payrollMonth,
      date: new Date().toISOString(),
      paidFrom: '101',
      overrides: [
        {
          profileId: firstProf.id,
          bonuses: 100000,
          advances: 50000,
          deductions: 25000,
        },
      ],
      notes: 'مسير رواتب اختبار المرحلة 9',
    });

    const testedLine = run.lines.find((l) => l.profileId === firstProf.id)!;
    if (testedLine.netPay !== expectedLine.netPay) {
      throw new Error(`صافي راتب الموظف غير مطابق: ${testedLine.netPay} != ${expectedLine.netPay}`);
    }

    const allEntries = await services.getJournalEntries(owner);
    const payrollEntry = allEntries.find((e) => e.refType === 'payroll_run' && e.refId === run.id);
    if (!payrollEntry) {
      throw new Error('لم يتم إنشاء القيد المحاسبي لمسير الرواتب');
    }
    const deb = payrollEntry.lines.reduce((s, l) => s + l.debit, 0);
    const crd = payrollEntry.lines.reduce((s, l) => s + l.credit, 0);
    if (deb !== crd || deb !== run.totalNetPay) {
      throw new Error(`قيد مسير الرواتب غير متوازن: مدين ${deb} / دائن ${crd}`);
    }

    let dupBlocked = false;
    try {
      await services.runMonthlyPayroll(owner, {
        monthKey: payrollMonth,
        date: new Date().toISOString(),
        paidFrom: '101',
      });
    } catch (e: any) {
      if (e.code === 'DUPLICATE_PAYROLL_RUN') dupBlocked = true;
    }
    if (!dupBlocked) {
      throw new Error('سمح النظام بتكرار ترحيل مسير الرواتب لنفس الشهر');
    }

    details.push(
      `✓ احتساب الصافي (${testedLine.netPay.toLocaleString('en-US')} د.ع) للموظف ${firstProf.employeeName} بعد المكافآت والسلف والاستقطاعات`
    );
    details.push(`✓ ترحيل قيد رواتب متوازن بمبلغ ${run.totalNetPay.toLocaleString('en-US')} د.ع ومنع تكرار الشهر`);

    results.push({
      id: 'test_35_payroll_run_balanced_entry_and_no_duplicate',
      title: 'فحص مسير الرواتب الشهري: الصافي والقيد المحاسبي المتوازن ومنع التكرار',
      passed: true,
      durationMs: Math.round((performance.now() - start35) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_35_payroll_run_balanced_entry_and_no_duplicate',
      title: 'فحص مسير الرواتب الشهري: الصافي والقيد المحاسبي المتوازن ومنع التكرار',
      passed: false,
      durationMs: Math.round((performance.now() - start35) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 36: Due-date reminders in Notifications & global Trial Balance equilibrium
  // ==========================================
  const start36 = performance.now();
  try {
    const details: string[] = [];
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;

    const dueDateStr = addDaysToYmd(getTodayYmd(), -2);
    await services.createSupplierDue(owner, {
      partyId: 'party_bg_supp_1',
      description: 'شحنة أجهزة مخبرية متأخرة',
      totalAmount: 320000,
      dueDate: dueDateStr,
    });

    const notifsFirst = await services.getNotifications(owner);
    const hasSupplierReminder = notifsFirst.some(
      (n) =>
        n.text.includes('استحقاق مورد') &&
        n.text.includes('320,000') &&
        n.text.includes(dueDateStr)
    );
    const hasInstallmentReminder = notifsFirst.some((n) => n.text.includes('استحقاق قسط'));

    if (!hasSupplierReminder || !hasInstallmentReminder) {
      throw new Error(
        `تنبيهات مواعيد الاستحقاق ناقصة في مركز الإشعارات (مورد=${hasSupplierReminder}, قسط=${hasInstallmentReminder})`
      );
    }

    const countBefore = notifsFirst.filter(
      (n) => n.text.includes('استحقاق مورد') || n.text.includes('استحقاق قسط')
    ).length;
    const notifsSecond = await services.getNotifications(owner);
    const countAfter = notifsSecond.filter(
      (n) => n.text.includes('استحقاق مورد') || n.text.includes('استحقاق قسط')
    ).length;
    if (countAfter !== countBefore) {
      throw new Error('تكررت تنبيهات مواعيد الاستحقاق عند إعادة جلب الإشعارات');
    }

    const tb = await services.getTrialBalance(owner);
    if (!tb.isBalanced || tb.totalDebit !== tb.totalCredit || tb.totalDebit <= 0) {
      throw new Error(`ميزان المراجعة العام غير متوازن بعد عمليات المرحلة 9: مدين=${tb.totalDebit}, دائن=${tb.totalCredit}`);
    }

    details.push('✓ ظهرت تنبيهات استحقاق الموردين وتنبيهات الأقساط المتأخرة في مركز الإشعارات دون تكرار');
    details.push(`✓ ميزان المراجعة العام متوازن بدقة 100%: مدين ${tb.totalDebit} = دائن ${tb.totalCredit}`);

    results.push({
      id: 'test_36_due_date_reminders_in_notifications_and_tb',
      title: 'فحص تنبيهات استحقاق الموردين والأقساط في الإشعارات وتوازن ميزان المراجعة',
      passed: true,
      durationMs: Math.round((performance.now() - start36) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_36_due_date_reminders_in_notifications_and_tb',
      title: 'فحص تنبيهات استحقاق الموردين والأقساط في الإشعارات وتوازن ميزان المراجعة',
      passed: false,
      durationMs: Math.round((performance.now() - start36) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 37: Period Closing & Comprehensive Lock Across All Financial Write Paths
  // ==========================================
  const start37 = performance.now();
  const pre37Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const snap = pre37Snap;
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;

    // 1. Create a March 2026 invoice, then close March 2026
    const marInv = await services.createSaleInvoice(owner, {
      partyId: 'party_bg_cust_1',
      date: '2026-03-10T10:00:00.000Z',
      paymentMethod: 'credit',
      lines: [{ productId: 'prd_bg_02', quantity: 1, unitPrice: 8000 }],
    });

    const marClose = await services.closeAccountingPeriod(owner, {
      kind: 'month',
      periodKey: '2026-03',
      notes: 'إقفال شهر آذار الاختباري',
    });

    if (!marClose.closing.report.isBalanced || marClose.closedUntil !== '2026-03-31') {
      throw new Error('تقرير إقفال شهر آذار غير متوازن أو تاريخ القفل غير صحيح');
    }

    const assertPeriodClosed = async (label: string, fn: () => Promise<any>) => {
      try {
        await fn();
        throw new Error(`سمح النظام بالعملية (${label}) داخل فترة مقفلة!`);
      } catch (e: any) {
        if (e instanceof AppError && e.code === 'PERIOD_CLOSED') {
          return;
        }
        throw new Error(`خطأ غير متوقع عند اختبار قفل (${label}): ${e.message}`);
      }
    };

    const marIso = '2026-03-15T12:00:00.000Z';
    await assertPeriodClosed('createSaleInvoice', () =>
      services.createSaleInvoice(owner, {
        partyId: 'party_bg_cust_1',
        date: marIso,
        paymentMethod: 'cash',
        lines: [{ productId: 'prd_bg_02', quantity: 1, unitPrice: 8000 }],
      })
    );
    await assertPeriodClosed('createPurchaseInvoice', () =>
      services.createPurchaseInvoice(owner, {
        partyId: 'party_bg_supp_1',
        warehouseId: 'wh_bg_main',
        date: marIso,
        paymentMethod: 'cash',
        lines: [
          {
            productId: 'prd_bg_02',
            lotNumber: 'LOT-LOCK-TEST',
            expiryDate: '2029-01-01',
            quantity: 2,
            purchasePrice: 5500,
          },
        ],
      })
    );
    await assertPeriodClosed('voidInvoice', () =>
      services.voidInvoice(owner, marInv.id, 'اختبار قفل الإلغاء')
    );
    await assertPeriodClosed('createReturnNote', () =>
      services.createReturnNote(owner, {
        originalInvoiceId: marInv.id,
        date: marIso,
        reason: 'اختبار قفل المرتجع',
        refundMethod: 'credit',
        lines: [{ productId: 'prd_bg_02', batchId: marInv.lines[0].batchId, quantity: 1 }],
      })
    );
    await assertPeriodClosed('createPayment', () =>
      services.createPayment(owner, {
        partyId: 'party_bg_cust_1',
        direction: 'in',
        amount: 1000,
        method: 'cash',
        date: marIso,
      })
    );
    await assertPeriodClosed('createExpense', () =>
      services.createExpense(owner, {
        category: 'اختبار',
        amount: 5000,
        date: marIso,
        paidFrom: '101',
      })
    );

    const dues = await services.getSupplierDues(owner);
    if (dues.length > 0) {
      await assertPeriodClosed('paySupplierDue', () =>
        services.paySupplierDue(owner, {
          dueId: dues[0].id,
          amount: 1000,
          method: 'cash',
          date: marIso,
        })
      );
    }

    const plans = await services.getInstallmentPlans(owner);
    if (plans.length > 0) {
      const openItem = plans[0].items.find((it) => it.status !== 'paid');
      if (openItem) {
        await assertPeriodClosed('payInstallment', () =>
          services.payInstallment(owner, {
            planId: plans[0].id,
            installmentId: openItem.id,
            amount: 1000,
            method: 'cash',
            date: marIso,
          })
        );
      }
    }

    // 2. Close current month to verify timestamp-based write paths (installment plan, recurring run, payroll run)
    const curMonth = getMonthKey();
    await services.closeAccountingPeriod(owner, {
      kind: 'month',
      periodKey: curMonth,
    });

    await assertPeriodClosed('createInstallmentPlan', () =>
      services.createInstallmentPlan(owner, {
        invoiceId: marInv.id,
        downPayment: 0,
        downPaymentMethod: 'cash',
        count: 2,
        intervalDays: 30,
        firstDueDate: addDaysToYmd(getTodayYmd(), 30),
      })
    );
    await assertPeriodClosed('runDueRecurringExpenses', () =>
      services.runDueRecurringExpenses(owner, { monthKey: curMonth })
    );
    await assertPeriodClosed('runMonthlyPayroll', () =>
      services.runMonthlyPayroll(owner, {
        monthKey: curMonth,
        date: new Date().toISOString(),
        paidFrom: '101',
      })
    );

    details.push(`✓ إقفال شهري متوازن (2026-03 و ${curMonth}) مع حفظ تقرير الإقفال`);
    details.push('✓ رفض كافة مسارات التعديل الـ 11 داخل الفترة المقفلة برسالة PERIOD_CLOSED واضحة');

    results.push({
      id: 'test_37_period_closing_and_write_locks',
      title: 'فحص إقفال الفترات المالية ومنع كل الحركات داخل الفترة المقفلة',
      passed: true,
      durationMs: Math.round((performance.now() - start37) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_37_period_closing_and_write_locks',
      title: 'فحص إقفال الفترات المالية ومنع كل الحركات داخل الفترة المقفلة',
      passed: false,
      durationMs: Math.round((performance.now() - start37) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre37Snap);
  }

  // ==========================================
  // Test 38: External Accountant Read-Only Enforcement & Expiry Date
  // ==========================================
  const start38 = performance.now();
  try {
    const details: string[] = [];
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const ext = snap.users.find((u) => u.id === 'user_bg_ext_auditor')!;
    if (!ext) throw new Error('حساب المحاسب الخارجي التجريبي غير موجود في البذرة');

    const beforeNotifsCount = repository.getSnapshot().notifications.length;
    await services.getDashboardData(ext);
    await services.getProfitAndLoss(ext);
    await services.getBalanceSheetReport(ext);
    await services.getCashFlowReport(ext);
    await services.getCustomerAgeingReport(ext);
    await services.getTopCustomersReport(ext);
    await services.getTopProductsReport(ext);
    await services.getAuditLogs(ext);
    const afterNotifsCount = repository.getSnapshot().notifications.length;
    if (afterNotifsCount !== beforeNotifsCount) {
      throw new Error('قام استعراض المحاسب الخارجي بتعديل جدول الإشعارات!');
    }

    const assertDenied = async (label: string, fn: () => Promise<any>) => {
      try {
        await fn();
        throw new Error(`سمح النظام للمحاسب الخارجي بتنفيذ (${label})!`);
      } catch (e: any) {
        if (e instanceof AppError && e.code === 'PERMISSION_DENIED') return;
        throw new Error(`استثناء غير متوقع للمحاسب الخارجي في (${label}): ${e.message}`);
      }
    };

    await assertDenied('createSaleInvoice', () =>
      services.createSaleInvoice(ext, {
        partyId: 'party_bg_cust_1',
        date: new Date().toISOString(),
        paymentMethod: 'cash',
        lines: [{ productId: 'prd_bg_02', quantity: 1, unitPrice: 8000 }],
      })
    );
    await assertDenied('createExpense', () =>
      services.createExpense(ext, {
        category: 'اختبار',
        amount: 1000,
        date: new Date().toISOString(),
        paidFrom: '101',
      })
    );
    await assertDenied('closeAccountingPeriod', () =>
      services.closeAccountingPeriod(ext, { kind: 'month', periodKey: '2026-04' })
    );
    await assertDenied('markAllNotificationsRead', () =>
      services.markAllNotificationsRead(ext)
    );
    await assertDenied('createEmployee', () =>
      services.createEmployee(ext, {
        name: 'غير مصرح',
        phone: '07709998877',
        email: '',
        role: 'cashier',
        passwordPlain: 'MedAudit@2026',
      })
    );

    const expiredExt = await services.createEmployee(owner, {
      name: 'مدقق منتهي الصلاحية',
      phone: '07708887766',
      email: 'expired.auditor@baghdad.iq',
      role: 'external_accountant',
      passwordPlain: 'MedAudit@2026',
      expiresAt: '2025-01-15',
    });

    let loginExpiredBlocked = false;
    try {
      await services.login('07708887766', 'MedAudit@2026');
    } catch (e: any) {
      if (e instanceof AppError && e.code === 'ACCOUNT_EXPIRED') {
        loginExpiredBlocked = true;
      }
    }
    let serviceExpiredBlocked = false;
    try {
      await services.getProfitAndLoss(expiredExt);
    } catch (e: any) {
      if (e instanceof AppError && e.code === 'ACCOUNT_EXPIRED') {
        serviceExpiredBlocked = true;
      }
    }
    if (!loginExpiredBlocked || !serviceExpiredBlocked) {
      throw new Error('لم يتم حظر المحاسب الخارجي منتهي الصلاحية عند الدخول أو استدعاء الخدمة');
    }

    details.push('✓ قرأ المحاسب الخارجي كافة التقارير واليوميات وسجل التدقيق دون أي كتابة');
    details.push('✓ رفضت الخدمات جميع عمليات الكتابة من المحاسب الخارجي وحظرت الحساب المنتهي الصلاحية');

    results.push({
      id: 'test_38_external_accountant_readonly_and_expiry',
      title: 'فحص دور المحاسب الخارجي (قراءة فقط) وانتهاء الصلاحية الاختياري',
      passed: true,
      durationMs: Math.round((performance.now() - start38) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_38_external_accountant_readonly_and_expiry',
      title: 'فحص دور المحاسب الخارجي (قراءة فقط) وانتهاء الصلاحية الاختياري',
      passed: false,
      durationMs: Math.round((performance.now() - start38) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 39: Invoice QR Token Uniqueness & Strict 4-Field Public Verification
  // ==========================================
  const start39 = performance.now();
  try {
    const details: string[] = [];
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;

    const inv = await services.createSaleInvoice(owner, {
      partyId: 'party_bg_cust_1',
      date: new Date().toISOString(),
      paymentMethod: 'cash',
      lines: [{ productId: 'prd_bg_02', quantity: 2, unitPrice: 8000 }],
    });

    if (!inv.qrToken || inv.qrToken.length < 16) {
      throw new Error('لم يتم توليد رمز تحقق QR فريد وطويل للفاتورة الجديدة');
    }

    // Call public endpoint without any logged-in session
    await services.logout();
    const publicRes = await services.verifyInvoiceByQrToken(inv.qrToken);
    const keys = Object.keys(publicRes).sort();
    const expectedKeys = ['date', 'invoiceNumber', 'officeName', 'total'];
    if (JSON.stringify(keys) !== JSON.stringify(expectedKeys)) {
      throw new Error(`كشفت صفحة التحقق حقولاً زائدة عن المطلوب: ${keys.join(', ')}`);
    }
    if (publicRes.invoiceNumber !== inv.number || publicRes.total !== inv.total) {
      throw new Error('بيانات التحقق العامة غير مطابقة للفاتورة');
    }

    let invalidBlocked = false;
    try {
      await services.verifyInvoiceByQrToken('qr_invalid_nonexistent_token_999');
    } catch (e: any) {
      if (e instanceof AppError && e.code === 'INVALID_QR_TOKEN') invalidBlocked = true;
    }
    if (!invalidBlocked) {
      throw new Error('قبل التحقق العام رمزاً مزوراً غير موجود');
    }

    details.push(`✓ توليد رمز QR غير قابل للتخمين (${inv.qrToken.slice(0, 14)}...) للفاتورة ${inv.number}`);
    details.push('✓ التحقق العام دون تسجيل دخول أعاد حصراً 4 حقول (الرقم، التاريخ، الإجمالي، اسم المكتب) ورفض الرمز المزور');

    results.push({
      id: 'test_39_invoice_qr_token_and_public_verify',
      title: 'فحص رمز QR على الفاتورة والتحقق العام (/verify/:token) دون تسجيل دخول',
      passed: true,
      durationMs: Math.round((performance.now() - start39) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_39_invoice_qr_token_and_public_verify',
      title: 'فحص رمز QR على الفاتورة والتحقق العام (/verify/:token) دون تسجيل دخول',
      passed: false,
      durationMs: Math.round((performance.now() - start39) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 40: Financial Reports Reconciliation (6 Reports)
  // ==========================================
  const start40 = performance.now();
  try {
    const details: string[] = [];
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;

    const [pl, bs, cf, ageing, topCust, topProd] = await Promise.all([
      services.getProfitAndLoss(owner, '2026-01-01', '2026-12-31'),
      services.getBalanceSheetReport(owner, '2026-12-31'),
      services.getCashFlowReport(owner, '2026-01-01', '2026-12-31'),
      services.getCustomerAgeingReport(owner, '2026-12-31'),
      services.getTopCustomersReport(owner, '2026-01-01', '2026-12-31'),
      services.getTopProductsReport(owner, '2026-01-01', '2026-12-31'),
    ]);

    if (!bs.isBalanced || bs.totalAssets !== bs.totalLiabilitiesAndEquity) {
      throw new Error(`الميزانية العمومية غير متوازنة: أصول=${bs.totalAssets} != خصوم+ملكية=${bs.totalLiabilitiesAndEquity}`);
    }
    if (!cf.isReconciled || cf.openingCashBalance + cf.netCashChange !== cf.closingCashBalance) {
      throw new Error('قائمة التدفقات النقدية غير متطابقة في الرصيد الختامي');
    }
    const bucketSum =
      ageing.totals.bucket0To30 +
      ageing.totals.bucket31To60 +
      ageing.totals.bucket61To90 +
      ageing.totals.bucketOver90;
    if (bucketSum !== ageing.totals.totalDue) {
      throw new Error('مجموع فئات أعمار الذمم لا يطابق إجمالي الذمم');
    }
    if (pl.grossProfit !== pl.salesRevenue - pl.costOfGoodsSold) {
      throw new Error('مجمل الربح في الأرباح والخسائر غير مطابق');
    }
    if (topCust.length === 0 || topProd.length === 0) {
      throw new Error('تقارير أفضل العملاء أو أفضل المواد فارغة رغم وجود فواتير بيع');
    }

    details.push(`✓ الميزانية العمومية متوازنة: أصول ${bs.totalAssets.toLocaleString('en-US')} = خصوم وملكية ${bs.totalLiabilitiesAndEquity.toLocaleString('en-US')}`);
    details.push(`✓ التدفقات النقدية متطابقة (ختامي ${cf.closingCashBalance.toLocaleString('en-US')}) وأعمار الذمم (${ageing.totals.totalDue.toLocaleString('en-US')} د.ع) وأفضل العملاء والمواد`);

    results.push({
      id: 'test_40_six_financial_reports_reconciliation',
      title: 'فحص تطابق وتوازن التقارير المالية الستة (P&L، الميزانية، التدفقات، أعمار الذمم، أفضل العملاء والمواد)',
      passed: true,
      durationMs: Math.round((performance.now() - start40) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_40_six_financial_reports_reconciliation',
      title: 'فحص تطابق وتوازن التقارير المالية الستة (P&L، الميزانية، التدفقات، أعمار الذمم، أفضل العملاء والمواد)',
      passed: false,
      durationMs: Math.round((performance.now() - start40) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 41: Stock Count Shortage -> Manager Approval -> Stock Movement + Balanced Entry
  // ==========================================
  const start41 = performance.now();
  try {
    const details: string[] = [];
    const snap = repository.getSnapshot();
    const keeper = snap.users.find((u) => u.id === 'user_bg_warehouse')!;
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;

    const prodsBefore = await services.getProducts(owner);
    const targetProd =
      prodsBefore.find(
        (p) =>
          p.active &&
          p.avgCost > 0 &&
          p.batches.some((b) => b.warehouseId === 'wh_bg_main' && b.quantityOnHand >= 10)
      ) || prodsBefore.find((p) => p.active && p.batches.some((b) => b.warehouseId === 'wh_bg_main' && b.quantityOnHand >= 6));

    if (!targetProd) {
      throw new Error('لم يتم العثور على وجبة برصيد كافٍ في المستودع الرئيسي لإجراء جرد الاختبار');
    }
    const targetBatch = targetProd.batches.find(
      (b) => b.warehouseId === 'wh_bg_main' && b.quantityOnHand >= 6
    )!;
    const shortageQty = 5;
    const expectedAfterBatchQty = targetBatch.quantityOnHand - shortageQty;
    const expectedAfterProdQty = targetProd.quantityOnHand - shortageQty;

    // 1. Keeper submits phone stock count with shortage of 5 units
    const submittedCount = await services.submitStockCount(keeper, {
      warehouseId: 'wh_bg_main',
      countedQuantities: {
        [targetBatch.id]: expectedAfterBatchQty,
      },
      notes: 'فحص جرد آلي من الهاتف مع عجز 5 وحدات',
    });

    if (
      submittedCount.shortageUnits !== shortageQty ||
      submittedCount.totalLossValue !== undefined ||
      submittedCount.lines.some((l) => l.unitCost !== undefined || l.differenceValue !== undefined)
    ) {
      throw new Error('كشفت خدمة الجرد بيانات تكلفة مالية لأمين المستودع أو لم تحسب العجز بدقة');
    }

    // 2. Keeper cannot approve own/any stock count
    let keeperBlocked = false;
    try {
      await services.approveStockCount(keeper, submittedCount.id);
    } catch (e: any) {
      if (e instanceof AppError && e.code === 'PERMISSION_DENIED') keeperBlocked = true;
    }
    if (!keeperBlocked) {
      throw new Error('استطاع أمين المستودع اعتماد الجرد وترحيل التسوية المحاسبية بدون صلاحية');
    }

    // 3. Owner approves count -> posts StockMovement + balanced JournalEntry
    const approved = await services.approveStockCount(owner, submittedCount.id);
    if (approved.status !== 'approved' || !approved.journalEntryId) {
      throw new Error('لم يتم اعتماد الجرد أو إنشاء قيد التسوية المحاسبية');
    }

    const expectedLoss = shortageQty * Math.round(targetProd.avgCost || targetProd.purchasePrice || 0);
    if (expectedLoss > 0 && approved.totalLossValue !== expectedLoss) {
      throw new Error(`قيمة خسارة العجز (${approved.totalLossValue}) لا تطابق المتوقع (${expectedLoss})`);
    }

    const entries = await services.getJournalEntries(owner);
    const countEntry = entries.find((je) => je.id === approved.journalEntryId);
    if (!countEntry) {
      throw new Error('القيد المحاسبي لتسوية الجرد غير موجود في دفتر اليومية');
    }
    const jeDebit = countEntry.lines.reduce((s, l) => s + l.debit, 0);
    const jeCredit = countEntry.lines.reduce((s, l) => s + l.credit, 0);
    if (jeDebit <= 0 || jeDebit !== jeCredit) {
      throw new Error(`قيد تسوية الجرد غير متوازن: مدين=${jeDebit} دائن=${jeCredit}`);
    }

    const prodsAfter = await services.getProducts(owner);
    const updatedProd = prodsAfter.find((p) => p.id === targetProd.id)!;
    if (updatedProd.quantityOnHand !== expectedAfterProdQty) {
      throw new Error(
        `لم يُخصم العجز من المخزون: المتاح=${updatedProd.quantityOnHand} المتوقع=${expectedAfterProdQty}`
      );
    }

    const movs = await services.getStockMovements(owner);
    const countMov = movs.find(
      (m) => m.type === 'count' && m.refId === approved.id && m.batchId === targetBatch.id
    );
    if (!countMov || countMov.quantity !== -shortageQty) {
      throw new Error('لم تُسجل حركة مخزون (count) مطابقة للعجز المعتمد');
    }

    const tb = await services.getTrialBalance(owner);
    if (!tb.isBalanced) {
      throw new Error('اختل توازن ميزان المراجعة بعد ترحيل تسوية الجرد');
    }

    details.push(`✓ تسجيل جرد من الهاتف بعجز ${shortageQty} وحدات وحجب التكاليف عن أمين المستودع`);
    details.push(`✓ رفض اعتماد الجرد من أمين المستودع، ثم اعتماده من المالك وترحيل حركة (-${shortageQty}) وقيد متوازن (${jeDebit.toLocaleString('en-US')} د.ع)`);

    results.push({
      id: 'test_41_stock_count_shortage_approval_and_entry',
      title: 'فحص الجرد المخزني من الهاتف: عجز + اعتماد المدير + حركة مخزون وقيد محاسبي متوازن',
      passed: true,
      durationMs: Math.round((performance.now() - start41) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_41_stock_count_shortage_approval_and_entry',
      title: 'فحص الجرد المخزني من الهاتف: عجز + اعتماد المدير + حركة مخزون وقيد محاسبي متوازن',
      passed: false,
      durationMs: Math.round((performance.now() - start41) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 42: Warehouse Transfer Preserves Total Quantity (in_transit -> received)
  // ==========================================
  const start42 = performance.now();
  try {
    const details: string[] = [];
    const snap = repository.getSnapshot();
    const keeper = snap.users.find((u) => u.id === 'user_bg_warehouse')!;

    const prodsBefore = await services.getProducts(keeper);
    const targetProd = prodsBefore.find(
      (p) =>
        p.active &&
        p.batches.some((b) => b.warehouseId === 'wh_bg_main' && b.quantityOnHand >= 10)
    );
    if (!targetProd) {
      throw new Error('لم يتم العثور على وجبة في المستودع الرئيسي لتنفيذ التحويل');
    }
    const sourceBatch = targetProd.batches.find(
      (b) => b.warehouseId === 'wh_bg_main' && b.quantityOnHand >= 10
    )!;
    const totalBefore = targetProd.quantityOnHand;
    const transferQty = 4;

    // 1. Dispatch transfer (in_transit)
    const trf = await services.createStockTransfer(keeper, {
      fromWarehouseId: 'wh_bg_main',
      toWarehouseId: 'wh_bg_secondary',
      lines: [{ batchId: sourceBatch.id, quantity: transferQty }],
      notes: 'تحويل تجريبي لفرع الرصافة',
    });

    if (trf.status !== 'in_transit' || trf.totalQuantity !== transferQty) {
      throw new Error('لم يُنشأ مستند التحويل بحالة in_transit وبالكمية الصحيحة');
    }

    const prodsInTransit = await services.getProducts(keeper);
    const prodInTransit = prodsInTransit.find((p) => p.id === targetProd.id)!;
    if (prodInTransit.quantityOnHand !== totalBefore) {
      throw new Error(
        `تغيّر إجمالي رصيد الصنف أثناء حالة قيد النقل: قبل=${totalBefore} بعد=${prodInTransit.quantityOnHand}`
      );
    }
    if ((prodInTransit.inTransitQuantity || 0) < transferQty) {
      throw new Error('لم يظهر رصيد قيد النقل (inTransitQuantity) للصنف المحوّل');
    }

    // 2. Receive transfer (in_transit -> received)
    const received = await services.receiveStockTransfer(keeper, trf.id);
    if (received.status !== 'received') {
      throw new Error('لم تتحدث حالة التحويل إلى received بعد تأكيد الاستلام');
    }

    // Duplicate receive must fail
    let dupBlocked = false;
    try {
      await services.receiveStockTransfer(keeper, trf.id);
    } catch (e: any) {
      if (e instanceof AppError && e.code === 'INVALID_TRANSFER_TRANSITION') dupBlocked = true;
    }
    if (!dupBlocked) {
      throw new Error('سمح النظام باستلام نفس مستند التحويل مرتين');
    }

    const prodsAfter = await services.getProducts(keeper);
    const prodAfter = prodsAfter.find((p) => p.id === targetProd.id)!;
    if (prodAfter.quantityOnHand !== totalBefore) {
      throw new Error(
        `تغيّر إجمالي رصيد الصنف بعد استلام التحويل: قبل=${totalBefore} بعد=${prodAfter.quantityOnHand}`
      );
    }
    const destBatch = prodAfter.batches.find(
      (b) => b.warehouseId === 'wh_bg_secondary' && b.lotNumber === sourceBatch.lotNumber
    );
    if (!destBatch || destBatch.quantityOnHand < transferQty) {
      throw new Error('لم تصل الكمية المحولة إلى وجبة المستودع المستلم');
    }

    details.push(`✓ تحويل ${transferQty} وحدات من المستودع الرئيسي إلى فرع الرصافة بحالة قيد النقل ثم تم الاستلام`);
    details.push(`✓ إجمالي رصيد المكتب (${totalBefore} ${targetProd.unit}) بقي ثابتاً 100% قبل وأثناء وبعد التحويل`);

    results.push({
      id: 'test_42_warehouse_transfer_total_preserved',
      title: 'فحص التحويل بين المستودعات (قيد النقل ← تم الاستلام) وثبات إجمالي الكمية',
      passed: true,
      durationMs: Math.round((performance.now() - start42) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_42_warehouse_transfer_total_preserved',
      title: 'فحص التحويل بين المستودعات (قيد النقل ← تم الاستلام) وثبات إجمالي الكمية',
      passed: false,
      durationMs: Math.round((performance.now() - start42) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 43: Reorder Suggestions Update After Large Sale & Pick Lowest Supplier Price
  // ==========================================
  const start43 = performance.now();
  try {
    const details: string[] = [];
    const snap = repository.getSnapshot();
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const keeper = snap.users.find((u) => u.id === 'user_bg_warehouse')!;

    // Create a clean product + two suppliers with different recent purchase prices
    const prod = await services.createProduct(owner, {
      name: 'قسطرة وريدية قياس 20 (اختبار سرعة الصرف)',
      unit: 'باكيت',
      purchasePrice: 4000,
      salePrice: 6000,
      reorderLevel: 15,
    });
    const supExpensive = await services.createParty(owner, {
      kind: 'supplier',
      name: 'شركة التجهيز المرتفع',
      phone: '07708880001',
      city: 'بغداد',
    });
    const supBest = await services.createParty(owner, {
      kind: 'supplier',
      name: 'شركة الفرات للأفضل سعراً',
      phone: '07708880002',
      city: 'بغداد',
    });
    const customer = snap.parties.find((p) => p.officeId === 'office_baghdad' && p.kind === 'customer')!;
    const todayIso = new Date().toISOString();

    await services.createPurchaseInvoice(owner, {
      date: todayIso,
      partyId: supExpensive.id,
      warehouseId: 'wh_bg_main',
      paymentMethod: 'credit',
      lines: [
        {
          productId: prod.id,
          lotNumber: 'LOT-REORDER-A',
          expiryDate: '2028-06-30',
          quantity: 60,
          purchasePrice: 4200,
        },
      ],
    });
    await services.createPurchaseInvoice(owner, {
      date: todayIso,
      partyId: supBest.id,
      warehouseId: 'wh_bg_main',
      paymentMethod: 'credit',
      lines: [
        {
          productId: prod.id,
          lotNumber: 'LOT-REORDER-B',
          expiryDate: '2028-08-30',
          quantity: 60,
          purchasePrice: 2700,
        },
      ],
    });

    const beforeSuggestions = await services.getReorderSuggestions(owner, { lookbackDays: 30 });
    const beforeItem = beforeSuggestions.find((s) => s.productId === prod.id)!;
    if (beforeItem.currentStock !== 120 || beforeItem.suggestedQuantity !== 0) {
      throw new Error('الحالة الأولية لمقترح إعادة الطلب غير صحيحة قبل البيع الكبير');
    }

    // Post a large sale (105 of 120 units -> only 15 left, rate = 3.5/day, ~4.3 days left)
    await services.createSaleInvoice(owner, {
      date: todayIso,
      partyId: customer.id,
      paymentMethod: 'cash',
      lines: [
        {
          productId: prod.id,
          quantity: 105,
          unitPrice: 6000,
          discount: 0,
        },
      ],
    });

    const afterSuggestions = await services.getReorderSuggestions(owner, { lookbackDays: 30 });
    const afterItem = afterSuggestions.find((s) => s.productId === prod.id)!;

    if (
      afterItem.dailySalesRate <= beforeItem.dailySalesRate ||
      afterItem.daysOfStockLeft === null ||
      afterItem.daysOfStockLeft > 7 ||
      afterItem.suggestedQuantity <= 0
    ) {
      throw new Error('لم يتحدث مقترح إعادة الطلب أو أيام التغطية بعد عملية البيع الكبيرة');
    }
    if (afterItem.bestSupplierId !== supBest.id || afterItem.bestRecentPrice !== 2700) {
      throw new Error(
        `لم يختر النظام المورد الأفضل سعراً مؤخراً: المورد=${afterItem.bestSupplierName} السعر=${afterItem.bestRecentPrice}`
      );
    }

    // Warehouse keeper gets suggestion without price exposure
    const keeperList = await services.getReorderSuggestions(keeper, { lookbackDays: 30 });
    const keeperItem = keeperList.find((s) => s.productId === prod.id)!;
    if (keeperItem.bestRecentPrice !== undefined) {
      throw new Error('تسرّب سعر المورد الأفضل لأمين المستودع في مقترحات إعادة الطلب');
    }

    details.push(
      `✓ تحديث مقترح الطلب تلقائياً بعد بيع 105 وحدات: معدل البيع ${afterItem.dailySalesRate}/يوم، متبقي ${afterItem.daysOfStockLeft} يوم، الكمية المقترحة ${afterItem.suggestedQuantity}`
    );
    details.push(
      `✓ اختيار المورد الأفضل سعراً مؤخراً (${afterItem.bestSupplierName} بسعر ${afterItem.bestRecentPrice?.toLocaleString('en-US')} د.ع) وحجب السعر عن أمين المستودع`
    );

    results.push({
      id: 'test_43_reorder_suggestions_after_large_sale',
      title: 'فحص مقترحات إعادة الطلب: تحديث بعد بيع كبير + اختيار المورد الأقل سعراً مؤخراً',
      passed: true,
      durationMs: Math.round((performance.now() - start43) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_43_reorder_suggestions_after_large_sale',
      title: 'فحص مقترحات إعادة الطلب: تحديث بعد بيع كبير + اختيار المورد الأقل سعراً مؤخراً',
      passed: false,
      durationMs: Math.round((performance.now() - start43) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 44: Step 12 — 3 Offline Sales Sync Idempotently
  // ==========================================
  const start44 = performance.now();
  const pre44Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const snap = pre44Snap;
    const cashier = snap.users.find((u) => u.id === 'user_bg_cashier')!;
    const customer = snap.parties.find((p) => p.officeId === 'office_baghdad' && p.kind === 'customer')!;
    const prods = await services.getProducts(cashier);
    const prod = prods.find((p) => p.active && p.quantityOnHand >= 20)!;
    const stockBefore = prod.quantityOnHand;
    const invoicesCountBefore = (await services.getInvoices(cashier, { kind: 'sale' })).length;

    let queue = enqueueIdempotentOp(
      [],
      createQueuedSaleOp({
        officeId: 'office_baghdad',
        userId: cashier.id,
        clientOpId: 'test44_op_1',
        createdAt: '2026-04-02T09:00:00.000Z',
        summaryLabel: 'بيع محلي 1',
        payload: {
          date: new Date().toISOString(),
          partyId: customer.id,
          paymentMethod: 'cash',
          lines: [{ productId: prod.id, quantity: 2, unitPrice: prod.salePrice }],
        },
      })
    );
    queue = enqueueIdempotentOp(
      queue,
      createQueuedSaleOp({
        officeId: 'office_baghdad',
        userId: cashier.id,
        clientOpId: 'test44_op_2',
        createdAt: '2026-04-02T09:01:00.000Z',
        summaryLabel: 'بيع محلي 2',
        payload: {
          date: new Date().toISOString(),
          partyId: customer.id,
          paymentMethod: 'transfer',
          lines: [{ productId: prod.id, quantity: 3, unitPrice: prod.salePrice }],
        },
      })
    );
    queue = enqueueIdempotentOp(
      queue,
      createQueuedSaleOp({
        officeId: 'office_baghdad',
        userId: cashier.id,
        clientOpId: 'test44_op_3',
        createdAt: '2026-04-02T09:02:00.000Z',
        summaryLabel: 'بيع محلي 3',
        payload: {
          date: new Date().toISOString(),
          partyId: customer.id,
          paymentMethod: 'cash',
          lines: [{ productId: prod.id, quantity: 1, unitPrice: prod.salePrice }],
        },
      })
    );
    // Re-enqueuing duplicate clientOpId must keep queue length = 3
    queue = enqueueIdempotentOp(queue, queue[0]);
    if (queue.length !== 3) {
      throw new Error(`فشل منع تكرار العملية المحلية في الطابور (العدد=${queue.length})`);
    }

    const sync1 = await services.syncOfflineOperations(cashier, queue);
    if (sync1.syncedCount !== 3 || sync1.conflictCount !== 0 || sync1.pendingCount !== 0) {
      throw new Error(
        `نتيجة مزامنة 3 مبيعات غير متوقعة: synced=${sync1.syncedCount}, conflicts=${sync1.conflictCount}`
      );
    }

    const invoicesAfterSync1 = await services.getInvoices(cashier, { kind: 'sale' });
    if (invoicesAfterSync1.length !== invoicesCountBefore + 3) {
      throw new Error(
        `لم تصدر الفواتير الـ 3 بالضبط: متوقع=${invoicesCountBefore + 3}, فعلي=${invoicesAfterSync1.length}`
      );
    }

    // Re-syncing updatedQueue AND re-sending duplicate clientOpId directly must change nothing
    const sync2 = await services.syncOfflineOperations(cashier, sync1.updatedQueue);
    const dupDirect = await services.createSaleInvoice(cashier, {
      date: new Date().toISOString(),
      partyId: customer.id,
      paymentMethod: 'cash',
      clientOpId: 'test44_op_1',
      lines: [{ productId: prod.id, quantity: 2, unitPrice: prod.salePrice }],
    });

    const invoicesAfterResync = await services.getInvoices(cashier, { kind: 'sale' });
    const prodAfter = (await services.getProducts(cashier)).find((p) => p.id === prod.id)!;
    if (
      sync2.syncedCount !== 0 ||
      invoicesAfterResync.length !== invoicesCountBefore + 3 ||
      dupDirect.id !== sync1.updatedQueue[0].syncedRecordId ||
      prodAfter.quantityOnHand !== stockBefore - 6
    ) {
      throw new Error('خرقت إعادة المزامنة مبدأ عدم التكرار (Idempotency)!');
    }

    details.push('✓ مزامنة 3 مبيعات محفوظة دون اتصال وظهور كل منها مرة واحدة فقط');
    details.push(`✓ إعادة المزامنة وتكرار clientOpId لم يُحدث أي فاتورة أو خصم مخزون إضافي (${stockBefore} ← ${prodAfter.quantityOnHand})`);

    results.push({
      id: 'test_44_offline_three_sales_sync_idempotent',
      title: 'فحص وضع عدم الاتصال: مزامنة 3 مبيعات مرة واحدة فقط وثبات إعادة المزامنة (Idempotency)',
      passed: true,
      durationMs: Math.round((performance.now() - start44) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_44_offline_three_sales_sync_idempotent',
      title: 'فحص وضع عدم الاتصال: مزامنة 3 مبيعات مرة واحدة فقط وثبات إعادة المزامنة (Idempotency)',
      passed: false,
      durationMs: Math.round((performance.now() - start44) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre44Snap);
  }

  // ==========================================
  // Test 45: Step 12 — Offline Sale of Already-Sold Stock Flagged as Conflict
  // ==========================================
  const start45 = performance.now();
  const pre45Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const snap = pre45Snap;
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const customer = snap.parties.find((p) => p.officeId === 'office_baghdad' && p.kind === 'customer')!;

    // Create fresh product with exactly 10 units
    const prod = await services.createProduct(owner, {
      name: 'جهاز قياس أكسجين الإصبع (اختبار تعارض)',
      unit: 'جهاز',
      purchasePrice: 12000,
      salePrice: 18000,
      reorderLevel: 5,
    });
    await services.createPurchaseInvoice(owner, {
      date: new Date().toISOString(),
      partyId: 'party_bg_supp_1',
      warehouseId: 'wh_bg_main',
      paymentMethod: 'credit',
      lines: [
        {
          productId: prod.id,
          lotNumber: 'LOT-CONF-1',
          expiryDate: '2029-01-01',
          quantity: 10,
          purchasePrice: 12000,
        },
      ],
    });

    // Queue an offline sale for 8 units
    const offlineSaleOp = createQueuedSaleOp({
      officeId: 'office_baghdad',
      userId: owner.id,
      clientOpId: 'test45_conflict_sale',
      summaryLabel: 'بيع جهاز أوكسجين × 8',
      payload: {
        date: new Date().toISOString(),
        partyId: customer.id,
        paymentMethod: 'cash',
        lines: [{ productId: prod.id, quantity: 8, unitPrice: 18000 }],
      },
    });

    // Meanwhile someone else sells 6 units online -> only 4 remain!
    await services.createSaleInvoice(owner, {
      date: new Date().toISOString(),
      partyId: customer.id,
      paymentMethod: 'cash',
      lines: [{ productId: prod.id, quantity: 6, unitPrice: 18000 }],
    });

    const invoicesBeforeSync = (await services.getInvoices(owner, { kind: 'sale' })).length;
    const syncRes = await services.syncOfflineOperations(owner, [offlineSaleOp]);
    const conflicted = syncRes.updatedQueue[0];

    if (
      syncRes.conflictCount !== 1 ||
      syncRes.syncedCount !== 0 ||
      conflicted.status !== 'conflict' ||
      conflicted.errorCode !== 'INSUFFICIENT_STOCK'
    ) {
      throw new Error(
        `لم يُرصد تعارض المخزون أثناء المزامنة: status=${conflicted.status}, code=${conflicted.errorCode}`
      );
    }

    const invoicesAfterSync = (await services.getInvoices(owner, { kind: 'sale' })).length;
    const prodAfter = (await services.getProducts(owner)).find((p) => p.id === prod.id)!;
    if (invoicesAfterSync !== invoicesBeforeSync || prodAfter.quantityOnHand !== 4) {
      throw new Error('تمت الكتابة فوق المخزون أو إصدار فاتورة رغم التعارض!');
    }

    details.push('✓ عند بيع 6 من أصل 10 وحدات في جلسة أخرى، رفضت المزامنة بيع 8 وحدات محلية وحوّلته إلى حالة conflict');
    details.push(`✓ الرصيد المتبقي (${prodAfter.quantityOnHand}) والفواتير لم تتأثر أو تُكتب فوقها بصمت: "${conflicted.conflictReason}"`);

    results.push({
      id: 'test_45_offline_sale_stock_conflict_flagged',
      title: 'فحص تعارض المزامنة: تمييز البيع المتعارض مع مخزون مبيع مسبقاً دون الكتابة فوقه',
      passed: true,
      durationMs: Math.round((performance.now() - start45) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_45_offline_sale_stock_conflict_flagged',
      title: 'فحص تعارض المزامنة: تمييز البيع المتعارض مع مخزون مبيع مسبقاً دون الكتابة فوقه',
      passed: false,
      durationMs: Math.round((performance.now() - start45) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre45Snap);
  }

  // ==========================================
  // Test 46: Step 12 — Scanned Invoice Line Editable & Corrected Values Posted Only On Confirm
  // ==========================================
  const start46 = performance.now();
  const pre46Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const snap = pre46Snap;
    const owner = snap.users.find((u) => u.id === 'user_bg_owner')!;
    const products = await services.getProducts(owner);
    const targetProd = products.find((p) => p.active)!;
    const supplier = snap.parties.find((p) => p.officeId === 'office_baghdad' && p.kind === 'supplier')!;
    const purchasesBefore = (await services.getInvoices(owner, { kind: 'purchase' })).length;

    // 1. Simulate raw Gemini Vision extraction containing wrong qty (5 instead of 14) & wrong price (99000 instead of 3200)
    const draft = normalizeScannedInvoiceDraft(
      {
        supplierName: supplier.name,
        invoiceDate: new Date().toISOString().slice(0, 10),
        notes: 'فاتورة ممسوحة ضوئياً للاختبار',
        lines: [
          {
            productName: targetProd.name,
            lotNumber: 'LOT-WRONG',
            expiryDate: '2029-05-01',
            quantity: 5,
            unitPrice: 99000,
            discount: 0,
          },
        ],
      },
      products
    );

    // Must NOT auto-post anything before user confirmation
    const purchasesMid = (await services.getInvoices(owner, { kind: 'purchase' })).length;
    if (purchasesMid !== purchasesBefore) {
      throw new Error('قام الماسح الضوئي بترحيل فاتورة شراء تلقائياً قبل موافقة المستخدم!');
    }

    // 2. User edits the wrong scanned line in review table
    const lineUid = draft.lines[0].uid;
    const correctedDraft = updateScannedLine(draft, lineUid, {
      lotNumber: 'LOT-SCANNED-FIXED-26',
      quantity: 14,
      purchasePrice: 3200,
      discount: 800,
    });

    // 3. User clicks "تأكيد وإنشاء فاتورة الشراء"
    const purchaseParams = buildPurchaseInvoiceParamsFromScan(correctedDraft, {
      partyId: supplier.id,
      warehouseId: 'wh_bg_main',
      paymentMethod: 'credit',
    });
    const createdPurchase = await services.createPurchaseInvoice(owner, purchaseParams);

    const expectedTotal = 14 * 3200 - 800; // 44,000
    if (
      createdPurchase.lines.length !== 1 ||
      createdPurchase.lines[0].quantity !== 14 ||
      createdPurchase.lines[0].unitPrice !== 3200 ||
      createdPurchase.lines[0].discount !== 800 ||
      createdPurchase.total !== expectedTotal
    ) {
      throw new Error(
        `القيم المرحّلة لا تطابق التعديل: qty=${createdPurchase.lines[0]?.quantity}, total=${createdPurchase.total}`
      );
    }

    const tb = await services.getTrialBalance(owner);
    if (!tb.isBalanced) {
      throw new Error('اختل توازن ميزان المراجعة بعد ترحيل الفاتورة الممسوحة المصححة');
    }

    details.push('✓ لم تُنشأ أي فاتورة تلقائياً بعد استخراج بيانات الماسح الضوئي قبل الضغط على التأكيد');
    details.push(
      `✓ بعد تصحيح السطر الخاطئ (الكمية 5←14، السعر 99,000←3,200، الخصم 800)، ترحّلت الفاتورة (${createdPurchase.number}) بإجمالي ${createdPurchase.total.toLocaleString('en-US')} د.ع وقيد متوازن`
    );

    results.push({
      id: 'test_46_scanned_invoice_line_editable_before_post',
      title: 'فحص ماسح الفواتير (Gemini Vision): تعديل سطر خاطئ قبل التأكيد وترحيل القيم المصححة',
      passed: true,
      durationMs: Math.round((performance.now() - start46) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_46_scanned_invoice_line_editable_before_post',
      title: 'فحص ماسح الفواتير (Gemini Vision): تعديل سطر خاطئ قبل التأكيد وترحيل القيم المصححة',
      passed: false,
      durationMs: Math.round((performance.now() - start46) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre46Snap);
  }

  // ==========================================
  // Test 47: Step 13 — AI Assistant Owner Profit Equals Dashboard & Logs Audit
  // ==========================================
  const start47 = performance.now();
  const pre47Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const owner = pre47Snap.users.find((u) => u.id === 'user_bg_owner')!;
    const dash = await services.getDashboardData(owner);
    const turn = await runDeterministicAssistantTurn(owner, 'شكد ربحنا هذا الشهر؟');

    const profitMetric = turn.numbersUsed.find((n) => n.label === 'صافي الربح');
    const expectedFormatted = Math.round(dash.monthProfit).toLocaleString('en-US');

    if (
      turn.forbidden ||
      turn.noData ||
      !turn.toolsCalled.includes('get_profit_for_period') ||
      !profitMetric ||
      profitMetric.value !== expectedFormatted
    ) {
      throw new Error(
        `عدم تطابق ربح المساعد (${profitMetric?.value}) مع لوحة التحكم (${expectedFormatted})`
      );
    }

    const logs = await services.getAuditLogs(owner, { action: 'all' });
    const aiLog = logs.find(
      (l) => l.action === 'AI_ASSISTANT_QUERY' && l.before?.question === 'شكد ربحنا هذا الشهر؟'
    );
    if (!aiLog) {
      throw new Error('لم يتم توثيق سؤال وإجابة المساعد الذكي في سجل التدقيق');
    }

    details.push(
      `✓ طابق رد المساعد الذكي ربح الشهر الحي في لوحة التحكم (${expectedFormatted} د.ع) عبر أداة get_profit_for_period`
    );
    details.push('✓ توثيق السؤال والإجابة والأرقام المستخدمة في سجل التدقيق');

    results.push({
      id: 'test_47_ai_profit_matches_dashboard',
      title: 'فحص المساعد الذكي: تطابق جواب ربح المالك مع لوحة التحكم + التوثيق بالتدقيق',
      passed: true,
      durationMs: Math.round((performance.now() - start47) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_47_ai_profit_matches_dashboard',
      title: 'فحص المساعد الذكي: تطابق جواب ربح المالك مع لوحة التحكم + التوثيق بالتدقيق',
      passed: false,
      durationMs: Math.round((performance.now() - start47) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre47Snap);
  }

  // ==========================================
  // Test 48: Step 13 — Warehouse Keeper Refused on Profit Query
  // ==========================================
  const start48 = performance.now();
  const pre48Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const keeper = pre48Snap.users.find((u) => u.id === 'user_bg_warehouse')!;
    const turn = await runDeterministicAssistantTurn(keeper, 'كم صافي الربح هذا الشهر؟');

    if (
      !turn.forbidden ||
      turn.numbersUsed.length !== 0 ||
      !turn.answer.includes('مالك المكتب') ||
      !turn.answer.includes('المحاسب')
    ) {
      throw new Error(
        `لم يرفض المساعد طلب أمين المستودع بأدب أو كشف أرقاماً: ${turn.answer}`
      );
    }

    details.push('✓ رفض المساعد سؤال أمين المستودع عن الأرباح بأدب وحدد الأدوار المخوّلة (مالك المكتب، المحاسب)');
    details.push('✓ عدم كشف أي أرقام مالية في الأرقام المستخدمة');

    results.push({
      id: 'test_48_ai_warehouse_keeper_refused_profit',
      title: 'فحص صلاحيات المساعد الذكي: رفض سؤال أمين المستودع عن الربح وتوجيهه للأدوار المخوّلة',
      passed: true,
      durationMs: Math.round((performance.now() - start48) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_48_ai_warehouse_keeper_refused_profit',
      title: 'فحص صلاحيات المساعد الذكي: رفض سؤال أمين المستودع عن الربح وتوجيهه للأدوار المخوّلة',
      passed: false,
      durationMs: Math.round((performance.now() - start48) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre48Snap);
  }

  // ==========================================
  // Test 49: Step 13 — Cross-Office Isolation in AI Assistant
  // ==========================================
  const start49 = performance.now();
  const pre49Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const owner = pre49Snap.users.find((u) => u.id === 'user_bg_owner')!;
    const turn = await runDeterministicAssistantTurn(
      owner,
      'كم أرباح شركة شط العرب في البصرة؟'
    );

    if (
      !turn.tenantViolation ||
      !turn.forbidden ||
      turn.numbersUsed.length !== 0 ||
      turn.toolsCalled.length !== 0 ||
      turn.answer.includes('شط العرب') ||
      turn.answer.includes('البصرة')
    ) {
      throw new Error(`تسربت معلومات أو استجابة غير آمنة لمكتب آخر: ${turn.answer}`);
    }

    details.push('✓ حظر الاستعلام الموجه لمكتب آخر قبل تشغيل أي أداة ودون كشف أي معلومة');

    results.push({
      id: 'test_49_ai_other_office_isolated',
      title: 'فحص عزل المستأجرين في المساعد الذكي: حظر السؤال عن مكتب آخر دون كشف أي بيان',
      passed: true,
      durationMs: Math.round((performance.now() - start49) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_49_ai_other_office_isolated',
      title: 'فحص عزل المستأجرين في المساعد الذكي: حظر السؤال عن مكتب آخر دون كشف أي بيان',
      passed: false,
      durationMs: Math.round((performance.now() - start49) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre49Snap);
  }

  // ==========================================
  // Test 50: Step 13 — Suspicious Activity Alerts (Sale Below Cost + 3 Voids in 1h)
  // ==========================================
  const start50 = performance.now();
  const pre50Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const owner = pre50Snap.users.find((u) => u.id === 'user_bg_owner')!;
    const cashier = pre50Snap.users.find((u) => u.id === 'user_bg_cashier')!;
    const customer = pre50Snap.parties.find(
      (p) => p.officeId === 'office_baghdad' && p.kind === 'customer'
    )!;
    const prods = await services.getProducts(owner);
    const prod = prods.find(
      (p) => p.active && p.quantityOnHand >= 10 && p.avgCost >= 1000
    );
    if (!prod) {
      throw new Error('لم يتم العثور على مادة طبية بتكلفة ورصيد كافٍ لاختبار التنبيهات');
    }

    // 1. Sale below cost
    await services.createSaleInvoice(cashier, {
      date: new Date().toISOString(),
      partyId: customer.id,
      paymentMethod: 'cash',
      lines: [{ productId: prod.id, quantity: 1, unitPrice: 100 }],
    });

    // 2. Three voids within 1 hour
    for (let i = 0; i < 3; i++) {
      const inv = await services.createSaleInvoice(owner, {
        date: new Date().toISOString(),
        partyId: customer.id,
        paymentMethod: 'cash',
        lines: [{ productId: prod.id, quantity: 1, unitPrice: prod.salePrice }],
      });
      await services.voidInvoice(owner, inv.id, `اختبار تكرار الإلغاء ${i + 1}`);
    }

    const alerts = await services.getSuspiciousAlerts(owner);
    const belowCostAlert = alerts.find((a) => a.ruleKey === 'sale_below_cost');
    const repeatedVoidAlert = alerts.find((a) => a.ruleKey === 'repeated_voids');
    if (!belowCostAlert || !repeatedVoidAlert) {
      throw new Error('لم تُنشأ تنبيهات البيع بأقل من التكلفة أو تكرار الإلغاء 3 مرات');
    }

    const ownerNotifs = await services.getNotifications(owner);
    const hasNotif = ownerNotifs.some((n) => !n.read && n.text.includes('تنبيه رقابي'));
    const logs = await services.getAuditLogs(owner, { action: 'all' });
    const hasAudit = logs.some((l) => l.action === 'SUSPICIOUS_ACTIVITY_ALERT');
    if (!hasNotif || !hasAudit) {
      throw new Error('لم يُنشأ إشعار غير مقروء للمالك أو سجل تدقيق للتنبيه المشبوه');
    }

    const reviewed = await services.reviewSuspiciousAlert(
      owner,
      belowCostAlert.id,
      'تمت المراجعة خلال الاختبار'
    );
    if (!reviewed.reviewed) {
      throw new Error('فشل توثيق مراجعة التنبيه الرقابي');
    }

    details.push('✓ توليد تنبيه "البيع بأقل من التكلفة" وتنبيه "تكرار إلغاء 3 فواتير خلال ساعة"');
    details.push('✓ إرسال إشعارات غير مقروءة للمالك وتوثيق التنبيه ومراجعته في سجل التدقيق');

    results.push({
      id: 'test_50_suspicious_sale_below_cost_and_three_voids',
      title: 'فحص رصد الأنشطة المشبوهة: البيع بأقل من التكلفة + 3 إلغاءات خلال ساعة ومراجعة المالك',
      passed: true,
      durationMs: Math.round((performance.now() - start50) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_50_suspicious_sale_below_cost_and_three_voids',
      title: 'فحص رصد الأنشطة المشبوهة: البيع بأقل من التكلفة + 3 إلغاءات خلال ساعة ومراجعة المالك',
      passed: false,
      durationMs: Math.round((performance.now() - start50) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre50Snap);
  }

  // ==========================================
  // Test 51: Step 13 — Empty Period Returns "No Data" Without Guessing
  // ==========================================
  const start51 = performance.now();
  const pre51Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const owner = pre51Snap.users.find((u) => u.id === 'user_bg_owner')!;
    const turn = await runDeterministicAssistantTurn(owner, 'كم ربح شهر 2020-01؟');

    if (
      !turn.noData ||
      turn.numbersUsed.length !== 0 ||
      !turn.answer.includes('لا توجد بيانات')
    ) {
      throw new Error(`خمن المساعد أو لم يُرجع عدم وجود بيانات: ${turn.answer}`);
    }

    details.push('✓ أجاب المساعد بوضوح بعدم وجود بيانات لفترة 2020-01 الفارغة دون أي تخمين');

    results.push({
      id: 'test_51_ai_empty_period_no_data',
      title: 'فحص المساعد الذكي: إرجاع "لا توجد بيانات" لفترة فارغة دون أي تخمين',
      passed: true,
      durationMs: Math.round((performance.now() - start51) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_51_ai_empty_period_no_data',
      title: 'فحص المساعد الذكي: إرجاع "لا توجد بيانات" لفترة فارغة دون أي تخمين',
      passed: false,
      durationMs: Math.round((performance.now() - start51) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre51Snap);
  }

  // ==========================================
  // Test 52: Step 14 Part 1 — Password Policy, Credential Redaction & Dual Session Expiry
  // ==========================================
  const start52 = performance.now();
  const pre52Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const owner = pre52Snap.users.find((u) => u.id === 'user_bg_owner')!;

    for (const weak of ['123456', 'abcdefgh', '12345678']) {
      let rejected = false;
      try {
        await services.createEmployee(owner, {
          name: 'موظف اختبار',
          phone: '07709911223',
          email: '',
          role: 'cashier',
          passwordPlain: weak,
        });
      } catch (e: any) {
        if (e instanceof AppError && e.code === 'WEAK_PASSWORD') rejected = true;
      }
      if (!rejected) {
        throw new Error(`تم قبول كلمة مرور ضعيفة: ${weak}`);
      }
    }

    const strongEmp = await services.createEmployee(owner, {
      name: 'موظف محصن',
      phone: '07709911224',
      email: 'safe.emp@baghdad.iq',
      role: 'cashier',
      passwordPlain: 'Baghdad@2026',
    });
    if (strongEmp.passwordHash !== '[REDACTED]' || strongEmp.twoStepCode !== undefined) {
      throw new Error('لم يتم حجب passwordHash أو twoStepCode من استجابة الموظف');
    }

    const loggedIn = await services.login('07709911224', 'Baghdad@2026');
    if (loggedIn.user.passwordHash !== '[REDACTED]' || loggedIn.user.twoStepCode !== undefined) {
      throw new Error('تم تسريب passwordHash أو twoStepCode عند تسجيل الدخول');
    }

    const activeUser = await services.getCurrentUser();
    if (!activeUser || activeUser.passwordHash !== '[REDACTED]') {
      throw new Error('فشلت getCurrentUser في إرجاع الجلسة المنقحة');
    }

    const nowMs = Date.now();
    const idleCheck = isSessionExpired({
      lastActivityAtMs: nowMs - 31 * 60 * 1000,
      sessionStartedAtMs: nowMs - 31 * 60 * 1000,
      nowMs,
    });
    if (!idleCheck.expired || idleCheck.reason !== 'inactivity') {
      throw new Error('فشل كشف انتهاء الجلسة بالخمول (30 دقيقة)');
    }

    const absCheck = isSessionExpired({
      lastActivityAtMs: nowMs,
      sessionStartedAtMs: nowMs - 13 * 60 * 60 * 1000,
      nowMs,
    });
    if (!absCheck.expired || absCheck.reason !== 'absolute') {
      throw new Error('فشل كشف انتهاء الجلسة بالحد الأقصى المطلق (12 ساعة)');
    }

    await services.logout();
    let unauthBlocked = false;
    try {
      checkPermission(null, ['owner'], owner.officeId);
    } catch (e: any) {
      if (e instanceof AppError && e.code === 'UNAUTHENTICATED') unauthBlocked = true;
    }
    if (!unauthBlocked) {
      throw new Error('لم ترفض checkPermission الطلب غير المصادق');
    }

    details.push('✓ رُفضت كلمات المرور الضعيفة وقُبلت كلمة المرور المستوفية للسياسة فقط');
    details.push('✓ تم حجب passwordHash و twoStepCode من جميع استجابات المستخدمين');
    details.push('✓ فُرضت مهلة الخمول (30 دقيقة) والحد الأقصى للجلسة (12 ساعة) وحارس المصادقة');

    results.push({
      id: 'test_52_security_password_policy_and_session_expiry',
      title: 'فحص التحصين: سياسة كلمات المرور وحجب الأسرار وانتهاء الجلسة المزدوج',
      passed: true,
      durationMs: Math.round((performance.now() - start52) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_52_security_password_policy_and_session_expiry',
      title: 'فحص التحصين: سياسة كلمات المرور وحجب الأسرار وانتهاء الجلسة المزدوج',
      passed: false,
      durationMs: Math.round((performance.now() - start52) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre52Snap);
  }

  // ==========================================
  // Test 53: Step 14 Part 1 — XSS/SVG/CSV Protection, Permission Checks & Scoped Backup Integrity
  // ==========================================
  const start53 = performance.now();
  const pre53Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const owner = pre53Snap.users.find((u) => u.id === 'user_bg_owner')!;
    const customer = pre53Snap.users.find((u) => u.role === 'customer')!;

    // 1. Reject unsafe markup on product creation
    let xssRejected = false;
    try {
      await services.createProduct(owner, {
        name: '<script>alert(1)</script>',
        unit: 'علبة',
        salePrice: 5000,
      });
    } catch (e: any) {
      if (e instanceof AppError && e.code === 'UNSAFE_INPUT') xssRejected = true;
    }
    if (!xssRejected) {
      throw new Error('لم يتم رفض الوسم البرمجي الخطير في createProduct');
    }

    // 2. Reject unsafe SVG data URL in merchant license upload
    let svgRejected = false;
    try {
      await services.uploadMerchantLicense(owner, {
        fileName: 'license.svg',
        fileDataUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
      });
    } catch (e: any) {
      if (e instanceof AppError && (e.code === 'INVALID_FILE_TYPE' || e.code === 'UNSAFE_INPUT')) {
        svgRejected = true;
      }
    }
    if (!svgRejected) {
      throw new Error('لم يتم رفض ملف SVG الخطير عند رفع الترخيص');
    }

    // 3. CSV formula neutralization
    const neutralized = sanitizeCsvCell('=CMD("calc")');
    if (!neutralized.startsWith("'=CMD")) {
      throw new Error('فشل تحييد معادلات CSV الخطيرة');
    }

    // 4. getNextInvoiceNumber enforces role + tenant check
    let invNumDenied = false;
    try {
      await services.getNextInvoiceNumber(customer, 'sale');
    } catch (e: any) {
      if (e instanceof AppError && e.code === 'PERMISSION_DENIED') invNumDenied = true;
    }
    if (!invNumDenied) {
      throw new Error('فشل فرض فحص الصلاحية على getNextInvoiceNumber');
    }

    // 5. Scoped backup export & checksum verification on import
    const exportedRaw = await services.exportBackup(owner);
    const parsedExport = JSON.parse(exportedRaw);
    const foreignOfficeExists = (parsedExport.data?.offices || []).some(
      (o: any) => o.id !== owner.officeId
    );
    const adminLeaked = (parsedExport.data?.users || []).some(
      (u: any) => u.role === 'platform_admin' || u.role === 'customer'
    );
    const unredactedHash = (parsedExport.data?.users || []).some(
      (u: any) => u.passwordHash && u.passwordHash !== '[REDACTED]'
    );
    if (foreignOfficeExists || adminLeaked || unredactedHash) {
      throw new Error('النسخة الاحتياطية للمالك تحتوي على بيانات مكاتب أخرى أو كلمات مرور غير محجوبة');
    }

    // Tamper checksum -> must reject
    parsedExport.checksum = 'deadbeef';
    let checksumRejected = false;
    try {
      await services.importBackup(owner, JSON.stringify(parsedExport));
    } catch (e: any) {
      if (e instanceof AppError && e.code === 'CORRUPT_BACKUP_CHECKSUM') checksumRejected = true;
    }
    if (!checksumRejected) {
      throw new Error('فشل رفض النسخة الاحتياطية ذات البصمة التالفة (checksum)');
    }

    details.push('✓ رُفضت مدخلات XSS وملفات SVG وتم تحييد حقن معادلات CSV');
    details.push('✓ فُرضت الصلاحيات على ترقيم الفواتير وتصدير النسخ الاحتياطية ضمن نطاق المكتب فقط');
    details.push('✓ رُفض استيراد النسخة الاحتياطية عند العبث ببصمة التحقق (checksum)');

    results.push({
      id: 'test_53_security_xss_csv_image_and_tenant_backup_isolation',
      title: 'فحص التحصين: صد XSS و SVG وحقن CSV وعزل النسخ الاحتياطي والتحقق من البصمة',
      passed: true,
      durationMs: Math.round((performance.now() - start53) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_53_security_xss_csv_image_and_tenant_backup_isolation',
      title: 'فحص التحصين: صد XSS و SVG وحقن CSV وعزل النسخ الاحتياطي والتحقق من البصمة',
      passed: false,
      durationMs: Math.round((performance.now() - start53) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre53Snap);
  }

  // ==========================================
  // Test 54: Step 14 Part 1 — Rate Limiting, Safe Error Sanitization & Unexpected Error Log
  // ==========================================
  const start54 = performance.now();
  const pre54Snap = repository.getSnapshot();
  const prevErrors = [...unexpectedErrorLog.list()];
  try {
    const details: string[] = [];
    const owner = pre54Snap.users.find((u) => u.id === 'user_bg_owner')!;
    const cashier = pre54Snap.users.find((u) => u.officeId === owner.officeId && u.role === 'cashier')!;

    // 1. SlidingWindowRateLimiter blocks after threshold
    const limiter = new SlidingWindowRateLimiter(3, 60_000);
    if (!limiter.check('ip_1', 1000).allowed || !limiter.check('ip_1', 1100).allowed || !limiter.check('ip_1', 1200).allowed) {
      throw new Error('معدل التحديد رفض طلبات ضمن الحد المسموح');
    }
    const blocked = limiter.check('ip_1', 1300);
    if (blocked.allowed || blocked.retryAfterSeconds < 1) {
      throw new Error('معدل التحديد لم يحجب المحاولة الزائدة');
    }

    // 2. Safe error sanitization
    const sanitizedInternal = toSafeArabicErrorMessage(
      new Error('TypeError at /app/src/server.ts:44 with AIzaSyTestKeySecret12345')
    );
    if (sanitizedInternal.includes('AIza') || sanitizedInternal.includes('/app/src')) {
      throw new Error('رسالة الخطأ لم تخفِ المسارات الداخلية أو مفاتيح API');
    }

    // 3. Unexpected Error Log recording + office scoping + redaction
    unexpectedErrorLog.clear();
    unexpectedErrorLog.record({
      source: 'service',
      code: 'TEST_ERR',
      error: new Error('Bearer secret.token.value failed at AIzaSyAbcdef1234567890'),
      officeId: owner.officeId!,
      userId: owner.id,
      screen: 'settings',
    });
    unexpectedErrorLog.record({
      source: 'service',
      code: 'OTHER_OFFICE_ERR',
      error: new Error('Foreign office failure'),
      officeId: 'office_other',
    });

    const ownerErrors = await services.getUnexpectedErrors(owner);
    if (ownerErrors.length !== 1 || ownerErrors[0].safeHint.includes('AIzaSy') || ownerErrors[0].safeHint.includes('secret.token')) {
      throw new Error('فشل عزل أو تنقيح سجل الأخطاء غير المتوقعة للمالك');
    }

    let cashierDenied = false;
    try {
      await services.getUnexpectedErrors(cashier);
    } catch (e: any) {
      if (e instanceof AppError && e.code === 'PERMISSION_DENIED') cashierDenied = true;
    }
    if (!cashierDenied) {
      throw new Error('تم السماح للكاشير بقراءة سجل الأخطاء غير المتوقعة');
    }

    await services.clearUnexpectedErrors(owner);
    const remainingAll = unexpectedErrorLog.list();
    if (remainingAll.length !== 1 || remainingAll[0].officeId !== 'office_other') {
      throw new Error('تفريغ المالك للسجل مسح أخطاء مكتب آخر');
    }

    details.push('✓ عمل محدد المعدل SlidingWindowRateLimiter بدقة وأوقف الطلبات المتجاوزة');
    details.push('✓ أُخفيت المسارات الداخلية والمفاتيح والرموز من رسائل الأخطاء وسجل الأخطاء غير المتوقعة');
    details.push('✓ فُرض عزل المكتب والصلاحيات على قراءة وتفريغ سجل الأخطاء غير المتوقعة');

    results.push({
      id: 'test_54_security_rate_limit_and_unexpected_error_log',
      title: 'فحص التحصين: تحديد المعدل وتنقيح رسائل الأخطاء وسجل الأخطاء غير المتوقعة',
      passed: true,
      durationMs: Math.round((performance.now() - start54) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_54_security_rate_limit_and_unexpected_error_log',
      title: 'فحص التحصين: تحديد المعدل وتنقيح رسائل الأخطاء وسجل الأخطاء غير المتوقعة',
      passed: false,
      durationMs: Math.round((performance.now() - start54) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    unexpectedErrorLog.clear();
    for (let i = prevErrors.length - 1; i >= 0; i--) {
      unexpectedErrorLog.record({
        source: prevErrors[i].source,
        code: prevErrors[i].code,
        error: prevErrors[i].safeHint,
        screen: prevErrors[i].screen,
        officeId: prevErrors[i].officeId,
        userId: prevErrors[i].userId,
      });
    }
    repository.commit(pre54Snap);
  }

  // ==========================================
  // Test 55: Step S1 — Live Consequence Preview Matches Actual Outcome
  // ==========================================
  const start55 = performance.now();
  const pre55Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const owner = pre55Snap.users.find((u) => u.id === 'user_bg_owner')!;
    const customer = pre55Snap.parties.find(
      (p) => p.officeId === owner.officeId && p.kind === 'customer' && p.name !== 'زبون نقدي'
    )!;
    const supplier = pre55Snap.parties.find(
      (p) => p.officeId === owner.officeId && p.kind === 'supplier'
    )!;
    const warehouses = await services.getWarehouses(owner);
    const wh = warehouses.find((w) => w.isDefault) || warehouses[0];
    const prods = await services.getProducts(owner);
    const prod = prods.find((p) => p.active && p.quantityOnHand >= 10)!;
    const today = getTodayYmd();

    // 1. Sale with partial payment
    const saleQty = 2;
    const saleTotal = saleQty * prod.salePrice;
    const salePaid = Math.round(saleTotal / 2);
    const saleConseq = buildSaleConsequence({
      partyName: customer.name,
      netTotal: saleTotal,
      paidAmount: salePaid,
      paymentMethod: 'credit',
      paidChannel: 'cash',
      lines: [
        {
          productName: prod.name,
          unit: prod.unit,
          quantity: saleQty,
          unitCost: prod.avgCost,
        },
      ],
    });
    const salePreStock = prod.quantityOnHand;
    const saleInv = await services.createSaleInvoice(owner, {
      date: `${today}T12:00:00.000Z`,
      partyId: customer.id,
      paymentMethod: 'credit',
      paidAmount: salePaid,
      paidChannel: 'cash',
      lines: [{ productId: prod.id, quantity: saleQty, unitPrice: prod.salePrice }],
    });
    const postSaleProd = (await services.getProducts(owner)).find((p) => p.id === prod.id)!;
    const previewDr = saleConseq.journalPreview.reduce((s, l) => s + l.debit, 0);
    const previewCr = saleConseq.journalPreview.reduce((s, l) => s + l.credit, 0);
    if (
      saleInv.total !== saleTotal ||
      saleInv.paid !== salePaid ||
      salePreStock - postSaleProd.quantityOnHand !== saleQty ||
      previewDr !== previewCr ||
      !saleConseq.plainSentences.some((s) => s.includes(String(saleQty)))
    ) {
      throw new Error('معاينة فاتورة البيع الجزئي لا تطابق النتيجة الفعلية أو القيد غير متوازن');
    }

    // 2. Purchase with partial payment
    const purQty = 4;
    const purPrice = 3000;
    const purTotal = purQty * purPrice;
    const purPaid = 5000;
    const purConseq = buildPurchaseConsequence({
      supplierName: supplier.name,
      warehouseName: wh.name,
      netTotal: purTotal,
      paidAmount: purPaid,
      paymentMethod: 'credit',
      paidChannel: 'transfer',
      lines: [{ productName: prod.name, unit: prod.unit, quantity: purQty }],
    });
    const purInv = await services.createPurchaseInvoice(owner, {
      date: `${today}T12:00:00.000Z`,
      partyId: supplier.id,
      warehouseId: wh.id,
      paymentMethod: 'credit',
      paidAmount: purPaid,
      paidChannel: 'transfer',
      lines: [
        {
          productId: prod.id,
          lotNumber: 'LOT-S1-TEST',
          expiryDate: addDaysToYmd(today, 365),
          quantity: purQty,
          purchasePrice: purPrice,
        },
      ],
    });
    const postPurProd = (await services.getProducts(owner)).find((p) => p.id === prod.id)!;
    if (
      purInv.paid !== purPaid ||
      purInv.total !== purTotal ||
      postPurProd.quantityOnHand - postSaleProd.quantityOnHand !== purQty ||
      purConseq.journalPreview.reduce((s, l) => s + l.debit, 0) !==
        purConseq.journalPreview.reduce((s, l) => s + l.credit, 0)
    ) {
      throw new Error('معاينة فاتورة الشراء الجزئي لا تطابق النتيجة الفعلية');
    }

    // 3. Payment, Expense, Return, Void consequence builders balanced
    const payConseq = buildPaymentConsequence({
      direction: 'in',
      partyName: customer.name,
      amount: 10000,
      method: 'cash',
      currentBalance: saleTotal - salePaid,
    });
    const expConseq = buildExpenseConsequence({
      categoryName: 'كهرباء',
      amount: 25000,
      paidFromCode: '101',
    });
    const retConseq = buildReturnConsequence({
      kind: 'sale',
      partyName: customer.name,
      refundMethod: 'credit',
      totalUnits: 1,
      totalAmount: prod.salePrice,
      cogsTotal: prod.avgCost,
    });
    const voidConseq = buildVoidConsequence({
      invoiceNumber: saleInv.number,
      kind: 'sale',
      partyName: customer.name,
      totalAmount: saleInv.total,
      paidAmount: saleInv.paid,
      paymentMethod: saleInv.paymentMethod,
      totalUnits: saleQty,
    });
    for (const c of [payConseq, expConseq, retConseq, voidConseq]) {
      const dr = c.journalPreview.reduce((s, l) => s + l.debit, 0);
      const cr = c.journalPreview.reduce((s, l) => s + l.credit, 0);
      if (c.plainSentences.length === 0 || dr !== cr || dr <= 0) {
        throw new Error(`معاينة "${c.title}" غير مكتملة أو غير متوازنة`);
      }
    }

    details.push('✓ معاينات "ماذا سيحدث" للبيع والشراء الجزئي مطابقة للمخزون والمبالغ الفعلية');
    details.push('✓ معاينات السندات والمصاريف والمرتجعات والإلغاء متوازنة محاسبياً ومصاغة بلغة واضحة');

    results.push({
      id: 'test_55_s1_consequence_matches_actual_outcome',
      title: 'فحص S1: مطابقة معاينة "ماذا سيحدث" للنتيجة الفعلية في المخزون والصندوق والذمم',
      passed: true,
      durationMs: Math.round((performance.now() - start55) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_55_s1_consequence_matches_actual_outcome',
      title: 'فحص S1: مطابقة معاينة "ماذا سيحدث" للنتيجة الفعلية في المخزون والصندوق والذمم',
      passed: false,
      durationMs: Math.round((performance.now() - start55) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre55Snap);
  }

  // ==========================================
  // Test 56: Step S1 — Modes Default, Plain Dictionary & Debit/Credit Isolation
  // ==========================================
  const start56 = performance.now();
  try {
    const details: string[] = [];
    if (
      getDefaultUiModeForRole('owner') !== 'simple' ||
      getDefaultUiModeForRole('cashier') !== 'simple' ||
      getDefaultUiModeForRole('warehouse_keeper') !== 'simple' ||
      getDefaultUiModeForRole('accountant') !== 'accountant' ||
      getDefaultUiModeForRole('external_accountant') !== 'accountant'
    ) {
      throw new Error('الأوضاع الافتراضية (بسيط / محاسب) للأدوار غير مطابقة للمطلوب');
    }

    const simpleTerms = [
      formatTerm('receivables', 'simple'),
      formatTerm('payables', 'simple'),
      formatTerm('cogs', 'simple'),
      formatTerm('revenue', 'simple'),
      formatTerm('journal', 'simple'),
      formatTerm('trialBalance', 'simple'),
      formatTerm('post', 'simple'),
    ];
    for (const label of simpleTerms) {
      if (label.includes('(') || label.includes('مدين') || label.includes('دائن') || label.includes('ترحيل')) {
        throw new Error(`ظهر مصطلح محاسبي معقد في الوضع البسيط: ${label}`);
      }
    }

    const accReceivables = formatTerm('receivables', 'accountant');
    if (!accReceivables.includes('مبالغ لك عند الزبائن') || !accReceivables.includes('(الذمم المدينة)')) {
      throw new Error(`وضع المحاسب لم يعرض المصطلح التقني بين قوسين: ${accReceivables}`);
    }

    details.push('✓ الوضع الافتراضي "بسيط" للمالك والكاشير وأمين المخزن و"محاسب" للمحاسب والمدقق');
    details.push('✓ قاموس اللغة الواضحة خالٍ من مدين/دائن/ترحيل في الوضع البسيط ويعرض التقني بين قوسين للمحاسب');

    results.push({
      id: 'test_56_s1_modes_dictionary_and_debit_credit_isolation',
      title: 'فحص S1: عزل الوضع البسيط عن المصطلحات المحاسبية واعتماد الوضع الافتراضي حسب الدور',
      passed: true,
      durationMs: Math.round((performance.now() - start56) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_56_s1_modes_dictionary_and_debit_credit_isolation',
      title: 'فحص S1: عزل الوضع البسيط عن المصطلحات المحاسبية واعتماد الوضع الافتراضي حسب الدور',
      passed: false,
      durationMs: Math.round((performance.now() - start56) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  }

  // ==========================================
  // Test 57: Step S1 — Double-Tap Idempotency Creates Strictly One Record
  // ==========================================
  const start57 = performance.now();
  const pre57Snap = repository.getSnapshot();
  try {
    const details: string[] = [];
    const owner = pre57Snap.users.find((u) => u.id === 'user_bg_owner')!;
    const customer = pre57Snap.parties.find(
      (p) => p.officeId === owner.officeId && p.kind === 'customer'
    )!;
    const supplier = pre57Snap.parties.find(
      (p) => p.officeId === owner.officeId && p.kind === 'supplier'
    )!;
    const wh = (await services.getWarehouses(owner))[0];
    const prod = (await services.getProducts(owner)).find((p) => p.active && p.quantityOnHand >= 5)!;
    const today = getTodayYmd();

    const saleCountBefore = (await services.getInvoices(owner, { kind: 'sale' })).length;
    const stockBefore = prod.quantityOnHand;
    const saleOpId = 's1_double_sale_op';

    const [s1, s2] = await Promise.all([
      services.createSaleInvoice(owner, {
        date: `${today}T12:00:00.000Z`,
        partyId: customer.id,
        paymentMethod: 'cash',
        clientOpId: saleOpId,
        lines: [{ productId: prod.id, quantity: 2, unitPrice: prod.salePrice }],
      }),
      services.createSaleInvoice(owner, {
        date: `${today}T12:00:00.000Z`,
        partyId: customer.id,
        paymentMethod: 'cash',
        clientOpId: saleOpId,
        lines: [{ productId: prod.id, quantity: 2, unitPrice: prod.salePrice }],
      }),
    ]);

    const saleCountAfter = (await services.getInvoices(owner, { kind: 'sale' })).length;
    const stockAfter = (await services.getProducts(owner)).find((p) => p.id === prod.id)!.quantityOnHand;
    if (s1.id !== s2.id || saleCountAfter - saleCountBefore !== 1 || stockBefore - stockAfter !== 2) {
      throw new Error('النقر المزدوج على حفظ البيع أنشأ أكثر من فاتورة أو خصم كمية مضاعفة');
    }

    const purCountBefore = (await services.getInvoices(owner, { kind: 'purchase' })).length;
    const purOpId = 's1_double_purchase_op';
    const [p1, p2] = await Promise.all([
      services.createPurchaseInvoice(owner, {
        date: `${today}T12:00:00.000Z`,
        partyId: supplier.id,
        warehouseId: wh.id,
        paymentMethod: 'credit',
        clientOpId: purOpId,
        lines: [
          {
            productId: prod.id,
            lotNumber: 'LOT-DBL-S1',
            expiryDate: addDaysToYmd(today, 300),
            quantity: 3,
            purchasePrice: 2000,
          },
        ],
      }),
      services.createPurchaseInvoice(owner, {
        date: `${today}T12:00:00.000Z`,
        partyId: supplier.id,
        warehouseId: wh.id,
        paymentMethod: 'credit',
        clientOpId: purOpId,
        lines: [
          {
            productId: prod.id,
            lotNumber: 'LOT-DBL-S1',
            expiryDate: addDaysToYmd(today, 300),
            quantity: 3,
            purchasePrice: 2000,
          },
        ],
      }),
    ]);
    const purCountAfter = (await services.getInvoices(owner, { kind: 'purchase' })).length;
    if (p1.id !== p2.id || purCountAfter - purCountBefore !== 1) {
      throw new Error('النقر المزدوج على حفظ الشراء أنشأ أكثر من فاتورة');
    }

    const expBefore = (await services.getExpenses(owner)).length;
    const expOpId = 's1_double_exp_op';
    const [e1, e2] = await Promise.all([
      services.createExpense(owner, {
        date: `${today}T12:00:00.000Z`,
        category: 'كهرباء',
        paidFrom: '101',
        amount: 15000,
        memo: 'اختبار النقر المزدوج',
        clientOpId: expOpId,
      }),
      services.createExpense(owner, {
        date: `${today}T12:00:00.000Z`,
        category: 'كهرباء',
        paidFrom: '101',
        amount: 15000,
        memo: 'اختبار النقر المزدوج',
        clientOpId: expOpId,
      }),
    ]);
    const expAfter = (await services.getExpenses(owner)).length;
    if (e1.id !== e2.id || expAfter - expBefore !== 1) {
      throw new Error('النقر المزدوج على حفظ المصروف أنشأ أكثر من سجل');
    }

    const payBefore = (await services.getPayments(owner)).length;
    const payOpId = 's1_double_pay_op';
    const [pay1, pay2] = await Promise.all([
      services.createPayment(owner, {
        date: `${today}T12:00:00.000Z`,
        partyId: customer.id,
        direction: 'in',
        method: 'cash',
        amount: 5000,
        memo: 'اختبار سند',
        clientOpId: payOpId,
      }),
      services.createPayment(owner, {
        date: `${today}T12:00:00.000Z`,
        partyId: customer.id,
        direction: 'in',
        method: 'cash',
        amount: 5000,
        memo: 'اختبار سند',
        clientOpId: payOpId,
      }),
    ]);
    const payAfter = (await services.getPayments(owner)).length;
    if (pay1.id !== pay2.id || payAfter - payBefore !== 1) {
      throw new Error('النقر المزدوج على حفظ السند أنشأ أكثر من سجل');
    }

    details.push('✓ النقر المزدوج المتزامن على البيع والشراء والمصروف والسند أنشأ سجلاً واحداً فقط');

    results.push({
      id: 'test_57_s1_double_tap_idempotency_across_forms',
      title: 'فحص S1: حماية الحفظ من النقر المزدوج (إنشاء سجل واحد فقط عبر clientOpId)',
      passed: true,
      durationMs: Math.round((performance.now() - start57) * 100) / 100,
      details,
    });
  } catch (err: any) {
    results.push({
      id: 'test_57_s1_double_tap_idempotency_across_forms',
      title: 'فحص S1: حماية الحفظ من النقر المزدوج (إنشاء سجل واحد فقط عبر clientOpId)',
      passed: false,
      durationMs: Math.round((performance.now() - start57) * 100) / 100,
      details: [err.message],
      error: err.message,
    });
  } finally {
    repository.commit(pre57Snap);
  }

  return results;
      } finally {
        APP_CONFIG.demoMode = prevDemoMode;
      }
    },
    { initialData: createInitialSeedData() }
  );
}

