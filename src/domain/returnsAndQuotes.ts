/**
 * src/domain/returnsAndQuotes.ts
 * Pure domain math and validation helpers for Step 8 (Quotations & Returns Credit Notes).
 * Zero React or storage imports. All monetary amounts are integer Iraqi Dinar (IQD).
 */
import {
  AppError,
  Invoice,
  Quotation,
  QuotationLine,
  QuotationStatus,
  ReturnNote,
  StockMovement,
} from './types';

export interface RawQuotationLineInput {
  productId: string;
  productName: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  discount?: number;
}

/**
 * Pure calculation: compute quotation lines, gross subtotal, net total after quote-level discount.
 */
export function calculateQuotationTotals(
  rawLines: RawQuotationLineInput[],
  quotationDiscount: number = 0
): {
  lines: QuotationLine[];
  subtotal: number;
  discount: number;
  total: number;
} {
  if (!rawLines || rawLines.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'يجب أن يحتوي عرض السعر على مادة طبية واحدة على الأقل');
  }

  const lines: QuotationLine[] = rawLines.map((l) => {
    const qty = Math.round(l.quantity);
    const price = Math.round(l.unitPrice);
    const lineDisc = Math.max(0, Math.round(l.discount || 0));
    if (qty <= 0) {
      throw new AppError('VALIDATION_ERROR', `الكمية للمادة "${l.productName}" يجب أن تكون أكبر من صفر`);
    }
    if (price < 0) {
      throw new AppError('VALIDATION_ERROR', `سعر الوحدة للمادة "${l.productName}" لا يمكن أن يكون سالباً`);
    }
    const gross = Math.round(qty * price);
    if (lineDisc > gross) {
      throw new AppError('VALIDATION_ERROR', `خصم السطر للمادة "${l.productName}" يتجاوز قيمته الإجمالية`);
    }
    return {
      productId: l.productId,
      productName: l.productName,
      unit: l.unit,
      quantity: qty,
      unitPrice: price,
      discount: lineDisc,
      total: gross - lineDisc,
    };
  });

  const subtotal = lines.reduce((sum, l) => sum + l.total, 0);
  const disc = Math.max(0, Math.round(quotationDiscount || 0));
  if (disc > subtotal) {
    throw new AppError('VALIDATION_ERROR', 'الخصم الإجمالي لعرض السعر لا يمكن أن يتجاوز المجموع الفرعي');
  }
  const total = Math.max(0, subtotal - disc);

  return { lines, subtotal, discount: disc, total };
}

/**
 * Pure helper: derive effective display status for a quotation given reference date (YYYY-MM-DD).
 */
export function resolveQuotationStatus(
  quotation: Pick<Quotation, 'status' | 'validUntil'>,
  todayYmd: string = new Date().toISOString().slice(0, 10)
): QuotationStatus {
  if (quotation.status === 'converted') return 'converted';
  if (quotation.validUntil && quotation.validUntil < todayYmd) return 'expired';
  return quotation.status;
}

export interface ReturnableLineSummary {
  productId: string;
  batchId: string;
  warehouseId: string;
  originalQuantity: number;
  alreadyReturnedQuantity: number;
  remainingQuantity: number;
  unitPrice: number; // nominal line unitPrice
  lineTotal: number; // net line total on original invoice
  effectiveCreditPerUnit: number; // scaled after invoice-level discount
}

/**
 * Computes how many units per (productId, batchId) remain returnable for a posted invoice,
 * subtracting any previously posted return notes linked to that invoice.
 */
export function computeReturnableInvoiceLines(
  invoice: Invoice,
  existingReturns: ReturnNote[],
  invoiceMovements: StockMovement[],
  fallbackWarehouseId: string
): ReturnableLineSummary[] {
  if (invoice.status === 'void') {
    return [];
  }

  const invReturns = existingReturns.filter(
    (r) => r.originalInvoiceId === invoice.id && r.status === 'posted'
  );

  // Sum returned quantities keyed by productId::batchId
  const returnedMap = new Map<string, number>();
  for (const ret of invReturns) {
    for (const rl of ret.lines) {
      const key = `${rl.productId}::${rl.batchId}`;
      returnedMap.set(key, (returnedMap.get(key) || 0) + rl.quantity);
    }
  }

  const grossLinesTotal = invoice.lines.reduce((s, l) => s + l.total, 0);
  const netFactor =
    grossLinesTotal > 0 ? Math.max(0, grossLinesTotal - (invoice.discount || 0)) / grossLinesTotal : 1;

  // Group identical (productId, batchId) lines if an invoice contains the same pair multiple times
  const grouped = new Map<string, ReturnableLineSummary>();
  for (const l of invoice.lines) {
    const key = `${l.productId}::${l.batchId}`;
    const mov = invoiceMovements.find(
      (m) => m.refId === invoice.id && m.productId === l.productId && m.batchId === l.batchId
    );
    const whId = mov?.warehouseId || fallbackWarehouseId;
    const prev = grouped.get(key);
    if (prev) {
      prev.originalQuantity += l.quantity;
      prev.lineTotal += l.total;
      prev.remainingQuantity = Math.max(0, prev.originalQuantity - prev.alreadyReturnedQuantity);
      prev.effectiveCreditPerUnit =
        prev.originalQuantity > 0 ? (prev.lineTotal * netFactor) / prev.originalQuantity : 0;
    } else {
      const returnedQty = returnedMap.get(key) || 0;
      grouped.set(key, {
        productId: l.productId,
        batchId: l.batchId,
        warehouseId: whId,
        originalQuantity: l.quantity,
        alreadyReturnedQuantity: returnedQty,
        remainingQuantity: Math.max(0, l.quantity - returnedQty),
        unitPrice: l.unitPrice,
        lineTotal: l.total,
        effectiveCreditPerUnit:
          l.quantity > 0 ? (l.total * netFactor) / l.quantity : 0,
      });
    }
  }

  return Array.from(grouped.values());
}

