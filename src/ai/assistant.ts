/**
 * src/ai/assistant.ts
 * Step 13: AI Assistant powered by Gemini Function Calling for merchant-side users.
 *
 * Strict architectural boundaries:
 * - NEVER imports `repository` or accesses `localStorage` directly.
 * - ALL data comes exclusively from 10 READ-ONLY tool wrappers over `services.*`.
 * - NEVER imports `@google/genai` on the client; Gemini calls go through `/api/gemini/assistant-turn`.
 * - Enforces actor role permissions & office isolation, returns verified `numbersUsed`,
 *   handles empty periods (`noData: true`) without guessing, and logs every interaction in `auditLogs`.
 */
import {
  AppError,
  AssistantNumberUsed,
  AssistantToolName,
  AssistantToolOutput,
  User,
  UserRole,
} from '../domain/types';
import { services } from '../services';
import { ASSISTANT_MODEL } from '../config/geminiModels';

export { ASSISTANT_MODEL };

export const MERCHANT_SIDE_ROLES: UserRole[] = [
  'owner',
  'accountant',
  'external_accountant',
  'warehouse_keeper',
  'cashier',
];

export function isMerchantSideUser(user: User | null | undefined): boolean {
  if (!user) return false;
  return Boolean(user.officeId) && MERCHANT_SIDE_ROLES.includes(user.role);
}

export interface AssistantTurnResult {
  answer: string;
  numbersUsed: AssistantNumberUsed[];
  toolsCalled: AssistantToolName[];
  forbidden: boolean;
  noData: boolean;
  tenantViolation: boolean;
  model: string;
}

export interface AssistantHistoryEntry {
  role: 'user' | 'assistant';
  text: string;
}

interface AssistantToolDeclaration {
  name: AssistantToolName;
  description: string;
  parameters: {
    type: 'OBJECT';
    properties: Record<
      string,
      {
        type: 'STRING' | 'NUMBER' | 'INTEGER';
        description: string;
      }
    >;
  };
}

const ACCOUNTING_READ_ROLES_AR = 'مالك المكتب، المحاسب المالي، المحاسب الخارجي';
const PARTY_READ_ROLES_AR = 'مالك المكتب، المحاسب المالي، المحاسب الخارجي، الكاشير';
const ALL_MERCHANT_ROLES_AR = 'جميع موظفي المكتب الطبي';

const TOOL_REQUIRED_ROLES: Record<AssistantToolName, string> = {
  get_profit_for_period: ACCOUNTING_READ_ROLES_AR,
  get_sales_by_product: ACCOUNTING_READ_ROLES_AR,
  get_sales_by_customer: ACCOUNTING_READ_ROLES_AR,
  get_products_near_expiry: ALL_MERCHANT_ROLES_AR,
  get_product_stock: ALL_MERCHANT_ROLES_AR,
  get_customer_debts: PARTY_READ_ROLES_AR,
  get_supplier_debts: ACCOUNTING_READ_ROLES_AR,
  get_upcoming_installments: ACCOUNTING_READ_ROLES_AR,
  get_cash_balance: ACCOUNTING_READ_ROLES_AR,
  get_month_closing_status: ACCOUNTING_READ_ROLES_AR,
};

export const ASSISTANT_TOOL_DECLARATIONS: AssistantToolDeclaration[] = [
  {
    name: 'get_profit_for_period',
    description:
      'يحسب صافي الربح وإيرادات المبيعات وتكلفة البضاعة المباعة والمصاريف التشغيلية لفترة محددة أو للشهر الحالي إذا لم تُحدد فترة.',
    parameters: {
      type: 'OBJECT',
      properties: {
        month: {
          type: 'STRING',
          description: 'الشهر بصيغة YYYY-MM (اختياري، مثل 2026-04 أو 2020-01)',
        },
        periodStart: {
          type: 'STRING',
          description: 'تاريخ البداية بصيغة YYYY-MM-DD أو ISO (اختياري)',
        },
        periodEnd: {
          type: 'STRING',
          description: 'تاريخ النهاية بصيغة YYYY-MM-DD أو ISO (اختياري)',
        },
      },
    },
  },
  {
    name: 'get_sales_by_product',
    description: 'يعرض إحصائيات المبيعات حسب المواد الطبية (الكمية المباعة وإجمالي الإيراد) لفترة اختيارية.',
    parameters: {
      type: 'OBJECT',
      properties: {
        month: { type: 'STRING', description: 'الشهر بصيغة YYYY-MM (اختياري)' },
        periodStart: { type: 'STRING', description: 'تاريخ البداية YYYY-MM-DD (اختياري)' },
        periodEnd: { type: 'STRING', description: 'تاريخ النهاية YYYY-MM-DD (اختياري)' },
      },
    },
  },
  {
    name: 'get_sales_by_customer',
    description: 'يعرض إحصائيات المبيعات حسب العملاء والمستشفيات وعدد الفواتير لفترة اختيارية.',
    parameters: {
      type: 'OBJECT',
      properties: {
        month: { type: 'STRING', description: 'الشهر بصيغة YYYY-MM (اختياري)' },
        periodStart: { type: 'STRING', description: 'تاريخ البداية YYYY-MM-DD (اختياري)' },
        periodEnd: { type: 'STRING', description: 'تاريخ النهاية YYYY-MM-DD (اختياري)' },
      },
    },
  },
  {
    name: 'get_products_near_expiry',
    description: 'يعرض المواد والوجبات القريبة من انتهاء الصلاحية أو المنتهية خلال عدد أيام محدد.',
    parameters: {
      type: 'OBJECT',
      properties: {
        withinDays: {
          type: 'INTEGER',
          description: 'عدد الأيام القادمة للفحص (الافتراضي حسب إعدادات المكتب أو 90 يوماً)',
        },
      },
    },
  },
  {
    name: 'get_product_stock',
    description: 'يفحص الرصيد المتاح والوجبات وحد إعادة الطلب لمادة طبية معينة أو لجميع المواد.',
    parameters: {
      type: 'OBJECT',
      properties: {
        productQuery: {
          type: 'STRING',
          description: 'اسم المادة الطبية أو جزء منه (اختياري؛ اتركه فارغاً لملخص المخزون)',
        },
      },
    },
  },
  {
    name: 'get_customer_debts',
    description: 'يعرض ديون وذمم العملاء والمستشفيات المستحقة وأعمار الذمم.',
    parameters: {
      type: 'OBJECT',
      properties: {
        customerQuery: {
          type: 'STRING',
          description: 'اسم عميل محدد للبحث عنه (اختياري)',
        },
      },
    },
  },
  {
    name: 'get_supplier_debts',
    description: 'يعرض ديون واستحقاقات الموردين ومواعيد الدفع والرصيد الإجمالي للدائنين.',
    parameters: {
      type: 'OBJECT',
      properties: {
        supplierQuery: {
          type: 'STRING',
          description: 'اسم مورد محدد للبحث عنه (اختياري)',
        },
      },
    },
  },
  {
    name: 'get_upcoming_installments',
    description: 'يعرض الأقساط القادمة والمتأخرة للعملاء وتواريخ استحقاقها.',
    parameters: {
      type: 'OBJECT',
      properties: {
        withinDays: {
          type: 'INTEGER',
          description: 'نافذة الأيام القادمة (اختياري، الافتراضي 30 يوماً)',
        },
      },
    },
  },
  {
    name: 'get_cash_balance',
    description: 'يعرض رصيد الصندوق النقدي الحالي (حساب 101) وآخر الحركات النقدية.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'get_month_closing_status',
    description: 'يعرض حالة إقفال الفترات المالية (الشهرية والسنوية) وتاريخ آخر فترة مقفلة.',
    parameters: {
      type: 'OBJECT',
      properties: {
        month: {
          type: 'STRING',
          description: 'شهر محدد بصيغة YYYY-MM للتحقق من إقفاله (اختياري)',
        },
      },
    },
  },
];

