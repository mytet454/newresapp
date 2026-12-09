/**
 * src/domain/simpleMode.ts
 * Pure presentation dictionary, plain-language consequence builders, summary sentences,
 * and soft safety-warning detectors for STEP S1 ("بسيط" vs "محاسب").
 * No React, no storage, deterministic Western numerals (0-9).
 */
import { Invoice, Payment, UserRole } from './types';

export type UiMode = 'simple' | 'accountant';

export function getDefaultUiModeForRole(role: UserRole): UiMode {
  if (role === 'accountant' || role === 'external_accountant') {
    return 'accountant';
  }
  return 'simple';
}

export function getUiModeLabel(mode: UiMode): string {
  return mode === 'accountant' ? 'محاسب' : 'بسيط';
}

export type PlainTermKey =
  | 'receivables'
  | 'payables'
  | 'cogs'
  | 'revenue'
  | 'journal'
  | 'trialBalance'
  | 'post'
  | 'voidInvoice'
  | 'cashBox'
  | 'bank'
  | 'inventory'
  | 'grossProfit'
  | 'netProfit';

export interface PlainTermEntry {
  simple: string;
  technical: string;
}

export const PLAIN_DICTIONARY: Record<PlainTermKey, PlainTermEntry> = {
  receivables: {
    simple: 'مبالغ لك عند الزبائن',
    technical: 'الذمم المدينة',
  },
  payables: {
    simple: 'مبالغ عليك للموردين',
    technical: 'الذمم الدائنة',
  },
  cogs: {
    simple: 'تكلفة ما بعته',
    technical: 'تكلفة البضاعة المباعة',
  },
  revenue: {
    simple: 'المبيعات',
    technical: 'الإيرادات',
  },
  journal: {
    simple: 'السجل المالي لهذه الحركة',
    technical: 'القيد المحاسبي',
  },
  trialBalance: {
    simple: 'فحص تطابق الأرقام',
    technical: 'ميزان المراجعة',
  },
  post: {
    simple: 'حفظ',
    technical: 'ترحيل',
  },
  voidInvoice: {
    simple: 'إلغاء الفاتورة',
    technical: 'إلغاء الفاتورة',
  },
  cashBox: {
    simple: 'الصندوق',
    technical: 'النقد في الصندوق',
  },
  bank: {
    simple: 'المصرف',
    technical: 'الحساب المصرفي',
  },
  inventory: {
    simple: 'قيمة البضاعة',
    technical: 'المخزون',
  },
  grossProfit: {
    simple: 'ربح المبيعات',
    technical: 'مجمل الربح',
  },
  netProfit: {
    simple: 'الربح التقريبي',
    technical: 'صافي الربح',
  },
};

export function formatTerm(key: PlainTermKey, mode: UiMode): string {
  const entry = PLAIN_DICTIONARY[key];
  if (mode === 'simple' || entry.simple === entry.technical) {
    return entry.simple;
  }
  return `${entry.simple} (${entry.technical})`;
}

export type TermHelpKey =
  | 'receivables'
  | 'payables'
  | 'cogs'
  | 'revenue'
  | 'journal'
  | 'trialBalance'
  | 'fefo'
  | 'wac'
  | 'reorderLevel'
  | 'todayReceived'
  | 'netProfit'
  | 'stockValue'
  | 'installments'
  | 'closing';

export interface TermHelpEntry {
  title: string;
  explanation: string;
  example: string;
}

