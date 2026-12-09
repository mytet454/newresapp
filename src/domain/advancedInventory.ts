/**
 * src/domain/advancedInventory.ts
 * Pure domain logic for Step 11 — Advanced Inventory:
 * 1. Stock Count (phone counting sheet, variance computation, loss/gain valuation)
 * 2. Warehouse/Branch Transfers (document validation, status machine in_transit -> received)
 * 3. Reorder Suggestions from Sales Speed (daily rate, days left, suggested qty, best supplier price)
 */
import {
  AppError,
  Batch,
  Invoice,
  Party,
  Product,
  ReorderSuggestion,
  ReorderUrgency,
  ReturnNote,
  StockCountLine,
  StockMovement,
  StockTransferLine,
  StockTransferStatus,
} from './types';
import { calculateBatchQuantityOnHand, calculateQuantityOnHand } from './inventory';

export interface StockCountComputationResult {
  lines: StockCountLine[];
  shortageUnits: number;
  surplusUnits: number;
  totalLossValue: number;
  totalGainValue: number;
}

/**
 * Computes recorded quantities, differences, and loss/gain values per batch in a warehouse.
 */
export function computeStockCountLines(params: {
  warehouseId: string;
  products: Product[];
  batches: Batch[];
  movements: StockMovement[];
  countedQuantities: Record<string, number>;
}): StockCountComputationResult {
  const { warehouseId, products, batches, movements, countedQuantities } = params;
  const productMap = new Map(products.map((p) => [p.id, p]));
  const whBatches = batches.filter((b) => b.warehouseId === warehouseId);

  const lines: StockCountLine[] = [];
  let shortageUnits = 0;
  let surplusUnits = 0;
  let totalLossValue = 0;
  let totalGainValue = 0;

  for (const batch of whBatches) {
    const product = productMap.get(batch.productId);
    if (!product) continue;

    const recorded = calculateBatchQuantityOnHand(batch.id, movements);
    const hasOverride = Object.prototype.hasOwnProperty.call(countedQuantities, batch.id);
    const rawCounted = hasOverride ? countedQuantities[batch.id] : recorded;

    // Skip batches with 0 recorded and 0 counted if not explicitly entered, unless recorded != 0
    if (recorded === 0 && !hasOverride) continue;

    if (!Number.isFinite(rawCounted) || rawCounted < 0) {
      throw new AppError(
        'INVALID_COUNT_QUANTITY',
        `الكمية المعدودة للمادة "${product.name}" (وجبة ${batch.lotNumber}) يجب أن تكون صفراً أو رقماً موجباً.`
      );
    }

    const counted = Math.round(rawCounted);
    const difference = counted - recorded;
    const unitCost = Math.round(product.avgCost || product.purchasePrice || 0);
    const differenceValue = difference * unitCost;

    if (difference < 0) {
      shortageUnits += Math.abs(difference);
      totalLossValue += Math.abs(difference) * unitCost;
    } else if (difference > 0) {
      surplusUnits += difference;
      totalGainValue += difference * unitCost;
    }

    lines.push({
      productId: product.id,
      productName: product.name,
      unit: product.unit,
      batchId: batch.id,
      lotNumber: batch.lotNumber,
      expiryDate: batch.expiryDate,
      recordedQuantity: recorded,
      countedQuantity: counted,
      difference,
      unitCost,
      differenceValue,
    });
  }

  if (lines.length === 0) {
    throw new AppError(
      'EMPTY_STOCK_COUNT',
      'لا توجد وجبات أو أرصدة مسجلة في هذا المستودع لإجراء الجرد. اختر مستودعاً آخر أو أضف وجبة أولاً.'
    );
  }

  return {
    lines,
    shortageUnits,
    surplusUnits,
    totalLossValue,
    totalGainValue,
  };
}

/**
 * Validates warehouse transfer inputs and cumulative batch availability in source warehouse.
 */