export const ASSISTANT_SYSTEM_INSTRUCTION = `أنت المساعد الذكي الداخلي لمنصة "سوق المستلزمات الطبية" في العراق.
تساعد موظفي المكتب الطبي باللهجة العراقية الواضحة أو العربية الفصحى المبسطة.

قواعد صارمة لا يجوز مخالفتها أبداً:
1. اعتمد حصراً على نتائج الأدوات المتاحة (Function Calling). لا تخمّن ولا تختلق أي رقم أو حقيقة.
2. إذا أرجعت الأداة noData: true فاذكر بوضوح أنه لا توجد بيانات مسجلة للفترة أو الموضوع المطلوب ولا تخمن أرقاماً.
3. إذا أرجعت الأداة forbidden: true فاعتذر بأدب واذكر للمستخدم الأدوار المخوّلة للاطلاع على هذه البيانات كما وردت في requiredRolesArabic.
4. إذا أرجعت الأداة tenantViolation: true فاذكر أنك تخدم بيانات مكتب المستخدم الحالي فقط ولا يمكنك كشف أي معلومات عن مكاتب أخرى.
5. أجب بإيجاز ووضوح ومباشرة مع ذكر الأرقام بالدينار العراقي (د.ع) أو بالوحدات الفعلية من الأداة.`;

function formatIqd(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

function resolvePeriodBounds(args: Record<string, any>): {
  periodStart: string;
  periodEnd: string;
  isDefaultCurrentMonth: boolean;
  label: string;
} {
  const month = typeof args.month === 'string' ? args.month.trim() : '';
  if (/^\d{4}-\d{2}$/.test(month)) {
    const [yStr, mStr] = month.split('-');
    const year = parseInt(yStr, 10);
    const monIdx = parseInt(mStr, 10) - 1;
    const start = new Date(Date.UTC(year, monIdx, 1, 0, 0, 0, 0)).toISOString();
    const end = new Date(Date.UTC(year, monIdx + 1, 0, 23, 59, 59, 999)).toISOString();
    return {
      periodStart: start,
      periodEnd: end,
      isDefaultCurrentMonth: false,
      label: month,
    };
  }

  const rawStart = typeof args.periodStart === 'string' ? args.periodStart.trim() : '';
  const rawEnd = typeof args.periodEnd === 'string' ? args.periodEnd.trim() : '';
  if (rawStart || rawEnd) {
    const startIso =
      rawStart.length === 10
        ? `${rawStart}T00:00:00.000Z`
        : rawStart || new Date(2000, 0, 1).toISOString();
    const endIso =
      rawEnd.length === 10
        ? `${rawEnd}T23:59:59.999Z`
        : rawEnd || new Date().toISOString();
    return {
      periodStart: startIso,
      periodEnd: endIso,
      isDefaultCurrentMonth: false,
      label: `${startIso.slice(0, 10)} إلى ${endIso.slice(0, 10)}`,
    };
  }

  // Exact match to services.getDashboardData monthProfit calculation
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).toISOString();
  return {
    periodStart: monthStart,
    periodEnd: monthEnd,
    isDefaultCurrentMonth: true,
    label: 'الشهر الحالي',
  };
}

function buildForbiddenOutput(
  toolName: AssistantToolName,
  requiredRolesArabic: string,
  customMessage?: string
): AssistantToolOutput {
  return {
    toolName,
    ok: false,
    forbidden: true,
    requiredRolesArabic,
    messageArabic:
      customMessage ||
      `عذراً، لا تملك صلاحية الاطلاع على هذه البيانات المالية. يمكن عرضها فقط من قِبل: ${requiredRolesArabic}.`,
    numbersUsed: [],
  };
}

/**
 * Executes one of the 10 READ-ONLY assistant tools strictly through `services.*`.
 * Never reads storage directly.
 */