export const TERM_HELP_ENTRIES: Record<TermHelpKey, TermHelpEntry> = {
  receivables: {
    title: 'مبالغ لك عند الزبائن',
    explanation: 'مجموع الفلوس التي لم يدفعها الزبائن لك بعد مقابل بضاعة اشتروها بالآجل أو بدفع جزئي.',
    example: 'مثال: بعت فاتورة بـ 100,000 د.ع واستلمت 40,000 د.ع -> لك عند الزبون 60,000 د.ع.',
  },
  payables: {
    title: 'مبالغ عليك للموردين',
    explanation: 'مجموع الديون التي عليك لشركات ومذاخر الأدوية والمستلزمات بعد استلام بضاعتهم.',
    example: 'مثال: اشتريت بضاعة بـ 500,000 د.ع بالآجل -> عليك للمورد 500,000 د.ع.',
  },
  cogs: {
    title: 'تكلفة ما بعته',
    explanation: 'سعر شراء البضاعة التي بعتها لزبائنك فقط وليس كل المخزون.',
    example: 'مثال: بعت علبة بـ 10,000 د.ع وكان شراؤها 7,000 د.ع -> تكلفة ما بعته 7,000 د.ع.',
  },
  revenue: {
    title: 'المبيعات',
    explanation: 'إجمالي قيمة الفواتير التي بعتها خلال الفترة سواء استلمت مبلغها نقداً أو بالآجل.',
    example: 'مثال: 3 فواتير بيع بمجموع 300,000 د.ع -> المبيعات = 300,000 د.ع.',
  },
  journal: {
    title: 'السجل المالي للحركة',
    explanation: 'سجل يوثق تلقائياً من أين خرج المال وأين دخل لكي لا تضيع أي حركة في حساباتك.',
    example: 'مثال: بيع نقدي بـ 50,000 د.ع يضيف 50,000 د.ع للصندوق ويسجل مبيعات بـ 50,000 د.ع.',
  },
  trialBalance: {
    title: 'فحص تطابق الأرقام',
    explanation: 'فحص تلقائي يتأكد أن كل الأموال الداخلة والخارجة في مكتبك متساوية بلا أي نقص أو خطأ.',
    example: 'مثال: مجموع المبالغ الداخلة 1,200,000 د.ع = مجموع المبالغ الخارجة 1,200,000 د.ع.',
  },
  fefo: {
    title: 'الأقرب انتهاءً أولاً',
    explanation: 'يختار النظام تلقائياً الوجبة التي يقترب تاريخ انتهائها قبل غيرها حتى لا تتلف بضاعتك.',
    example: 'مثال: وجبة تنتهي بعد شهرين تُصرف قبل وجبة تنتهي بعد سنة.',
  },
  wac: {
    title: 'متوسط سعر الشراء',
    explanation: 'معدل تكلفة العلبة الواحدة إذا اشتريت وجبات بأسعار مختلفة.',
    example: 'مثال: علبة بـ 4,000 د.ع وعلبة بـ 6,000 د.ع -> المتوسط 5,000 د.ع.',
  },
  reorderLevel: {
    title: 'أقل كمية قبل التنبيه',
    explanation: 'الرقم الذي ينبهك النظام عند الوصول إليه لتطلب بضاعة جديدة قبل أن تنفد.',
    example: 'مثال: أقل كمية 10 علب -> عندما يصبح المتوفر 8 علب يظهر تنبيه نقص.',
  },
  todayReceived: {
    title: 'ما استلمته اليوم',
    explanation: 'الفلوس الفعلية التي دخلت الصندوق أو المصرف اليوم من البيع النقدي وسندات القبض.',
    example: 'مثال: بيع نقدي بـ 80,000 د.ع + قبض دين بـ 20,000 د.ع = 100,000 د.ع.',
  },
  netProfit: {
    title: 'الربح التقريبي',
    explanation: 'المبيعات مطروحاً منها تكلفة ما بعته والمصاريف والرواتب خلال الشهر.',
    example: 'مثال: مبيعات 1,000,000 - تكلفة 700,000 - مصاريف 100,000 = ربح 200,000 د.ع.',
  },
  stockValue: {
    title: 'قيمة البضاعة',
    explanation: 'سعر شراء كل البضاعة المتوفرة حالياً في مستودعاتك.',
    example: 'مثال: 50 علبة × 5,000 د.ع = قيمة البضاعة 250,000 د.ع.',
  },
  installments: {
    title: 'جدول الأقساط',
    explanation: 'تقسيم مبلغ الفاتورة غير المدفوعة على دفعات شهرية بتواريخ محددة بدون أي صكوك.',
    example: 'مثال: متبقي 300,000 د.ع على 3 أشهر -> قسط شهري 100,000 د.ع.',
  },
  closing: {
    title: 'إقفال الشهر',
    explanation: 'حفظ أرقام الشهر نهائياً ومنع التعديل على فواتيره ومصاريفه بعد المراجعة.',
    example: 'مثال: إقفال شهر كانون الثاني يمنع تغيير أي فاتورة بتاريخ كانون الثاني.',
  },
};

export function formatIqd(amount: number): string {
  const safe = Math.round(Number.isFinite(amount) ? amount : 0);
  return `${safe.toLocaleString('en-US')} د.ع`;
}

export function formatWesternNumber(value: number): string {
  const safe = Math.round(Number.isFinite(value) ? value : 0);
  return safe.toLocaleString('en-US');
}