export function validateStockTransferLines(params: {
  fromWarehouseId: string;
  toWarehouseId: string;
  requestedLines: Array<{ batchId: string; quantity: number }>;
  batches: Batch[];
  products: Product[];
  movements: StockMovement[];
}): { lines: StockTransferLine[]; totalQuantity: number } {
  const { fromWarehouseId, toWarehouseId, requestedLines, batches, products, movements } = params;

  if (!fromWarehouseId || !toWarehouseId) {
    throw new AppError('INVALID_WAREHOUSE', 'يرجى تحديد المستودع المرسل والمستودع المستلم.');
  }
  if (fromWarehouseId === toWarehouseId) {
    throw new AppError(
      'SAME_WAREHOUSE_TRANSFER',
      'لا يمكن التحويل إلى نفس المستودع؛ اختر مستودعاً مستلماً مختلفاً.'
    );
  }
  if (!requestedLines || requestedLines.length === 0) {
    throw new AppError('EMPTY_TRANSFER', 'يجب إضافة مادة ووجبة واحدة على الأقل إلى مستند التحويل.');
  }

  const batchMap = new Map(batches.map((b) => [b.id, b]));
  const productMap = new Map(products.map((p) => [p.id, p]));
  const cumulativeByBatch = new Map<string, number>();
  const validatedLines: StockTransferLine[] = [];
  let totalQuantity = 0;

  for (const req of requestedLines) {
    const qty = Math.round(req.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new AppError('INVALID_TRANSFER_QUANTITY', 'كمية التحويل يجب أن تكون رقماً صحيحاً أكبر من صفر.');
    }

    const batch = batchMap.get(req.batchId);
    if (!batch) {
      throw new AppError('BATCH_NOT_FOUND', 'الوجبة المحددة للتحويل غير موجودة.');
    }
    if (batch.warehouseId !== fromWarehouseId) {
      throw new AppError(
        'BATCH_WAREHOUSE_MISMATCH',
        `الوجبة (${batch.lotNumber}) غير موجودة في المستودع المصدر المحدد.`
      );
    }

    const product = productMap.get(batch.productId);
    if (!product) {
      throw new AppError('PRODUCT_NOT_FOUND', 'المادة الطبية المرتبطة بالوجبة غير موجودة.');
    }

    const available = calculateBatchQuantityOnHand(batch.id, movements);
    const usedSoFar = cumulativeByBatch.get(batch.id) || 0;
    if (usedSoFar + qty > available) {
      throw new AppError(
        'INSUFFICIENT_STOCK',
        `الكمية المطلوبة للتحويل (${usedSoFar + qty}) تتجاوز المتاح في وجبة "${batch.lotNumber}" (المتاح: ${available}).`
      );
    }
    cumulativeByBatch.set(batch.id, usedSoFar + qty);

    totalQuantity += qty;
    validatedLines.push({
      productId: product.id,
      productName: product.name,
      unit: product.unit,
      batchId: batch.id,
      lotNumber: batch.lotNumber,
      expiryDate: batch.expiryDate,
      quantity: qty,
    });
  }

  return { lines: validatedLines, totalQuantity };
}

/**
 * Enforces strict transfer status sequence: in_transit -> received.
 */
export function validateTransferStatusTransition(
  current: StockTransferStatus,
  next: StockTransferStatus
): void {
  if (current === 'in_transit' && next === 'received') return;
  throw new AppError(
    'INVALID_TRANSFER_TRANSITION',
    current === 'received'
      ? 'تم استلام مستند التحويل مسبقاً ولا يمكن تغيير حالته.'
      : `انتقال حالة التحويل من "${current}" إلى "${next}" غير مسموح.`
  );
}

/**
 * Computes Reorder Suggestions from recent Sales Speed:
 * - soldQtyInWindow = net sold qty in lookbackDays (sales minus sale_returns)
 * - dailySalesRate = soldQtyInWindow / lookbackDays
 * - daysOfStockLeft = currentStock / dailySalesRate (null if dailySalesRate === 0 and stock > 0; 0 if stock <= 0 and rate === 0? null when rate === 0 unless stock === 0 -> 0)
 * - targetStock = max(reorderLevel, ceil(dailySalesRate * targetCoverageDays))
 * - suggestedQuantity = max(0, targetStock - currentStock) (or reorderLevel*2 - currentStock if rate === 0 and stock <= reorderLevel)
 * - bestSupplier = supplier with the lowest recent posted purchase unitPrice for that product
 */