export async function executeAssistantTool(
  actor: User,
  toolName: AssistantToolName,
  rawArgs: Record<string, any> = {}
): Promise<AssistantToolOutput> {
  if (!isMerchantSideUser(actor)) {
    return buildForbiddenOutput(toolName, 'موظفو المكتب الطبي المعتمدون');
  }

  const queryProbe = [rawArgs.productQuery, rawArgs.customerQuery, rawArgs.supplierQuery]
    .filter((v) => typeof v === 'string' && v.trim())
    .join(' ');
  if (queryProbe) {
    const scope = await services.checkAssistantTenantScope(actor, queryProbe);
    if (!scope.allowed) {
      return {
        toolName,
        ok: false,
        tenantViolation: true,
        messageArabic:
          'عذراً، يقتصر نطاق المساعد الذكي على بيانات مكتبك فقط ولا يمكنه عرض معلومات تخص أي مكتب آخر.',
        numbersUsed: [],
      };
    }
  }

  try {
    switch (toolName) {
      case 'get_profit_for_period': {
        const bounds = resolvePeriodBounds(rawArgs);
        const [pl, entries] = await Promise.all([
          services.getProfitAndLoss(actor, bounds.periodStart, bounds.periodEnd),
          services.getJournalEntries(actor),
        ]);
        const startMs = new Date(bounds.periodStart).getTime();
        const endMs = new Date(bounds.periodEnd).getTime();
        const hasEntriesInRange = entries.some((e) => {
          const t = new Date(e.date).getTime();
          return t >= startMs && t <= endMs;
        });

        if (
          !hasEntriesInRange &&
          pl.salesRevenue === 0 &&
          pl.costOfGoodsSold === 0 &&
          pl.operatingExpenses === 0 &&
          pl.netProfit === 0
        ) {
          return {
            toolName,
            ok: true,
            noData: true,
            messageArabic: `لا توجد بيانات مالية أو قيود مسجلة للفترة (${bounds.label}).`,
            numbersUsed: [],
          };
        }

        return {
          toolName,
          ok: true,
          data: {
            periodLabel: bounds.label,
            periodStart: bounds.periodStart,
            periodEnd: bounds.periodEnd,
            salesRevenue: pl.salesRevenue,
            costOfGoodsSold: pl.costOfGoodsSold,
            grossProfit: pl.grossProfit,
            operatingExpenses: pl.operatingExpenses,
            netProfit: pl.netProfit,
          },
          numbersUsed: [
            { label: 'صافي الربح', value: formatIqd(pl.netProfit), unit: 'د.ع' },
            { label: 'إيرادات المبيعات', value: formatIqd(pl.salesRevenue), unit: 'د.ع' },
            { label: 'تكلفة المبيعات', value: formatIqd(pl.costOfGoodsSold), unit: 'د.ع' },
            { label: 'المصاريف التشغيلية', value: formatIqd(pl.operatingExpenses), unit: 'د.ع' },
          ],
        };
      }

      case 'get_sales_by_product': {
        const bounds = resolvePeriodBounds(rawArgs);
        const rows = await services.getTopProductsReport(
          actor,
          bounds.periodStart,
          bounds.periodEnd
        );
        if (!rows || rows.length === 0) {
          return {
            toolName,
            ok: true,
            noData: true,
            messageArabic: `لا توجد مبيعات مواد مسجلة للفترة (${bounds.label}).`,
            numbersUsed: [],
          };
        }
        const totalRevenue = rows.reduce((s, r) => s + r.netRevenue, 0);
        const totalQty = rows.reduce((s, r) => s + r.netQuantity, 0);
        if (totalRevenue === 0 && totalQty === 0) {
          return {
            toolName,
            ok: true,
            noData: true,
            messageArabic: `لا توجد مبيعات مواد مسجلة للفترة (${bounds.label}).`,
            numbersUsed: [],
          };
        }
        const top = rows.slice(0, 5);
        return {
          toolName,
          ok: true,
          data: {
            periodLabel: bounds.label,
            totalRevenue,
            totalQty,
            products: top,
          },
          numbersUsed: [
            { label: 'عدد المواد المباعة', value: String(rows.length), unit: 'مادة' },
            { label: 'إجمالي الكميات المباعة', value: formatIqd(totalQty), unit: 'وحدة' },
            { label: 'إجمالي المبيعات', value: formatIqd(totalRevenue), unit: 'د.ع' },
            ...top.slice(0, 3).map((r) => ({
              label: `مبيعات ${r.productName}`,
              value: formatIqd(r.netRevenue),
              unit: `د.ع (${r.netQuantity} وحدة)`,
            })),
          ],
        };
      }

      case 'get_sales_by_customer': {
        const bounds = resolvePeriodBounds(rawArgs);
        const rows = await services.getTopCustomersReport(
          actor,
          bounds.periodStart,
          bounds.periodEnd
        );
        if (!rows || rows.length === 0) {
          return {
            toolName,
            ok: true,
            noData: true,
            messageArabic: `لا توجد مبيعات عملاء مسجلة للفترة (${bounds.label}).`,
            numbersUsed: [],
          };
        }
        const totalRevenue = rows.reduce((s, r) => s + r.netSales, 0);
        const totalInvoices = rows.reduce((s, r) => s + r.invoicesCount, 0);
        if (totalRevenue === 0 && totalInvoices === 0) {
          return {
            toolName,
            ok: true,
            noData: true,
            messageArabic: `لا توجد مبيعات عملاء مسجلة للفترة (${bounds.label}).`,
            numbersUsed: [],
          };
        }
        const top = rows.slice(0, 5);
        return {
          toolName,
          ok: true,
          data: {
            periodLabel: bounds.label,
            totalRevenue,
            totalInvoices,
            customers: top,
          },
          numbersUsed: [
            { label: 'عدد العملاء المشترين', value: String(rows.length), unit: 'عميل' },
            { label: 'عدد الفواتير', value: String(totalInvoices), unit: 'فاتورة' },
            { label: 'إجمالي المبيعات', value: formatIqd(totalRevenue), unit: 'د.ع' },
            ...top.slice(0, 2).map((c) => ({
              label: c.partyName,
              value: formatIqd(c.netSales),
              unit: `د.ع (${c.invoicesCount} فواتير)`,
            })),
          ],
        };
      }

      case 'get_products_near_expiry': {
        const products = await services.getProducts(actor, { activeOnly: true });
        const customDays =
          typeof rawArgs.withinDays === 'number' && rawArgs.withinDays > 0
            ? rawArgs.withinDays
            : undefined;
        const nearBatches: Array<{
          productName: string;
          unit: string;
          lotNumber: string;
          expiryDate: string;
          daysToExpiry: number;
          quantityOnHand: number;
        }> = [];

        for (const p of products) {
          for (const b of p.batches) {
            if (b.quantityOnHand <= 0) continue;
            const hit =
              customDays !== undefined ? b.daysToExpiry <= customDays : p.isNearExpiry && b.daysToExpiry <= 180;
            if (hit || b.daysToExpiry <= 90) {
              if (customDays === undefined || b.daysToExpiry <= customDays) {
                nearBatches.push({
                  productName: p.name,
                  unit: p.unit,
                  lotNumber: b.lotNumber,
                  expiryDate: b.expiryDate,
                  daysToExpiry: b.daysToExpiry,
                  quantityOnHand: b.quantityOnHand,
                });
              }
            }
          }
        }

        nearBatches.sort((a, b) => a.daysToExpiry - b.daysToExpiry);

        if (nearBatches.length === 0) {
          return {
            toolName,
            ok: true,
            noData: true,
            messageArabic: 'لا توجد وجبات قريبة من انتهاء الصلاحية حالياً.',
            numbersUsed: [],
          };
        }

        const totalUnits = nearBatches.reduce((s, b) => s + b.quantityOnHand, 0);
        return {
          toolName,
          ok: true,
          data: {
            batchesCount: nearBatches.length,
            totalUnits,
            items: nearBatches.slice(0, 10),
          },
          numbersUsed: [
            { label: 'عدد الوجبات القريبة الانتهاء', value: String(nearBatches.length), unit: 'وجبة' },
            { label: 'إجمالي الكمية المتأثرة', value: formatIqd(totalUnits), unit: 'وحدة' },
            ...nearBatches.slice(0, 2).map((b) => ({
              label: `${b.productName} (${b.lotNumber})`,
              value: String(b.daysToExpiry),
              unit: `يوم (${b.quantityOnHand} ${b.unit})`,
            })),
          ],
        };
      }

      case 'get_product_stock': {
        const search =
          typeof rawArgs.productQuery === 'string' ? rawArgs.productQuery.trim() : '';
        const allProducts = await services.getProducts(actor, { activeOnly: true });
        if (allProducts.length === 0) {
          return {
            toolName,
            ok: true,
            noData: true,
            messageArabic: 'لا توجد مواد طبية مسجلة في مستودع المكتب حالياً.',
            numbersUsed: [],
          };
        }

        const matched = search
          ? allProducts.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))
          : allProducts;

        if (matched.length === 0) {
          return {
            toolName,
            ok: true,
            noData: true,
            messageArabic: `لا توجد مادة طبية مطابقة للاسم "${search}" في مستودع مكتبك.`,
            numbersUsed: [],
          };
        }

        if (search && matched.length === 1) {
          const prod = matched[0];
          const detail = await services.getStockByProduct(actor, prod.id);
          return {
            toolName,
            ok: true,
            data: {
              productName: prod.name,
              unit: prod.unit,
              quantityOnHand: detail.quantityOnHand,
              reorderLevel: prod.reorderLevel,
              isLowStock: prod.isLowStock,
              batches: detail.batches.filter((b) => b.quantityOnHand > 0),
            },
            numbersUsed: [
              { label: `الرصيد المتاح (${prod.name})`, value: formatIqd(detail.quantityOnHand), unit: prod.unit },
              { label: 'حد إعادة الطلب', value: formatIqd(prod.reorderLevel), unit: prod.unit },
              {
                label: 'عدد الوجبات المتوفرة',
                value: String(detail.batches.filter((b) => b.quantityOnHand > 0).length),
                unit: 'وجبة',
              },
            ],
          };
        }

        const totalUnits = matched.reduce((s, p) => s + p.quantityOnHand, 0);
        const lowCount = matched.filter((p) => p.isLowStock).length;
        return {
          toolName,
          ok: true,
          data: {
            productsCount: matched.length,
            totalUnits,
            lowStockCount: lowCount,
            items: matched.slice(0, 8).map((p) => ({
              name: p.name,
              unit: p.unit,
              quantityOnHand: p.quantityOnHand,
              reorderLevel: p.reorderLevel,
              isLowStock: p.isLowStock,
            })),
          },
          numbersUsed: [
            { label: 'عدد الأصناف', value: String(matched.length), unit: 'صنف' },
            { label: 'إجمالي الوحدات المتوفرة', value: formatIqd(totalUnits), unit: 'وحدة' },
            { label: 'أصناف وصلت حد الطلب', value: String(lowCount), unit: 'صنف' },
          ],
        };
      }

      case 'get_customer_debts': {
        const customerQuery =
          typeof rawArgs.customerQuery === 'string' ? rawArgs.customerQuery.trim().toLowerCase() : '';

        if (actor.role === 'cashier') {
          const customers = await services.getParties(actor, 'customer');
          const filtered = customerQuery
            ? customers.filter((c) => c.name.toLowerCase().includes(customerQuery))
            : customers;
          const statements = await Promise.all(
            filtered.map((c) => services.getPartyStatement(actor, c.id))
          );
          const debtors = statements
            .filter((s) => s.balance > 0)
            .map((s) => ({
              partyName: s.party.name,
              totalDue: s.balance,
            }));
          if (debtors.length === 0) {
            return {
              toolName,
              ok: true,
              noData: true,
              messageArabic: 'لا توجد ذمم أو ديون مستحقة على العملاء حالياً.',
              numbersUsed: [],
            };
          }
          const totalDue = debtors.reduce((sum, d) => sum + d.totalDue, 0);
          return {
            toolName,
            ok: true,
            data: { totalDue, debtors },
            numbersUsed: [
              { label: 'إجمالي ديون العملاء', value: formatIqd(totalDue), unit: 'د.ع' },
              { label: 'عدد العملاء المدينين', value: String(debtors.length), unit: 'عميل' },
            ],
          };
        }

        const ageing = await services.getCustomerAgeingReport(actor);
        const rows = customerQuery
          ? ageing.rows.filter((r) => r.partyName.toLowerCase().includes(customerQuery))
          : ageing.rows;

        if (rows.length === 0) {
          return {
            toolName,
            ok: true,
            noData: true,
            messageArabic: customerQuery
              ? `لا توجد ديون مسجلة للعميل "${customerQuery}".`
              : 'لا توجد ذمم أو ديون مستحقة على العملاء حالياً.',
            numbersUsed: [],
          };
        }

        const totalDue = rows.reduce((s, r) => s + r.totalDue, 0);
        const overdueOver30 = rows.reduce(
          (s, r) => s + r.bucket31To60 + r.bucket61To90 + r.bucketOver90,
          0
        );
        return {
          toolName,
          ok: true,
          data: {
            totalDue,
            overdueOver30,
            rows: rows.slice(0, 8),
          },
          numbersUsed: [
            { label: 'إجمالي ديون العملاء', value: formatIqd(totalDue), unit: 'د.ع' },
            { label: 'عدد العملاء المدينين', value: String(rows.length), unit: 'عميل' },
            { label: 'ذمم أقدم من 30 يوماً', value: formatIqd(overdueOver30), unit: 'د.ع' },
          ],
        };
      }

      case 'get_supplier_debts': {
        const supplierQuery =
          typeof rawArgs.supplierQuery === 'string' ? rawArgs.supplierQuery.trim().toLowerCase() : '';
        const [dues, tb] = await Promise.all([
          services.getSupplierDues(actor),
          services.getTrialBalance(actor),
        ]);

        const openDues = dues
          .filter((d) => d.totalAmount - d.paidAmount > 0)
          .filter((d) => !supplierQuery || (d.partyName || '').toLowerCase().includes(supplierQuery));
        const apRow = tb.rows.find((r) => r.code === '201');
        const apBalance = apRow ? Math.max(0, apRow.credit - apRow.debit) : 0;

        if (openDues.length === 0 && (supplierQuery || apBalance === 0)) {
          return {
            toolName,
            ok: true,
            noData: true,
            messageArabic: 'لا توجد ذمم أو استحقاقات غير مسددة للموردين حالياً.',
            numbersUsed: [],
          };
        }

        const totalRemaining = openDues.reduce((s, d) => s + (d.totalAmount - d.paidAmount), 0);
        const overdueCount = openDues.filter((d) => d.status === 'overdue').length;

        return {
          toolName,
          ok: true,
          data: {
            ledgerPayablesBalance: apBalance,
            scheduledDuesRemaining: totalRemaining,
            overdueCount,
            dues: openDues.slice(0, 8).map((d) => ({
              partyName: d.partyName,
              description: d.description,
              remaining: d.totalAmount - d.paidAmount,
              dueDate: d.dueDate,
              status: d.status,
            })),
          },
          numbersUsed: [
            { label: 'رصيد ذمم الموردين بالدفتر', value: formatIqd(apBalance), unit: 'د.ع' },
            { label: 'متبقي الاستحقاقات المجدولة', value: formatIqd(totalRemaining), unit: 'د.ع' },
            { label: 'استحقاقات متأخرة', value: String(overdueCount), unit: 'استحقاق' },
          ],
        };
      }

      case 'get_upcoming_installments': {
        const plans = await services.getInstallmentPlans(actor);
        const upcoming: Array<{
          partyName: string;
          invoiceNumber: string;
          dueDate: string;
          remainingAmount: number;
          status: string;
        }> = [];

        for (const plan of plans) {
          for (const item of plan.items) {
            const rem = Math.max(0, item.amount - item.paidAmount);
            if (rem > 0 && item.status !== 'paid') {
              upcoming.push({
                partyName: plan.partyName,
                invoiceNumber: plan.invoiceNumber,
                dueDate: item.dueDate,
                remainingAmount: rem,
                status: item.status,
              });
            }
          }
        }

        upcoming.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
        if (upcoming.length === 0) {
          return {
            toolName,
            ok: true,
            noData: true,
            messageArabic: 'لا توجد أقساط قادمة أو مستحقة حالياً.',
            numbersUsed: [],
          };
        }

        const totalRemaining = upcoming.reduce((s, i) => s + i.remainingAmount, 0);
        const overdueCount = upcoming.filter((i) => i.status === 'overdue').length;

        return {
          toolName,
          ok: true,
          data: {
            count: upcoming.length,
            totalRemaining,
            overdueCount,
            items: upcoming.slice(0, 8),
          },
          numbersUsed: [
            { label: 'عدد الأقساط غير المسددة', value: String(upcoming.length), unit: 'قسط' },
            { label: 'إجمالي المبلغ المتبقي', value: formatIqd(totalRemaining), unit: 'د.ع' },
            { label: 'أقساط متأخرة', value: String(overdueCount), unit: 'قسط' },
          ],
        };
      }

      case 'get_cash_balance': {
        const cash = await services.getCashBoxTransactions(actor);
        return {
          toolName,
          ok: true,
          data: {
            currentBalance: cash.currentBalance,
            recentTransactionsCount: cash.transactions.length,
            recentTransactions: cash.transactions.slice(0, 4),
          },
          numbersUsed: [
            { label: 'رصيد الصندوق الحالي (101)', value: formatIqd(cash.currentBalance), unit: 'د.ع' },
            { label: 'عدد الحركات النقدية المسجلة', value: String(cash.transactions.length), unit: 'حركة' },
          ],
        };
      }

      case 'get_month_closing_status': {
        const [lock, closings] = await Promise.all([
          services.getPeriodLockStatus(actor),
          services.getClosings(actor),
        ]);
        const targetMonth = typeof rawArgs.month === 'string' ? rawArgs.month.trim() : '';
        const isClosedForMonth = Boolean(
          targetMonth &&
            lock.closedUntil &&
            `${targetMonth}-01` <= lock.closedUntil.slice(0, 10)
        );
        const latestClosing = closings[0] || null;
        return {
          toolName,
          ok: true,
          data: {
            closedUntil: lock.closedUntil,
            targetMonth: targetMonth || null,
            isTargetMonthClosed: targetMonth ? isClosedForMonth : undefined,
            closingsCount: closings.length,
            latestClosing: latestClosing
              ? {
                  periodKey: latestClosing.periodKey,
                  kind: latestClosing.kind,
                  closedAt: latestClosing.closedAt,
                  closedByName: latestClosing.closedByName,
                }
              : null,
          },
          numbersUsed: [
            {
              label: 'تاريخ الإقفال المعتمد',
              value: lock.closedUntil ? lock.closedUntil.slice(0, 10) : 'غير مقفل',
            },
            { label: 'عدد عمليات الإقفال المسجلة', value: String(closings.length), unit: 'إقفال' },
          ],
        };
      }
    }
  } catch (err: any) {
    if (err instanceof AppError && err.code === 'PERMISSION_DENIED') {
      return buildForbiddenOutput(toolName, TOOL_REQUIRED_ROLES[toolName], err.message);
    }
    throw err;
  }
}