export function normalizeDigitsToWestern(raw: string): string {
  const eastern = '٠١٢٣٤٥٦٧٨٩';
  const persian = '۰۱۲۳۴۵۶۷۸۹';
  let out = '';
  for (const ch of raw) {
    const eIdx = eastern.indexOf(ch);
    if (eIdx !== -1) {
      out += String(eIdx);
      continue;
    }
    const pIdx = persian.indexOf(ch);
    if (pIdx !== -1) {
      out += String(pIdx);
      continue;
    }
    if (ch >= '0' && ch <= '9') {
      out += ch;
    }
  }
  return out;
}

// ==========================================
// Consequence Builders ("ماذا سيحدث عند الحفظ")
// ==========================================

export interface JournalPreviewLine {
  code: string;
  accountName: string;
  debit: number;
  credit: number;
}

export interface FormConsequenceResult {
  title: string;
  plainSentences: string[];
  journalPreview: JournalPreviewLine[];
}

export interface SaleConsequenceLineInput {
  productName: string;
  unit: string;
  quantity: number;
  lotNumber?: string;
  expiryDate?: string;
  unitCost: number;
}

export interface BuildSaleConsequenceParams {
  partyName: string;
  netTotal: number;
  paidAmount: number;
  paymentMethod: 'cash' | 'transfer' | 'credit';
  paidChannel?: 'cash' | 'transfer'; // used when partially paid
  lines: SaleConsequenceLineInput[];
}

export function buildSaleConsequence(params: BuildSaleConsequenceParams): FormConsequenceResult {
  const netTotal = Math.max(0, Math.round(params.netTotal));
  const paid = Math.max(0, Math.min(netTotal, Math.round(params.paidAmount)));
  const remaining = Math.max(0, netTotal - paid);
  const channel: 'cash' | 'transfer' =
    params.paymentMethod === 'transfer' || (paid > 0 && params.paidChannel === 'transfer')
      ? 'transfer'
      : 'cash';

  const totalUnits = params.lines.reduce((s, l) => s + Math.max(0, Math.round(l.quantity)), 0);
  const cogsTotal = params.lines.reduce(
    (s, l) => s + Math.max(0, Math.round(l.quantity)) * Math.max(0, Math.round(l.unitCost)),
    0
  );

  const plainSentences: string[] = [];

  if (totalUnits > 0) {
    if (params.lines.length === 1) {
      const l = params.lines[0];
      const batchNote = l.lotNumber
        ? ` (من الدفعة ${l.lotNumber}${l.expiryDate ? ` تنتهي ${l.expiryDate}` : ''})`
        : '';
      plainSentences.push(
        `سينقص مخزون "${l.productName}" بمقدار ${formatWesternNumber(l.quantity)} ${l.unit}${batchNote}.`
      );
    } else {
      plainSentences.push(
        `سينقص المخزون بمقدار ${formatWesternNumber(totalUnits)} وحدة عبر ${formatWesternNumber(params.lines.length)} أصناف.`
      );
    }
  } else {
    plainSentences.push('أضف مادة وكمية واحدة على الأقل لتحديد حركة المخزون.');
  }

  const partyLabel = params.partyName?.trim() || 'الزبون';

  if (netTotal > 0) {
    if (paid > 0 && remaining === 0) {
      plainSentences.push(
        `ستستلم ${formatIqd(paid)} في ${channel === 'cash' ? 'الصندوق' : 'المصرف'} وتسجل الفاتورة مدفوعة بالكامل.`
      );
    } else if (paid > 0 && remaining > 0) {
      plainSentences.push(
        `ستستلم ${formatIqd(paid)} في ${channel === 'cash' ? 'الصندوق' : 'المصرف'} ويبقى لك ${formatIqd(remaining)} ديناً على "${partyLabel}".`
      );
    } else {
      plainSentences.push(
        `سيزيد المبلغ المطلوب من "${partyLabel}" بمقدار ${formatIqd(remaining)} (بيع بالآجل).`
      );
    }
  }

  const journalPreview: JournalPreviewLine[] = [];
  if (netTotal > 0) {
    if (paid > 0) {
      journalPreview.push({
        code: channel === 'cash' ? '101' : '102',
        accountName: channel === 'cash' ? 'النقد في الصندوق (101)' : 'الحساب المصرفي (102)',
        debit: paid,
        credit: 0,
      });
    }
    if (remaining > 0) {
      journalPreview.push({
        code: '103',
        accountName: 'الذمم المدينة - العملاء (103)',
        debit: remaining,
        credit: 0,
      });
    }
    journalPreview.push({
      code: '401',
      accountName: 'إيرادات المبيعات (401)',
      debit: 0,
      credit: netTotal,
    });
  }
  if (cogsTotal > 0) {
    journalPreview.push({
      code: '501',
      accountName: 'تكلفة البضاعة المباعة (501)',
      debit: cogsTotal,
      credit: 0,
    });
    journalPreview.push({
      code: '104',
      accountName: 'المخزون (104)',
      debit: 0,
      credit: cogsTotal,
    });
  }

  return {
    title: 'ماذا سيحدث عند الحفظ',
    plainSentences,
    journalPreview,
  };
}

