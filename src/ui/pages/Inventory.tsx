/**
 * src/ui/pages/Inventory.tsx
 * Clinical Ledger Inventory Screen:
 * - Consumes NavigationIntent (subTab: 'products' | 'warehouses' | 'movements' | 'alerts', filter: 'low_stock' | 'near_expiry')
 * - Unified List Pattern + full Product Detail Page (Header + StatusBadge + Tabs: الوجبات / حركات المخزون)
 * - Blur validation with 3-part errors (what + why + fix) & proper inputMode
 * - Strict role rules preserved: Warehouse Keeper & Cashier NEVER see purchasePrice / avgCost.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  History,
  Layers,
  Minus,
  Package,
  Plus,
  Power,
  Printer,
  RefreshCw,
  ShoppingCart,
  Trash2,
  TrendingUp,
  Truck,
  XCircle,
} from 'lucide-react';
import { buildProductSummarySentence } from '../../domain/simpleMode';
import {
  Notification,
  ProductStockInfo,
  ReorderSuggestion,
  StockCount,
  StockTransfer,
  Warehouse,
} from '../../domain/types';
import { services } from '../../services';
import { useAuth } from '../context/AuthContext';
import { useNavigationIntent } from '../context/NavigationIntentContext';
import { useOffline } from '../context/OfflineContext';
import { useToast } from '../context/ToastContext';
import { useUiMode } from '../context/UiModeContext';
import { AR_STRINGS } from '../strings/ar';
import { MoneyText } from '../utils/formatMoney';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Column, DataTable, RowAction } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { ExpiryProgressBar, StockLevelBar } from '../components/ExpiryBar';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { MoneyInput } from '../components/MoneyInput';
import { PageHeader } from '../components/PageHeader';
import { InlineErrorCard } from '../components/PageStateCards';
import { QuantityInput } from '../components/QuantityInput';
import { SectionCard } from '../components/SectionCard';
import { Select } from '../components/Select';
import { TableSkeleton } from '../components/Skeletons';
import { KpiTile } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { Tabs, TabItem } from '../components/Tabs';
import { TermHelp } from '../components/TermHelp';

import { TransferPrint, usePrint } from '../print';

export const Inventory: React.FC = () => {
  const { user, office } = useAuth();
  const { print } = usePrint();
  const { intent, consumeIntent, navigateWithIntent } = useNavigationIntent();
  const { isOnline, queueStockCountOffline } = useOffline();
  const { showToast } = useToast();
  const { isSimple } = useUiMode();

  const [activeTab, setActiveTab] = useState('products');
  const [productFilter, setProductFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [products, setProducts] = useState<ProductStockInfo[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);

  // Step 11: Advanced Inventory State
  const [stockCounts, setStockCounts] = useState<StockCount[]>([]);
  const [stockTransfers, setStockTransfers] = useState<StockTransfer[]>([]);
  const [reorderSuggestions, setReorderSuggestions] = useState<ReorderSuggestion[]>([]);
  const [reorderLookbackDays, setReorderLookbackDays] = useState<number>(30);
  const [reorderFilter, setReorderFilter] = useState<string>('all');

  // Stock Count Phone Sheet State
  const [countViewMode, setCountViewMode] = useState<'sheet' | 'history'>('history');
  const [countWarehouseId, setCountWarehouseId] = useState<string>('');
  const [countSearch, setCountSearch] = useState<string>('');
  const [countOnlyDiffs, setCountOnlyDiffs] = useState<boolean>(false);
  const [countedMap, setCountedMap] = useState<Record<string, number>>({});
  const [countNotes, setCountNotes] = useState<string>('');
  const [editingDraftId, setEditingDraftId] = useState<string | undefined>(undefined);
  const [isSubmittingCount, setIsSubmittingCount] = useState<boolean>(false);
  const [countToApprove, setCountToApprove] = useState<StockCount | null>(null);
  const [isApprovingCount, setIsApprovingCount] = useState<boolean>(false);
  const [countToReject, setCountToReject] = useState<StockCount | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [rejectError, setRejectError] = useState<string | undefined>(undefined);
  const [isRejectingCount, setIsRejectingCount] = useState<boolean>(false);

  // Stock Transfer State
  const [transferFilter, setTransferFilter] = useState<string>('all');
  const [showCreateTransferModal, setShowCreateTransferModal] = useState<boolean>(false);
  const [trfFromWhId, setTrfFromWhId] = useState<string>('');
  const [trfToWhId, setTrfToWhId] = useState<string>('');
  const [trfLines, setTrfLines] = useState<Array<{ batchId: string; quantity: number }>>([]);
  const [trfNotes, setTrfNotes] = useState<string>('');
  const [trfError, setTrfError] = useState<string | undefined>(undefined);
  const [isSubmittingTransfer, setIsSubmittingTransfer] = useState<boolean>(false);
  const [transferToReceive, setTransferToReceive] = useState<StockTransfer | null>(null);
  const [transferToPrint, setTransferToPrint] = useState<StockTransfer | null>(null);
  const [isReceivingTransfer, setIsReceivingTransfer] = useState<boolean>(false);

  // Detail Page State
  const [detailProduct, setDetailProduct] = useState<ProductStockInfo | null>(null);
  const [detailTab, setDetailTab] = useState<'batches' | 'movements'>('batches');

  // Modals
  const [showAddProductModal, setShowAddProductModal] = useState(false);
  const [showAddWarehouseModal, setShowAddWarehouseModal] = useState(false);
  const [showAddBatchModal, setShowAddBatchModal] = useState(false);

  // New Product Form + blur errors
  const [prodName, setProdName] = useState('');
  const [prodUnit, setProdUnit] = useState('علبة');
  const [prodPurchasePrice, setProdPurchasePrice] = useState<number>(0);
  const [prodSalePrice, setProdSalePrice] = useState<number>(0);
  const [prodReorderLevel, setProdReorderLevel] = useState<number>(office?.defaultReorderLevel ?? 20);
  const [prodErrors, setProdErrors] = useState<{
    name?: string;
    unit?: string;
    salePrice?: string;
  }>({});
  const [isSubmittingProd, setIsSubmittingProd] = useState(false);
  const prodSavingLockRef = useRef(false);

  // New Warehouse Form + blur errors
  const [whName, setWhName] = useState('');
  const [whCity, setWhCity] = useState('');
  const [whIsDefault, setWhIsDefault] = useState(false);
  const [whErrors, setWhErrors] = useState<{ name?: string; city?: string }>({});
  const [isSubmittingWh, setIsSubmittingWh] = useState(false);

  // New Batch Form + blur errors
  const [batchProdId, setBatchProdId] = useState('');
  const [batchWhId, setBatchWhId] = useState('');
  const [batchLot, setBatchLot] = useState('');
  const [batchExpiry, setBatchExpiry] = useState('');
  const [batchErrors, setBatchErrors] = useState<{ lot?: string; expiry?: string }>({});
  const [isSubmittingBatch, setIsSubmittingBatch] = useState(false);

  const isWarehouseKeeper = user?.role === 'warehouse_keeper';
  const isCashier = user?.role === 'cashier';
  const isExternalAccountant = user?.role === 'external_accountant';
  const canManageProducts = user?.role === 'owner' || user?.role === 'accountant';
  const canApproveCounts = user?.role === 'owner' || user?.role === 'accountant';
  const canEditInventory = !isCashier && !isExternalAccountant;

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [prods, whs, notifs] = await Promise.all([
        services.getProducts(user),
        services.getWarehouses(user),
        services.getNotifications(user),
      ]);
      setProducts(prods);
      setWarehouses(whs);
      setNotifications(notifs);

      if (whs.length > 0 && !countWarehouseId) {
        const defWh = whs.find((w) => w.isDefault) || whs[0];
        setCountWarehouseId(defWh.id);
      }

      if (detailProduct) {
        const refreshed = prods.find((p) => p.id === detailProduct.id) || null;
        setDetailProduct(refreshed);
      }

      if (!isCashier) {
        const [movs, cnts, trfs, reorders] = await Promise.all([
          services.getStockMovements(user),
          services.getStockCounts(user),
          services.getStockTransfers(user),
          services.getReorderSuggestions(user, { lookbackDays: reorderLookbackDays }),
        ]);
        setMovements(movs);
        setStockCounts(cnts);
        setStockTransfers(trfs);
        setReorderSuggestions(reorders);
      }
    } catch (err: any) {
      const msg = err.message || 'تعذر تحميل بيانات المستودع. أعد المحاولة.';
      setLoadError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [user, isCashier, detailProduct?.id, reorderLookbackDays]);

  useEffect(() => {
    loadData();
    if (isWarehouseKeeper) {
      setCountViewMode('sheet');
    }
  }, [user]);

  useEffect(() => {
    if (!user || isCashier) return;
    services
      .getReorderSuggestions(user, { lookbackDays: reorderLookbackDays })
      .then(setReorderSuggestions)
      .catch(() => {});
  }, [reorderLookbackDays, user, isCashier]);

  useEffect(() => {
    const onSynced = () => {
      loadData();
    };
    window.addEventListener('app:offline-synced', onSynced);
    return () => window.removeEventListener('app:offline-synced', onSynced);
  }, []);

  useEffect(() => {
    if (!intent || intent.target !== 'inventory') return;
    const consumed = consumeIntent('inventory');
    if (!consumed) return;

    setDetailProduct(null);
    if (consumed.subTab) {
      setActiveTab(consumed.subTab);
    }
    if (consumed.filter) {
      setProductFilter(consumed.filter);
    }
  }, [intent, consumeIntent]);

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || prodSavingLockRef.current || isSubmittingProd) return;
    const nextErrs = {
      name: !prodName.trim()
        ? 'اسم المادة الطبية مطلوب؛ لأنه يظهر في الفواتير والجرد. أدخل الاسم العلمي أو التجاري.'
        : undefined,
      unit: !prodUnit.trim()
        ? 'وحدة القياس مطلوبة (مثال: علبة أو قنينة). أدخل الوحدة للمتابعة.'
        : undefined,
      salePrice:
        prodSalePrice <= 0
          ? 'سعر البيع يجب أن يكون أكبر من صفر؛ لتسعير فواتير البيع بشكل صحيح.'
          : undefined,
    };
    setProdErrors(nextErrs);
    if (nextErrs.name || nextErrs.unit || nextErrs.salePrice) return;

    prodSavingLockRef.current = true;
    setIsSubmittingProd(true);
    try {
      await services.createProduct(user, {
        name: prodName.trim(),
        unit: prodUnit.trim(),
        purchasePrice: prodPurchasePrice,
        salePrice: prodSalePrice,
        reorderLevel: prodReorderLevel,
      });
      showToast(AR_STRINGS.inventory.productCreated, 'success');
      setShowAddProductModal(false);
      setProdName('');
      setProdPurchasePrice(0);
      setProdSalePrice(0);
      setProdReorderLevel(office?.defaultReorderLevel ?? 20);
      setProdErrors({});
      loadData();
    } catch (err: any) {
      showToast(err.message || 'تعذر حفظ المادة الطبية.', 'error');
    } finally {
      setIsSubmittingProd(false);
      prodSavingLockRef.current = false;
    }
  };

  const handleCreateWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const nextErrs = {
      name: !whName.trim() ? 'اسم المستودع مطلوب؛ لتحديد موقع تخزين الوجبات.' : undefined,
      city: !whCity.trim() ? 'المدينة أو المنطقة مطلوبة؛ أدخل عنوان المستودع.' : undefined,
    };
    setWhErrors(nextErrs);
    if (nextErrs.name || nextErrs.city) return;

    setIsSubmittingWh(true);
    try {
      await services.createWarehouse(user, {
        name: whName.trim(),
        city: whCity.trim(),
        isDefault: whIsDefault,
      });
      showToast(AR_STRINGS.inventory.warehouseCreated, 'success');
      setShowAddWarehouseModal(false);
      setWhName('');
      setWhCity('');
      setWhErrors({});
      loadData();
    } catch (err: any) {
      showToast(err.message || 'تعذر حفظ المستودع.', 'error');
    } finally {
      setIsSubmittingWh(false);
    }
  };

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const nextErrs = {
      lot: !batchLot.trim() ? 'رقم الوجبة مطلوب؛ لتتبع الصلاحية أثناء الصرف.' : undefined,
      expiry: !batchExpiry ? 'تاريخ الانتهاء مطلوب؛ لتفعيل تنبيهات قرب الانتهاء.' : undefined,
    };
    setBatchErrors(nextErrs);
    if (!batchProdId || !batchWhId || nextErrs.lot || nextErrs.expiry) return;

    setIsSubmittingBatch(true);
    try {
      await services.createBatch(user, {
        productId: batchProdId,
        warehouseId: batchWhId,
        lotNumber: batchLot.trim(),
        expiryDate: batchExpiry,
      });
      showToast(AR_STRINGS.inventory.batchCreated, 'success');
      setShowAddBatchModal(false);
      setBatchLot('');
      setBatchExpiry('');
      setBatchErrors({});
      loadData();
    } catch (err: any) {
      showToast(err.message || 'تعذر حفظ الوجبة.', 'error');
    } finally {
      setIsSubmittingBatch(false);
    }
  };

  const handleToggleDeactivate = async (productId: string) => {
    if (!user) return;
    try {
      const updated = await services.deactivateProduct(user, productId);
      showToast(
        updated.active ? 'تم إعادة تفعيل المادة الطبية' : AR_STRINGS.inventory.cannotDeleteUsedProduct,
        'info'
      );
      loadData();
    } catch (err: any) {
      showToast(err.message || 'تعذر تغيير حالة المادة.', 'error');
    }
  };

  const handleMarkAllRead = async () => {
    if (!user) return;
    try {
      await services.markAllNotificationsRead(user);
      showToast('تم تحديد جميع التنبيهات كمقروء', 'success');
      loadData();
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  // ==========================================
  // Step 11: Stock Count Handlers
  // ==========================================
  const warehouseCountBatches = useMemo(() => {
    if (!countWarehouseId) return [];
    const list: Array<{
      productId: string;
      productName: string;
      unit: string;
      batchId: string;
      lotNumber: string;
      expiryDate: string;
      recordedQuantity: number;
    }> = [];
    for (const p of products) {
      if (!p.active) continue;
      for (const b of p.batches) {
        if (b.warehouseId === countWarehouseId) {
          list.push({
            productId: p.id,
            productName: p.name,
            unit: p.unit,
            batchId: b.id,
            lotNumber: b.lotNumber,
            expiryDate: b.expiryDate,
            recordedQuantity: b.quantityOnHand,
          });
        }
      }
    }
    return list;
  }, [products, countWarehouseId]);

  // Seed countedMap defaults whenever warehouse changes (unless editing draft)
  useEffect(() => {
    if (editingDraftId || !countWarehouseId) return;
    setCountedMap((prev) => {
      const next: Record<string, number> = { ...prev };
      for (const row of warehouseCountBatches) {
        if (next[row.batchId] === undefined) {
          next[row.batchId] = row.recordedQuantity;
        }
      }
      return next;
    });
  }, [warehouseCountBatches, countWarehouseId, editingDraftId]);

  const countSheetStats = useMemo(() => {
    let shortage = 0;
    let surplus = 0;
    let changedBatches = 0;
    for (const row of warehouseCountBatches) {
      const counted = countedMap[row.batchId] ?? row.recordedQuantity;
      const diff = counted - row.recordedQuantity;
      if (diff < 0) {
        shortage += Math.abs(diff);
        changedBatches += 1;
      } else if (diff > 0) {
        surplus += diff;
        changedBatches += 1;
      }
    }
    return {
      totalBatches: warehouseCountBatches.length,
      changedBatches,
      shortage,
      surplus,
    };
  }, [warehouseCountBatches, countedMap]);

  const filteredCountBatches = useMemo(() => {
    const q = countSearch.trim().toLowerCase();
    return warehouseCountBatches.filter((row) => {
      const counted = countedMap[row.batchId] ?? row.recordedQuantity;
      const diff = counted - row.recordedQuantity;
      if (countOnlyDiffs && diff === 0) return false;
      if (!q) return true;
      return (
        row.productName.toLowerCase().includes(q) ||
        row.lotNumber.toLowerCase().includes(q) ||
        row.unit.toLowerCase().includes(q)
      );
    });
  }, [warehouseCountBatches, countSearch, countOnlyDiffs, countedMap]);

  const resetCountSheet = () => {
    setEditingDraftId(undefined);
    setCountNotes('');
    const resetMap: Record<string, number> = {};
    for (const row of warehouseCountBatches) {
      resetMap[row.batchId] = row.recordedQuantity;
    }
    setCountedMap(resetMap);
  };

  const handleLoadDraftIntoSheet = (sc: StockCount) => {
    setCountWarehouseId(sc.warehouseId);
    setEditingDraftId(sc.id);
    setCountNotes(sc.notes || '');
    const map: Record<string, number> = {};
    for (const line of sc.lines) {
      map[line.batchId] = line.countedQuantity;
    }
    setCountedMap(map);
    setCountViewMode('sheet');
  };

  const handleSubmitCount = async (saveAsDraft: boolean) => {
    if (!user || !countWarehouseId) return;
    if (warehouseCountBatches.length === 0) {
      showToast('لا توجد وجبات مخزنة في هذا المستودع لجردها.', 'error');
      return;
    }

    const payloadMap: Record<string, number> = {};
    for (const row of warehouseCountBatches) {
      payloadMap[row.batchId] = Math.max(
        0,
        Math.round(countedMap[row.batchId] ?? row.recordedQuantity)
      );
    }

    const countPayload = {
      warehouseId: countWarehouseId,
      countedQuantities: payloadMap,
      date: new Date().toISOString(),
      notes: countNotes.trim() || undefined,
      saveAsDraft,
      draftId: editingDraftId,
    };

    const offlineNow = !isOnline || (typeof navigator !== 'undefined' && !navigator.onLine);
    if (offlineNow) {
      setIsSubmittingCount(true);
      try {
        const whName =
          warehouses.find((w) => w.id === countWarehouseId)?.name || 'المستودع';
        await queueStockCountOffline(
          countPayload,
          `جرد مخزني (${whName}) — عجز ${countSheetStats.shortage} / فائض ${countSheetStats.surplus}`
        );
        showToast(AR_STRINGS.offline.queuedCountToast, 'info');
        setEditingDraftId(undefined);
        setCountNotes('');
        setCountedMap({});
        if (!saveAsDraft) {
          setCountViewMode('history');
        }
      } catch (err: any) {
        showToast(err.message || 'تعذر حفظ الجرد في قائمة انتظار عدم الاتصال.', 'error');
      } finally {
        setIsSubmittingCount(false);
      }
      return;
    }

    setIsSubmittingCount(true);
    try {
      const saved = await services.submitStockCount(user, countPayload);
      showToast(
        saveAsDraft
          ? `تم حفظ مسودة الجرد (${saved.number}) بنجاح`
          : `تم إرسال الجرد (${saved.number}) لاعتماد الإدارة`,
        'success'
      );
      setEditingDraftId(undefined);
      setCountNotes('');
      setCountedMap({});
      if (!saveAsDraft) {
        setCountViewMode('history');
      }
      await loadData();
    } catch (err: any) {
      showToast(err.message || 'تعذر حفظ بيانات الجرد المخزني.', 'error');
    } finally {
      setIsSubmittingCount(false);
    }
  };

  const handleConfirmApproveCount = async () => {
    if (!user || !countToApprove) return;
    setIsApprovingCount(true);
    try {
      const approved = await services.approveStockCount(user, countToApprove.id);
      showToast(
        `تم اعتماد الجرد (${approved.number}) وترحيل تسوية المخزون والقيد المحاسبي بنجاح`,
        'success'
      );
      setCountToApprove(null);
      await loadData();
    } catch (err: any) {
      showToast(err.message || 'تعذر اعتماد الجرد المخزني.', 'error');
    } finally {
      setIsApprovingCount(false);
    }
  };

  const handleSubmitRejectCount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !countToReject) return;
    if (!rejectReason.trim()) {
      setRejectError('يرجى كتابة سبب رفض الجرد لإشعار أمين المستودع.');
      return;
    }
    setIsRejectingCount(true);
    try {
      await services.rejectStockCount(user, countToReject.id, rejectReason.trim());
      showToast('تم رفض الجرد وإشعار أمين المستودع.', 'info');
      setCountToReject(null);
      setRejectReason('');
      setRejectError(undefined);
      await loadData();
    } catch (err: any) {
      showToast(err.message || 'تعذر رفض الجرد.', 'error');
    } finally {
      setIsRejectingCount(false);
    }
  };

  // ==========================================
  // Step 11: Transfer Handlers
  // ==========================================
  const sourceWarehouseBatches = useMemo(() => {
    if (!trfFromWhId) return [];
    const list: Array<{
      batchId: string;
      label: string;
      available: number;
      unit: string;
    }> = [];
    for (const p of products) {
      if (!p.active) continue;
      for (const b of p.batches) {
        if (b.warehouseId === trfFromWhId && b.quantityOnHand > 0) {
          list.push({
            batchId: b.id,
            label: `${p.name} — وجبة ${b.lotNumber} (متاح: ${b.quantityOnHand} ${p.unit})`,
            available: b.quantityOnHand,
            unit: p.unit,
          });
        }
      }
    }
    return list;
  }, [products, trfFromWhId]);

  const openCreateTransferModal = () => {
    const defFrom = warehouses.find((w) => w.isDefault) || warehouses[0];
    const defTo = warehouses.find((w) => w.id !== defFrom?.id) || warehouses[1] || defFrom;
    setTrfFromWhId(defFrom?.id || '');
    setTrfToWhId(defTo?.id || '');
    setTrfNotes('');
    setTrfError(undefined);

    // Pre-populate first available batch if exists
    const firstBatchList: Array<{ batchId: string; quantity: number }> = [];
    if (defFrom) {
      outer: for (const p of products) {
        if (!p.active) continue;
        for (const b of p.batches) {
          if (b.warehouseId === defFrom.id && b.quantityOnHand > 0) {
            firstBatchList.push({ batchId: b.id, quantity: 1 });
            break outer;
          }
        }
      }
    }
    setTrfLines(firstBatchList);
    setShowCreateTransferModal(true);
  };

  const handleSubmitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!trfFromWhId || !trfToWhId || trfFromWhId === trfToWhId) {
      setTrfError('يجب اختيار مستودع مصدر ومستودع مستلم مختلفين.');
      return;
    }
    if (trfLines.length === 0) {
      setTrfError('أضف وجبة واحدة على الأقل للتحويل.');
      return;
    }
    for (const line of trfLines) {
      const b = sourceWarehouseBatches.find((sb) => sb.batchId === line.batchId);
      if (!b) {
        setTrfError('يرجى اختيار وجبة صالحة من المستودع المصدر.');
        return;
      }
      if (line.quantity <= 0 || line.quantity > b.available) {
        setTrfError(`الكمية المحولة للوجبة يجب أن تكون بين 1 و ${b.available}.`);
        return;
      }
    }

    setTrfError(undefined);
    setIsSubmittingTransfer(true);
    try {
      const created = await services.createStockTransfer(user, {
        fromWarehouseId: trfFromWhId,
        toWarehouseId: trfToWhId,
        lines: trfLines,
        notes: trfNotes.trim() || undefined,
      });
      showToast(
        `تم إنشاء مستند التحويل (${created.number}) بحالة "قيد النقل" مع ثبات إجمالي المخزون`,
        'success'
      );
      setShowCreateTransferModal(false);
      await loadData();
    } catch (err: any) {
      setTrfError(err.message || 'تعذر إنشاء مستند التحويل المخزني.');
    } finally {
      setIsSubmittingTransfer(false);
    }
  };

  const handleConfirmReceiveTransfer = async () => {
    if (!user || !transferToReceive) return;
    setIsReceivingTransfer(true);
    try {
      const received = await services.receiveStockTransfer(user, transferToReceive.id);
      showToast(
        `تم تأكيد استلام التحويل (${received.number}) في "${received.toWarehouseName}" بنجاح`,
        'success'
      );
      setTransferToReceive(null);
      await loadData();
    } catch (err: any) {
      showToast(err.message || 'تعذر تأكيد استلام التحويل.', 'error');
    } finally {
      setIsReceivingTransfer(false);
    }
  };

  const handlePrintTransfer = (trf: StockTransfer) => {
    setTransferToPrint(trf);
  };

  const filteredProducts = useMemo(() => {
    if (productFilter === 'low_stock') return products.filter((p) => p.active && p.isLowStock);
    if (productFilter === 'near_expiry') return products.filter((p) => p.active && p.isNearExpiry);
    if (productFilter === 'inactive') return products.filter((p) => !p.active);
    return products;
  }, [products, productFilter]);

  const filteredTransfers = useMemo(() => {
    if (transferFilter === 'all') return stockTransfers;
    return stockTransfers.filter((t) => t.status === transferFilter);
  }, [stockTransfers, transferFilter]);

  const filteredReorders = useMemo(() => {
    if (reorderFilter === 'all') return reorderSuggestions;
    return reorderSuggestions.filter((r) => r.urgency === reorderFilter);
  }, [reorderSuggestions, reorderFilter]);

  const renderProductStatus = (item: ProductStockInfo) => {
    if (!item.active) {
      return (
        <StatusBadge variant="danger" size="sm">
          {AR_STRINGS.inventory.inactive}
        </StatusBadge>
      );
    }
    if (item.isLowStock) {
      return (
        <StatusBadge variant="warning" size="sm">
          {AR_STRINGS.inventory.lowStockBadge}
        </StatusBadge>
      );
    }
    if (item.isNearExpiry) {
      return (
        <StatusBadge variant="warning" size="sm">
          {AR_STRINGS.inventory.nearExpiryBadge}
        </StatusBadge>
      );
    }
    return (
      <StatusBadge variant="success" size="sm">
        {AR_STRINGS.inventory.healthyBadge}
      </StatusBadge>
    );
  };

  const pendingCountApprovals = stockCounts.filter((c) => c.status === 'submitted').length;
  const inTransitTransfersCount = stockTransfers.filter((t) => t.status === 'in_transit').length;
  const criticalReordersCount = reorderSuggestions.filter((r) => r.urgency === 'critical').length;

  const allBatches = useMemo(() => {
    const whMap = new Map(warehouses.map((w) => [w.id, w.name]));
    return products
      .flatMap((p) =>
        (p.batches || []).map((b) => ({
          id: `${p.id}_${b.id}`,
          batchId: b.id,
          productId: p.id,
          productName: p.name,
          unit: p.unit,
          lotNumber: b.lotNumber,
          expiryDate: b.expiryDate,
          quantityOnHand: b.quantityOnHand,
          warehouseId: b.warehouseId,
          warehouseName:
            b.warehouseId === '__in_transit__'
              ? AR_STRINGS.inventory.inTransitLabel
              : whMap.get(b.warehouseId) || b.warehouseId,
          product: p,
        }))
      )
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
  }, [products, warehouses]);

  const tabs: TabItem[] = [
    {
      key: 'products',
      label: 'المنتجات',
      icon: <Package className="w-5 h-5" strokeWidth={1.75} />,
    },
    {
      key: 'batches',
      label: 'الدفعات',
      icon: <Layers className="w-5 h-5" strokeWidth={1.75} />,
      count: allBatches.length > 0 ? allBatches.length : undefined,
    },
    ...(!isCashier
      ? [
          {
            key: 'movements',
            label: 'الحركات',
            icon: <History className="w-5 h-5" strokeWidth={1.75} />,
          },
        ]
      : []),
    {
      key: 'alerts',
      label: 'التنبيهات',
      icon: <AlertTriangle className="w-5 h-5" strokeWidth={1.75} />,
      count: notifications.filter((n) => !n.read).length || undefined,
    },
  ];

  const SECONDARY_TAB_LABELS: Record<string, string> = {
    stock_counts: AR_STRINGS.inventory.stockCountsTab,
    transfers: AR_STRINGS.inventory.transfersTab,
    reorder: AR_STRINGS.inventory.reorderTab,
    warehouses: AR_STRINGS.inventory.warehousesTab,
  };
  const isSecondaryTab = Boolean(SECONDARY_TAB_LABELS[activeTab]);

  const batchColumns: Column<(typeof allBatches)[number]>[] = [
    {
      key: 'lotNumber',
      header: 'رقم الوجبة',
      sortable: true,
      alwaysVisible: true,
      mobilePriority: 1,
      searchValue: (item) => `${item.lotNumber} ${item.productName} ${item.warehouseName}`,
      render: (item) => (
        <div>
          <span className="num-tabular font-semibold text-[var(--color-ink)] block">
            {item.lotNumber}
          </span>
          <span className="text-[13px] text-[var(--color-muted)] block">{item.productName}</span>
        </div>
      ),
    },
    {
      key: 'expiryDate',
      header: 'الصلاحية',
      sortable: true,
      alwaysVisible: true,
      mobilePriority: 'status',
      render: (item) => (
        <div className="min-w-[160px] space-y-1">
          <ExpiryProgressBar expiryDate={item.expiryDate} />
        </div>
      ),
    },
    {
      key: 'quantityOnHand',
      header: 'الكمية',
      sortable: true,
      alwaysVisible: true,
      align: 'left',
      mobilePriority: 2,
      render: (item) => (
        <span className="num-tabular font-bold text-[var(--color-ink)]">
          {item.quantityOnHand} {item.unit}
        </span>
      ),
    },
    {
      key: 'warehouseName',
      header: 'المستودع',
      sortable: true,
      mobilePriority: 'hide',
      render: (item) => (
        <span className="text-[14px] text-[var(--color-muted)]">{item.warehouseName}</span>
      ),
    },
  ];

  const productColumns: Column<ProductStockInfo>[] = [
    {
      key: 'name',
      header: AR_STRINGS.inventory.productName,
      sortable: true,
      alwaysVisible: true,
      mobilePriority: 1,
      searchValue: (item) => `${item.name} ${item.unit}`,
      render: (item) => (
        <div>
          <p className="font-semibold text-[var(--color-ink)]">{item.name}</p>
          <p className="text-[13px] text-[var(--color-muted)]">
            {item.unit} • {item.batches.length} وجبات
          </p>
        </div>
      ),
    },
    {
      key: 'quantityOnHand',
      header: 'الكمية المتاحة',
      sortable: true,
      alwaysVisible: true,
      mobilePriority: 2,
      render: (item) => (
        <div className="space-y-1">
          <StockLevelBar
            quantity={item.quantityOnHand}
            reorderLevel={item.reorderLevel}
            unit={item.unit}
          />
          {(item.inTransitQuantity || 0) > 0 && (
            <span className="block text-[12px] text-warning-ink num-tabular">
              ({item.inTransitQuantity} {AR_STRINGS.inventory.inTransitLabel})
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'salePrice',
      header: AR_STRINGS.inventory.salePrice,
      sortable: true,
      alwaysVisible: true,
      align: 'left',
      mobilePriority: 'hide',
      render: (item) => <MoneyText amount={item.salePrice} size="sm" />,
    },
    ...(!isWarehouseKeeper && !isCashier
      ? [
          {
            key: 'purchasePrice',
            header: AR_STRINGS.inventory.purchasePrice,
            sortable: true,
            align: 'left' as const,
            mobilePriority: 'hide' as const,
            defaultHidden: true,
            render: (item: ProductStockInfo) => (
              <MoneyText amount={item.purchasePrice} size="sm" tone="muted" />
            ),
          },
          {
            key: 'avgCost',
            header: AR_STRINGS.inventory.avgCost,
            sortable: true,
            align: 'left' as const,
            mobilePriority: 'hide' as const,
            defaultHidden: true,
            render: (item: ProductStockInfo) => (
              <MoneyText amount={item.avgCost} size="sm" tone="primary" />
            ),
          },
          {
            key: 'reorderLevel',
            header: AR_STRINGS.inventory.reorderLevel,
            sortable: true,
            align: 'left' as const,
            mobilePriority: 'hide' as const,
            defaultHidden: true,
            render: (item: ProductStockInfo) => (
              <span className="num-tabular text-[14px] text-[var(--color-muted)]">
                {item.reorderLevel} {item.unit}
              </span>
            ),
          },
        ]
      : []),
    {
      key: 'status',
      header: AR_STRINGS.inventory.status,
      alwaysVisible: true,
      mobilePriority: 'status',
      render: (item) => renderProductStatus(item),
    },
  ];

  const getPrimaryProductAction = (item: ProductStockInfo): RowAction<ProductStockInfo> => ({
    key: 'batches',
    label: 'التفاصيل',
    icon: <Eye className="w-4 h-4" strokeWidth={1.75} />,
    onClick: () => {
      setDetailTab('batches');
      setDetailProduct(item);
    },
  });

  const getProductActions = (item: ProductStockInfo): RowAction<ProductStockInfo>[] => [
    {
      key: 'toggle',
      label: item.active ? AR_STRINGS.inventory.deactivate : AR_STRINGS.inventory.activate,
      icon: <Power className="w-4 h-4" strokeWidth={1.75} />,
      hidden: () => !canManageProducts,
      onClick: () => handleToggleDeactivate(item.id),
    },
  ];

  const movementColumns: Column<any>[] = [
    {
      key: 'date',
      header: AR_STRINGS.inventory.date,
      sortable: true,
      mobilePriority: 'hide',
      render: (item) => (
        <span className="num-tabular text-[14px] text-[var(--color-muted)]">
          {new Date(item.date).toLocaleDateString('ar-IQ')}
        </span>
      ),
    },
    {
      key: 'type',
      header: AR_STRINGS.inventory.movementType,
      mobilePriority: 'status',
      render: (item) => {
        const isPositive = item.quantity > 0;
        const typeLabel =
          item.type === 'purchase'
            ? 'فاتورة شراء'
            : item.type === 'sale'
            ? 'فاتورة بيع'
            : item.type === 'return'
            ? 'مرتجع'
            : item.type === 'count'
            ? 'تسوية جرد'
            : item.type === 'transfer'
            ? 'تحويل مخزني'
            : item.type === 'adjustment'
            ? 'تسوية مخزون'
            : item.type;
        return (
          <StatusBadge
            variant={
              item.type === 'transfer'
                ? 'info'
                : item.type === 'count'
                ? isPositive
                  ? 'teal'
                  : 'warning'
                : isPositive
                ? 'success'
                : 'danger'
            }
            size="sm"
            icon={
              item.type === 'transfer' ? (
                <ArrowLeftRight className="w-4 h-4" strokeWidth={1.75} />
              ) : isPositive ? (
                <ArrowDownLeft className="w-4 h-4" strokeWidth={1.75} />
              ) : (
                <ArrowUpRight className="w-4 h-4" strokeWidth={1.75} />
              )
            }
          >
            {typeLabel}
          </StatusBadge>
        );
      },
    },
    {
      key: 'productId',
      header: AR_STRINGS.inventory.productName,
      mobilePriority: 1,
      searchValue: (item) => products.find((p) => p.id === item.productId)?.name || '',
      render: (item) => (
        <div>
          <span className="font-semibold text-[var(--color-ink)] block">
            {products.find((p) => p.id === item.productId)?.name || item.productId}
          </span>
          <span className="text-[13px] text-[var(--color-muted)]">
            {item.warehouseId === '__in_transit__'
              ? AR_STRINGS.inventory.inTransitLabel
              : warehouses.find((w) => w.id === item.warehouseId)?.name || item.warehouseId}
          </span>
        </div>
      ),
    },
    {
      key: 'quantity',
      header: AR_STRINGS.inventory.movementQty,
      align: 'left',
      mobilePriority: 2,
      render: (item) => (
        <span
          className={`num-tabular font-bold ${
            item.quantity > 0 ? 'text-[var(--color-success-ink)]' : 'text-[var(--color-danger-ink)]'
          }`}
        >
          {item.quantity > 0 ? `+${item.quantity}` : item.quantity}
        </span>
      ),
    },
    {
      key: 'refId',
      header: AR_STRINGS.inventory.reference,
      mobilePriority: 'hide',
      render: (item) => (
        <span className="num-tabular text-[14px] text-[var(--color-muted)]">
          {item.refType}: {item.refId}
        </span>
      ),
    },
  ];

  // ==========================================
  // PRODUCT DETAIL PAGE
  // ==========================================
  if (detailProduct) {
    const productMovements = movements.filter((m) => m.productId === detailProduct.id);
    const detailTabs: TabItem[] = [
      {
        key: 'batches',
        label: 'الوجبات والدفعات',
        icon: <Layers className="w-5 h-5" strokeWidth={1.75} />,
        count: detailProduct.batches.length,
      },
      ...(!isCashier
        ? [
            {
              key: 'movements',
              label: 'حركات المخزون',
              icon: <History className="w-5 h-5" strokeWidth={1.75} />,
              count: productMovements.length,
            },
          ]
        : []),
    ];

    return (
      <div className="space-y-6" dir="rtl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--color-line)]">
          <div className="flex items-start gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDetailProduct(null)}
              leftIcon={<ArrowRight className="w-5 h-5" strokeWidth={1.75} />}
            >
              رجوع
            </Button>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="clinical-heading-1">{detailProduct.name}</h1>
                {renderProductStatus(detailProduct)}
              </div>
              <p className="text-[14px] text-[var(--color-muted)] mt-1">
                الوحدة: {detailProduct.unit} · حد إعادة الطلب:{' '}
                <span className="num-tabular font-semibold">{detailProduct.reorderLevel}</span>
              </p>
            </div>
          </div>

          {!isCashier && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setBatchProdId(detailProduct.id);
                if (warehouses.length > 0) setBatchWhId(warehouses[0].id);
                setBatchErrors({});
                setShowAddBatchModal(true);
              }}
              leftIcon={<Plus className="w-5 h-5" strokeWidth={1.75} />}
            >
              {AR_STRINGS.inventory.addBatch}
            </Button>
          )}
        </div>

        <div
          data-testid="product-summary-banner"
          className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-primary-soft)]/55 border border-[var(--color-primary)]/30 text-[15px] font-semibold text-[var(--color-ink)] flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            {buildProductSummarySentence({
              quantityOnHand: detailProduct.quantityOnHand,
              unit: detailProduct.unit,
              batches: detailProduct.batches,
            })}
          </span>
          <TermHelp termKey="fefo" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <KpiTile
            title="إجمالي الرصيد المتاح"
            value={`${detailProduct.quantityOnHand} ${detailProduct.unit}`}
            variant={detailProduct.isLowStock ? 'amber' : 'teal'}
          />
          <KpiTile
            title="سعر البيع المعتمد"
            value={<MoneyText amount={detailProduct.salePrice} size="xl" />}
            variant="slate"
          />
          {!isWarehouseKeeper && !isCashier && (
            <KpiTile
              title={
                <span className="inline-flex items-center gap-1.5">
                  <span>{isSimple ? 'متوسط سعر الشراء' : 'متوسط سعر الشراء (WAC)'}</span>
                  <TermHelp termKey="wac" />
                </span>
              }
              value={<MoneyText amount={detailProduct.avgCost} size="xl" tone="primary" />}
              variant="success"
            />
          )}
        </div>

        <Tabs
          tabs={detailTabs}
          activeKey={detailTab}
          onChange={(k) => setDetailTab(k as 'batches' | 'movements')}
        />

        {detailTab === 'batches' ? (
          <div className="bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[var(--radius-card)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-right text-[14px]">
                <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[var(--color-muted)]">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      رقم الوجبة
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      المستودع
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      تاريخ الانتهاء
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold text-left">
                      الكمية المتوفرة
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      الحالة
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]">
                  {detailProduct.batches.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-[var(--color-muted)]">
                        لا توجد وجبات مسجلة لهذه المادة بعد.
                      </td>
                    </tr>
                  ) : (
                    detailProduct.batches.map((b) => (
                      <tr key={b.id}>
                        <td className="px-4 py-3 font-semibold num-tabular text-[var(--color-ink)]">
                          {b.lotNumber}
                        </td>
                        <td className="px-4 py-3 text-[var(--color-muted)]">
                          {warehouses.find((w) => w.id === b.warehouseId)?.name || b.warehouseId}
                        </td>
                        <td className="px-4 py-3 min-w-[180px]">
                          <ExpiryProgressBar expiryDate={b.expiryDate} />
                        </td>
                        <td className="px-4 py-3 text-left font-bold num-tabular">
                          {b.quantityOnHand} {detailProduct.unit}
                        </td>
                        <td className="px-4 py-3">
                          {b.daysToExpiry <= 0 ? (
                            <StatusBadge variant="danger" size="sm">
                              منتهي
                            </StatusBadge>
                          ) : b.daysToExpiry <= 90 ? (
                            <StatusBadge variant="warning" size="sm">
                              قريب الانتهاء
                            </StatusBadge>
                          ) : (
                            <StatusBadge variant="success" size="sm">
                              ساري
                            </StatusBadge>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <DataTable
            data={productMovements}
            columns={movementColumns}
            keyExtractor={(item) => item.id}
            title={`حركات المخزون — ${detailProduct.name}`}
            exportFileName={`movements_${detailProduct.id}`}
            dateAccessor={(item) => item.date}
            emptyTitle="لا توجد حركات مسجلة لهذه المادة"
            emptyDescription="تُضاف الحركات تلقائياً عند حفظ فاتورة شراء أو بيع."
          />
        )}
      </div>
    );
  }

  // ==========================================
  // LIST VIEW
  // ==========================================
  return (
    <div className="space-y-6" dir="rtl">
      <PageHeader
        title={AR_STRINGS.inventory.title}
        summary={AR_STRINGS.inventory.subtitle}
        overflowActions={[
          ...(!isCashier
            ? [
                {
                  key: 'add_batch',
                  label: AR_STRINGS.inventory.addBatch,
                  icon: <Plus className="w-4 h-4" strokeWidth={1.75} />,
                  onClick: () => {
                    if (products.length > 0 && warehouses.length > 0) {
                      setBatchProdId(products[0].id);
                      setBatchWhId(warehouses[0].id);
                    }
                    setBatchErrors({});
                    setShowAddBatchModal(true);
                  },
                },
                {
                  key: 'stock_counts',
                  label: `${AR_STRINGS.inventory.stockCountsTab}${
                    pendingCountApprovals > 0 ? ` (${pendingCountApprovals})` : ''
                  }`,
                  icon: <ClipboardCheck className="w-4 h-4" strokeWidth={1.75} />,
                  onClick: () => setActiveTab('stock_counts'),
                },
                {
                  key: 'transfers',
                  label: `${AR_STRINGS.inventory.transfersTab}${
                    inTransitTransfersCount > 0 ? ` (${inTransitTransfersCount})` : ''
                  }`,
                  icon: <ArrowLeftRight className="w-4 h-4" strokeWidth={1.75} />,
                  onClick: () => setActiveTab('transfers'),
                },
                {
                  key: 'reorder',
                  label: `${AR_STRINGS.inventory.reorderTab}${
                    criticalReordersCount > 0 ? ` (${criticalReordersCount})` : ''
                  }`,
                  icon: <TrendingUp className="w-4 h-4" strokeWidth={1.75} />,
                  onClick: () => setActiveTab('reorder'),
                },
              ]
            : []),
          {
            key: 'warehouses',
            label: AR_STRINGS.inventory.warehousesTab,
            icon: <Building2 className="w-4 h-4" strokeWidth={1.75} />,
            onClick: () => setActiveTab('warehouses'),
          },
        ]}
        primaryAction={
          canManageProducts ? (
            <Button
              variant="primary"
              onClick={() => {
                setProdErrors({});
                setProdReorderLevel(office?.defaultReorderLevel ?? 20);
                setShowAddProductModal(true);
              }}
              leftIcon={<Plus className="w-5 h-5" strokeWidth={1.75} />}
            >
              {AR_STRINGS.inventory.addProduct}
            </Button>
          ) : undefined
        }
      />

      {!isSecondaryTab ? (
        <Tabs tabs={tabs} activeKey={activeTab} onChange={setActiveTab} />
      ) : (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)]">
          <span className="text-[14px] font-bold text-[var(--color-ink)]">
            {SECONDARY_TAB_LABELS[activeTab]}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setActiveTab('products')}
            leftIcon={<ArrowRight className="w-4 h-4" strokeWidth={1.75} />}
          >
            المنتجات
          </Button>
        </div>
      )}

      {loadError ? (
        <InlineErrorCard
          title="تعذر تحميل بيانات المستودع"
          message={loadError}
          onRetry={loadData}
        />
      ) : loading ? (
        <TableSkeleton rows={6} />
      ) : (
        <>
          {activeTab === 'products' && (
            <DataTable<ProductStockInfo>
              data={filteredProducts}
              columns={productColumns}
              keyExtractor={(item) => item.id}
              title="المواد والأرصدة الطبية"
              exportFileName="medical_products_stock"
              columnPickerKey="inventory_products"
              hideEmptyColumns
              filterOptions={[
                { label: 'نقص مخزون', value: 'low_stock' },
                { label: 'قريب الانتهاء', value: 'near_expiry' },
                { label: 'معطل', value: 'inactive' },
              ]}
              filterValue={productFilter}
              onFilterChange={setProductFilter}
              primaryRowAction={getPrimaryProductAction}
              rowActions={getProductActions}
              previewTitle={(item) => item.name}
              previewSubtitle={(item) => `الرصيد المتاح: ${item.quantityOnHand} ${item.unit}`}
              previewFullPageLabel="فتح الصفحة كاملة"
              onOpenFullPage={(item) => {
                setDetailTab('batches');
                setDetailProduct(item);
              }}
              renderPreview={(item) => (
                <div className="space-y-4">
                  <div className="p-4 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] space-y-2 text-[14px]">
                    <div className="flex justify-between">
                      <span className="text-[var(--color-muted)]">الرصيد المتاح:</span>
                      <span className="font-bold num-tabular text-[var(--color-ink)]">
                        {item.quantityOnHand} {item.unit}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--color-muted)]">حد إعادة الطلب:</span>
                      <span className="num-tabular">{item.reorderLevel}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--color-muted)]">سعر البيع:</span>
                      <MoneyText amount={item.salePrice} size="sm" />
                    </div>
                    {!isWarehouseKeeper && !isCashier && (
                      <div className="flex justify-between">
                        <span className="text-[var(--color-muted)]">متوسط التكلفة:</span>
                        <MoneyText amount={item.avgCost} size="sm" tone="primary" />
                      </div>
                    )}
                  </div>

                  <div className="border border-[var(--color-line)] rounded-[var(--radius-control)] overflow-hidden">
                    <div className="px-3.5 py-2.5 bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[14px] font-semibold">
                      الوجبات المتوفرة ({item.batches.length})
                    </div>
                    {item.batches.length === 0 ? (
                      <p className="p-4 text-[14px] text-[var(--color-muted)] text-center">
                        لا توجد وجبات مسجلة لهذه المادة.
                      </p>
                    ) : (
                      <div className="divide-y divide-[var(--color-line)]">
                        {item.batches.map((b) => (
                          <div
                            key={b.id}
                            className="p-3 space-y-2 text-[14px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold num-tabular text-ink">
                                وجبة {b.lotNumber}
                              </span>
                              <span className="num-tabular font-bold text-ink">
                                {b.quantityOnHand} {item.unit}
                              </span>
                            </div>
                            <ExpiryProgressBar expiryDate={b.expiryDate} />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
              emptyTitle="لا توجد مواد مطابقة"
              emptyDescription="تعرض هذه الشاشة المواد الطبية وأرصدة وجباتها في المستودع؛ أضف أول مادة طبية للبدء."
              emptyActionLabel={canManageProducts ? AR_STRINGS.inventory.addProduct : undefined}
              onEmptyAction={canManageProducts ? () => setShowAddProductModal(true) : undefined}
            />
          )}

          {activeTab === 'batches' && (
            <DataTable<(typeof allBatches)[number]>
              data={allBatches}
              columns={batchColumns}
              keyExtractor={(item) => item.id}
              title="الدفعات وتواريخ الصلاحية"
              exportFileName="inventory_batches"
              columnPickerKey="inventory_batches"
              hideEmptyColumns
              emptyTitle="لا توجد دفعات مسجلة"
              emptyDescription="ستظهر الوجبات وتواريخ صلاحيتها هنا فور إضافة مخزون أو تسجيل فاتورة شراء."
              onRowClick={(item) => {
                setDetailTab('batches');
                setDetailProduct(item.product);
              }}
            />
          )}

          {activeTab === 'stock_counts' && !isCashier && (
            <div className="space-y-5">
              {/* Sub-mode Switcher + Banner */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--color-line)]">
                <div>
                  <h2 className="clinical-heading-3">الجرد المخزني الفعلي من الهاتف واعتماد التسويات</h2>
                  <p className="text-[14px] text-[var(--color-muted)] mt-0.5">
                    {isWarehouseKeeper
                      ? 'احسب الكمية الفعلية لكل وجبة في المستودع؛ تُرسل الفروقات للاعتماد المحاسبي.'
                      : isSimple
                      ? 'عد الكميات الفعلية من الهاتف أو راجع طلبات الجرد المرسلة لاعتماد التسوية وتحديث الأرصدة.'
                      : 'عد الكميات الفعلية من الهاتف أو راجع طلبات الجرد المرسلة لحفظ التسوية والقيد المتوازن.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canEditInventory && (
                    <Button
                      variant={countViewMode === 'sheet' ? 'primary' : 'secondary'}
                      size="sm"
                      onClick={() => setCountViewMode('sheet')}
                      leftIcon={<ClipboardCheck className="w-4 h-4" strokeWidth={1.75} />}
                    >
                      شاشة الجرد من الهاتف
                    </Button>
                  )}
                  <Button
                    variant={countViewMode === 'history' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => setCountViewMode('history')}
                    leftIcon={<History className="w-4 h-4" strokeWidth={1.75} />}
                  >
                    سجل الجرد ({stockCounts.length})
                  </Button>
                </div>
              </div>

              {pendingCountApprovals > 0 && canApproveCounts && countViewMode === 'sheet' && (
                <div className="clinical-card p-4 border-[var(--color-warning-border)] bg-[var(--color-warning-bg)]/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-[var(--color-warning-ink)] shrink-0" strokeWidth={1.75} />
                    <span className="text-[15px] font-semibold text-[var(--color-ink)]">
                      يوجد <span className="num-tabular">{pendingCountApprovals}</span> جرد مخزني بانتظار اعتماد الإدارة وتحديث التسوية.
                    </span>
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => setCountViewMode('history')}>
                    مراجعة طلبات الجرد
                  </Button>
                </div>
              )}

              {countViewMode === 'sheet' && canEditInventory ? (
                <div className="space-y-4">
                  {/* Warehouse & Search Controls */}
                  <div className="clinical-card p-4 space-y-3">
                    {editingDraftId && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--color-line)]">
                        <StatusBadge variant="info" size="sm">
                          تعديل مسودة جرد محفوظة
                        </StatusBadge>
                        <Button variant="ghost" size="sm" onClick={resetCountSheet}>
                          بدء جرد جديد
                        </Button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <Select
                        label="المستودع المراد جرده"
                        value={countWarehouseId}
                        onChange={(e) => {
                          setEditingDraftId(undefined);
                          setCountedMap({});
                          setCountWarehouseId(e.target.value);
                        }}
                        options={warehouses.map((w) => ({
                          value: w.id,
                          label: `${w.name} (${w.city})`,
                        }))}
                      />

                      <Input
                        label="بحث في الوجبات أو المواد"
                        placeholder="اسم المادة أو رقم الوجبة..."
                        value={countSearch}
                        onChange={(e) => setCountSearch(e.target.value)}
                      />

                      <div className="flex items-end">
                        <Button
                          type="button"
                          variant={countOnlyDiffs ? 'primary' : 'secondary'}
                          onClick={() => setCountOnlyDiffs((v) => !v)}
                          className="w-full"
                        >
                          {countOnlyDiffs ? 'عرض كل الوجبات' : 'الفروقات فقط'}
                        </Button>
                      </div>
                    </div>
                  </div>

                  {/* Mobile-Friendly Batch Counting Cards */}
                  {filteredCountBatches.length === 0 ? (
                    <div className="clinical-card p-8 text-center text-[var(--color-muted)]">
                      {warehouseCountBatches.length === 0
                        ? 'لا توجد وجبات مخزنة في هذا المستودع حالياً.'
                        : 'لا توجد وجبات مطابقة لخيار البحث أو التصفية.'}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      {filteredCountBatches.map((row) => {
                        const counted = countedMap[row.batchId] ?? row.recordedQuantity;
                        const diff = counted - row.recordedQuantity;
                        return (
                          <div
                            key={row.batchId}
                            className={`clinical-card p-4 space-y-3 ${
                              diff !== 0 ? 'border-[var(--color-warning-border)]' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <h3 className="text-[16px] font-bold text-[var(--color-ink)] leading-snug">
                                  {row.productName}
                                </h3>
                                <p className="text-[14px] text-[var(--color-muted)] mt-0.5">
                                  وجبة:{' '}
                                  <span dir="ltr" className="inline-block num-tabular">
                                    {row.lotNumber}
                                  </span>{' '}
                                  · انتهاء:{' '}
                                  <span dir="ltr" className="inline-block num-tabular">
                                    {row.expiryDate}
                                  </span>
                                </p>
                              </div>
                              {diff === 0 ? (
                                <StatusBadge variant="success" size="sm">
                                  مطابق
                                </StatusBadge>
                              ) : diff < 0 ? (
                                <StatusBadge variant="danger" size="sm">
                                  عجز{' '}
                                  <span dir="ltr" className="inline-block num-tabular">
                                    {diff}
                                  </span>
                                </StatusBadge>
                              ) : (
                                <StatusBadge variant="warning" size="sm">
                                  فائض{' '}
                                  <span dir="ltr" className="inline-block num-tabular">
                                    +{diff}
                                  </span>
                                </StatusBadge>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--color-line)]">
                              <div>
                                <span className="text-[13px] text-[var(--color-muted)] block">
                                  الرصيد الدفتري
                                </span>
                                <span className="text-[16px] font-bold num-tabular text-[var(--color-ink)]">
                                  {row.recordedQuantity} {row.unit}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  aria-label={`إنقاص الكمية المعدودة لوجبة ${row.lotNumber}`}
                                  onClick={() =>
                                    setCountedMap((prev) => ({
                                      ...prev,
                                      [row.batchId]: Math.max(0, (prev[row.batchId] ?? row.recordedQuantity) - 1),
                                    }))
                                  }
                                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] border border-[var(--color-control-border)] bg-[var(--color-surface-subtle)] hover:bg-[var(--color-line)] flex items-center justify-center text-[var(--color-ink)] cursor-pointer clinical-focus"
                                >
                                  <Minus className="w-4 h-4" strokeWidth={2} />
                                </button>

                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  aria-label={`الكمية الفعلية لوجبة ${row.lotNumber}`}
                                  value={counted}
                                  onChange={(e) => {
                                    const val = Math.max(0, parseInt(e.target.value || '0', 10) || 0);
                                    setCountedMap((prev) => ({ ...prev, [row.batchId]: val }));
                                  }}
                                  className="w-20 min-h-[44px] text-center font-bold text-[16px] num-tabular rounded-[var(--radius-control)] border border-[var(--color-control-border)] bg-[var(--color-surface)] text-[var(--color-ink)] clinical-focus"
                                />

                                <button
                                  type="button"
                                  aria-label={`زيادة الكمية المعدودة لوجبة ${row.lotNumber}`}
                                  onClick={() =>
                                    setCountedMap((prev) => ({
                                      ...prev,
                                      [row.batchId]: (prev[row.batchId] ?? row.recordedQuantity) + 1,
                                    }))
                                  }
                                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] border border-[var(--color-control-border)] bg-[var(--color-surface-subtle)] hover:bg-[var(--color-line)] flex items-center justify-center text-[var(--color-ink)] cursor-pointer clinical-focus"
                                >
                                  <Plus className="w-4 h-4" strokeWidth={2} />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Summary & Actions (sticky on tablet/desktop, natural flow on small phones) */}
                  {warehouseCountBatches.length > 0 && (
                    <div className="md:sticky md:bottom-2 z-10 bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[var(--radius-card)] p-4 shadow-[var(--shadow-sm)] space-y-3">
                      <Input
                        label="ملاحظات الجرد (اختياري)"
                        placeholder="مثال: جرد الرفوف الأمامية وبراد المستودع..."
                        value={countNotes}
                        onChange={(e) => setCountNotes(e.target.value)}
                      />
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-4 text-[14px]">
                          <span>
                            إجمالي الوجبات:{' '}
                            <strong className="num-tabular">{countSheetStats.totalBatches}</strong>
                          </span>
                          <span className="text-[var(--color-danger-ink)]">
                            وحدات العجز:{' '}
                            <strong className="num-tabular">{countSheetStats.shortage}</strong>
                          </span>
                          <span className="text-[var(--color-warning-ink)]">
                            وحدات الفائض:{' '}
                            <strong className="num-tabular">{countSheetStats.surplus}</strong>
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="secondary"
                            isLoading={isSubmittingCount}
                            onClick={() => handleSubmitCount(true)}
                          >
                            {AR_STRINGS.inventory.saveCountDraft}
                          </Button>
                          <Button
                            type="button"
                            variant="primary"
                            isLoading={isSubmittingCount}
                            onClick={() => handleSubmitCount(false)}
                            leftIcon={<CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />}
                          >
                            {AR_STRINGS.inventory.submitCount}
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <DataTable<StockCount>
                  data={stockCounts}
                  columns={[
                    {
                      key: 'number',
                      header: 'رقم الجرد',
                      sortable: true,
                      mobilePriority: 1,
                      render: (item) => (
                        <div>
                          <span className="font-bold num-tabular text-[var(--color-ink)] block">
                            {item.number}
                          </span>
                          <span className="text-[13px] text-[var(--color-muted)]">
                            {item.warehouseName}
                          </span>
                        </div>
                      ),
                    },
                    {
                      key: 'date',
                      header: 'التاريخ',
                      sortable: true,
                      mobilePriority: 'hide',
                      render: (item) => (
                        <span className="num-tabular text-[14px] text-[var(--color-muted)]" dir="ltr">
                          {new Date(item.date).toLocaleDateString('en-GB')}
                        </span>
                      ),
                    },
                    {
                      key: 'createdByName',
                      header: 'المُنفّذ',
                      mobilePriority: 'hide',
                      render: (item) => <span>{item.createdByName}</span>,
                    },
                    {
                      key: 'shortageUnits',
                      header: 'العجز / الفائض',
                      mobilePriority: 2,
                      render: (item) => (
                        <div className="num-tabular text-[14px] space-y-0.5">
                          <span className="text-[var(--color-danger-ink)] font-semibold block">
                            عجز: {item.shortageUnits}
                          </span>
                          <span className="text-[var(--color-warning-ink)] font-semibold block">
                            فائض: {item.surplusUnits}
                          </span>
                        </div>
                      ),
                    },
                    ...(!isWarehouseKeeper
                      ? [
                          {
                            key: 'totalLossValue',
                            header: 'الأثر المالي',
                            mobilePriority: 'hide' as const,
                            render: (item: StockCount) => (
                              <div className="text-[13px] num-tabular space-y-0.5">
                                {(item.totalLossValue || 0) > 0 && (
                                  <div className="flex items-center gap-1.5 text-[var(--color-danger-ink)]">
                                    <span>خسارة:</span>
                                    <MoneyText amount={item.totalLossValue || 0} size="sm" />
                                  </div>
                                )}
                                {(item.totalGainValue || 0) > 0 && (
                                  <div className="flex items-center gap-1.5 text-[var(--color-success-ink)]">
                                    <span>فائض:</span>
                                    <MoneyText amount={item.totalGainValue || 0} size="sm" />
                                  </div>
                                )}
                                {(item.totalLossValue || 0) === 0 && (item.totalGainValue || 0) === 0 && (
                                  <span className="text-[var(--color-muted)]">مطابق (0)</span>
                                )}
                              </div>
                            ),
                          },
                        ]
                      : []),
                    {
                      key: 'status',
                      header: 'الحالة',
                      mobilePriority: 'status',
                      render: (item) =>
                        item.status === 'approved' ? (
                          <StatusBadge variant="success" size="sm" icon={<CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />}>
                            {AR_STRINGS.inventory.countStatusApproved}
                          </StatusBadge>
                        ) : item.status === 'submitted' ? (
                          <StatusBadge variant="warning" size="sm" icon={<AlertTriangle className="w-4 h-4" strokeWidth={1.75} />}>
                            {AR_STRINGS.inventory.countStatusSubmitted}
                          </StatusBadge>
                        ) : item.status === 'rejected' ? (
                          <StatusBadge variant="danger" size="sm" icon={<XCircle className="w-4 h-4" strokeWidth={1.75} />}>
                            {AR_STRINGS.inventory.countStatusRejected}
                          </StatusBadge>
                        ) : (
                          <StatusBadge variant="neutral" size="sm">
                            {AR_STRINGS.inventory.countStatusDraft}
                          </StatusBadge>
                        ),
                    },
                  ]}
                  keyExtractor={(item) => item.id}
                  title="سجل عمليات الجرد المخزني"
                  exportFileName="stock_counts"
                  dateAccessor={(item) => item.date}
                  rowActions={(item) => [
                    {
                      key: 'resume_draft',
                      label: 'استكمال المسودة',
                      icon: <ClipboardCheck className="w-4 h-4" strokeWidth={1.75} />,
                      hidden: () => item.status !== 'draft' || !canEditInventory,
                      onClick: () => handleLoadDraftIntoSheet(item),
                    },
                    {
                      key: 'approve',
                      label: AR_STRINGS.inventory.approveCount,
                      icon: <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />,
                      hidden: () =>
                        !canApproveCounts || (item.status !== 'submitted' && item.status !== 'draft'),
                      onClick: () => setCountToApprove(item),
                    },
                    {
                      key: 'reject',
                      label: AR_STRINGS.inventory.rejectCount,
                      variant: 'danger',
                      icon: <XCircle className="w-4 h-4" strokeWidth={1.75} />,
                      hidden: () =>
                        !canApproveCounts || (item.status !== 'submitted' && item.status !== 'draft'),
                      onClick: () => {
                        setRejectReason('');
                        setRejectError(undefined);
                        setCountToReject(item);
                      },
                    },
                  ]}
                  previewTitle={(item) => `جرد مخزني ${item.number}`}
                  previewSubtitle={(item) => `${item.warehouseName} — بواسطة ${item.createdByName}`}
                  renderPreview={(item, closeDrawer) => (
                    <div className="space-y-4">
                      <div className="p-4 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] space-y-2 text-[14px]">
                        <div className="flex justify-between">
                          <span className="text-[var(--color-muted)]">المستودع:</span>
                          <span className="font-semibold">{item.warehouseName}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[var(--color-muted)]">وحدات العجز:</span>
                          <span className="font-bold num-tabular text-[var(--color-danger-ink)]">
                            {item.shortageUnits}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[var(--color-muted)]">وحدات الفائض:</span>
                          <span className="font-bold num-tabular text-[var(--color-warning-ink)]">
                            {item.surplusUnits}
                          </span>
                        </div>
                        {!isWarehouseKeeper && (
                          <>
                            <div className="flex justify-between">
                              <span className="text-[var(--color-muted)]">قيمة العجز (خسارة):</span>
                              <MoneyText amount={item.totalLossValue || 0} size="sm" />
                            </div>
                            <div className="flex justify-between">
                              <span className="text-[var(--color-muted)]">قيمة الفائض (إيراد):</span>
                              <MoneyText amount={item.totalGainValue || 0} size="sm" tone="primary" />
                            </div>
                          </>
                        )}
                        {item.rejectionReason && (
                          <div className="pt-2 border-t border-[var(--color-line)] text-[var(--color-danger-ink)]">
                            سبب الرفض: {item.rejectionReason}
                          </div>
                        )}
                      </div>

                      <div className="border border-[var(--color-line)] rounded-[var(--radius-control)] overflow-hidden">
                        <div className="px-3.5 py-2.5 bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[14px] font-semibold">
                          تفاصيل الوجبات ({item.lines.length})
                        </div>
                        <div className="divide-y divide-[var(--color-line)]">
                          {item.lines.map((line) => (
                            <div key={line.batchId} className="p-3 text-[14px] space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-[var(--color-ink)]">
                                  {line.productName}
                                </span>
                                <span className="num-tabular text-[var(--color-muted)]">
                                  {line.lotNumber}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-[13px] num-tabular">
                                <span>
                                  دفتري: {line.recordedQuantity} · فعلي: {line.countedQuantity}
                                </span>
                                <span
                                  className={`font-bold ${
                                    line.difference < 0
                                      ? 'text-[var(--color-danger-ink)]'
                                      : line.difference > 0
                                      ? 'text-[var(--color-warning-ink)]'
                                      : 'text-[var(--color-success-ink)]'
                                  }`}
                                >
                                  الفرق: {line.difference > 0 ? `+${line.difference}` : line.difference}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {canApproveCounts && (item.status === 'submitted' || item.status === 'draft') && (
                        <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[var(--color-line)]">
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => {
                              closeDrawer();
                              setRejectReason('');
                              setRejectError(undefined);
                              setCountToReject(item);
                            }}
                          >
                            {AR_STRINGS.inventory.rejectCount}
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                              closeDrawer();
                              setCountToApprove(item);
                            }}
                          >
                            {AR_STRINGS.inventory.approveCount}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                  emptyTitle="لا توجد عمليات جرد مسجلة"
                  emptyDescription="ابدأ أول جرد مخزني من الهاتف لمقارنة الكميات الفعلية مع الرصيد الدفتري."
                  emptyActionLabel={canEditInventory ? 'بدء جرد من الهاتف' : undefined}
                  onEmptyAction={canEditInventory ? () => setCountViewMode('sheet') : undefined}
                />
              )}
            </div>
          )}

          {activeTab === 'transfers' && !isCashier && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--color-line)]">
                <div>
                  <h2 className="clinical-heading-3">التحويلات بين المستودعات والفروع</h2>
                  <p className="text-[14px] text-[var(--color-muted)] mt-0.5">
                    مستندات نقل الوجبات بحالة قيد النقل ← تم الاستلام مع الحفاظ على ثبات إجمالي رصيد المكتب.
                  </p>
                </div>

                {canEditInventory && (
                  warehouses.length >= 2 ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={openCreateTransferModal}
                      leftIcon={<Plus className="w-4 h-4" strokeWidth={1.75} />}
                    >
                      {AR_STRINGS.inventory.newTransfer}
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setActiveTab('warehouses')}
                    >
                      أضف مستودعاً ثانياً لتفعيل التحويلات
                    </Button>
                  )
                )}
              </div>

              <DataTable<StockTransfer>
                data={filteredTransfers}
                columns={[
                  {
                    key: 'number',
                    header: 'رقم المستند',
                    sortable: true,
                    mobilePriority: 1,
                    render: (item) => (
                      <div>
                        <span className="font-bold num-tabular text-[var(--color-ink)] block">
                          {item.number}
                        </span>
                        <span className="text-[13px] text-[var(--color-muted)] num-tabular" dir="ltr">
                          {new Date(item.date).toLocaleDateString('en-GB')}
                        </span>
                      </div>
                    ),
                  },
                  {
                    key: 'fromWarehouseName',
                    header: 'مسار التحويل',
                    mobilePriority: 'hide',
                    render: (item) => (
                      <div className="text-[14px]">
                        <span className="font-semibold">{item.fromWarehouseName}</span>
                        <span className="mx-1.5 text-[var(--color-muted)]">←</span>
                        <span className="font-semibold text-[var(--color-primary-strong)]">
                          {item.toWarehouseName}
                        </span>
                      </div>
                    ),
                  },
                  {
                    key: 'totalQuantity',
                    header: 'إجمالي الكمية',
                    sortable: true,
                    mobilePriority: 2,
                    render: (item) => (
                      <span className="num-tabular font-bold text-[var(--color-ink)]">
                        {item.totalQuantity} وحدة ({item.lines.length} وجبات)
                      </span>
                    ),
                  },
                  {
                    key: 'status',
                    header: 'الحالة',
                    mobilePriority: 'status',
                    render: (item) =>
                      item.status === 'received' ? (
                        <StatusBadge
                          variant="success"
                          size="sm"
                          icon={<CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />}
                        >
                          {AR_STRINGS.inventory.transferStatusReceived}
                        </StatusBadge>
                      ) : (
                        <StatusBadge
                          variant="warning"
                          size="sm"
                          icon={<Truck className="w-4 h-4" strokeWidth={1.75} />}
                        >
                          {AR_STRINGS.inventory.transferStatusInTransit}
                        </StatusBadge>
                      ),
                  },
                ]}
                keyExtractor={(item) => item.id}
                title="سجل التحويلات المخزنية"
                exportFileName="stock_transfers"
                dateAccessor={(item) => item.date}
                filterOptions={[
                  { label: AR_STRINGS.inventory.transferStatusInTransit, value: 'in_transit' },
                  { label: AR_STRINGS.inventory.transferStatusReceived, value: 'received' },
                ]}
                filterValue={transferFilter}
                onFilterChange={setTransferFilter}
                rowActions={(item) => [
                  {
                    key: 'receive',
                    label: AR_STRINGS.inventory.confirmReceiveTransfer,
                    icon: <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />,
                    hidden: () => item.status !== 'in_transit' || !canEditInventory,
                    onClick: () => setTransferToReceive(item),
                  },
                  {
                    key: 'print',
                    label: 'طباعة المستند',
                    icon: <Printer className="w-4 h-4" strokeWidth={1.75} />,
                    onClick: () => handlePrintTransfer(item),
                  },
                ]}
                previewTitle={(item) => `تحويل مخزني ${item.number}`}
                previewSubtitle={(item) =>
                  `من ${item.fromWarehouseName} إلى ${item.toWarehouseName}`
                }
                renderPreview={(item, closeDrawer) => (
                  <div className="space-y-4">
                    <div className="p-4 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] space-y-2 text-[14px]">
                      <div className="flex justify-between">
                        <span className="text-[var(--color-muted)]">من مستودع:</span>
                        <span className="font-semibold">{item.fromWarehouseName}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[var(--color-muted)]">إلى مستودع:</span>
                        <span className="font-semibold">{item.toWarehouseName}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[var(--color-muted)]">إجمالي الكمية:</span>
                        <span className="font-bold num-tabular">{item.totalQuantity}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[var(--color-muted)]">الحالة:</span>
                        <span>
                          {item.status === 'received'
                            ? AR_STRINGS.inventory.transferStatusReceived
                            : AR_STRINGS.inventory.transferStatusInTransit}
                        </span>
                      </div>
                      {item.receivedByName && (
                        <div className="flex justify-between">
                          <span className="text-[var(--color-muted)]">تم الاستلام بواسطة:</span>
                          <span>{item.receivedByName}</span>
                        </div>
                      )}
                    </div>

                    <div className="border border-[var(--color-line)] rounded-[var(--radius-control)] overflow-hidden">
                      <div className="px-3.5 py-2.5 bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[14px] font-semibold">
                        الوجبات المحولة ({item.lines.length})
                      </div>
                      <div className="divide-y divide-[var(--color-line)]">
                        {item.lines.map((line, idx) => (
                          <div key={`${line.batchId}_${idx}`} className="p-3 flex items-center justify-between gap-2 text-[14px]">
                            <div>
                              <span className="font-semibold block">{line.productName}</span>
                              <span className="text-[13px] text-[var(--color-muted)] num-tabular">
                                وجبة: {line.lotNumber} · انتهاء: {line.expiryDate}
                              </span>
                            </div>
                            <span className="font-bold num-tabular">
                              {line.quantity} {line.unit}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[var(--color-line)]">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handlePrintTransfer(item)}
                        leftIcon={<Printer className="w-4 h-4" strokeWidth={1.75} />}
                      >
                        طباعة المستند
                      </Button>
                      {item.status === 'in_transit' && canEditInventory && (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            closeDrawer();
                            setTransferToReceive(item);
                          }}
                          leftIcon={<CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />}
                        >
                          {AR_STRINGS.inventory.confirmReceiveTransfer}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
                emptyTitle="لا توجد تحويلات مخزنية"
                emptyDescription="انقل وجبات محددة بين المستودعات مع تتبع الحالة من قيد النقل إلى تم الاستلام."
                emptyActionLabel={
                  canEditInventory && warehouses.length >= 2
                    ? AR_STRINGS.inventory.newTransfer
                    : undefined
                }
                onEmptyAction={
                  canEditInventory && warehouses.length >= 2 ? openCreateTransferModal : undefined
                }
              />
            </div>
          )}

          {activeTab === 'reorder' && !isCashier && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--color-line)]">
                <div>
                  <h2 className="clinical-heading-3">مقترحات إعادة الطلب حسب سرعة المبيعات</h2>
                  <p className="text-[14px] text-[var(--color-muted)] mt-0.5">
                    حساب معدل السحب اليومي وأيام التغطية المتبقية واختيار المورد الأقل سعراً مؤخراً.
                  </p>
                </div>

                <div className="w-full sm:w-52">
                  <Select
                    label="فترة احتساب سرعة البيع"
                    value={String(reorderLookbackDays)}
                    onChange={(e) => setReorderLookbackDays(Number(e.target.value) || 30)}
                    options={[
                      { value: '14', label: 'آخر 14 يوماً' },
                      { value: '30', label: 'آخر 30 يوماً' },
                      { value: '60', label: 'آخر 60 يوماً' },
                    ]}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <KpiTile
                  title="أصناف حرجة (نفاذ وشيك)"
                  value={reorderSuggestions.filter((r) => r.urgency === 'critical').length}
                  variant="amber"
                />
                <KpiTile
                  title="تطلب إعادة طلب قريباً"
                  value={reorderSuggestions.filter((r) => r.urgency === 'soon').length}
                  variant="slate"
                />
                <KpiTile
                  title="إجمالي الوحدات المقترح طلبها"
                  value={reorderSuggestions.reduce((s, r) => s + r.suggestedQuantity, 0)}
                  variant="teal"
                />
              </div>

              <DataTable<ReorderSuggestion>
                data={filteredReorders}
                columns={[
                  {
                    key: 'productName',
                    header: AR_STRINGS.inventory.productName,
                    sortable: true,
                    mobilePriority: 1,
                    searchValue: (item) => `${item.productName} ${item.bestSupplierName || ''}`,
                    render: (item) => (
                      <div>
                        <span className="font-semibold text-[var(--color-ink)] block">
                          {item.productName}
                        </span>
                        <span className="text-[13px] text-[var(--color-muted)] num-tabular">
                          المتوفر: {item.currentStock} {item.unit} · حد الطلب: {item.reorderLevel}
                        </span>
                      </div>
                    ),
                  },
                  {
                    key: 'dailySalesRate',
                    header: 'سرعة البيع اليومية',
                    sortable: true,
                    mobilePriority: 'hide',
                    render: (item) => (
                      <span className="num-tabular text-[14px]">
                        {item.dailySalesRate} {item.unit}/يوم
                      </span>
                    ),
                  },
                  {
                    key: 'daysOfStockLeft',
                    header: 'أيام التغطية المتبقية',
                    sortable: true,
                    mobilePriority: 'hide',
                    render: (item) => (
                      <span
                        className={`num-tabular font-semibold ${
                          item.daysOfStockLeft !== null && item.daysOfStockLeft <= 7
                            ? 'text-[var(--color-danger-ink)]'
                            : 'text-[var(--color-ink)]'
                        }`}
                      >
                        {item.daysOfStockLeft !== null ? `${item.daysOfStockLeft} يوم` : 'لا توجد مبيعات'}
                      </span>
                    ),
                  },
                  {
                    key: 'suggestedQuantity',
                    header: 'الكمية المقترحة',
                    sortable: true,
                    mobilePriority: 2,
                    render: (item) => (
                      <span
                        className={`num-tabular font-bold ${
                          item.suggestedQuantity > 0
                            ? 'text-[var(--color-primary-strong)]'
                            : 'text-[var(--color-muted)]'
                        }`}
                      >
                        {item.suggestedQuantity > 0
                          ? `${item.suggestedQuantity} ${item.unit}`
                          : 'لا يلزم طلب'}
                      </span>
                    ),
                  },
                  {
                    key: 'bestSupplierName',
                    header: 'أفضل مورد مؤخراً',
                    mobilePriority: 'hide',
                    render: (item) => (
                      <div className="text-[14px]">
                        <span className="font-semibold text-[var(--color-ink)] block">
                          {item.bestSupplierName || 'لا يوجد سجل شراء'}
                        </span>
                        {!isWarehouseKeeper && item.bestRecentPrice !== undefined && (
                          <span className="text-[13px] text-[var(--color-primary-strong)] num-tabular">
                            <MoneyText amount={item.bestRecentPrice} size="sm" tone="primary" />
                          </span>
                        )}
                      </div>
                    ),
                  },
                  {
                    key: 'urgency',
                    header: 'الأولوية',
                    mobilePriority: 'status',
                    render: (item) =>
                      item.urgency === 'critical' ? (
                        <StatusBadge variant="danger" size="sm">
                          {AR_STRINGS.inventory.reorderUrgencyCritical}
                        </StatusBadge>
                      ) : item.urgency === 'soon' ? (
                        <StatusBadge variant="warning" size="sm">
                          {AR_STRINGS.inventory.reorderUrgencySoon}
                        </StatusBadge>
                      ) : (
                        <StatusBadge variant="success" size="sm">
                          {AR_STRINGS.inventory.reorderUrgencyHealthy}
                        </StatusBadge>
                      ),
                  },
                ]}
                keyExtractor={(item) => item.productId}
                title="مؤشرات نفاذ المخزون ومقترحات الشراء"
                exportFileName="reorder_suggestions"
                filterOptions={[
                  { label: AR_STRINGS.inventory.reorderUrgencyCritical, value: 'critical' },
                  { label: AR_STRINGS.inventory.reorderUrgencySoon, value: 'soon' },
                  { label: AR_STRINGS.inventory.reorderUrgencyHealthy, value: 'healthy' },
                ]}
                filterValue={reorderFilter}
                onFilterChange={setReorderFilter}
                rowActions={(item) => [
                  {
                    key: 'order',
                    label: AR_STRINGS.inventory.createPurchaseOrder,
                    icon: <ShoppingCart className="w-4 h-4" strokeWidth={1.75} />,
                    hidden: () => !canManageProducts || item.suggestedQuantity <= 0,
                    onClick: () => navigateWithIntent('invoices', { action: 'new_purchase' }),
                  },
                ]}
                emptyTitle="لا توجد مواد نشطة لتحليل إعادة الطلب"
                emptyDescription="أضف مواد طبية وفواتير بيع وشراء لحساب سرعة الصرف وأفضل أسعار الموردين."
              />
            </div>
          )}

          {activeTab === 'warehouses' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--color-line)]">
                <div>
                  <h2 className="clinical-heading-3">مستودعات وفروع المكتب</h2>
                  <p className="text-[14px] text-[var(--color-muted)]">
                    مواقع التخزين المعتمدة لاستلام وجبات المشتريات
                  </p>
                </div>
                {canManageProducts && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setWhErrors({});
                      setShowAddWarehouseModal(true);
                    }}
                    leftIcon={<Plus className="w-5 h-5" strokeWidth={1.75} />}
                  >
                    {AR_STRINGS.inventory.addWarehouse}
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {warehouses.map((wh) => (
                  <div key={wh.id} className="clinical-card p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="w-10 h-10 rounded-[var(--radius-control)] bg-[var(--color-primary-soft)] text-[var(--color-primary-strong)] flex items-center justify-center">
                        <Building2 className="w-5 h-5" strokeWidth={1.75} />
                      </div>
                      {wh.isDefault && (
                        <StatusBadge variant="teal" size="sm">
                          المستودع الرئيسي
                        </StatusBadge>
                      )}
                    </div>
                    <div>
                      <h3 className="clinical-heading-3">{wh.name}</h3>
                      <p className="text-[14px] text-[var(--color-muted)] mt-0.5">{wh.city}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'movements' && !isCashier && (
            <DataTable
              data={movements}
              columns={movementColumns}
              keyExtractor={(item) => item.id}
              title="سجل حركات الإدخال والإخراج"
              exportFileName="stock_movements"
              dateAccessor={(item) => item.date}
              groupByDate={(item) => item.date}
              columnPickerKey="inventory_movements"
              hideEmptyColumns
              emptyTitle="لا توجد حركات مستودع"
              emptyDescription="تعرض هذه الشاشة حركات التوريد والصرف؛ تبدأ عند تسجيل أول فاتورة شراء أو بيع."
            />
          )}

          {activeTab === 'alerts' && (() => {
            const groups = [
              {
                key: 'low_stock',
                title: 'تنبيهات نقص المخزون',
                items: notifications.filter((n) =>
                  /نفاد|نقص|حد الطلب|انخفاض|رصيد/.test(n.text)
                ),
                needsAction: true,
              },
              {
                key: 'expiry',
                title: 'تنبيهات الصلاحية وقرب الانتهاء',
                items: notifications.filter((n) =>
                  /صلاحية|انتهاء|منتهي|وجبة/.test(n.text)
                ),
                needsAction: true,
              },
              {
                key: 'other',
                title: 'تنبيهات عامة أخرى',
                items: notifications.filter(
                  (n) =>
                    !/نفاد|نقص|حد الطلب|انخفاض|رصيد/.test(n.text) &&
                    !/صلاحية|انتهاء|منتهي|وجبة/.test(n.text)
                ),
                needsAction: false,
              },
            ].filter((g) => g.items.length > 0);

            return (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-line">
                  <h2 className="clinical-heading-3">تنبيهات المستودع مصنفة حسب النوع</h2>
                  {notifications.length > 0 && (
                    <Button variant="secondary" size="sm" onClick={handleMarkAllRead}>
                      تحديد الكل كمقروء
                    </Button>
                  )}
                </div>

                {notifications.length === 0 ? (
                  <EmptyState
                    title="لا توجد تنبيهات نشطة حالياً"
                    description="جميع الأصناف بأرصدة آمنة وصلاحية سارية داخل المستودعات."
                  />
                ) : (
                  <div className="space-y-4">
                    {groups.map((group) => (
                      <SectionCard
                        key={group.key}
                        title={group.title}
                        needsAction={group.needsAction && group.items.some((i) => !i.read)}
                        action={
                          <StatusBadge
                            variant={group.items.some((i) => !i.read) ? 'warning' : 'neutral'}
                            size="sm"
                          >
                            {group.items.length} تنبيه
                          </StatusBadge>
                        }
                        contentClassName="p-0"
                      >
                        <div className="divide-y divide-line">
                          {group.items.map((n) => (
                            <div
                              key={n.id}
                              className={`p-4 flex items-start justify-between gap-3 ${
                                n.read ? 'opacity-75' : 'bg-accent-bg/30'
                              }`}
                            >
                              <div className="flex items-start gap-3">
                                <span className="w-9 h-9 rounded-[var(--radius-control)] bg-warning-bg text-warning-ink flex items-center justify-center shrink-0">
                                  <AlertTriangle className="w-5 h-5" strokeWidth={1.75} />
                                </span>
                                <div>
                                  <p className="text-[15px] font-medium text-ink">
                                    {n.text}
                                  </p>
                                  <span className="text-[13px] num-tabular text-muted">
                                    {new Date(n.createdAt).toLocaleTimeString('en-GB', {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                  </span>
                                </div>
                              </div>
                              {!n.read && (
                                <StatusBadge variant="warning" size="sm">
                                  جديد
                                </StatusBadge>
                              )}
                            </div>
                          ))}
                        </div>
                      </SectionCard>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
        </>
      )}

      {/* Add Product Modal */}
      <Modal
        isOpen={showAddProductModal}
        onClose={() => setShowAddProductModal(false)}
        title={AR_STRINGS.inventory.addProduct}
        maxWidth="md"
      >
        <form onSubmit={handleCreateProduct} noValidate className="space-y-4">
          <Input
            label={AR_STRINGS.inventory.productName}
            placeholder="مثال: سرنجات طبية 5 مل مع إبرة معقمة"
            value={prodName}
            onChange={(e) => {
              setProdName(e.target.value);
              if (prodErrors.name) setProdErrors((p) => ({ ...p, name: undefined }));
            }}
            onBlur={() => {
              if (!prodName.trim()) {
                setProdErrors((p) => ({
                  ...p,
                  name: 'اسم المادة الطبية مطلوب؛ لأنه يظهر في الفواتير والجرد. أدخل الاسم.',
                }));
              }
            }}
            error={prodErrors.name}
            required
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label={AR_STRINGS.inventory.unit}
              placeholder="علبة / قنينة / باكيت"
              value={prodUnit}
              onChange={(e) => {
                setProdUnit(e.target.value);
                if (prodErrors.unit) setProdErrors((p) => ({ ...p, unit: undefined }));
              }}
              onBlur={() => {
                if (!prodUnit.trim()) {
                  setProdErrors((p) => ({
                    ...p,
                    unit: 'وحدة القياس مطلوبة (مثال: علبة).',
                  }));
                }
              }}
              error={prodErrors.unit}
              required
            />
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[14px] font-semibold text-[var(--color-ink)]">
                  {AR_STRINGS.inventory.reorderLevel}
                </span>
                <TermHelp termKey="reorderLevel" />
              </div>
              <QuantityInput
                ariaLabel={AR_STRINGS.inventory.reorderLevel}
                min={1}
                unit={prodUnit || 'علبة'}
                placeholder="مثال: 20"
                value={prodReorderLevel}
                onChangeValue={(v) => setProdReorderLevel(Math.max(1, v))}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <MoneyInput
              label={AR_STRINGS.inventory.purchasePrice}
              value={prodPurchasePrice}
              onChangeValue={setProdPurchasePrice}
            />
            <MoneyInput
              label={AR_STRINGS.inventory.salePrice}
              value={prodSalePrice}
              onChangeValue={(v) => {
                setProdSalePrice(v);
                if (prodErrors.salePrice && v > 0) {
                  setProdErrors((p) => ({ ...p, salePrice: undefined }));
                }
              }}
              onBlur={() => {
                if (prodSalePrice <= 0) {
                  setProdErrors((p) => ({
                    ...p,
                    salePrice: 'سعر البيع يجب أن يكون أكبر من صفر؛ أدخل سعر البيع بالدينار العراقي.',
                  }));
                }
              }}
              error={prodErrors.salePrice}
              required
            />
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-[var(--color-line)]">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowAddProductModal(false)}
              disabled={isSubmittingProd}
            >
              {AR_STRINGS.common.back}
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmittingProd}>
              {AR_STRINGS.inventory.saveProduct}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Warehouse Modal */}
      <Modal
        isOpen={showAddWarehouseModal}
        onClose={() => setShowAddWarehouseModal(false)}
        title={AR_STRINGS.inventory.addWarehouse}
        maxWidth="sm"
      >
        <form onSubmit={handleCreateWarehouse} noValidate className="space-y-4">
          <Input
            label="اسم المستودع أو الفرع"
            placeholder="مثال: مستودع الرصافة الطبي"
            value={whName}
            onChange={(e) => {
              setWhName(e.target.value);
              if (whErrors.name) setWhErrors((p) => ({ ...p, name: undefined }));
            }}
            onBlur={() => {
              if (!whName.trim()) {
                setWhErrors((p) => ({
                  ...p,
                  name: 'اسم المستودع مطلوب؛ لتحديد موقع التخزين. أدخل اسم المستودع.',
                }));
              }
            }}
            error={whErrors.name}
            required
          />
          <Input
            label="المدينة / المنطقة"
            placeholder="مثال: بغداد - الكرادة"
            value={whCity}
            onChange={(e) => {
              setWhCity(e.target.value);
              if (whErrors.city) setWhErrors((p) => ({ ...p, city: undefined }));
            }}
            onBlur={() => {
              if (!whCity.trim()) {
                setWhErrors((p) => ({
                  ...p,
                  city: 'المدينة مطلوبة؛ أدخل المدينة أو المنطقة.',
                }));
              }
            }}
            error={whErrors.city}
            required
          />
          <label className="flex items-center gap-2.5 cursor-pointer min-h-[44px]">
            <input
              type="checkbox"
              checked={whIsDefault}
              onChange={(e) => setWhIsDefault(e.target.checked)}
              className="w-5 h-5 rounded border-[var(--color-control-border)] accent-[var(--color-primary)]"
            />
            <span className="text-[15px] font-semibold text-[var(--color-ink)]">
              تعيين كمستودع افتراضي للمكتب
            </span>
          </label>
          <div className="flex justify-end gap-3 pt-3 border-t border-[var(--color-line)]">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowAddWarehouseModal(false)}
              disabled={isSubmittingWh}
            >
              {AR_STRINGS.common.back}
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmittingWh}>
              {AR_STRINGS.inventory.saveWarehouse}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Batch Modal */}
      <Modal
        isOpen={showAddBatchModal}
        onClose={() => setShowAddBatchModal(false)}
        title={AR_STRINGS.inventory.addBatch}
        maxWidth="md"
      >
        <form onSubmit={handleCreateBatch} noValidate className="space-y-4">
          <Select
            label="المادة الطبية"
            value={batchProdId}
            onChange={(e) => setBatchProdId(e.target.value)}
            options={products.map((p) => ({ value: p.id, label: `${p.name} (${p.unit})` }))}
            required
          />
          <Select
            label="المستودع"
            value={batchWhId}
            onChange={(e) => setBatchWhId(e.target.value)}
            options={warehouses.map((w) => ({ value: w.id, label: `${w.name} - ${w.city}` }))}
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label={AR_STRINGS.inventory.lotNumber}
              placeholder="مثال: LOT-2026-X1"
              value={batchLot}
              onChange={(e) => {
                setBatchLot(e.target.value);
                if (batchErrors.lot) setBatchErrors((p) => ({ ...p, lot: undefined }));
              }}
              onBlur={() => {
                if (!batchLot.trim()) {
                  setBatchErrors((p) => ({
                    ...p,
                    lot: 'رقم الوجبة مطلوب؛ لتتبع تاريخ الصلاحية عند البيع.',
                  }));
                }
              }}
              error={batchErrors.lot}
              required
            />
            <Input
              label={AR_STRINGS.inventory.expiryDate}
              type="date"
              value={batchExpiry}
              onChange={(e) => {
                setBatchExpiry(e.target.value);
                if (batchErrors.expiry) setBatchErrors((p) => ({ ...p, expiry: undefined }));
              }}
              onBlur={() => {
                if (!batchExpiry) {
                  setBatchErrors((p) => ({
                    ...p,
                    expiry: 'تاريخ الانتهاء مطلوب؛ أدخل التاريخ من التقويم.',
                  }));
                }
              }}
              error={batchErrors.expiry}
              required
            />
          </div>
          <div className="p-3 bg-[var(--color-primary-soft)] text-[var(--color-primary-strong)] rounded-[var(--radius-control)] text-[14px]">
            تُنشأ الوجبة برصيد صفري، وتُضاف الكميات للمستودع عبر حفظ فاتورة شراء.
          </div>
          <div className="flex justify-end gap-3 pt-3 border-t border-[var(--color-line)]">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowAddBatchModal(false)}
              disabled={isSubmittingBatch}
            >
              {AR_STRINGS.common.back}
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmittingBatch}>
              {AR_STRINGS.inventory.saveBatch}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Approve Stock Count ConfirmDialog */}
      <ConfirmDialog
        isOpen={Boolean(countToApprove)}
        onClose={() => setCountToApprove(null)}
        onConfirm={handleConfirmApproveCount}
        title={AR_STRINGS.inventory.approveCount}
        confirmLabel={AR_STRINGS.inventory.approveCount}
        isDestructive={false}
        isLoading={isApprovingCount}
        message={
          countToApprove
            ? isSimple
              ? `سيتم اعتماد الجرد (${countToApprove.number}) لـ "${countToApprove.warehouseName}" وتعديل الكميات المتوفرة (${countToApprove.shortageUnits} وحدة عجز / ${countToApprove.surplusUnits} وحدة فائض) تلقائياً.`
              : `سيتم اعتماد الجرد (${countToApprove.number}) لـ "${countToApprove.warehouseName}" وحفظ حركات التسوية (${countToApprove.shortageUnits} وحدة عجز / ${countToApprove.surplusUnits} وحدة فائض) مع إنشاء قيد يومية متوازن تلقائياً.`
            : ''
        }
      >
        {countToApprove && !isWarehouseKeeper && !isSimple && (
          <div className="p-3 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] text-[14px] space-y-1.5">
            {(countToApprove.totalLossValue || 0) > 0 && (
              <div className="flex justify-between text-[var(--color-danger-ink)]">
                <span>قيمة العجز (من حـ/ 506 إلى حـ/ 104 المخزون):</span>
                <MoneyText amount={countToApprove.totalLossValue || 0} size="sm" />
              </div>
            )}
            {(countToApprove.totalGainValue || 0) > 0 && (
              <div className="flex justify-between text-[var(--color-success-ink)]">
                <span>قيمة الفائض (من حـ/ 104 إلى حـ/ 402 فائض الجرد):</span>
                <MoneyText amount={countToApprove.totalGainValue || 0} size="sm" />
              </div>
            )}
          </div>
        )}
      </ConfirmDialog>

      {/* Reject Stock Count Modal */}
      <Modal
        isOpen={Boolean(countToReject)}
        onClose={() => setCountToReject(null)}
        title={AR_STRINGS.inventory.rejectCount}
        maxWidth="sm"
      >
        <form onSubmit={handleSubmitRejectCount} noValidate className="space-y-4">
          <p className="text-[14px] text-[var(--color-muted)]">
            الجرد: <strong className="num-tabular">{countToReject?.number}</strong> —{' '}
            {countToReject?.warehouseName}
          </p>
          <Input
            label="سبب الرفض"
            placeholder="مثال: يرجى إعادة عد وجبة الكفوف مرة ثانية..."
            value={rejectReason}
            onChange={(e) => {
              setRejectReason(e.target.value);
              if (rejectError) setRejectError(undefined);
            }}
            error={rejectError}
            required
          />
          <div className="flex justify-end gap-3 pt-3 border-t border-[var(--color-line)]">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCountToReject(null)}
              disabled={isRejectingCount}
            >
              {AR_STRINGS.common.back}
            </Button>
            <Button type="submit" variant="danger" isLoading={isRejectingCount}>
              {AR_STRINGS.inventory.rejectCount}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Create Warehouse Transfer Modal */}
      <Modal
        isOpen={showCreateTransferModal}
        onClose={() => setShowCreateTransferModal(false)}
        title={AR_STRINGS.inventory.newTransfer}
        maxWidth="lg"
      >
        <form onSubmit={handleSubmitTransfer} noValidate className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="المستودع المصدر (من)"
              value={trfFromWhId}
              onChange={(e) => {
                const nextFrom = e.target.value;
                setTrfFromWhId(nextFrom);
                setTrfLines([]);
                if (nextFrom === trfToWhId) {
                  const alt = warehouses.find((w) => w.id !== nextFrom);
                  if (alt) setTrfToWhId(alt.id);
                }
              }}
              options={warehouses.map((w) => ({ value: w.id, label: `${w.name} (${w.city})` }))}
              required
            />
            <Select
              label="المستودع المستلم (إلى)"
              value={trfToWhId}
              onChange={(e) => setTrfToWhId(e.target.value)}
              options={warehouses
                .filter((w) => w.id !== trfFromWhId)
                .map((w) => ({ value: w.id, label: `${w.name} (${w.city})` }))}
              required
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-semibold text-[var(--color-ink)]">
                الوجبات المراد تحويلها
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  const unused = sourceWarehouseBatches.find(
                    (sb) => !trfLines.some((l) => l.batchId === sb.batchId)
                  );
                  if (!unused && sourceWarehouseBatches.length === 0) {
                    setTrfError('لا توجد وجبات برصيد متاح في المستودع المصدر.');
                    return;
                  }
                  const target = unused || sourceWarehouseBatches[0];
                  setTrfLines((prev) => [...prev, { batchId: target.batchId, quantity: 1 }]);
                }}
                leftIcon={<Plus className="w-4 h-4" strokeWidth={1.75} />}
              >
                إضافة وجبة
              </Button>
            </div>

            {trfLines.length === 0 ? (
              <div className="p-4 rounded-[var(--radius-control)] border border-[var(--color-line)] text-center text-[14px] text-[var(--color-muted)]">
                اضغط "إضافة وجبة" لاختيار الوجبات المتوفرة في المستودع المصدر.
              </div>
            ) : (
              <div className="space-y-2">
                {trfLines.map((line, idx) => {
                  const selectedInfo = sourceWarehouseBatches.find((b) => b.batchId === line.batchId);
                  return (
                    <div
                      key={idx}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end p-3 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)]"
                    >
                      <div className="sm:col-span-7">
                        <Select
                          label="الوجبة والمادة"
                          value={line.batchId}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            setTrfLines((prev) =>
                              prev.map((row, rIdx) => (rIdx === idx ? { ...row, batchId: nextId } : row))
                            );
                          }}
                          options={sourceWarehouseBatches.map((sb) => ({
                            value: sb.batchId,
                            label: sb.label,
                          }))}
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <Input
                          label="الكمية"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={selectedInfo?.available || 999999}
                          value={line.quantity}
                          onChange={(e) => {
                            const val = Math.max(1, parseInt(e.target.value || '1', 10) || 1);
                            setTrfLines((prev) =>
                              prev.map((row, rIdx) => (rIdx === idx ? { ...row, quantity: val } : row))
                            );
                          }}
                        />
                      </div>
                      <div className="sm:col-span-2 flex justify-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setTrfLines((prev) => prev.filter((_, rIdx) => rIdx !== idx))
                          }
                          aria-label="حذف السطر"
                        >
                          <Trash2 className="w-4 h-4 text-[var(--color-danger-ink)]" strokeWidth={1.75} />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <Input
            label="ملاحظات التحويل (اختياري)"
            placeholder="مثال: تزويد فرع الرصافة بالوجبة المطلوبة..."
            value={trfNotes}
            onChange={(e) => setTrfNotes(e.target.value)}
          />

          {trfError && (
            <div
              role="alert"
              className="p-3 rounded-[var(--radius-control)] border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] text-[var(--color-danger-ink)] text-[14px]"
            >
              {trfError}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-3 border-t border-[var(--color-line)]">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowCreateTransferModal(false)}
              disabled={isSubmittingTransfer}
            >
              {AR_STRINGS.common.back}
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmittingTransfer}>
              {AR_STRINGS.inventory.createTransfer}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Confirm Receive Stock Transfer Dialog */}
      <ConfirmDialog
        isOpen={Boolean(transferToReceive)}
        onClose={() => setTransferToReceive(null)}
        onConfirm={handleConfirmReceiveTransfer}
        title={AR_STRINGS.inventory.confirmReceiveTransfer}
        confirmLabel={AR_STRINGS.inventory.confirmReceiveTransfer}
        isDestructive={false}
        isLoading={isReceivingTransfer}
        message={
          transferToReceive
            ? `هل وصلت الشحنة (${transferToReceive.number}) بالكامل (${transferToReceive.totalQuantity} وحدة) إلى "${transferToReceive.toWarehouseName}"؟ سيتم نقل الرصيد من "قيد النقل" إلى المستودع المستلم دون تغيير إجمالي مخزون المكتب.`
            : ''
        }
      />

      {/* Printable Stock Transfer Document Modal (renders TransferPrint; prints via #print-root) */}
      <Modal
        isOpen={Boolean(transferToPrint)}
        onClose={() => setTransferToPrint(null)}
        title={transferToPrint ? `طباعة مستند تحويل مخزني — ${transferToPrint.number}` : ''}
        maxWidth="lg"
      >
        {transferToPrint && (() => {
          const statusLabel =
            transferToPrint.status === 'received'
              ? AR_STRINGS.inventory.transferStatusReceived
              : AR_STRINGS.inventory.transferStatusInTransit;
          const printDoc = (
            <TransferPrint
              office={office}
              number={transferToPrint.number}
              date={transferToPrint.date}
              status={transferToPrint.status}
              statusLabel={statusLabel}
              fromWarehouseName={transferToPrint.fromWarehouseName}
              toWarehouseName={transferToPrint.toWarehouseName}
              lines={transferToPrint.lines}
              totalQuantity={transferToPrint.totalQuantity}
              createdByName={transferToPrint.createdByName}
              notes={transferToPrint.notes}
            />
          );
          return (
            <div className="space-y-4">
              <div className="flex justify-end gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setTransferToPrint(null)}
                >
                  {AR_STRINGS.common.back}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void print(printDoc, { title: `تحويل مخزني - ${transferToPrint.number}` })}
                  leftIcon={<Printer className="w-4 h-4" strokeWidth={1.75} />}
                >
                  طباعة المستند
                </Button>
              </div>

              {printDoc}
            </div>
          );
        })()}
      </Modal>
    </div>
  );
};