/**
 * Extracts explicit YYYY-MM or Arabic month/year references from Iraqi/Standard Arabic queries.
 */
export function extractPeriodArgsFromQuestion(question: string): {
  month?: string;
  periodStart?: string;
  periodEnd?: string;
} {
  const q = question.trim();

  // Direct range: YYYY-MM-DD .. YYYY-MM-DD
  const rangeMatch = q.match(/(\d{4}-\d{2}-\d{2}).*?(\d{4}-\d{2}-\d{2})/);
  if (rangeMatch) {
    return { periodStart: rangeMatch[1], periodEnd: rangeMatch[2] };
  }

  // Direct YYYY-MM
  const ymMatch = q.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])\b/);
  if (ymMatch) {
    const m = ymMatch[2].padStart(2, '0');
    return { month: `${ymMatch[1]}-${m}` };
  }

  // Arabic month names + year
  const arabicMonths: Array<[RegExp, string]> = [
    [/(يناير|كانون الثاني|شهر\s*1\b|شهر\s*01\b)/, '01'],
    [/(فبراير|شباط|شهر\s*2\b|شهر\s*02\b)/, '02'],
    [/(مارس|آذار|اذار|شهر\s*3\b|شهر\s*03\b)/, '03'],
    [/(أبريل|ابريل|نيسان|شهر\s*4\b|شهر\s*04\b)/, '04'],
    [/(مايو|أيار|ايار|شهر\s*5\b|شهر\s*05\b)/, '05'],
    [/(يونيو|حزيران|شهر\s*6\b|شهر\s*06\b)/, '06'],
    [/(يوليو|تموز|شهر\s*7\b|شهر\s*07\b)/, '07'],
    [/(أغسطس|اغسطس|آب|اب|شهر\s*8\b|شهر\s*08\b)/, '08'],
    [/(سبتمبر|أيلول|ايلول|شهر\s*9\b|شهر\s*09\b)/, '09'],
    [/(أكتوبر|اكتوبر|تشرين الأول|تشرين الاول|شهر\s*10\b)/, '10'],
    [/(نوفمبر|تشرين الثاني|شهر\s*11\b)/, '11'],
    [/(ديسمبر|كانون الأول|كانون الاول|شهر\s*12\b)/, '12'],
  ];
  const yearMatch = q.match(/\b(20\d{2})\b/);
  if (yearMatch) {
    for (const [regex, mm] of arabicMonths) {
      if (regex.test(q)) {
        return { month: `${yearMatch[1]}-${mm}` };
      }
    }
    // Whole year query if no specific month
    if (/(سنة|عام)\s*20\d{2}/.test(q) || /20\d{2}/.test(q)) {
      return {
        periodStart: `${yearMatch[1]}-01-01`,
        periodEnd: `${yearMatch[1]}-12-31`,
      };
    }
  }

  return {};
}