export interface PurchaseConsequenceLineInput {
  productName: string;
  unit: string;
  quantity: number;
}

export interface BuildPurchaseConsequenceParams {
  supplierName: string;
  warehouseName: string;
  netTotal: number;
  paidAmount: number;
  paymentMethod: 'cash' | 'transfer' | 'credit';
  paidChannel?: 'cash' | 'transfer';
  lines: PurchaseConsequenceLineInput[];
}

export function buildPurchaseConsequence(
  params: BuildPurchaseConsequenceParams
): FormConsequenceResult {
  const netTotal = Math.max(0, Math.round(params.netTotal));
  const paid = Math.max(0, Math.min(netTotal, Math.round(params.paidAmount)));
  const remaining = Math.max(0, netTotal - paid);
  const channel: 'cash' | 'transfer' =
    params.paymentMethod === 'transfer' || (paid > 0 && params.paidChannel === 'transfer')
      ? 'transfer'
      : 'cash';

  const totalUnits = params.lines.reduce((s, l) => s + Math.max(0, Math.round(l.quantity)), 0);
  const supplierLabel = params.supplierName?.trim() || 'المورد';
  const whLabel = params.warehouseName?.trim() || 'المستودع';

  const plainSentences: string[] = [];
  if (totalUnits > 0) {
    plainSentences.push(
      `ستزيد بضاعة "${whLabel}" بمقدار ${formatWesternNumber(totalUnits)} وحدة وتُضاف الوجبات بتواريخ انتهائها.`
    );
  } else {
    plainSentences.push('أضف مادة وكمية واحدة على الأقل لاستلامها في المستودع.');
  }

  if (netTotal > 0) {
    if (paid > 0 && remaining === 0) {
      plainSentences.push(
        `سينقص رصيد ${channel === 'cash' ? 'الصندوق' : 'المصرف'} بمقدار ${formatIqd(paid)} (مدفوعة بالكامل).`
      );
    } else if (paid > 0 && remaining > 0) {
      plainSentences.push(
        `ستدفع ${formatIqd(paid)} من ${channel === 'cash' ? 'الصندوق' : 'المصرف'} ويبقى عليك للمورد "${supplierLabel}" مبلغ ${formatIqd(remaining)}.`
      );
    } else {
      plainSentences.push(
        `سيزيد المبلغ الذي عليك للمورد "${supplierLabel}" بمقدار ${formatIqd(remaining)} (شراء بالآجل).`
      );
    }
  }

  const journalPreview: JournalPreviewLine[] = [];
  if (netTotal > 0) {
    journalPreview.push({
      code: '104',
      accountName: 'المخزون (104)',
      debit: netTotal,
      credit: 0,
    });
    if (paid > 0) {
      journalPreview.push({
        code: channel === 'cash' ? '101' : '102',
        accountName: channel === 'cash' ? 'النقد في الصندوق (101)' : 'الحساب المصرفي (102)',
        debit: 0,
        credit: paid,
      });
    }
    if (remaining > 0) {
      journalPreview.push({
        code: '201',
        accountName: 'الذمم الدائنة - الموردون (201)',
        debit: 0,
        credit: remaining,
      });
    }
  }

  return {
    title: 'ماذا سيحدث عند الحفظ',
    plainSentences,
    journalPreview,
  };
}

export interface BuildPaymentConsequenceParams {
  direction: 'in' | 'out';
  partyName: string;
  amount: number;
  method: 'cash' | 'transfer';
  currentBalance?: number;
}

