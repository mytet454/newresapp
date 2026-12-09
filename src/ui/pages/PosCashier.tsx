/**
 * src/ui/pages/PosCashier.tsx
 * Clinical Ledger Cashier POS Screen (Designed for tablet & phone):
 * - Fast product search + touch-friendly catalog cards (44px+ targets)
 * - Big tactile quantity keypad (1..9, 0, مسح, ⌫, +1, +5, +10)
 * - Cash or Transfer payment only (SegmentedControl)
 * - Picks batches earliest-expiry first (FEFO) automatically via createSaleInvoice
 * - Prints RTL invoice/receipt immediately (#printable-section)
 * - Hides cost & profit fields completely for cashier privacy
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Delete,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShoppingCart,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { Invoice, Party, ProductStockInfo } from '../../domain/types';
import { services } from '../../services';
import { useAuth } from '../context/AuthContext';
import { useOffline } from '../context/OfflineContext';
import { useToast } from '../context/ToastContext';
import { AR_STRINGS } from '../strings/ar';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { SearchableSelect } from '../components/SearchableSelect';
import { SegmentedControl } from '../components/SegmentedControl';
import { StatusBadge } from '../components/StatusBadge';
import { QrCodeSvg } from '../components/QrCodeSvg';
import { formatWesternInt, MoneyText } from '../utils/formatMoney';

interface PosCartItem {
  productId: string;
  name: string;
  unit: string;
  unitPrice: number;
  quantity: number;
  availableQty: number;
}

export const PosCashier: React.FC = () => {
  const { user, office } = useAuth();
  const { isOnline, queueSaleOffline } = useOffline();
  const { showToast } = useToast();

  const [products, setProducts] = useState<ProductStockInfo[]>([]);
  const [customers, setCustomers] = useState<Party[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [cart, setCart] = useState<PosCartItem[]>([]);
  const [activeProductId, setActiveProductId] = useState<string | null>(null);
  const [keypadFreshEntry, setKeypadFreshEntry] = useState(true);

  const [selectedPartyId, setSelectedPartyId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'transfer'>('cash');
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [queuedNotice, setQueuedNotice] = useState<string | null>(null);

  const [receiptInvoice, setReceiptInvoice] = useState<Invoice | null>(null);
  const savingLockRef = useRef(false);
  const opIdRef = useRef(`op_pos_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

  const loadData = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      setLoadError(null);
      const [prodList, custList] = await Promise.all([
        services.getProducts(user),
        services.getParties(user, 'customer'),
      ]);
      setProducts(prodList.filter((p) => p.active));
      setCustomers(custList);
      const walkIn = custList.find((c) => c.name === 'زبون نقدي');
      setSelectedPartyId((prev) => prev || walkIn?.id || custList[0]?.id || '');
    } catch (err: any) {
      setLoadError(
        err.message || 'تعذر تحميل أصناف نقطة البيع حالياً. اضغط على إعادة المحاولة.'
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const onSynced = () => {
      setQueuedNotice(null);
      loadData();
    };
    window.addEventListener('app:offline-synced', onSynced);
    return () => window.removeEventListener('app:offline-synced', onSynced);
  }, [loadData]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) => p.name.toLowerCase().includes(q) || p.unit.toLowerCase().includes(q)
    );
  }, [products, searchQuery]);

  const activeCartItem = useMemo(
    () => cart.find((item) => item.productId === activeProductId) || null,
    [cart, activeProductId]
  );

  const cartTotal = useMemo(
    () => cart.reduce((sum, item) => sum + Math.round(item.quantity * item.unitPrice), 0),
    [cart]
  );

  const cartUnitsCount = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );

  const addProductToCart = (prod: ProductStockInfo) => {
    setCheckoutError(null);
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === prod.id);
      if (existing) {
        return prev.map((i) =>
          i.productId === prod.id ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [
        ...prev,
        {
          productId: prod.id,
          name: prod.name,
          unit: prod.unit,
          unitPrice: prod.salePrice,
          quantity: 1,
          availableQty: prod.quantityOnHand,
        },
      ];
    });
    setActiveProductId(prod.id);
    setKeypadFreshEntry(true);
  };

  const updateCartQty = (productId: string, nextQty: number) => {
    setCheckoutError(null);
    if (nextQty <= 0) {
      setCart((prev) => {
        const filtered = prev.filter((i) => i.productId !== productId);
        if (activeProductId === productId) {
          setActiveProductId(filtered[0]?.productId || null);
          setKeypadFreshEntry(true);
        }
        return filtered;
      });
      return;
    }
    setCart((prev) =>
      prev.map((i) => (i.productId === productId ? { ...i, quantity: nextQty } : i))
    );
  };

  // Tactile Keypad Handlers
  const handleKeypadDigit = (digit: string) => {
    if (!activeCartItem) return;
    const currentStr = String(activeCartItem.quantity);
    const nextStr = keypadFreshEntry
      ? digit === '0'
        ? '1'
        : digit
      : currentStr === '0'
      ? digit
      : `${currentStr}${digit}`.slice(0, 4);
    const parsed = Math.max(1, parseInt(nextStr, 10) || 1);
    updateCartQty(activeCartItem.productId, parsed);
    setKeypadFreshEntry(false);
  };

  const handleKeypadBackspace = () => {
    if (!activeCartItem) return;
    const str = String(activeCartItem.quantity);
    if (str.length <= 1 || keypadFreshEntry) {
      updateCartQty(activeCartItem.productId, 1);
      setKeypadFreshEntry(true);
      return;
    }
    const next = Math.max(1, parseInt(str.slice(0, -1), 10) || 1);
    updateCartQty(activeCartItem.productId, next);
  };

  const handleKeypadQuickAdd = (delta: number) => {
    if (!activeCartItem) return;
    updateCartQty(activeCartItem.productId, activeCartItem.quantity + delta);
    setKeypadFreshEntry(true);
  };

  const handleCheckout = async () => {
    if (!user || savingLockRef.current || submitting) return;
    setCheckoutError(null);
    setQueuedNotice(null);

    if (!selectedPartyId) {
      setCheckoutError('يرجى تحديد العميل لإتمام البيع السريع.');
      return;
    }
    if (cart.length === 0) {
      setCheckoutError('السلة فارغة؛ اختر مادة طبية واحدة على الأقل قبل الحفظ.');
      return;
    }

    const offlineNow = !isOnline || (typeof navigator !== 'undefined' && !navigator.onLine);
    const salePayload = {
      date: new Date().toISOString(),
      partyId: selectedPartyId,
      paymentMethod,
      notes: 'مبيعات نقطة البيع المباشرة (POS - FEFO)',
      clientOpId: opIdRef.current,
      lines: cart.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discount: 0,
      })),
    };

    savingLockRef.current = true;
    if (offlineNow) {
      try {
        setSubmitting(true);
        const summaryLabel = `بيع كاشير — ${getPartyName(selectedPartyId)} (${formatWesternInt(
          cartTotal
        )} د.ع)`;
        await queueSaleOffline(salePayload, summaryLabel);
        opIdRef.current = `op_pos_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        showToast(AR_STRINGS.offline.queuedSaleToast, 'info');
        setQueuedNotice(
          `تم حفظ عملية البيع محلياً بقيمة ${formatWesternInt(
            cartTotal
          )} د.ع وسيتم إصدار الفاتورة تلقائياً عند عودة الاتصال.`
        );
        setCart([]);
        setActiveProductId(null);
        setKeypadFreshEntry(true);
      } catch (err: any) {
        setCheckoutError(err.message || 'تعذر حفظ العملية في قائمة انتظار عدم الاتصال.');
      } finally {
        savingLockRef.current = false;
        setSubmitting(false);
      }
      return;
    }

    try {
      setSubmitting(true);
      const created = await services.createSaleInvoice(user, salePayload);
      opIdRef.current = `op_pos_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      showToast(`${AR_STRINGS.pos.saleSuccess} (${created.number})`, 'success');
      setReceiptInvoice(created);
      setCart([]);
      setActiveProductId(null);
      setKeypadFreshEntry(true);
      await loadData();
    } catch (err: any) {
      setCheckoutError(
        err.message || 'تعذر إتمام عملية البيع. تحقق من الكميات المتوفرة بالمستودع.'
      );
    } finally {
      savingLockRef.current = false;
      setSubmitting(false);
    }
  };

  const customerOptions = customers.map((c) => ({
    value: c.id,
    label: `${c.name} (${c.city})`,
    meta: c.phone,
  }));

  const getPartyName = (partyId: string) =>
    customers.find((c) => c.id === partyId)?.name || 'عميل نقدي';

  return (
    <div className="space-y-4 pb-20 lg:pb-0" dir="rtl">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--color-line)]">
        <div>
          <h1 className="clinical-heading-1">{AR_STRINGS.pos.title}</h1>
          <p className="text-[14px] text-[var(--color-muted)]">{AR_STRINGS.pos.subtitle}</p>
        </div>

        <div className="flex items-center gap-2">
          <SegmentedControl
            ariaLabel="طريقة الدفع في الكاشير"
            value={paymentMethod}
            onChange={(v) => setPaymentMethod(v as 'cash' | 'transfer')}
            options={[
              { value: 'cash', label: AR_STRINGS.pos.cashMethod },
              { value: 'transfer', label: AR_STRINGS.pos.transferMethod },
            ]}
          />
        </div>
      </div>

      {queuedNotice && (
        <div
          role="status"
          data-testid="pos-queued-notice"
          className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] text-[var(--color-warning-ink)] text-[14px] font-semibold flex items-center gap-2.5"
        >
          <WifiOff className="w-5 h-5 shrink-0" strokeWidth={1.75} />
          <span>{queuedNotice}</span>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="clinical-card p-4 border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)]/40 flex items-center justify-between gap-3"
        >
          <span className="text-[14px] font-semibold text-[var(--color-danger-ink)]">
            {loadError}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={loadData}
            leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
          >
            إعادة المحاولة
          </Button>
        </div>
      )}

      {/* Main Tablet / Mobile Two-Column Responsive Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Right Column (7 cols desktop / top on mobile): Fast Search + Tap Grid */}
        <section className="lg:col-span-7 space-y-4">
          <div className="clinical-card p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
              <div>
                <label
                  htmlFor="pos-product-search"
                  className="block text-[14px] font-semibold text-[var(--color-ink)] mb-1.5"
                >
                  بحث سريع عن مادة طبية
                </label>
                <div className="relative flex items-center">
                  <Search
                    className="w-5 h-5 text-[var(--color-muted)] absolute right-3 pointer-events-none"
                    strokeWidth={1.75}
                  />
                  <input
                    id="pos-product-search"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="اكتب اسم المادة (كمامة، قفازات، كانيولا...)"
                    className="w-full pr-10 pl-10 min-h-[48px] bg-[var(--color-canvas)] border border-[var(--color-control-border)] rounded-[var(--radius-control)] text-[15px] text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] clinical-focus"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="مسح بحث الكاشير"
                      className="absolute left-1.5 min-w-[40px] min-h-[40px] flex items-center justify-center text-[var(--color-muted)] hover:text-[var(--color-ink)] cursor-pointer"
                    >
                      <X className="w-4 h-4" strokeWidth={1.75} />
                    </button>
                  )}
                </div>
              </div>

              <SearchableSelect
                label="العميل"
                value={selectedPartyId}
                onChange={setSelectedPartyId}
                options={customerOptions}
                placeholder="اختر العميل..."
                size="lg"
                required
              />
            </div>
          </div>

          {/* Product Quick-Tap Cards */}
          {loading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="h-28 rounded-[var(--radius-card)] bg-[var(--color-surface)] border border-[var(--color-line)] animate-pulse"
                />
              ))}
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="clinical-card p-8 text-center text-[var(--color-muted)]">
              لا توجد مواد مطابقة لعبارة البحث "{searchQuery}".
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {filteredProducts.map((prod) => {
                const inCart = cart.find((c) => c.productId === prod.id);
                const outOfStock = prod.quantityOnHand <= 0 && !office?.allowNegativeStock;
                return (
                  <button
                    key={prod.id}
                    type="button"
                    disabled={outOfStock}
                    onClick={() => addProductToCart(prod)}
                    data-testid={`pos-product-${prod.id}`}
                    className={`text-right p-4 rounded-[var(--radius-card)] border transition-colors min-h-[112px] flex flex-col justify-between gap-2 clinical-focus clinical-press ${
                      outOfStock
                        ? 'bg-[var(--color-surface-subtle)] border-[var(--color-line)] opacity-60 cursor-not-allowed'
                        : inCart
                        ? 'bg-[var(--color-primary-soft)]/50 border-[var(--color-primary)] cursor-pointer'
                        : 'bg-[var(--color-surface)] border-[var(--color-line)] hover:border-[var(--color-primary)] cursor-pointer'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[15px] font-semibold text-[var(--color-ink)] leading-snug line-clamp-2">
                        {prod.name}
                      </span>
                      {inCart && (
                        <span className="num-tabular px-2 py-0.5 rounded-[8px] bg-[var(--color-primary)] text-[var(--color-surface)] text-[14px] font-bold shrink-0">
                          ×{inCart.quantity}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <MoneyText amount={prod.salePrice} size="md" tone="primary" />
                      <StatusBadge
                        variant={
                          prod.quantityOnHand <= 0
                            ? 'danger'
                            : prod.isLowStock
                            ? 'warning'
                            : 'neutral'
                        }
                        size="sm"
                      >
                        {prod.quantityOnHand} {prod.unit}
                      </StatusBadge>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Left Column (5 cols desktop): Cart + Big Tactile Keypad + Checkout */}
        <section className="lg:col-span-5 space-y-4">
          {/* Active Cart */}
          <div className="clinical-card p-4 space-y-3">
            <div className="flex items-center justify-between pb-2.5 border-b border-[var(--color-line)]">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-5 h-5 text-[var(--color-primary)]" strokeWidth={1.75} />
                <h2 className="clinical-heading-3">سلة البيع المباشر</h2>
              </div>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    setActiveProductId(null);
                    setKeypadFreshEntry(true);
                    setCheckoutError(null);
                  }}
                  className="text-[14px] font-semibold text-[var(--color-danger-ink)] hover:underline min-h-[36px] px-2 cursor-pointer"
                >
                  تفريغ السلة
                </button>
              )}
            </div>

            {cart.length === 0 ? (
              <div className="py-6 text-center space-y-1">
                <p className="text-[15px] font-semibold text-[var(--color-ink)]">
                  {AR_STRINGS.pos.emptyCartTitle}
                </p>
                <p className="text-[14px] text-[var(--color-muted)]">
                  {AR_STRINGS.pos.emptyCartDesc}
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {cart.map((item) => {
                  const isSelected = item.productId === activeProductId;
                  const short =
                    !office?.allowNegativeStock && item.quantity > item.availableQty;
                  return (
                    <div
                      key={item.productId}
                      className={`p-3 rounded-[var(--radius-control)] border transition-colors ${
                        short
                          ? 'border-[var(--color-danger-ink)] bg-[var(--color-danger-bg)]/30'
                          : isSelected
                          ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)]/30'
                          : 'border-[var(--color-line)] bg-[var(--color-canvas)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveProductId(item.productId);
                            setKeypadFreshEntry(true);
                          }}
                          className="text-right min-w-0 flex-1 min-h-[44px] flex flex-col justify-center cursor-pointer"
                        >
                          <span className="text-[14px] font-semibold text-[var(--color-ink)] truncate">
                            {item.name}
                          </span>
                          <span className="text-[13px] text-[var(--color-muted)]">
                            <span className="num-tabular">{formatWesternInt(item.unitPrice)}</span> د.ع ×{' '}
                            <span className="num-tabular">{item.quantity}</span> {item.unit}
                          </span>
                        </button>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => updateCartQty(item.productId, item.quantity - 1)}
                            aria-label={`إنقاص كمية ${item.name}`}
                            className="min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] border border-[var(--color-control-border)] bg-[var(--color-surface)] flex items-center justify-center hover:bg-[var(--color-surface-subtle)] cursor-pointer"
                          >
                            <Minus className="w-4 h-4" strokeWidth={2} />
                          </button>
                          <span className="min-w-[36px] text-center font-bold text-[16px] num-tabular">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateCartQty(item.productId, item.quantity + 1)}
                            aria-label={`زيادة كمية ${item.name}`}
                            className="min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] border border-[var(--color-control-border)] bg-[var(--color-surface)] flex items-center justify-center hover:bg-[var(--color-surface-subtle)] cursor-pointer"
                          >
                            <Plus className="w-4 h-4" strokeWidth={2} />
                          </button>
                          <button
                            type="button"
                            onClick={() => updateCartQty(item.productId, 0)}
                            aria-label={`إزالة ${item.name}`}
                            className="min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] text-[var(--color-danger-ink)] hover:bg-[var(--color-danger-bg)] flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                          </button>
                        </div>
                      </div>

                      {short && (
                        <p className="text-[13px] font-semibold text-[var(--color-danger-ink)] mt-1">
                          الكمية المطلوبة ({item.quantity}) تتجاوز المتاح ({item.availableQty}).
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Big Tactile Quantity Keypad */}
          <div className="clinical-card p-4 space-y-3" aria-label="لوحة أرقام الكمية">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--color-line)]">
              <div className="min-w-0">
                <span className="text-[13px] text-[var(--color-muted)] block">
                  تعديل كمية الصنف المحدد
                </span>
                <span className="text-[15px] font-bold text-[var(--color-ink)] truncate block">
                  {activeCartItem ? activeCartItem.name : 'اختر صنفاً من السلة أو القائمة'}
                </span>
              </div>
              <div className="px-3 py-1.5 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] num-tabular text-[18px] font-bold text-[var(--color-primary-strong)] shrink-0">
                {activeCartItem ? activeCartItem.quantity : 0}
              </div>
            </div>

            {/* Quick +1 / +5 / +10 Chips */}
            <div className="grid grid-cols-3 gap-2">
              {[1, 5, 10].map((inc) => (
                <button
                  key={inc}
                  type="button"
                  disabled={!activeCartItem}
                  onClick={() => handleKeypadQuickAdd(inc)}
                  className="min-h-[46px] rounded-[var(--radius-control)] bg-[var(--color-primary-soft)] text-[var(--color-primary-strong)] font-bold text-[16px] num-tabular hover:brightness-95 disabled:opacity-40 cursor-pointer clinical-focus"
                >
                  +{inc}
                </button>
              ))}
            </div>

            {/* Numeric Pad 1-9, Clear, 0, Backspace (natural LTR calculator layout) */}
            <div className="grid grid-cols-3 gap-2" dir="ltr">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={!activeCartItem}
                  onClick={() => handleKeypadDigit(d)}
                  data-testid={`pos-key-${d}`}
                  className="h-12 sm:h-14 rounded-[var(--radius-control)] border border-[var(--color-control-border)] bg-[var(--color-canvas)] hover:bg-[var(--color-surface-subtle)] text-[20px] font-bold num-tabular text-[var(--color-ink)] disabled:opacity-40 cursor-pointer clinical-press clinical-focus"
                >
                  {d}
                </button>
              ))}

              <button
                type="button"
                disabled={!activeCartItem}
                onClick={() => {
                  if (!activeCartItem) return;
                  updateCartQty(activeCartItem.productId, 1);
                  setKeypadFreshEntry(true);
                }}
                className="h-12 sm:h-14 rounded-[var(--radius-control)] border border-[var(--color-control-border)] bg-[var(--color-surface-subtle)] text-[14px] font-bold text-[var(--color-ink)] disabled:opacity-40 cursor-pointer clinical-focus"
              >
                مسح (1)
              </button>

              <button
                type="button"
                disabled={!activeCartItem}
                onClick={() => handleKeypadDigit('0')}
                data-testid="pos-key-0"
                className="h-12 sm:h-14 rounded-[var(--radius-control)] border border-[var(--color-control-border)] bg-[var(--color-canvas)] hover:bg-[var(--color-surface-subtle)] text-[20px] font-bold num-tabular text-[var(--color-ink)] disabled:opacity-40 cursor-pointer clinical-press clinical-focus"
              >
                0
              </button>

              <button
                type="button"
                disabled={!activeCartItem}
                onClick={handleKeypadBackspace}
                aria-label="تراجع رقم"
                className="h-12 sm:h-14 rounded-[var(--radius-control)] border border-[var(--color-control-border)] bg-[var(--color-surface-subtle)] flex items-center justify-center text-[var(--color-ink)] disabled:opacity-40 cursor-pointer clinical-focus"
              >
                <Delete className="w-5 h-5" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* Big Total & Checkout Card */}
          <div className="clinical-card p-4 space-y-3 border-2 border-[var(--color-primary)]">
            {checkoutError && (
              <div
                role="alert"
                className="p-3 bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] rounded-[var(--radius-control)] text-[14px] font-semibold text-[var(--color-danger-ink)] flex items-start gap-2"
              >
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
                <span>{checkoutError}</span>
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <div>
                <span className="text-[14px] text-[var(--color-muted)] block">
                  الإجمالي المطلوب ({cartUnitsCount} وحدة)
                </span>
                <MoneyText amount={cartTotal} size="xl" tone="primary" className="text-[28px]" />
              </div>

              <StatusBadge variant={paymentMethod === 'cash' ? 'success' : 'teal'}>
                {paymentMethod === 'cash' ? 'نقدي' : 'تحويل'}
              </StatusBadge>
            </div>

            <Button
              variant="primary"
              size="lg"
              className="w-full"
              disabled={cart.length === 0 || submitting}
              isLoading={submitting}
              onClick={handleCheckout}
              leftIcon={<Banknote className="w-5 h-5" strokeWidth={1.75} />}
            >
              {AR_STRINGS.pos.completeSale}
            </Button>
          </div>
        </section>
      </div>

      {/* Receipt Print Modal (#printable-section) */}
      <Modal
        isOpen={!!receiptInvoice}
        onClose={() => setReceiptInvoice(null)}
        title="إيصال البيع السريع (جاهز للطباعة)"
        maxWidth="lg"
      >
        {receiptInvoice && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-success-bg)] border border-[var(--color-success-border)] text-[var(--color-success-ink)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-semibold text-[15px]">
                <CheckCircle2 className="w-5 h-5 shrink-0" strokeWidth={1.75} />
                <span>
                  تم حفظ الفاتورة <span className="num-tabular">{receiptInvoice.number}</span> بنجاح
                </span>
              </div>
              <Button
                variant="primary"
                size="sm"
                onClick={() => window.print()}
                leftIcon={<Printer className="w-4 h-4" strokeWidth={1.75} />}
              >
                طباعة الآن
              </Button>
            </div>

            <div
              id="printable-section"
              className="p-6 bg-white border border-[var(--color-line)] rounded-[var(--radius-control)] text-[var(--color-ink)] space-y-4"
              dir="rtl"
              lang="ar"
            >
              <div className="flex items-center justify-between border-b-2 border-[var(--color-ink)] pb-3">
                <div>
                  <h2 className="text-[18px] font-bold">{office?.name || AR_STRINGS.app.title}</h2>
                  <p className="text-[13px] text-[var(--color-muted)]">
                    {office?.city} · <span className="num-tabular">{office?.phone}</span>
                  </p>
                </div>
                <div className="text-left text-[13px]">
                  <div className="font-bold">إيصال مبيعات مباشر</div>
                  <div className="num-tabular font-bold text-[var(--color-primary-strong)]">
                    {receiptInvoice.number}
                  </div>
                  <div className="num-tabular text-[var(--color-muted)]">
                    {new Date(receiptInvoice.date).toLocaleString('en-GB')}
                  </div>
                </div>
              </div>

              <div className="flex justify-between text-[14px] bg-[var(--color-surface-subtle)] p-2.5 rounded-[8px]">
                <span>
                  العميل: <strong>{getPartyName(receiptInvoice.partyId)}</strong>
                </span>
                <span>
                  السداد:{' '}
                  <strong>{receiptInvoice.paymentMethod === 'cash' ? 'نقدي' : 'تحويل مصرفي'}</strong>
                </span>
              </div>

              <table className="w-full text-right text-[14px] border border-[var(--color-line)]">
                <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)]">
                  <tr>
                    <th scope="col" className="p-2">المادة</th>
                    <th scope="col" className="p-2 text-center">الكمية</th>
                    <th scope="col" className="p-2 text-left">السعر</th>
                    <th scope="col" className="p-2 text-left">المجموع</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]">
                  {receiptInvoice.lines.map((l, idx) => (
                    <tr key={`${l.productId}_${idx}`}>
                      <td className="p-2 font-medium">
                        {products.find((p) => p.id === l.productId)?.name || l.productId}
                      </td>
                      <td className="p-2 text-center num-tabular">{l.quantity}</td>
                      <td className="p-2 text-left num-tabular">{formatWesternInt(l.unitPrice)}</td>
                      <td className="p-2 text-left font-bold num-tabular">
                        {formatWesternInt(l.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="flex items-center justify-between pt-2 border-t border-[var(--color-line)] text-[16px] font-bold">
                <span>الإجمالي المستلم:</span>
                <span className="num-tabular text-[var(--color-primary-strong)]">
                  {formatWesternInt(receiptInvoice.total)} د.ع
                </span>
              </div>

              {receiptInvoice.qrToken && (
                <div className="pt-3 border-t border-[var(--color-line)] flex items-center justify-between gap-3">
                  <div className="text-[12px] text-[var(--color-muted)]">
                    <div className="font-semibold text-[var(--color-ink)]">
                      امسح الرمز للتحقق من الفاتورة
                    </div>
                    <div className="num-tabular">/verify/{receiptInvoice.qrToken}</div>
                  </div>
                  <QrCodeSvg
                    value={`${typeof window !== 'undefined' ? window.location.origin : ''}/verify/${receiptInvoice.qrToken}`}
                    size={76}
                  />
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <Button variant="secondary" onClick={() => setReceiptInvoice(null)}>
                {AR_STRINGS.pos.newSale}
              </Button>
              <Button
                variant="primary"
                onClick={() => window.print()}
                leftIcon={<Printer className="w-5 h-5" strokeWidth={1.75} />}
              >
                طباعة الإيصال
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