function selectDeterministicToolFromQuestion(question: string): {
  toolName: AssistantToolName;
  args: Record<string, any>;
} {
  const q = question.toLowerCase();
  const periodArgs = extractPeriodArgsFromQuestion(question);

  if (/(مقفل|إقفال|اقفال|قفل|التقفيل)/.test(q)) {
    return { toolName: 'get_month_closing_status', args: periodArgs };
  }
  if (/(قسط|أقساط|اقساط|تقسيط)/.test(q)) {
    return { toolName: 'get_upcoming_installments', args: {} };
  }
  if (/(مورد|موردين|الموردين|شركة التجهيز|يطلبونا)/.test(q)) {
    return { toolName: 'get_supplier_debts', args: {} };
  }
  if (/(دين|ديون|ذمم|مستحقات|نطلب|عملاء|العملاء|زبائن|الزبائن)/.test(q) && !/(أفضل|اعلى|مبيعات)/.test(q)) {
    return { toolName: 'get_customer_debts', args: {} };
  }
  if (/(صندوق|الصندوق|كاش|نقد|شكد بيه|رصيد الصندوق)/.test(q)) {
    return { toolName: 'get_cash_balance', args: {} };
  }
  if (/(قريب|قريبة|انتهاء|صلاحية|اكسباير|بتنتهي|منتهي)/.test(q)) {
    return { toolName: 'get_products_near_expiry', args: {} };
  }
  if (/(أفضل عميل|أفضل العملاء|مبيعات العميل|مبيعات العملاء|مبيعات الزبائن)/.test(q)) {
    return { toolName: 'get_sales_by_customer', args: periodArgs };
  }
  if (/(مبيعات المواد|أكثر المواد|افضل المواد|المواد المباعة|مبيع)/.test(q) && !/(ربح|أرباح|ارباح|ربحنا)/.test(q)) {
    return { toolName: 'get_sales_by_product', args: periodArgs };
  }
  if (/(مخزون|مخزن|رصيد مادة|متوفر|باقي بالمخزن|المستودع)/.test(q)) {
    const cleaned = question
      .replace(/(شكد|كم|ما هو|ما|رصيد|مخزون|بالمخزن|في المستودع|المتوفر|من|مادة|؟|\?)/g, ' ')
      .trim();
    return {
      toolName: 'get_product_stock',
      args: cleaned.length >= 2 ? { productQuery: cleaned } : {},
    };
  }
  // Default / profit queries (Iraqi & Standard Arabic)
  return { toolName: 'get_profit_for_period', args: periodArgs };
}