export function buildPaymentConsequence(
  params: BuildPaymentConsequenceParams
): FormConsequenceResult {
  const amount = Math.max(0, Math.round(params.amount));
  const partyLabel = params.partyName?.trim() || (params.direction === 'in' ? 'الزبون' : 'المورد');
  const boxName = params.method === 'cash' ? 'الصندوق' : 'المصرف';

  const plainSentences: string[] = [];
  if (amount <= 0) {
    plainSentences.push('أدخل مبلغاً أكبر من صفر لمعاينة أثر السند.');
  } else if (params.direction === 'in') {
    const newBalText =
      params.currentBalance !== undefined
        ? ` (يتبقى عليه ${formatIqd(Math.max(0, Math.round(params.currentBalance) - amount))})`
        : '';
    plainSentences.push(
      `سيدخل ${formatIqd(amount)} إلى ${boxName} وينقص المبلغ المطلوب من "${partyLabel}" بنفس القيمة${newBalText}.`
    );
  } else {
    const newBalText =
      params.currentBalance !== undefined
        ? ` (يتبقى له عليك ${formatIqd(Math.max(0, Math.round(params.currentBalance) - amount))})`
        : '';
    plainSentences.push(
      `سيخرج ${formatIqd(amount)} من ${boxName} وينقص الدين الذي عليك للمورد "${partyLabel}" بنفس القيمة${newBalText}.`
    );
  }

  const journalPreview: JournalPreviewLine[] = [];
  if (amount > 0) {
    if (params.direction === 'in') {
      journalPreview.push(
        {
          code: params.method === 'cash' ? '101' : '102',
          accountName: params.method === 'cash' ? 'النقد في الصندوق (101)' : 'الحساب المصرفي (102)',
          debit: amount,
          credit: 0,
        },
        {
          code: '103',
          accountName: 'الذمم المدينة - العملاء (103)',
          debit: 0,
          credit: amount,
        }
      );
    } else {
      journalPreview.push(
        {
          code: '201',
          accountName: 'الذمم الدائنة - الموردون (201)',
          debit: amount,
          credit: 0,
        },
        {
          code: params.method === 'cash' ? '101' : '102',
          accountName: params.method === 'cash' ? 'النقد في الصندوق (101)' : 'الحساب المصرفي (102)',
          debit: 0,
          credit: amount,
        }
      );
    }
  }

  return {
    title: 'ماذا سيحدث عند الحفظ',
    plainSentences,
    journalPreview,
  };
}

export interface BuildExpenseConsequenceParams {
  categoryName: string;
  amount: number;
  paidFromCode: '101' | '102';
  expenseAccountCode?: string;
}

export function buildExpenseConsequence(
  params: BuildExpenseConsequenceParams
): FormConsequenceResult {
  const amount = Math.max(0, Math.round(params.amount));
  const boxName = params.paidFromCode === '101' ? 'الصندوق' : 'المصرف';
  const cat = params.categoryName?.trim() || 'مصروف تشغيلي';

  const plainSentences: string[] = [];
  if (amount <= 0) {
    plainSentences.push('أدخل مبلغ المصروف لمعاينة أثره على الصندوق والأرباح.');
  } else {
    plainSentences.push(
      `سيخرج ${formatIqd(amount)} من ${boxName} تحت بند "${cat}" وينقص صافي الربح بنفس المبلغ.`
    );
  }

  const journalPreview: JournalPreviewLine[] =
    amount > 0
      ? [
          {
            code: params.expenseAccountCode || '502',
            accountName: `${cat} (${params.expenseAccountCode || '502'})`,
            debit: amount,
            credit: 0,
          },
          {
            code: params.paidFromCode,
            accountName: params.paidFromCode === '101' ? 'النقد في الصندوق (101)' : 'الحساب المصرفي (102)',
            debit: 0,
            credit: amount,
          },
        ]
      : [];

  return {
    title: 'ماذا سيحدث عند الحفظ',
    plainSentences,
    journalPreview,
  };
}

export interface BuildReturnConsequenceParams {
  kind: 'sale' | 'purchase';
  partyName: string;
  refundMethod: 'credit' | 'cash' | 'transfer';
  totalUnits: number;
  totalAmount: number;
  cogsTotal?: number;
}