/**
 * Computes exact integer IQD line totals and grand total for requested return lines
 * while validating against remaining returnable quantities and snapping rounding drift on full returns.
 */
export function buildValidatedReturnAmounts(
  invoice: Invoice,
  returnableLines: ReturnableLineSummary[],
  existingReturns: ReturnNote[],
  requestedLines: Array<{ productId: string; batchId: string; quantity: number }>
): {
  resolvedLines: Array<{
    productId: string;
    batchId: string;
    warehouseId: string;
    quantity: number;
    unitPrice: number;
    total: number;
  }>;
  total: number;
} {
  if (invoice.status === 'void') {
    throw new AppError('INVOICE_VOID', 'لا يمكن إنشاء مرتجع لفاتورة ملغاة محاسبياً');
  }
  if (!requestedLines || requestedLines.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'يجب تحديد مادة واحدة على الأقل في إشعار المرتجع');
  }

  const returnableByKey = new Map<string, ReturnableLineSummary>();
  for (const rl of returnableLines) {
    returnableByKey.set(`${rl.productId}::${rl.batchId}`, rl);
  }

  const requestedTotalsByKey = new Map<string, number>();
  const resolvedLines: Array<{
    productId: string;
    batchId: string;
    warehouseId: string;
    quantity: number;
    unitPrice: number;
    total: number;
  }> = [];

  for (const req of requestedLines) {
    const qty = Math.round(req.quantity);
    if (qty <= 0) {
      throw new AppError('VALIDATION_ERROR', 'الكمية المرتجعة يجب أن تكون أكبر من صفر');
    }

    const key = `${req.productId}::${req.batchId}`;
    const summary = returnableByKey.get(key);
    if (!summary) {
      throw new AppError(
        'INVALID_RETURN_LINE',
        'الصنف أو الوجبة المحددة غير موجودة ضمن بنود الفاتورة الأصلية'
      );
    }

    const prevReq = requestedTotalsByKey.get(key) || 0;
    const nextTotalReq = prevReq + qty;
    if (nextTotalReq > summary.remainingQuantity) {
      throw new AppError(
        'RETURN_QTY_EXCEEDED',
        `تعذر إرجاع ${nextTotalReq} وحدة؛ الكمية المتبقية القابلة للإرجاع من هذا البند هي ${summary.remainingQuantity} فقط.`
      );
    }
    requestedTotalsByKey.set(key, nextTotalReq);

    const lineCredit = Math.round(summary.effectiveCreditPerUnit * qty);
    resolvedLines.push({
      productId: summary.productId,
      batchId: summary.batchId,
      warehouseId: summary.warehouseId,
      quantity: qty,
      unitPrice: Math.round(summary.effectiveCreditPerUnit),
      total: lineCredit,
    });
  }

  // Check if this return clears 100% of remaining returnable items -> avoid +/- 1 IQD rounding drift
  const isReturningAllRemaining = returnableLines.every((rl) => {
    const key = `${rl.productId}::${rl.batchId}`;
    return (requestedTotalsByKey.get(key) || 0) === rl.remainingQuantity;
  });

  const previouslyCredited = existingReturns
    .filter((r) => r.originalInvoiceId === invoice.id && r.status === 'posted')
    .reduce((s, r) => s + r.total, 0);

  let total = resolvedLines.reduce((s, l) => s + l.total, 0);
  if (isReturningAllRemaining && resolvedLines.length > 0) {
    const exactRemainingInvoiceCredit = Math.max(0, invoice.total - previouslyCredited);
    if (Math.abs(exactRemainingInvoiceCredit - total) <= resolvedLines.length + 2) {
      const diff = exactRemainingInvoiceCredit - total;
      resolvedLines[resolvedLines.length - 1].total += diff;
      total = exactRemainingInvoiceCredit;
    }
  }

  if (total <= 0) {
    throw new AppError('VALIDATION_ERROR', 'إجمالي قيمة المرتجع يجب أن يكون أكبر من صفر');
  }

  return { resolvedLines, total };
}