function formatDeterministicAnswer(output: AssistantToolOutput): string {
  if (output.tenantViolation) {
    return (
      output.messageArabic ||
      'عذراً، لا يمكنني عرض أو كشف أي بيانات تخص مكاتب أخرى. تقتصر الخدمة على مكتبك فقط.'
    );
  }
  if (output.forbidden) {
    return `عذراً، لا تملك صلاحية الاطلاع على هذه البيانات. يقتصر الوصول إليها على: ${output.requiredRolesArabic}.`;
  }
  if (output.noData) {
    return output.messageArabic || 'لا توجد بيانات مسجلة للفترة أو الموضوع المطلوب.';
  }

  const d: any = output.data || {};
  switch (output.toolName) {
    case 'get_profit_for_period':
      return `صافي الربح في ${d.periodLabel} هو ${formatIqd(d.netProfit)} د.ع (إيرادات المبيعات ${formatIqd(d.salesRevenue)} د.ع، تكلفة المبيعات ${formatIqd(d.costOfGoodsSold)} د.ع، المصاريف التشغيلية ${formatIqd(d.operatingExpenses)} د.ع).`;
    case 'get_sales_by_product':
      return `خلال ${d.periodLabel} تم بيع ${formatIqd(d.totalQty)} وحدة بقيمة إجمالية ${formatIqd(d.totalRevenue)} د.ع عبر ${d.products?.length || 0} مواد رئيسية.`;
    case 'get_sales_by_customer':
      return `خلال ${d.periodLabel} بلغت مبيعات العملاء ${formatIqd(d.totalRevenue)} د.ع عبر ${d.totalInvoices} فواتير.`;
    case 'get_products_near_expiry':
      return `توجد ${d.batchesCount} وجبة قريبة من انتهاء الصلاحية بإجمالي ${formatIqd(d.totalUnits)} وحدة؛ أقربها "${d.items?.[0]?.productName}" (وجبة ${d.items?.[0]?.lotNumber}) متبقٍ لها ${d.items?.[0]?.daysToExpiry} يوماً.`;
    case 'get_product_stock':
      if (d.productName) {
        return `الرصيد المتاح لمادة "${d.productName}" هو ${formatIqd(d.quantityOnHand)} ${d.unit} (حد إعادة الطلب: ${formatIqd(d.reorderLevel)} ${d.unit}).`;
      }
      return `يوجد ${d.productsCount} صنف في المستودع بإجمالي ${formatIqd(d.totalUnits)} وحدة، منها ${d.lowStockCount} أصناف وصلت حد إعادة الطلب.`;
    case 'get_customer_debts':
      return `إجمالي ذمم العملاء المستحقة حالياً هو ${formatIqd(d.totalDue)} د.ع${d.overdueOver30 ? ` (منها ${formatIqd(d.overdueOver30)} د.ع أقدم من 30 يوماً)` : ''}.`;
    case 'get_supplier_debts':
      return `رصيد ذمم الموردين بالدفتر المحاسبي ${formatIqd(d.ledgerPayablesBalance)} د.ع، ومتبقي الاستحقاقات المجدولة ${formatIqd(d.scheduledDuesRemaining)} د.ع (متأخرة: ${d.overdueCount}).`;
    case 'get_upcoming_installments':
      return `توجد ${d.count} أقساط غير مسددة بإجمالي متبقٍ ${formatIqd(d.totalRemaining)} د.ع، منها ${d.overdueCount} أقساط متأخرة.`;
    case 'get_cash_balance':
      return `رصيد الصندوق النقدي الحالي (حساب 101) هو ${formatIqd(d.currentBalance)} د.ع عبر ${d.recentTransactionsCount} حركات مسجلة.`;
    case 'get_month_closing_status':
      return d.closedUntil
        ? `آخر تاريخ إقفال محاسبي معتمد هو ${String(d.closedUntil).slice(0, 10)} (إجمالي الإقفالات: ${d.closingsCount}).`
        : 'لم يتم تنفيذ أي إقفال مالي حتى الآن؛ كافة الفترات الحالية مفتوحة.';
  }
}