export function buildReturnConsequence(
  params: BuildReturnConsequenceParams
): FormConsequenceResult {
  const amount = Math.max(0, Math.round(params.totalAmount));
  const units = Math.max(0, Math.round(params.totalUnits));
  const cogs = Math.max(0, Math.round(params.cogsTotal || 0));
  const partyLabel = params.partyName?.trim() || (params.kind === 'sale' ? 'الزبون' : 'المورد');
  const boxName = params.refundMethod === 'transfer' ? 'المصرف' : 'الصندوق';

  const plainSentences: string[] = [];
  if (units <= 0 || amount <= 0) {
    plainSentences.push('حدد الكميات المرتجعة لمعاينة حركة المخزون والحسابات.');
  } else if (params.kind === 'sale') {
    plainSentences.push(`ستعود ${formatWesternNumber(units)} وحدة إلى نفس الدفعات في المستودع.`);
    if (params.refundMethod === 'credit') {
      plainSentences.push(
        `سينقص المبلغ المطلوب من "${partyLabel}" بمقدار ${formatIqd(amount)} دون مس الفاتورة الأصلية.`
      );
    } else {
      plainSentences.push(`ستُرجع للزبون ${formatIqd(amount)} من ${boxName}.`);
    }
  } else {
    plainSentences.push(`ستُنقص ${formatWesternNumber(units)} وحدة من الدفعات في المستودع وتُعاد للمورد.`);
    if (params.refundMethod === 'credit') {
      plainSentences.push(
        `سينقص المبلغ الذي عليك للمورد "${partyLabel}" بمقدار ${formatIqd(amount)}.`
      );
    } else {
      plainSentences.push(`ستستلم من المورد ${formatIqd(amount)} في ${boxName}.`);
    }
  }

  const journalPreview: JournalPreviewLine[] = [];
  if (amount > 0) {
    if (params.kind === 'sale') {
      const creditAcc =
        params.refundMethod === 'cash'
          ? { code: '101', accountName: 'النقد في الصندوق (101)' }
          : params.refundMethod === 'transfer'
          ? { code: '102', accountName: 'الحساب المصرفي (102)' }
          : { code: '103', accountName: 'الذمم المدينة - العملاء (103)' };
      journalPreview.push(
        { code: '401', accountName: 'إيرادات المبيعات — مردودات (401)', debit: amount, credit: 0 },
        { code: creditAcc.code, accountName: creditAcc.accountName, debit: 0, credit: amount }
      );
      if (cogs > 0) {
        journalPreview.push(
          { code: '104', accountName: 'المخزون (104)', debit: cogs, credit: 0 },
          { code: '501', accountName: 'تكلفة البضاعة المباعة (501)', debit: 0, credit: cogs }
        );
      }
    } else {
      const debitAcc =
        params.refundMethod === 'cash'
          ? { code: '101', accountName: 'النقد في الصندوق (101)' }
          : params.refundMethod === 'transfer'
          ? { code: '102', accountName: 'الحساب المصرفي (102)' }
          : { code: '201', accountName: 'الذمم الدائنة - الموردون (201)' };
      journalPreview.push(
        { code: debitAcc.code, accountName: debitAcc.accountName, debit: amount, credit: 0 },
        { code: '104', accountName: 'المخزون (104)', debit: 0, credit: amount }
      );
    }
  }

  return {
    title: 'ماذا سيحدث عند الحفظ',
    plainSentences,
    journalPreview,
  };
}

export interface BuildVoidConsequenceParams {
  invoiceNumber: string;
  kind: 'sale' | 'purchase';
  partyName: string;
  totalAmount: number;
  paidAmount: number;
  paymentMethod: 'cash' | 'transfer' | 'credit';
  totalUnits: number;
}

export function buildVoidConsequence(params: BuildVoidConsequenceParams): FormConsequenceResult {
  const total = Math.max(0, Math.round(params.totalAmount));
  const paid = Math.max(0, Math.min(total, Math.round(params.paidAmount)));
  const remaining = Math.max(0, total - paid);
  const units = Math.max(0, Math.round(params.totalUnits));
  const partyLabel = params.partyName?.trim() || (params.kind === 'sale' ? 'الزبون' : 'المورد');

  const plainSentences: string[] = [];
  if (params.kind === 'sale') {
    plainSentences.push(
      `ستُعاد ${formatWesternNumber(units)} وحدة من الفاتورة ${params.invoiceNumber} إلى المخزن فوراً.`
    );
    if (paid > 0 && remaining === 0) {
      plainSentences.push(
        `سيُعكس مبلغ ${formatIqd(paid)} من ${params.paymentMethod === 'transfer' ? 'المصرف' : 'الصندوق'} وتظهر الفاتورة بحالة ملغاة.`
      );
    } else if (paid > 0 && remaining > 0) {
      plainSentences.push(
        `سيُعكس ${formatIqd(paid)} من الصندوق/المصرف ويُلغى دين "${partyLabel}" البالغ ${formatIqd(remaining)}.`
      );
    } else {
      plainSentences.push(`سيُلغى دين "${partyLabel}" البالغ ${formatIqd(total)} عن هذه الفاتورة.`);
    }
  } else {
    plainSentences.push(
      `ستُخصم ${formatWesternNumber(units)} وحدة مضافة من الفاتورة ${params.invoiceNumber} من المخزن.`
    );
    plainSentences.push(
      `سيُعكس المبلغ البالغ ${formatIqd(total)} على حساب "${partyLabel}" والصندوق/المصرف وتبقى الفاتورة في الأرشيف كملغاة.`
    );
  }

  const journalPreview: JournalPreviewLine[] = [
    {
      code: params.kind === 'sale' ? '401' : '201/101',
      accountName: params.kind === 'sale' ? 'عكس المبيعات وتكلفة المبيعات' : 'عكس ذمة المورد / النقد',
      debit: total,
      credit: 0,
    },
    {
      code: params.kind === 'sale' ? '101/103' : '104',
      accountName: params.kind === 'sale' ? 'عكس الصندوق / الذمم المدينة' : 'تخفيض المخزون (104)',
      debit: 0,
      credit: total,
    },
  ];

  return {
    title: 'ماذا سيحدث عند إلغاء الفاتورة',
    plainSentences,
    journalPreview,
  };
}