export function calculateReorderSuggestions(params: {
  products: Product[];
  movements: StockMovement[];
  invoices: Invoice[];
  returnNotes: ReturnNote[];
  parties: Party[];
  lookbackDays?: number;
  targetCoverageDays?: number;
  now?: Date;
}): ReorderSuggestion[] {
  const {
    products,
    movements,
    invoices,
    returnNotes,
    parties,
    lookbackDays = 30,
    targetCoverageDays = 30,
    now = new Date(),
  } = params;

  const safeLookback = Math.max(1, Math.round(lookbackDays));
  const safeCoverage = Math.max(1, Math.round(targetCoverageDays));
  const windowStartTs = now.getTime() - safeLookback * 24 * 60 * 60 * 1000;
  const partyMap = new Map(parties.map((p) => [p.id, p]));

  // Aggregate net sold quantity per product in lookback window
  const soldQtyByProduct = new Map<string, number>();
  for (const inv of invoices) {
    if (inv.status !== 'posted' || inv.kind !== 'sale') continue;
    const ts = new Date(inv.date).getTime();
    if (Number.isNaN(ts) || ts < windowStartTs) continue;
    for (const line of inv.lines) {
      soldQtyByProduct.set(
        line.productId,
        (soldQtyByProduct.get(line.productId) || 0) + line.quantity
      );
    }
  }

  for (const ret of returnNotes) {
    if (ret.status !== 'posted' || ret.kind !== 'sale_return') continue;
    const ts = new Date(ret.date).getTime();
    if (Number.isNaN(ts) || ts < windowStartTs) continue;
    for (const line of ret.lines) {
      soldQtyByProduct.set(
        line.productId,
        Math.max(0, (soldQtyByProduct.get(line.productId) || 0) - line.quantity)
      );
    }
  }

  // Track most recent purchase price per (productId, supplierPartyId), then choose lowest recent price
  const recentSupplierPriceByProduct = new Map<
    string,
    Map<string, { price: number; date: string; ts: number }>
  >();

  const postedPurchases = invoices
    .filter((inv) => inv.status === 'posted' && inv.kind === 'purchase')
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  for (const inv of postedPurchases) {
    const invTs = new Date(inv.date).getTime();
    for (const line of inv.lines) {
      if (!recentSupplierPriceByProduct.has(line.productId)) {
        recentSupplierPriceByProduct.set(line.productId, new Map());
      }
      const supMap = recentSupplierPriceByProduct.get(line.productId)!;
      // Since postedPurchases is sorted newest-first, first entry per supplier is their most recent price
      if (!supMap.has(inv.partyId)) {
        supMap.set(inv.partyId, {
          price: line.unitPrice,
          date: inv.date,
          ts: Number.isNaN(invTs) ? 0 : invTs,
        });
      }
    }
  }

  const suggestions: ReorderSuggestion[] = [];

  for (const product of products) {
    if (!product.active) continue;

    const currentStock = Math.max(0, calculateQuantityOnHand(product.id, movements));
    const soldQtyInWindow = Math.max(0, soldQtyByProduct.get(product.id) || 0);
    const dailySalesRate = Math.round((soldQtyInWindow / safeLookback) * 100) / 100;

    let daysOfStockLeft: number | null = null;
    if (dailySalesRate > 0) {
      daysOfStockLeft = Math.round((currentStock / dailySalesRate) * 10) / 10;
    } else if (currentStock === 0) {
      daysOfStockLeft = 0;
    }

    let suggestedQuantity = 0;
    if (dailySalesRate > 0) {
      const targetStock = Math.max(product.reorderLevel, Math.ceil(dailySalesRate * safeCoverage));
      suggestedQuantity = Math.max(0, targetStock - currentStock);
    } else if (currentStock <= product.reorderLevel) {
      suggestedQuantity = Math.max(1, product.reorderLevel * 2 - currentStock);
    }

    let urgency: ReorderUrgency = 'healthy';
    if (
      currentStock === 0 ||
      (daysOfStockLeft !== null && daysOfStockLeft <= 7) ||
      currentStock <= Math.floor(product.reorderLevel / 2)
    ) {
      urgency = 'critical';
    } else if (
      suggestedQuantity > 0 ||
      currentStock <= product.reorderLevel ||
      (daysOfStockLeft !== null && daysOfStockLeft <= 14)
    ) {
      urgency = 'soon';
    }

    // Best recent supplier (lowest most-recent price; tie-breaker newest date)
    let bestSupplierId: string | undefined;
    let bestSupplierName: string | undefined;
    let bestSupplierPhone: string | undefined;
    let bestRecentPrice: number | undefined;
    let lastPurchaseDate: string | undefined;

    const supPrices = recentSupplierPriceByProduct.get(product.id);
    if (supPrices && supPrices.size > 0) {
      let bestEntry: { partyId: string; price: number; date: string; ts: number } | null = null;
      for (const [partyId, info] of supPrices.entries()) {
        if (
          !bestEntry ||
          info.price < bestEntry.price ||
          (info.price === bestEntry.price && info.ts > bestEntry.ts)
        ) {
          bestEntry = { partyId, ...info };
        }
      }
      if (bestEntry) {
        const sup = partyMap.get(bestEntry.partyId);
        bestSupplierId = bestEntry.partyId;
        bestSupplierName = sup?.name || 'مورد مسجل';
        bestSupplierPhone = sup?.phone;
        bestRecentPrice = bestEntry.price;
        lastPurchaseDate = bestEntry.date;
      }
    }

    suggestions.push({
      productId: product.id,
      productName: product.name,
      unit: product.unit,
      currentStock,
      reorderLevel: product.reorderLevel,
      soldQtyInWindow,
      lookbackDays: safeLookback,
      dailySalesRate,
      daysOfStockLeft,
      suggestedQuantity,
      urgency,
      bestSupplierId,
      bestSupplierName,
      bestSupplierPhone,
      bestRecentPrice,
      lastPurchaseDate,
    });
  }

  const urgencyWeight: Record<ReorderUrgency, number> = {
    critical: 0,
    soon: 1,
    healthy: 2,
  };

  suggestions.sort((a, b) => {
    const uw = urgencyWeight[a.urgency] - urgencyWeight[b.urgency];
    if (uw !== 0) return uw;
    const da = a.daysOfStockLeft ?? 999999;
    const db = b.daysOfStockLeft ?? 999999;
    if (da !== db) return da - db;
    return b.suggestedQuantity - a.suggestedQuantity;
  });

  return suggestions;
}