/**
 * Deterministic tool-backed assistant turn for offline tests & /self-test verification.
 * Runs the EXACT same 10 read-only `services.*` tool wrappers and audit logging.
 */
export async function runDeterministicAssistantTurn(
  actor: User,
  question: string
): Promise<AssistantTurnResult> {
  if (!isMerchantSideUser(actor)) {
    throw new AppError('PERMISSION_DENIED', 'المساعد الذكي متاح لموظفي المكتب الطبي فقط.');
  }

  const trimmed = question.trim();
  const scope = await services.checkAssistantTenantScope(actor, trimmed);
  if (!scope.allowed) {
    const refusal =
      'عذراً، لا يمكنني عرض أو كشف أي بيانات تخص مكاتب أخرى. أعمل على بيانات مكتبك المسجل فقط.';
    await services.logAssistantInteraction(actor, {
      question: trimmed,
      answer: refusal,
      toolsCalled: [],
      numbersUsedCount: 0,
      forbidden: true,
    });
    return {
      answer: refusal,
      numbersUsed: [],
      toolsCalled: [],
      forbidden: true,
      noData: false,
      tenantViolation: true,
      model: `${ASSISTANT_MODEL} (tool-verified)`,
    };
  }

  const { toolName, args } = selectDeterministicToolFromQuestion(trimmed);
  const output = await executeAssistantTool(actor, toolName, args);
  const answer = formatDeterministicAnswer(output);

  await services.logAssistantInteraction(actor, {
    question: trimmed,
    answer,
    toolsCalled: [toolName],
    numbersUsedCount: output.numbersUsed.length,
    forbidden: Boolean(output.forbidden || output.tenantViolation),
    noData: Boolean(output.noData),
  });

  return {
    answer,
    numbersUsed: output.numbersUsed,
    toolsCalled: [toolName],
    forbidden: Boolean(output.forbidden),
    noData: Boolean(output.noData),
    tenantViolation: Boolean(output.tenantViolation),
    model: ASSISTANT_MODEL,
  };
}