// ==========================================
// Soft Warnings & History Helpers
// ==========================================

export interface SoftWarningItem {
  key: 'price_below_cost' | 'high_discount' | 'unusual_qty' | 'distant_date';
  messageArabic: string;
}

export function computeUsualProductQty(productId: string, invoices: Invoice[]): number {
  if (!productId || !invoices || invoices.length === 0) return 0;
  const qtys: number[] = [];
  for (const inv of invoices) {
    if (inv.kind !== 'sale' || inv.status !== 'posted') continue;
    for (const l of inv.lines) {
      if (l.productId === productId && l.quantity > 0) {
        qtys.push(l.quantity);
      }
    }
  }
  if (qtys.length < 2) return 0;
  qtys.sort((a, b) => a - b);
  const mid = Math.floor(qtys.length / 2);
  return qtys[mid];
}

export function detectDateDistanceWarning(
  dateYmd: string,
  todayYmd: string
): SoftWarningItem | null {
  if (!dateYmd || !todayYmd) return null;
  const d1 = new Date(`${dateYmd.slice(0, 10)}T00:00:00Z`).getTime();
  const d2 = new Date(`${todayYmd.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(d1) || Number.isNaN(d2)) return null;
  const diffDays = Math.abs(Math.round((d1 - d2) / (1000 * 60 * 60 * 24)));
  if (diffDays > 7) {
    return {
      key: 'distant_date',
      messageArabic: `تاريخ العملية المختار يبعد ${formatWesternNumber(diffDays)} يوماً عن تاريخ اليوم. تأكد من صحة التاريخ قبل الحفظ.`,
    };
  }
  return null;
}

export interface DetectSaleWarningsParams {
  dateYmd: string;
  todayYmd: string;
  grossLinesSubtotal: number;
  totalDiscount: number;
  lines: Array<{
    productName: string;
    quantity: number;
    unitPrice: number;
    discount: number;
    avgCost: number;
    usualQty: number;
  }>;
}

export function detectSaleSoftWarnings(params: DetectSaleWarningsParams): SoftWarningItem[] {
  const warnings: SoftWarningItem[] = [];

  for (const l of params.lines) {
    if (l.quantity <= 0) continue;
    const effectiveUnit =
      l.quantity > 0 ? (l.quantity * l.unitPrice - (l.discount || 0)) / l.quantity : l.unitPrice;
    if (l.avgCost > 0 && effectiveUnit < l.avgCost) {
      warnings.push({
        key: 'price_below_cost',
        messageArabic: `سعر بيع "${l.productName}" (${formatIqd(effectiveUnit)}) أقل من سعر تكلفتها (${formatIqd(l.avgCost)}). قد تخسر في هذا الصنف.`,
      });
      break;
    }
  }

  if (params.grossLinesSubtotal > 0 && params.totalDiscount > params.grossLinesSubtotal * 0.2) {
    const pct = Math.round((params.totalDiscount / params.grossLinesSubtotal) * 100);
    warnings.push({
      key: 'high_discount',
      messageArabic: `الخصم الإجمالي كبير جداً (${formatWesternNumber(pct)}% من الفاتورة). راجع الخصم قبل الحفظ.`,
    });
  }

  for (const l of params.lines) {
    const threshold = l.usualQty > 0 ? Math.max(20, l.usualQty * 3) : 200;
    if (l.quantity >= threshold) {
      warnings.push({
        key: 'unusual_qty',
        messageArabic:
          l.usualQty > 0
            ? `كمية "${l.productName}" (${formatWesternNumber(l.quantity)}) أكبر بكثير من المعتاد (حوالي ${formatWesternNumber(l.usualQty)}).`
            : `كمية "${l.productName}" كبيرة جداً (${formatWesternNumber(l.quantity)}). تأكد من الرقم.`,
      });
      break;
    }
  }

  const dateWarn = detectDateDistanceWarning(params.dateYmd, params.todayYmd);
  if (dateWarn) warnings.push(dateWarn);

  return warnings;
}

// ==========================================
// Detail Page Plain Summary Sentences
// ==========================================

export function buildCustomerSummarySentence(opts: {
  kind: 'customer' | 'supplier';
  balance: number;
  payments: Payment[];
  nowMs?: number;
}): string {
  const bal = Math.round(opts.balance || 0);
  const absBal = Math.abs(bal);
  const now = opts.nowMs ?? Date.now();

  let amountPart = '';
  if (absBal === 0) {
    amountPart = opts.kind === 'customer' ? 'لا توجد عليه مبالغ حالياً' : 'لا توجد له مبالغ عليك حالياً';
  } else if (opts.kind === 'customer') {
    amountPart = bal > 0 ? `عليه ${formatIqd(bal)}` : `له رصيد دائن ${formatIqd(absBal)}`;
  } else {
    amountPart = bal > 0 ? `لك عندك له ${formatIqd(bal)}`.replace('لك عندك له', `عليك له ${formatIqd(bal)}`) : `لك عنده ${formatIqd(absBal)}`;
  }

  if (opts.kind === 'supplier' && bal > 0) {
    amountPart = `عليك له ${formatIqd(bal)}`;
  }

  if (!opts.payments || opts.payments.length === 0) {
    return `${amountPart} — لم تُسجل دفعة سابقة`;
  }

  let latestMs = 0;
  for (const p of opts.payments) {
    const t = new Date(p.date).getTime();
    if (!Number.isNaN(t) && t > latestMs) latestMs = t;
  }

  if (!latestMs) {
    return `${amountPart} — لم تُسجل دفعة سابقة`;
  }

  const daysAgo = Math.max(0, Math.floor((now - latestMs) / (1000 * 60 * 60 * 24)));
  const lastPayPart =
    daysAgo === 0 ? 'آخر دفعة اليوم' : `آخر دفعة قبل ${formatWesternNumber(daysAgo)} يوماً`;
  return `${amountPart} — ${lastPayPart}`;
}

export function buildProductSummarySentence(opts: {
  quantityOnHand: number;
  unit: string;
  batches: Array<{ quantityOnHand: number; expiryDate: string }>;
  nowMs?: number;
}): string {
  const qty = Math.max(0, Math.round(opts.quantityOnHand || 0));
  const availPart = `المتوفر ${formatWesternNumber(qty)} ${opts.unit}`;
  const now = opts.nowMs ?? Date.now();

  const positiveBatches = opts.batches.filter((b) => b.quantityOnHand > 0 && b.expiryDate);
  if (positiveBatches.length === 0) {
    return qty === 0 ? 'نفد المخزون — لا توجد وجبات متوفرة حالياً' : `${availPart} — لا توجد تواريخ صلاحية مسجلة`;
  }

  const earliest = [...positiveBatches].sort((a, b) => a.expiryDate.localeCompare(b.expiryDate))[0];
  const expMs = new Date(`${earliest.expiryDate.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(expMs)) {
    return availPart;
  }
  const daysLeft = Math.ceil((expMs - now) / (1000 * 60 * 60 * 24));
  if (daysLeft <= 0) {
    return `${availPart} — أقرب وجبة منتهية الصلاحية`;
  }
  return `${availPart} — أقرب انتهاء بعد ${formatWesternNumber(daysLeft)} يوماً`;
}

export function buildInvoiceOneLineSummary(opts: {
  status: 'posted' | 'void';
  total: number;
  paid: number;
  creatorName: string;
  dateIso: string;
}): string {
  const remaining = Math.max(0, Math.round(opts.total) - Math.round(opts.paid));
  const statusLabel =
    opts.status === 'void'
      ? 'ملغاة'
      : remaining > 0
      ? 'غير مدفوعة بالكامل'
      : 'معتمدة ومدفوعة';
  const d = new Date(opts.dateIso);
  const datePart = Number.isNaN(d.getTime())
    ? opts.dateIso
    : `${d.toISOString().slice(0, 10)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${statusLabel} · الإجمالي ${formatIqd(opts.total)} · المدفوع ${formatIqd(opts.paid)} · المتبقي ${formatIqd(remaining)} · المنشئ: ${opts.creatorName || 'غير محدد'} · ${datePart}`;
}
