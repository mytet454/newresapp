/**
 * src/ai/invoiceScanner.ts
 * SINGLE Invoice Scanner module under src/ai for Step 12:
 * - Holds the single Gemini Vision model constant ('gemini-4-hydrogen').
 * - Calls server-side endpoint /api/gemini/scan-invoice (never exposes API keys in components).
 * - Normalizes Gemini JSON into an editable review draft and computes purchase lines ONLY when confirmed.
 */
import {
  AppError,
  EditableScannedLine,
  ProductStockInfo,
  ScannedInvoiceDraft,
  ScannedInvoiceRawResult,
} from '../domain/types';
import { INVOICE_SCANNER_MODEL } from '../config/geminiModels';
import { secureRandomId } from '../utils/random';

export { INVOICE_SCANNER_MODEL };

function makeScanLineUid(): string {
  return secureRandomId('scan', '', 6);
}

function defaultExpiryDateYmd(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 2);
  return d.toISOString().slice(0, 10);
}

function normalizeArabicMatchText(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchProductNameToCatalog(
  rawName: string,
  products: ProductStockInfo[]
): string {
  const active = products.filter((p) => p.active);
  if (!rawName || active.length === 0) return '';

  const needle = normalizeArabicMatchText(rawName);
  if (!needle) return '';

  // 1. Exact or inclusion match
  for (const p of active) {
    const hay = normalizeArabicMatchText(p.name);
    if (hay === needle || hay.includes(needle) || needle.includes(hay)) {
      return p.id;
    }
  }

  // 2. Token overlap score
  const needleTokens = needle.split(' ').filter((t) => t.length >= 2);
  let bestId = '';
  let bestScore = 0;
  for (const p of active) {
    const hayTokens = normalizeArabicMatchText(p.name).split(' ').filter((t) => t.length >= 2);
    let overlap = 0;
    for (const nt of needleTokens) {
      if (hayTokens.some((ht) => ht === nt || ht.includes(nt) || nt.includes(ht))) {
        overlap += 1;
      }
    }
    if (overlap > bestScore) {
      bestScore = overlap;
      bestId = p.id;
    }
  }

  return bestScore > 0 ? bestId : '';
}

export function normalizeScannedInvoiceDraft(
  raw: ScannedInvoiceRawResult,
  products: ProductStockInfo[]
): ScannedInvoiceDraft {
  const today = new Date().toISOString().slice(0, 10);
  const year = new Date().getFullYear();
  const rawDate = typeof raw.invoiceDate === 'string' ? raw.invoiceDate.slice(0, 10) : '';
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : today;

  const normalizedLines: EditableScannedLine[] = (raw.lines || []).map((line, index) => {
    const matchedId = matchProductNameToCatalog(line.productName || '', products);
    const matchedProd = products.find((p) => p.id === matchedId);
    const rawExp = typeof line.expiryDate === 'string' ? line.expiryDate.slice(0, 10) : '';
    const validExp = /^\d{4}-\d{2}-\d{2}$/.test(rawExp) ? rawExp : defaultExpiryDateYmd();
    const rawLot = typeof line.lotNumber === 'string' ? line.lotNumber.trim() : '';

    return {
      uid: makeScanLineUid(),
      rawProductName: (line.productName || '').trim() || `مادة ممسوحة (${index + 1})`,
      matchedProductId: matchedId,
      lotNumber: rawLot || `LOT-SCN-${year}-${String(index + 1).padStart(2, '0')}`,
      expiryDate: validExp,
      quantity: Math.max(1, Math.round(Number(line.quantity) || 1)),
      purchasePrice: Math.max(
        0,
        Math.round(Number(line.unitPrice) || matchedProd?.purchasePrice || 0)
      ),
      discount: Math.max(0, Math.round(Number(line.discount) || 0)),
    };
  });

  return {
    supplierName: (raw.supplierName || '').trim(),
    invoiceDate: validDate,
    notes: (raw.notes || '').trim() || 'فاتورة شراء مستوردة بالماسح الضوئي (Gemini Vision)',
    lines: normalizedLines,
  };
}

export function updateScannedLine(
  draft: ScannedInvoiceDraft,
  uid: string,
  patch: Partial<EditableScannedLine>
): ScannedInvoiceDraft {
  return {
    ...draft,
    lines: draft.lines.map((line) => (line.uid === uid ? { ...line, ...patch } : line)),
  };
}

export function removeScannedLine(
  draft: ScannedInvoiceDraft,
  uid: string
): ScannedInvoiceDraft {
  return {
    ...draft,
    lines: draft.lines.filter((line) => line.uid !== uid),
  };
}

export function addBlankScannedLine(
  draft: ScannedInvoiceDraft,
  products: ProductStockInfo[]
): ScannedInvoiceDraft {
  const firstActive = products.find((p) => p.active);
  const year = new Date().getFullYear();
  return {
    ...draft,
    lines: [
      ...draft.lines,
      {
        uid: makeScanLineUid(),
        rawProductName: firstActive?.name || '',
        matchedProductId: firstActive?.id || '',
        lotNumber: `LOT-SCN-${year}-${String(draft.lines.length + 1).padStart(2, '0')}`,
        expiryDate: defaultExpiryDateYmd(),
        quantity: 1,
        purchasePrice: firstActive?.purchasePrice || 0,
        discount: 0,
      },
    ],
  };
}

export function computeScannedInvoiceSummary(draft: ScannedInvoiceDraft): {
  lineCount: number;
  totalUnits: number;
  grossTotal: number;
  totalDiscount: number;
  netTotal: number;
} {
  let totalUnits = 0;
  let grossTotal = 0;
  let totalDiscount = 0;

  for (const line of draft.lines) {
    const qty = Math.max(0, Math.round(line.quantity || 0));
    const price = Math.max(0, Math.round(line.purchasePrice || 0));
    const disc = Math.max(0, Math.round(line.discount || 0));
    totalUnits += qty;
    grossTotal += qty * price;
    totalDiscount += disc;
  }

  return {
    lineCount: draft.lines.length,
    totalUnits,
    grossTotal,
    totalDiscount,
    netTotal: Math.max(0, grossTotal - totalDiscount),
  };
}

export function buildPurchaseInvoiceParamsFromScan(
  draft: ScannedInvoiceDraft,
  options: {
    partyId: string;
    warehouseId: string;
    paymentMethod: 'cash' | 'transfer' | 'credit';
    dueDate?: string;
  }
) {
  if (!options.partyId) {
    throw new AppError('VALIDATION_ERROR', 'يرجى اختيار المورد قبل تأكيد إنشاء فاتورة الشراء.');
  }
  if (!options.warehouseId) {
    throw new AppError('VALIDATION_ERROR', 'يرجى تحديد المستودع المستلم قبل الحفظ.');
  }
  if (!draft.lines || draft.lines.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'يجب أن تحتوي الفاتورة الممسوحة على بند واحد على الأقل.');
  }

  for (let i = 0; i < draft.lines.length; i++) {
    const l = draft.lines[i];
    if (!l.matchedProductId) {
      throw new AppError(
        'VALIDATION_ERROR',
        `يرجى ربط السطر رقم (${i + 1}: ${l.rawProductName || 'غير مسمى'}) بمادة طبية من المستودع قبل الحفظ.`
      );
    }
    if (!l.lotNumber.trim()) {
      throw new AppError('VALIDATION_ERROR', `رقم الوجبة مطلوب في السطر رقم (${i + 1}).`);
    }
    if (!l.expiryDate) {
      throw new AppError('VALIDATION_ERROR', `تاريخ الانتهاء مطلوب في السطر رقم (${i + 1}).`);
    }
    if (!l.quantity || l.quantity <= 0) {
      throw new AppError('VALIDATION_ERROR', `الكمية يجب أن تكون 1 على الأقل في السطر رقم (${i + 1}).`);
    }
    if (l.purchasePrice < 0) {
      throw new AppError('VALIDATION_ERROR', `سعر الشراء غير صالح في السطر رقم (${i + 1}).`);
    }
  }

  const isoDate = draft.invoiceDate
    ? new Date(`${draft.invoiceDate.slice(0, 10)}T12:00:00.000Z`).toISOString()
    : new Date().toISOString();

  return {
    date: isoDate,
    partyId: options.partyId,
    warehouseId: options.warehouseId,
    paymentMethod: options.paymentMethod,
    dueDate: options.paymentMethod === 'credit' && options.dueDate ? options.dueDate : undefined,
    notes: draft.notes.trim() || 'فاتورة شراء مستوردة بالماسح الضوئي',
    lines: draft.lines.map((l) => ({
      productId: l.matchedProductId,
      lotNumber: l.lotNumber.trim(),
      expiryDate: l.expiryDate,
      quantity: Math.round(l.quantity),
      purchasePrice: Math.round(l.purchasePrice),
      discount: Math.max(0, Math.round(l.discount || 0)),
    })),
  };
}

export async function scanSupplierInvoiceImage(params: {
  imageBase64: string;
  mimeType: string;
  products: ProductStockInfo[];
}): Promise<ScannedInvoiceDraft> {
  const res = await fetch('/api/gemini/scan-invoice', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: INVOICE_SCANNER_MODEL,
      imageBase64: params.imageBase64,
      mimeType: params.mimeType,
      knownProducts: params.products.filter((p) => p.active).map((p) => p.name),
    }),
    signal: AbortSignal.timeout(30000),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload?.success || !payload?.data) {
    throw new AppError(
      payload?.code || 'SCANNER_ERROR',
      payload?.error || 'تعذر تحليل صورة الفاتورة عبر خدمة الذكاء الاصطناعي. يمكنك إدخال البنود يدوياً.'
    );
  }

  return normalizeScannedInvoiceDraft(payload.data as ScannedInvoiceRawResult, params.products);
}