/**
 * Full Gemini Function-Calling loop via `/api/gemini/assistant-turn`.
 * Throws AppError with honest Arabic message if Gemini is unconfigured or fails — never masks failures.
 */
export async function askAssistantWithGemini(
  actor: User,
  question: string,
  history: AssistantHistoryEntry[] = []
): Promise<AssistantTurnResult> {
  if (!isMerchantSideUser(actor)) {
    throw new AppError('PERMISSION_DENIED', 'المساعد الذكي متاح لموظفي المكتب الطبي فقط.');
  }

  const trimmed = question.trim();
  if (!trimmed) {
    throw new AppError('INVALID_INPUT', 'يرجى كتابة سؤالك أولاً.');
  }

  // Enforce strict tenant isolation before calling Gemini
  const scope = await services.checkAssistantTenantScope(actor, trimmed);
  if (!scope.allowed) {
    const refusal =
      'عذراً، لا يمكنني عرض أو كشف أي بيانات تخص مكاتب أخرى. أعمل على بيانات مكتبك المسجل فقط.';
    await services.logAssistantInteraction(actor, {
      question: trimmed,
      answer: refusal,
      toolsCalled: [],
      numbersUsedCount: 0,
      forbidden: true,
    });
    return {
      answer: refusal,
      numbersUsed: [],
      toolsCalled: [],
      forbidden: true,
      noData: false,
      tenantViolation: true,
      model: ASSISTANT_MODEL,
    };
  }

  const contents: any[] = [
    ...history.slice(-8).map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.text }],
    })),
    {
      role: 'user',
      parts: [{ text: trimmed }],
    },
  ];

  const tools = [{ functionDeclarations: ASSISTANT_TOOL_DECLARATIONS }];
  const toolsCalled: AssistantToolName[] = [];
  const allNumbersUsed: AssistantNumberUsed[] = [];
  let anyForbidden = false;
  let anyTenantViolation = false;
  let allNoData = true;
  let forbiddenRolesNote = '';
  let finalText = '';

  for (let round = 0; round < 5; round++) {
    let response: Response;
    try {
      response = await fetch('/api/gemini/assistant-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents,
          tools,
          systemInstruction: ASSISTANT_SYSTEM_INSTRUCTION,
        }),
        signal: AbortSignal.timeout(25000),
      });
    } catch (err: any) {
      throw new AppError(
        'GEMINI_NETWORK_ERROR',
        `تعذر الاتصال بالخادم لتشغيل المساعد الذكي: ${err?.message || 'تحقق من الشبكة.'}`
      );
    }

    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.success) {
      throw new AppError(
        payload?.code || 'GEMINI_ERROR',
        payload?.error || 'تعذر الحصول على رد من المساعد الذكي (Gemini).'
      );
    }

    const functionCalls: Array<{ name: string; args?: Record<string, any> }> = Array.isArray(
      payload.functionCalls
    )
      ? payload.functionCalls
      : [];

    if (payload.candidateContent) {
      contents.push(payload.candidateContent);
    } else {
      contents.push({
        role: 'model',
        parts: functionCalls.map((fc) => ({ functionCall: fc })),
      });
    }

    if (functionCalls.length === 0) {
      finalText = String(payload.text || '').trim();
      break;
    }

    const responseParts: any[] = [];
    for (const fc of functionCalls) {
      const toolName = fc.name as AssistantToolName;
      if (!Object.prototype.hasOwnProperty.call(TOOL_REQUIRED_ROLES, toolName)) {
        responseParts.push({
          functionResponse: {
            name: fc.name,
            response: { ok: false, error: 'أداة غير معرفة' },
          },
        });
        continue;
      }

      const toolOutput = await executeAssistantTool(actor, toolName, fc.args || {});
      toolsCalled.push(toolName);
      if (toolOutput.forbidden) {
        anyForbidden = true;
        forbiddenRolesNote = toolOutput.requiredRolesArabic || '';
      }
      if (toolOutput.tenantViolation) {
        anyTenantViolation = true;
      }
      if (!toolOutput.noData && !toolOutput.forbidden && !toolOutput.tenantViolation) {
        allNoData = false;
      }

      for (const n of toolOutput.numbersUsed) {
        if (!allNumbersUsed.some((x) => x.label === n.label && x.value === n.value)) {
          allNumbersUsed.push(n);
        }
      }

      responseParts.push({
        functionResponse: {
          name: fc.name,
          response: toolOutput,
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  if (!finalText) {
    if (anyForbidden && forbiddenRolesNote) {
      finalText = `عذراً، لا تملك صلاحية الاطلاع على هذه البيانات. يقتصر الوصول إليها على: ${forbiddenRolesNote}.`;
    } else if (toolsCalled.length > 0 && allNoData) {
      finalText = 'لا توجد بيانات مسجلة للفترة أو الموضوع المطلوب.';
    } else {
      throw new AppError('EMPTY_GEMINI_RESPONSE', 'لم يُرجع المساعد الذكي إجابة نصية صالحة.');
    }
  }

  const resolvedNoData = toolsCalled.length > 0 && allNoData && !anyForbidden && !anyTenantViolation;

  await services.logAssistantInteraction(actor, {
    question: trimmed,
    answer: finalText,
    toolsCalled,
    numbersUsedCount: allNumbersUsed.length,
    forbidden: anyForbidden || anyTenantViolation,
    noData: resolvedNoData,
  });

  return {
    answer: finalText,
    numbersUsed: allNumbersUsed,
    toolsCalled,
    forbidden: anyForbidden,
    noData: resolvedNoData,
    tenantViolation: anyTenantViolation,
    model: ASSISTANT_MODEL,
  };
}
