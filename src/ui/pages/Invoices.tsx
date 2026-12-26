/**
 * src/ui/pages/Invoices.tsx
 * Clinical Ledger Sales & Purchase Invoices Screen:
 * - Fast single-screen New Sale / New Purchase form (no wizard) with keyboard-only flow:
 *   Enter advances across fields and appends a new line at the end; Ctrl/Cmd+Enter saves.
 * - Inline quick-add party ("عميل جديد" / "مورد جديد") for permitted roles
 * - FEFO batch display + "تغيير الدفعة" toggle (cost, profit, and batch controls hidden for Cashier)
 * - Inline stock shortage errors directly under the offending line
 * - Sticky summary bar + Unsaved changes ConfirmDialog + Post-save 3-button success state
 * - Full Invoice Detail Page with Tabs ("بنود الفاتورة" + role-restricted "القيود المحاسبية") & Void ConfirmDialog
 * - Unified List Pattern with error state, Drawer preview, and RTL A4 Print Modal
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Banknote,
  BookOpen,
  CalendarClock,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Eye,
  FileText,
  History,
  Package,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  ShoppingCart,
  Trash2,
  Wallet,
} from 'lucide-react';
import { addDaysToYmd, getTodayYmd } from '../../domain/advancedAccounting';
import {
  buildInvoiceOneLineSummary,
  buildPurchaseConsequence,
  buildSaleConsequence,
  buildVoidConsequence,
  computeUsualProductQty,
  detectDateDistanceWarning,
  detectSaleSoftWarnings,
  formatIqd,
} from '../../domain/simpleMode';
import {
  Account,
  InstallmentItem,
  InstallmentPlan,
  Invoice,
  Party,
  ProductStockInfo,
  Warehouse,
} from '../../domain/types';
import { services } from '../../services';
import { secureRandomId, secureRandomInt } from '../../utils/random';
import { useAuth } from '../context/AuthContext';
import { useNavigationIntent } from '../context/NavigationIntentContext';
import { useOffline } from '../context/OfflineContext';
import { useToast } from '../context/ToastContext';
import { useUiMode } from '../context/UiModeContext';
import { AR_STRINGS } from '../strings/ar';
import { MoneyText, formatWesternInt } from '../utils/formatMoney';
import { Button } from '../components/Button';
import { CollapsibleOptions } from '../components/CollapsibleOptions';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ConsequenceBox } from '../components/ConsequenceBox';
import { Column, DataTable, RowAction } from '../components/DataTable';
import { Input } from '../components/Input';
import { InvoiceScannerModal } from '../components/InvoiceScannerModal';
import { KeyboardHintBar } from '../components/KeyboardHintBar';
import { Modal } from '../components/Modal';
import { MoneyInput } from '../components/MoneyInput';
import { PageHeader } from '../components/PageHeader';
import { DangerZoneCard, SuccessCheckBadge } from '../components/PageStateCards';
import { QuantityInput } from '../components/QuantityInput';
import { SearchableSelect } from '../components/SearchableSelect';
import { SectionCard } from '../components/SectionCard';
import { SegmentedControl } from '../components/SegmentedControl';
import { Select } from '../components/Select';
import { TableSkeleton } from '../components/Skeletons';
import { KpiTile } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { StickyActionBar } from '../components/StickyActionBar';
import { Tabs, TabItem } from '../components/Tabs';
import { TermHelp } from '../components/TermHelp';
import { QrCodeSvg } from '../components/QrCodeSvg';
import { InvoicePrint, usePrint } from '../print';

type ViewMode = 'list' | 'new_sale' | 'new_purchase' | 'detail';

interface SaleDraftLine {
  uid: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  manualBatchId?: string;
  showBatchPicker?: boolean;
}

interface PurchaseDraftLine {
  uid: string;
  productId: string;
  lotNumber: string;
  expiryDate: string;
  quantity: number;
  purchasePrice: number;
  discount: number;
}

function makeUid(): string {
  return secureRandomId('line', '', 6);
}

function todayDateInput(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultExpiryInput(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 2);
  return d.toISOString().slice(0, 10);
}

function addMonthsFromToday(months: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

function makeClientOpId(prefix = 'op_inv'): string {
  return secureRandomId(prefix, '', 6);
}

export const Invoices: React.FC = () => {
  const { user, office } = useAuth();
  const { print } = usePrint();
  const { intent, consumeIntent, navigateWithIntent } = useNavigationIntent();
  const { isOnline, queueSaleOffline } = useOffline();
  const { showToast } = useToast();
  const { isSimple } = useUiMode();

  const isCashier = user?.role === 'cashier';
  const isReadOnly = user?.role === 'external_accountant';
  const canViewAccounting =
    user?.role === 'owner' || user?.role === 'accountant' || isReadOnly;
  const canCreateParty =
    (user?.role === 'owner' || user?.role === 'accountant') && !isReadOnly;

  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [activeTab, setActiveTab] = useState<'sales' | 'purchases' | 'installments'>('sales');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [installmentPlans, setInstallmentPlans] = useState<InstallmentPlan[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [products, setProducts] = useState<ProductStockInfo[]>([]);
  const [customers, setCustomers] = useState<Party[]>([]);
  const [suppliers, setSuppliers] = useState<Party[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);

  // Detail Page State
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [detailTab, setDetailTab] = useState<'lines' | 'payments' | 'journal' | 'history'>('lines');
  const [invoiceJournalEntries, setInvoiceJournalEntries] = useState<any[]>([]);
  const [loadingJournal, setLoadingJournal] = useState<boolean>(false);

  // Installment Plan Modals (NO CHEQUES)
  const [planInvoiceTarget, setPlanInvoiceTarget] = useState<Invoice | null>(null);
  const [planDownPayment, setPlanDownPayment] = useState<number>(0);
  const [planDownMethod, setPlanDownMethod] = useState<'cash' | 'transfer'>('cash');
  const [planCount, setPlanCount] = useState<number>(3);
  const [planIntervalDays, setPlanIntervalDays] = useState<number>(30);
  const [planFirstDueDate, setPlanFirstDueDate] = useState<string>(addDaysToYmd(getTodayYmd(), 30));
  const [planNotes, setPlanNotes] = useState<string>('');
  const [planFormError, setPlanFormError] = useState<string | null>(null);
  const [savingPlan, setSavingPlan] = useState<boolean>(false);

  const [installmentPayTarget, setInstallmentPayTarget] = useState<{
    plan: InstallmentPlan;
    item: InstallmentItem;
  } | null>(null);
  const [instPayAmount, setInstPayAmount] = useState<number>(0);
  const [instPayMethod, setInstPayMethod] = useState<'cash' | 'transfer'>('cash');
  const [instPayDate, setInstPayDate] = useState<string>(getTodayYmd());
  const [instPayMemo, setInstPayMemo] = useState<string>('');
  const [instPayError, setInstPayError] = useState<string | null>(null);
  const [payingInstallment, setPayingInstallment] = useState<boolean>(false);

  // Print & Void Dialog State
  const [isPrintModalOpen, setIsPrintModalOpen] = useState<boolean>(false);
  const [invoiceToPrint, setInvoiceToPrint] = useState<Invoice | null>(null);
  const [invoiceToVoid, setInvoiceToVoid] = useState<Invoice | null>(null);
  const [voidReason, setVoidReason] = useState<string>('');
  const [voiding, setVoiding] = useState<boolean>(false);
  const [showScannerModal, setShowScannerModal] = useState<boolean>(false);

  // ==========================================
  // New Sale / Purchase Form State
  // ==========================================
  const [formKind, setFormKind] = useState<'sale' | 'purchase'>('sale');
  const [formPartyId, setFormPartyId] = useState<string>('');
  const [formPartyError, setFormPartyError] = useState<string | undefined>(undefined);
  const [formDate, setFormDate] = useState<string>(todayDateInput());
  const [formDueDate, setFormDueDate] = useState<string>('');
  const [formWarehouseId, setFormWarehouseId] = useState<string>('');
  const [formPaymentMethod, setFormPaymentMethod] = useState<'cash' | 'transfer' | 'credit'>('cash');
  const [paymentChoice, setPaymentChoice] = useState<'full' | 'partial' | 'credit'>('full');
  const [paymentChannel, setPaymentChannel] = useState<'cash' | 'transfer'>('cash');
  const [partialPaidAmount, setPartialPaidAmount] = useState<number>(0);
  const [headerExtraOpen, setHeaderExtraOpen] = useState<boolean>(false);
  const [notesExtraOpen, setNotesExtraOpen] = useState<boolean>(false);
  const [inlinePartyExtraOpen, setInlinePartyExtraOpen] = useState<boolean>(false);
  const [warningConfirmed, setWarningConfirmed] = useState<boolean>(false);

  const [formDiscount, setFormDiscount] = useState<number>(0);
  const [formNotes, setFormNotes] = useState<string>('');

  const [saleLines, setSaleLines] = useState<SaleDraftLine[]>([]);
  const [purchaseLines, setPurchaseLines] = useState<PurchaseDraftLine[]>([]);
  const [lineErrors, setLineErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [savedSuccessInvoice, setSavedSuccessInvoice] = useState<Invoice | null>(null);
  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState<boolean>(false);

  const savingLockRef = useRef<boolean>(false);
  const opIdRef = useRef<string>(makeClientOpId('op_inv'));
  const voidLockRef = useRef<boolean>(false);

  // Inline quick-add customer/supplier
  const [showInlinePartyForm, setShowInlinePartyForm] = useState<boolean>(false);
  const [newPartyName, setNewPartyName] = useState<string>('');
  const [newPartyPhone, setNewPartyPhone] = useState<string>('');
  const [newPartyCity, setNewPartyCity] = useState<string>('بغداد');
  const [newPartyNameErr, setNewPartyNameErr] = useState<string | undefined>(undefined);
  const [newPartyPhoneErr, setNewPartyPhoneErr] = useState<string | undefined>(undefined);
  const [savingInlineParty, setSavingInlineParty] = useState<boolean>(false);

  // Keyboard flow refs per line UID
  const productRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const lotRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const expiryRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const qtyRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const priceRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const discountRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const loadData = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      setLoadError(null);
      const [invData, prodData, custData, suppData, whData, plansData] = await Promise.all([
        services.getInvoices(user, { kind: activeTab === 'purchases' ? 'purchase' : 'sale' }),
        services.getProducts(user),
        services.getParties(user, 'customer'),
        services.getParties(user, 'supplier'),
        services.getWarehouses(user),
        canViewAccounting ? services.getInstallmentPlans(user) : Promise.resolve([] as InstallmentPlan[]),
      ]);

      setInvoices(invData);
      setProducts(prodData);
      setCustomers(custData);
      setSuppliers(suppData);
      setWarehouses(whData);
      setInstallmentPlans(plansData);

      if (whData.length > 0 && !formWarehouseId) {
        const def = whData.find((w) => w.isDefault) || whData[0];
        setFormWarehouseId(def.id);
      }

      if (canViewAccounting) {
        try {
          const accs = await services.getAccounts(user);
          setAccounts(accs);
        } catch {
          setAccounts([]);
        }
      }
      return { invData, plansData };
    } catch (err: any) {
      const msg = err.message || 'تعذر تحميل الفواتير بسبب خطأ بالخدمة. أعد المحاولة.';
      setLoadError(msg);
      showToast(msg, 'error');
      return undefined;
    } finally {
      setLoading(false);
    }
  }, [user, activeTab, canViewAccounting]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const onSynced = () => {
      loadData();
    };
    window.addEventListener('app:offline-synced', onSynced);
    return () => window.removeEventListener('app:offline-synced', onSynced);
  }, [loadData]);

  const initNewForm = useCallback(
    (kind: 'sale' | 'purchase', currentProducts?: ProductStockInfo[], currentWhs?: Warehouse[]) => {
      const prods = currentProducts || products;
      const whs = currentWhs || warehouses;
      const defaultSaleParty =
        kind === 'sale'
          ? customers.find((c) => c.name === 'زبون نقدي')?.id || customers[0]?.id || ''
          : '';
      setFormKind(kind);
      setFormPartyId(defaultSaleParty);
      setFormPartyError(undefined);
      setFormDate(todayDateInput());
      setFormDueDate('');
      setPaymentChoice(kind === 'sale' ? 'full' : 'credit');
      setPaymentChannel('cash');
      setPartialPaidAmount(0);
      setFormPaymentMethod(kind === 'sale' ? 'cash' : 'credit');
      setHeaderExtraOpen(false);
      setNotesExtraOpen(false);
      setInlinePartyExtraOpen(false);
      setWarningConfirmed(false);
      setFormDiscount(0);
      setFormNotes('');
      setFormError(null);
      setLineErrors({});
      setSavedSuccessInvoice(null);
      setShowInlinePartyForm(false);
      setNewPartyName('');
      setNewPartyPhone('');
      setNewPartyCity('بغداد');
      setIsDirty(false);
      opIdRef.current = makeClientOpId(kind === 'sale' ? 'op_sale' : 'op_pur');

      if (whs.length > 0) {
        const def = whs.find((w) => w.isDefault) || whs[0];
        setFormWarehouseId(def.id);
      }

      const activeProds = prods.filter((p) => p.active);
      if (kind === 'sale') {
        setSaleLines([
          {
            uid: makeUid(),
            productId: activeProds[0]?.id || '',
            quantity: 1,
            unitPrice: activeProds[0]?.salePrice || 0,
            discount: 0,
          },
        ]);
      } else {
        setPurchaseLines([
          {
            uid: makeUid(),
            productId: activeProds[0]?.id || '',
            lotNumber: 'LOT-' + new Date().getFullYear() + '-' + secureRandomInt(100, 1000),
            expiryDate: defaultExpiryInput(),
            quantity: 10,
            purchasePrice: activeProds[0]?.purchasePrice || 5000,
            discount: 0,
          },
        ]);
      }
      setViewMode(kind === 'sale' ? 'new_sale' : 'new_purchase');
    },
    [products, warehouses, customers]
  );

  // Sync first default line & cash customer once data arrives if user opened new form before load
  useEffect(() => {
    if (viewMode === 'new_sale' && !formPartyId && customers.length > 0) {
      const defCust = customers.find((c) => c.name === 'زبون نقدي') || customers[0];
      if (defCust) setFormPartyId(defCust.id);
    }
    if (viewMode === 'new_sale' && saleLines.length > 0 && !saleLines[0].productId) {
      const activeProds = products.filter((p) => p.active);
      if (activeProds.length > 0) {
        setSaleLines((prev) =>
          prev.map((l, i) =>
            i === 0 ? { ...l, productId: activeProds[0].id, unitPrice: activeProds[0].salePrice } : l
          )
        );
      }
    }
    if (viewMode === 'new_purchase' && purchaseLines.length > 0 && !purchaseLines[0].productId) {
      const activeProds = products.filter((p) => p.active);
      if (activeProds.length > 0) {
        setPurchaseLines((prev) =>
          prev.map((l, i) =>
            i === 0
              ? { ...l, productId: activeProds[0].id, purchasePrice: activeProds[0].purchasePrice || 5000 }
              : l
          )
        );
      }
    }
  }, [viewMode, products, customers, formPartyId]);

  useEffect(() => {
    if (isSimple && detailTab === 'journal') {
      setDetailTab('lines');
    }
  }, [isSimple, detailTab]);

  // Handle cross-page navigation intent (from Dashboard, Topbar, or Mobile Quick Sheet)
  useEffect(() => {
    if (!intent || intent.target !== 'invoices') return;
    const consumed = consumeIntent('invoices');
    if (!consumed) return;

    if (consumed.subTab === 'purchases' && !isCashier) {
      setActiveTab('purchases');
    } else if (consumed.subTab === 'installments' && canViewAccounting) {
      setActiveTab('installments');
      setViewMode('list');
    } else if (consumed.subTab === 'sales') {
      setActiveTab('sales');
    }

    if (consumed.filter) {
      setStatusFilter(consumed.filter);
    }

    if (consumed.action === 'new_sale') {
      setActiveTab('sales');
      initNewForm('sale');
    } else if (consumed.action === 'new_purchase' && !isCashier) {
      setActiveTab('purchases');
      initNewForm('purchase');
    }
  }, [intent, consumeIntent, isCashier, canViewAccounting, initNewForm]);

  // Warn before browser tab unload if unsaved changes exist
  useEffect(() => {
    const inForm = viewMode === 'new_sale' || viewMode === 'new_purchase';
    if (!inForm || !isDirty || savedSuccessInvoice) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [viewMode, isDirty, savedSuccessInvoice]);

  const handleOpenDetails = async (inv: Invoice) => {
    if (!user) return;
    setSelectedInvoice(inv);
    setDetailTab('lines');
    setViewMode('detail');

    if (canViewAccounting) {
      setLoadingJournal(true);
      try {
        const allEntries = await services.getJournalEntries(user);
        setInvoiceJournalEntries(allEntries.filter((e) => e.refId === inv.id));
      } catch {
        setInvoiceJournalEntries([]);
      } finally {
        setLoadingJournal(false);
      }
    } else {
      setInvoiceJournalEntries([]);
    }
  };

  const handleRequestLeaveForm = () => {
    if (isDirty && !savedSuccessInvoice) {
      setShowUnsavedConfirm(true);
    } else {
      setViewMode('list');
      setSavedSuccessInvoice(null);
    }
  };

  const activePartiesList = formKind === 'sale' ? customers : suppliers;
  const allKnownParties = useMemo(() => [...customers, ...suppliers], [customers, suppliers]);

  const getPartyName = (partyId: string) =>
    allKnownParties.find((p) => p.id === partyId)?.name || 'جهة مسجلة';

  const getAccountLabel = (accountId: string) => {
    const acc = accounts.find((a) => a.id === accountId);
    return acc ? `${acc.code} — ${acc.name}` : accountId;
  };

  // Inline quick-add party handler
  const handleSaveInlineParty = async () => {
    if (!user) return;
    let valid = true;
    if (!newPartyName.trim()) {
      setNewPartyNameErr('اسم الجهة مطلوب؛ أدخل الاسم التجاري أو اسم المستشفى.');
      valid = false;
    } else {
      setNewPartyNameErr(undefined);
    }
    if (!newPartyPhone.trim() || newPartyPhone.trim().length < 7) {
      setNewPartyPhoneErr('رقم الهاتف مطلوب؛ أدخل رقم هاتف عراقي صحيح للتواصل والربط.');
      valid = false;
    } else {
      setNewPartyPhoneErr(undefined);
    }
    if (!valid) return;

    setSavingInlineParty(true);
    try {
      const created = await services.createParty(user, {
        kind: formKind === 'sale' ? 'customer' : 'supplier',
        name: newPartyName.trim(),
        phone: newPartyPhone.trim(),
        city: newPartyCity.trim() || 'بغداد',
        openingBalance: 0,
      });

      if (formKind === 'sale') {
        setCustomers((prev) => [created, ...prev]);
      } else {
        setSuppliers((prev) => [created, ...prev]);
      }
      setFormPartyId(created.id);
      setFormPartyError(undefined);
      setIsDirty(true);
      setShowInlinePartyForm(false);
      setNewPartyName('');
      setNewPartyPhone('');
      setNewPartyCity('بغداد');
      showToast(
        formKind === 'sale'
          ? 'تم حفظ العميل الجديد واختياره في الفاتورة'
          : 'تم حفظ المورد الجديد واختياره في الفاتورة',
        'success'
      );
    } catch (err: any) {
      showToast(err.message || 'تعذر حفظ بيانات الجهة الجديدة.', 'error');
    } finally {
      setSavingInlineParty(false);
    }
  };

  // Line helpers
  const appendSaleLine = (focusNewProduct = false) => {
    const newUid = makeUid();
    const activeProds = products.filter((p) => p.active);
    const defaultProd = activeProds[0];
    setSaleLines((prev) => [
      ...prev,
      {
        uid: newUid,
        productId: defaultProd?.id || '',
        quantity: 1,
        unitPrice: defaultProd?.salePrice || 0,
        discount: 0,
      },
    ]);
    setIsDirty(true);
    if (focusNewProduct) {
      requestAnimationFrame(() => {
        productRefs.current[newUid]?.focus();
      });
    }
  };

  const appendPurchaseLine = (focusNewProduct = false) => {
    const newUid = makeUid();
    const activeProds = products.filter((p) => p.active);
    const defaultProd = activeProds[0];
    setPurchaseLines((prev) => [
      ...prev,
      {
        uid: newUid,
        productId: defaultProd?.id || '',
        lotNumber: 'LOT-' + new Date().getFullYear() + '-' + secureRandomInt(100, 1000),
        expiryDate: defaultExpiryInput(),
        quantity: 10,
        purchasePrice: defaultProd?.purchasePrice || 5000,
        discount: 0,
      },
    ]);
    setIsDirty(true);
    if (focusNewProduct) {
      requestAnimationFrame(() => {
        productRefs.current[newUid]?.focus();
      });
    }
  };

  // FEFO batch helper for sale line
  const getFefoSummaryForLine = (line: SaleDraftLine, prod?: ProductStockInfo) => {
    if (!prod) return { chosenBatch: null, availableBatches: [], availableQty: 0 };
    const positiveBatches = [...prod.batches]
      .filter((b) => b.quantityOnHand > 0)
      .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());

    if (line.manualBatchId) {
      const manual = prod.batches.find((b) => b.id === line.manualBatchId) || null;
      return {
        chosenBatch: manual,
        availableBatches: positiveBatches,
        availableQty: manual ? manual.quantityOnHand : 0,
      };
    }
    return {
      chosenBatch: positiveBatches[0] || null,
      availableBatches: positiveBatches,
      availableQty: prod.quantityOnHand,
    };
  };

  // Compute totals for active form
  const formTotals = useMemo(() => {
    const computePaid = (netTotal: number) => {
      if (paymentChoice === 'full') return netTotal;
      if (paymentChoice === 'credit') return 0;
      return Math.max(0, Math.min(netTotal, Math.round(partialPaidAmount || 0)));
    };
    const computeEffectiveMethod = (paid: number, netTotal: number): 'cash' | 'transfer' | 'credit' => {
      if (paymentChoice === 'credit' || paid === 0) return 'credit';
      if (paid >= netTotal) return paymentChannel;
      return 'credit';
    };

    if (formKind === 'sale') {
      const grossLines = saleLines.reduce((s, l) => s + Math.round(l.quantity * l.unitPrice), 0);
      const lineDiscSum = saleLines.reduce((s, l) => s + Math.round(l.discount || 0), 0);
      const subtotalAfterLineDisc = saleLines.reduce(
        (s, l) => s + Math.max(0, Math.round(l.quantity * l.unitPrice) - Math.round(l.discount || 0)),
        0
      );
      const totalDiscount = lineDiscSum + Math.round(formDiscount || 0);
      const netTotal = Math.max(0, subtotalAfterLineDisc - Math.round(formDiscount || 0));
      const paid = computePaid(netTotal);
      const remaining = Math.max(0, netTotal - paid);
      const effectiveMethod = computeEffectiveMethod(paid, netTotal);
      return { grossLines, subtotalAfterLineDisc, totalDiscount, netTotal, paid, remaining, effectiveMethod };
    }

    const grossLines = purchaseLines.reduce(
      (s, l) => s + Math.round(l.quantity * l.purchasePrice),
      0
    );
    const lineDiscSum = purchaseLines.reduce((s, l) => s + Math.round(l.discount || 0), 0);
    const subtotalAfterLineDisc = purchaseLines.reduce(
      (s, l) =>
        s + Math.max(0, Math.round(l.quantity * l.purchasePrice) - Math.round(l.discount || 0)),
      0
    );
    const totalDiscount = lineDiscSum + Math.round(formDiscount || 0);
    const netTotal = Math.max(0, subtotalAfterLineDisc - Math.round(formDiscount || 0));
    const paid = computePaid(netTotal);
    const remaining = Math.max(0, netTotal - paid);
    const effectiveMethod = computeEffectiveMethod(paid, netTotal);
    return { grossLines, subtotalAfterLineDisc, totalDiscount, netTotal, paid, remaining, effectiveMethod };
  }, [formKind, saleLines, purchaseLines, formDiscount, paymentChoice, paymentChannel, partialPaidAmount]);

  const activeSoftWarnings = useMemo(() => {
    const today = getTodayYmd();
    if (formKind === 'sale') {
      return detectSaleSoftWarnings({
        dateYmd: formDate,
        todayYmd: today,
        grossLinesSubtotal: formTotals.grossLines,
        totalDiscount: formTotals.totalDiscount,
        lines: saleLines.map((l) => {
          const prod = products.find((p) => p.id === l.productId);
          return {
            productName: prod?.name || 'المادة',
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discount: l.discount,
            avgCost: prod?.avgCost || 0,
            usualQty: l.productId ? computeUsualProductQty(l.productId, invoices) : 0,
          };
        }),
      });
    }
    const dw = detectDateDistanceWarning(formDate, today);
    return dw ? [dw] : [];
  }, [formKind, formDate, formTotals.grossLines, formTotals.totalDiscount, saleLines, products, invoices]);

  const warningsSig = activeSoftWarnings.map((w) => `${w.key}:${w.messageArabic}`).join('|');
  useEffect(() => {
    setWarningConfirmed(false);
  }, [warningsSig]);

  const activeConsequence = useMemo(() => {
    if (formKind === 'sale') {
      return buildSaleConsequence({
        partyName: formPartyId ? getPartyName(formPartyId) : 'الزبون',
        netTotal: formTotals.netTotal,
        paidAmount: formTotals.paid,
        paymentMethod: formTotals.effectiveMethod,
        paidChannel: paymentChannel,
        lines: saleLines
          .filter((l) => l.productId && l.quantity > 0)
          .map((l) => {
            const prod = products.find((p) => p.id === l.productId);
            const { chosenBatch } = getFefoSummaryForLine(l, prod);
            return {
              productName: prod?.name || 'المادة',
              unit: prod?.unit || 'وحدة',
              quantity: l.quantity,
              lotNumber: chosenBatch?.lotNumber,
              expiryDate: chosenBatch?.expiryDate,
              unitCost: prod?.avgCost || prod?.purchasePrice || 0,
            };
          }),
      });
    }
    const whName = warehouses.find((w) => w.id === formWarehouseId)?.name || 'المستودع';
    return buildPurchaseConsequence({
      supplierName: formPartyId ? getPartyName(formPartyId) : 'المورد',
      warehouseName: whName,
      netTotal: formTotals.netTotal,
      paidAmount: formTotals.paid,
      paymentMethod: formTotals.effectiveMethod,
      paidChannel: paymentChannel,
      lines: purchaseLines
        .filter((l) => l.productId && l.quantity > 0)
        .map((l) => {
          const prod = products.find((p) => p.id === l.productId);
          return {
            productName: prod?.name || 'المادة',
            unit: prod?.unit || 'وحدة',
            quantity: l.quantity,
          };
        }),
    });
  }, [
    formKind,
    formPartyId,
    formTotals,
    paymentChannel,
    saleLines,
    purchaseLines,
    products,
    warehouses,
    formWarehouseId,
    allKnownParties,
  ]);

  const handleSaveInvoice = async (shouldPrintAfter = false) => {
    if (!user || savingLockRef.current || submitting) return;
    setFormError(null);
    setLineErrors({});

    if (formKind === 'purchase' && (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine))) {
      setFormError(AR_STRINGS.offline.purchaseRequiresOnline);
      return;
    }

    if (!formPartyId) {
      const msg =
        formKind === 'sale'
          ? 'تعذر حفظ الفاتورة لأن العميل غير محدد. اختر العميل أو أضف عميلاً جديداً ثم أعد الحفظ.'
          : 'تعذر حفظ الفاتورة لأن المورد غير محدد. اختر المورد ثم أعد الحفظ.';
      setFormPartyError(msg);
      setFormError(msg);
      return;
    }

    if (paymentChoice === 'partial' && (partialPaidAmount <= 0 || partialPaidAmount >= formTotals.netTotal)) {
      setFormError(
        `عند اختيار الدفع الجزئي يجب إدخال مبلغ مستلم/مدفوع أكبر من 0 وأقل من ${formatIqd(
          formTotals.netTotal
        )}، أو اختر الدفع الكامل / الآجل.`
      );
      return;
    }

    if (activeSoftWarnings.length > 0 && !warningConfirmed) {
      setFormError('توجد ملاحظة أمان على الفاتورة. راجع التنبيه بالأسفل وضع علامة "متأكد، احفظ" للمتابعة.');
      return;
    }

    const isoDate = formDate ? new Date(`${formDate}T12:00:00.000Z`).toISOString() : new Date().toISOString();

    if (formKind === 'sale') {
      if (saleLines.length === 0) {
        setFormError('تعذر حفظ فاتورة البيع لعدم وجود بنود. أضف مادة طبية واحدة على الأقل.');
        return;
      }

      // Validate lines locally for clear field errors
      const nextLineErrors: Record<string, string> = {};
      for (const l of saleLines) {
        if (!l.productId) {
          nextLineErrors[l.uid] = 'اختر المادة الطبية لهذا السطر قبل الحفظ.';
        } else if (!l.quantity || l.quantity <= 0) {
          nextLineErrors[l.uid] = 'الكمية يجب أن تكون 1 على الأقل.';
        }
      }
      if (Object.keys(nextLineErrors).length > 0) {
        setLineErrors(nextLineErrors);
        setFormError('تعذر حفظ الفاتورة لوجود أخطاء في أحد البنود. راجع التنبيهات أسفل الأسطر.');
        return;
      }

      const offlinePayload = {
        date: isoDate,
        partyId: formPartyId,
        paymentMethod: formTotals.effectiveMethod,
        invoiceDiscount: Math.round(formDiscount || 0),
        notes: formNotes.trim(),
        lines: saleLines.map((l) => ({
          productId: l.productId,
          quantity: Math.round(l.quantity),
          unitPrice: Math.round(l.unitPrice),
          discount: Math.round(l.discount || 0),
          manualBatchId: !isCashier ? l.manualBatchId || undefined : undefined,
        })),
      };

      const offlineNow = !isOnline || (typeof navigator !== 'undefined' && !navigator.onLine);
      if (offlineNow) {
        savingLockRef.current = true;
        try {
          setSubmitting(true);
          await queueSaleOffline(
            offlinePayload,
            `فاتورة بيع — ${getPartyName(formPartyId)} (${formatWesternInt(
              formTotals.netTotal
            )} د.ع)`
          );
          showToast(AR_STRINGS.offline.queuedSaleToast, 'info');
          opIdRef.current = makeClientOpId('op_sale');
          setIsDirty(false);
          setActiveTab('sales');
          setViewMode('list');
        } catch (err: any) {
          setFormError(err.message || 'تعذر حفظ الفاتورة في قائمة الانتظار المحلية.');
        } finally {
          setSubmitting(false);
          savingLockRef.current = false;
        }
        return;
      }

      savingLockRef.current = true;
      try {
        setSubmitting(true);
        const created = await services.createSaleInvoice(user, {
          ...offlinePayload,
          paidAmount: formTotals.paid,
          paidChannel: paymentChannel,
          clientOpId: opIdRef.current,
        });

        opIdRef.current = makeClientOpId('op_sale');
        showToast(AR_STRINGS.invoices.saleCreatedSuccess, 'success');
        setIsDirty(false);
        setActiveTab('sales');
        setSavedSuccessInvoice(created);
        if (typeof window !== 'undefined') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
          document.querySelector('main')?.scrollTo?.({ top: 0, behavior: 'smooth' });
        }
        await loadData();

        if (shouldPrintAfter) {
          setInvoiceToPrint(created);
          setIsPrintModalOpen(true);
        }
      } catch (err: any) {
        const msg = err.message || 'تعذر حفظ فاتورة البيع. راجع الكميات والبيانات وحاول مجدداً.';
        setFormError(msg);
        if (err.code === 'INSUFFICIENT_STOCK' || err.code === 'NEGATIVE_STOCK_BLOCKED') {
          const matchedErrors: Record<string, string> = {};
          for (const l of saleLines) {
            const prod = products.find((p) => p.id === l.productId);
            if (prod && msg.includes(prod.name)) {
              matchedErrors[l.uid] = msg;
            }
          }
          if (Object.keys(matchedErrors).length === 0 && saleLines[0]) {
            matchedErrors[saleLines[0].uid] = msg;
          }
          setLineErrors(matchedErrors);
        }
      } finally {
        setSubmitting(false);
        savingLockRef.current = false;
      }
      return;
    }

    // Purchase Invoice Save (Online ONLY — offline mode is for sales & stock counts ONLY)
    if (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      setFormError(AR_STRINGS.offline.purchaseRequiresOnline);
      return;
    }
    if (!formWarehouseId) {
      setFormError('تعذر حفظ فاتورة الشراء لعدم تحديد المستودع المستلم. اختر المستودع.');
      return;
    }
    if (purchaseLines.length === 0) {
      setFormError('تعذر حفظ فاتورة الشراء لعدم وجود بنود. أضف مادة طبية واحدة على الأقل.');
      return;
    }

    const nextPurchaseErrs: Record<string, string> = {};
    for (const l of purchaseLines) {
      if (!l.productId) {
        nextPurchaseErrs[l.uid] = 'اختر المادة الطبية لهذا السطر.';
      } else if (!l.lotNumber.trim()) {
        nextPurchaseErrs[l.uid] = 'رقم الوجبة مطلوب لتتبع الصلاحية.';
      } else if (!l.expiryDate) {
        nextPurchaseErrs[l.uid] = 'تاريخ الانتهاء مطلوب.';
      } else if (!l.quantity || l.quantity <= 0) {
        nextPurchaseErrs[l.uid] = 'الكمية يجب أن تكون أكبر من صفر.';
      }
    }
    if (Object.keys(nextPurchaseErrs).length > 0) {
      setLineErrors(nextPurchaseErrs);
      setFormError('تعذر حفظ فاتورة الشراء لعدم إكمال حقول الوجبة أو الكمية.');
      return;
    }

    savingLockRef.current = true;
    try {
      setSubmitting(true);
      const created = await services.createPurchaseInvoice(user, {
        date: isoDate,
        partyId: formPartyId,
        warehouseId: formWarehouseId,
        paymentMethod: formTotals.effectiveMethod,
        paidAmount: formTotals.paid,
        paidChannel: paymentChannel,
        invoiceDiscount: Math.round(formDiscount || 0),
        notes: formNotes.trim(),
        dueDate: formTotals.remaining > 0 && formDueDate ? formDueDate : undefined,
        clientOpId: opIdRef.current,
        lines: purchaseLines.map((l) => ({
          productId: l.productId,
          lotNumber: l.lotNumber.trim(),
          expiryDate: l.expiryDate,
          quantity: Math.round(l.quantity),
          purchasePrice: Math.round(l.purchasePrice),
          discount: Math.round(l.discount || 0),
        })),
      });

      opIdRef.current = makeClientOpId('op_pur');
      showToast(AR_STRINGS.invoices.purchaseCreatedSuccess, 'success');
      setIsDirty(false);
      setActiveTab('purchases');
      setSavedSuccessInvoice(created);
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        document.querySelector('main')?.scrollTo?.({ top: 0, behavior: 'smooth' });
      }
      await loadData();

      if (shouldPrintAfter) {
        setInvoiceToPrint(created);
        setIsPrintModalOpen(true);
      }
    } catch (err: any) {
      setFormError(err.message || 'تعذر حفظ فاتورة الشراء. راجع رقم الوجبة والصلاحية.');
    } finally {
      setSubmitting(false);
      savingLockRef.current = false;
    }
  };

  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSaveInvoice(false);
    }
  };

  const handleConfirmVoid = async () => {
    if (!user || !invoiceToVoid || voidLockRef.current || voiding) return;
    voidLockRef.current = true;
    try {
      setVoiding(true);
      const updated = await services.voidInvoice(
        user,
        invoiceToVoid.id,
        voidReason.trim() || 'تم الإلغاء بطلب من الإدارة'
      );
      showToast(AR_STRINGS.invoices.voidSuccess, 'success');
      setInvoiceToVoid(null);
      setVoidReason('');
      if (selectedInvoice?.id === updated.id) {
        await handleOpenDetails(updated);
      }
      loadData();
    } catch (err: any) {
      showToast(err.message || 'تعذر إلغاء الفاتورة.', 'error');
    } finally {
      setVoiding(false);
      voidLockRef.current = false;
    }
  };

  const openCreatePlanModal = (inv: Invoice) => {
    setPlanInvoiceTarget(inv);
    setPlanDownPayment(0);
    setPlanDownMethod('cash');
    setPlanCount(3);
    setPlanIntervalDays(30);
    setPlanFirstDueDate(addDaysToYmd(getTodayYmd(), 30));
    setPlanNotes('');
    setPlanFormError(null);
  };

  const handleCreateInstallmentPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !planInvoiceTarget) return;
    setPlanFormError(null);
    try {
      setSavingPlan(true);
      await services.createInstallmentPlan(user, {
        invoiceId: planInvoiceTarget.id,
        downPayment: Math.round(planDownPayment || 0),
        downPaymentMethod: planDownMethod,
        count: Math.round(planCount || 1),
        intervalDays: Math.round(planIntervalDays || 30),
        firstDueDate: planFirstDueDate,
        notes: planNotes.trim() || undefined,
      });
      showToast('تم إنشاء خطة التقسيط (بدون صكوك) وجدولة الأقساط بنجاح.', 'success');
      const targetId = planInvoiceTarget.id;
      setPlanInvoiceTarget(null);
      const loaded = await loadData();
      if (selectedInvoice?.id === targetId && loaded) {
        const refreshedInv = loaded.invData.find((i) => i.id === targetId);
        if (refreshedInv) await handleOpenDetails(refreshedInv);
      }
    } catch (err: any) {
      setPlanFormError(err.message || 'تعذر إنشاء خطة التقسيط.');
    } finally {
      setSavingPlan(false);
    }
  };

  const openPayInstallmentModal = (plan: InstallmentPlan, item: InstallmentItem) => {
    const itemRemaining = Math.max(0, item.amount - item.paidAmount);
    setInstallmentPayTarget({ plan, item });
    setInstPayAmount(itemRemaining);
    setInstPayMethod('cash');
    setInstPayDate(getTodayYmd());
    setInstPayMemo('');
    setInstPayError(null);
  };

  const handlePayInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !installmentPayTarget) return;
    setInstPayError(null);
    if (!instPayAmount || instPayAmount <= 0) {
      setInstPayError('أدخل مبلغ السداد أكبر من صفر.');
      return;
    }

    try {
      setPayingInstallment(true);
      const { plan } = installmentPayTarget;
      await services.payInstallment(user, {
        planId: plan.id,
        installmentId: installmentPayTarget.item.id,
        amount: Math.round(instPayAmount),
        method: instPayMethod,
        date: instPayDate ? new Date(`${instPayDate}T12:00:00`).toISOString() : new Date().toISOString(),
        memo: instPayMemo.trim() || undefined,
      });
      showToast('تم سداد القسط وتحديث رصيد الفاتورة والقيود بنجاح.', 'success');
      const targetInvId = plan.invoiceId;
      setInstallmentPayTarget(null);
      const loaded = await loadData();
      if (selectedInvoice?.id === targetInvId && loaded) {
        const refreshedInv = loaded.invData.find((i) => i.id === targetInvId);
        if (refreshedInv) await handleOpenDetails(refreshedInv);
      }
    } catch (err: any) {
      setInstPayError(err.message || 'تعذر تسديد القسط.');
    } finally {
      setPayingInstallment(false);
    }
  };

  const filteredInvoices = useMemo(() => {
    if (statusFilter === 'all') return invoices;
    if (statusFilter === 'posted') return invoices.filter((i) => i.status === 'posted');
    if (statusFilter === 'void') return invoices.filter((i) => i.status === 'void');
    if (statusFilter === 'unpaid')
      return invoices.filter((i) => i.status !== 'void' && i.total - i.paid > 0);
    return invoices;
  }, [invoices, statusFilter]);

  const columns: Column<Invoice>[] = [
    {
      key: 'number',
      header: AR_STRINGS.invoices.invoiceNumber,
      sortable: true,
      alwaysVisible: true,
      mobilePriority: 1,
      searchValue: (item) => `${item.number} ${getPartyName(item.partyId)}`,
      render: (item) => (
        <div>
          <span className="num-tabular font-semibold text-[var(--color-ink)] block">
            {item.number}
          </span>
          <span className="text-[13px] text-[var(--color-muted)] block md:hidden truncate max-w-[200px]">
            {getPartyName(item.partyId)}
          </span>
        </div>
      ),
    },
    {
      key: 'partyId',
      header: AR_STRINGS.invoices.party,
      alwaysVisible: true,
      mobilePriority: 'hide',
      searchValue: (item) => getPartyName(item.partyId),
      render: (item) => (
        <span className="font-medium text-[var(--color-ink)]">{getPartyName(item.partyId)}</span>
      ),
    },
    {
      key: 'date',
      header: 'التاريخ',
      sortable: true,
      mobilePriority: 'hide',
      searchValue: (item) => item.date.slice(0, 10),
      render: (item) => (
        <span className="text-[14px] text-[var(--color-muted)] num-tabular whitespace-nowrap">
          {new Date(item.date).toLocaleDateString('ar-IQ')}
        </span>
      ),
    },
    {
      key: 'total',
      header: AR_STRINGS.invoices.total,
      sortable: true,
      alwaysVisible: true,
      align: 'left',
      mobilePriority: 2,
      render: (item) => {
        const rem = Math.max(0, item.total - item.paid);
        const showRem = item.status !== 'void' && rem > 0;
        return (
          <div className="text-left">
            <MoneyText amount={item.total} size="md" />
            {showRem && (
              <span className="block text-[12px] font-semibold text-[var(--color-warning-ink)] num-tabular">
                متبقي: {formatWesternInt(rem)} د.ع
              </span>
            )}
          </div>
        );
      },
    },
    ...(!isSimple
      ? [
          {
            key: 'remaining',
            header: AR_STRINGS.invoices.remaining,
            align: 'left' as const,
            mobilePriority: 'hide' as const,
            defaultHidden: true,
            render: (item: Invoice) => {
              const rem = Math.max(0, item.total - item.paid);
              return (
                <MoneyText
                  amount={rem}
                  size="sm"
                  tone={item.status !== 'void' && rem > 0 ? 'warning' : 'muted'}
                />
              );
            },
          },
          {
            key: 'paymentMethod',
            header: AR_STRINGS.invoices.paymentMethod,
            mobilePriority: 'hide' as const,
            defaultHidden: true,
            render: (item: Invoice) => (
              <span className="text-[13px] font-semibold text-[var(--color-muted)]">
                {item.paymentMethod === 'cash'
                  ? 'نقدي'
                  : item.paymentMethod === 'transfer'
                  ? 'تحويل'
                  : 'آجل'}
              </span>
            ),
          },
        ]
      : []),
    {
      key: 'status',
      header: AR_STRINGS.invoices.status,
      alwaysVisible: true,
      mobilePriority: 'status',
      render: (item) =>
        item.status === 'void' ? (
          <StatusBadge variant="danger" size="sm">
            {AR_STRINGS.invoices.statusVoid}
          </StatusBadge>
        ) : item.total - item.paid > 0 ? (
          <StatusBadge variant="warning" size="sm">
            غير مسددة
          </StatusBadge>
        ) : (
          <StatusBadge variant="success" size="sm">
            {AR_STRINGS.invoices.statusPosted}
          </StatusBadge>
        ),
    },
  ];

  const getPrimaryRowAction = (item: Invoice): RowAction<Invoice> => ({
    key: 'details',
    label: 'عرض',
    icon: <Eye className="w-4 h-4" strokeWidth={1.75} />,
    onClick: () => handleOpenDetails(item),
  });

  const getRowActions = (item: Invoice): RowAction<Invoice>[] => [
    {
      key: 'print',
      label: 'طباعة الفاتورة',
      icon: <Printer className="w-4 h-4" strokeWidth={1.75} />,
      onClick: () => {
        setInvoiceToPrint(item);
        setIsPrintModalOpen(true);
      },
    },
    {
      key: 'void',
      label: AR_STRINGS.invoices.voidInvoice,
      icon: <Ban className="w-4 h-4" strokeWidth={1.75} />,
      variant: 'danger',
      hidden: (row) => isCashier || isReadOnly || row.status === 'void',
      onClick: () => {
        setVoidReason('');
        setInvoiceToVoid(item);
      },
    },
  ];

  const partyOptions = activePartiesList.map((p) => ({
    value: p.id,
    label: `${p.name} (${p.city})`,
    meta: p.phone,
  }));

  const productSearchOptions = products
    .filter((p) => p.active)
    .map((p) => ({
      value: p.id,
      label: p.name,
      meta: `المتاح: ${p.quantityOnHand} ${p.unit} · ${formatWesternInt(
        formKind === 'sale' ? p.salePrice : p.purchasePrice
      )} د.ع`,
    }));

  // ==========================================
  // RENDER SUB-VIEWS
  // ==========================================
  const renderFormView = () => {
    if (savedSuccessInvoice) {
      return (
        <div className="max-w-2xl mx-auto py-8" dir="rtl">
          <div className="clinical-card p-6 sm:p-8 text-center space-y-5">
            <SuccessCheckBadge size="lg" className="mx-auto" />

            <div className="space-y-1.5">
              <h1 className="clinical-heading-1">
                {savedSuccessInvoice.kind === 'sale'
                  ? 'تم حفظ فاتورة البيع بنجاح'
                  : 'تم حفظ فاتورة الشراء بنجاح'}
              </h1>
              <p className="text-[16px] text-[var(--color-muted)]">
                رقم الفاتورة المعتمد:{' '}
                <span className="num-tabular font-bold text-[var(--color-ink)]">
                  {savedSuccessInvoice.number}
                </span>
              </p>
            </div>

            <div className="p-4 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] flex flex-wrap items-center justify-around gap-4 text-[15px]">
              <div>
                <span className="text-[var(--color-muted)] block text-[14px]">الجهة</span>
                <span className="font-semibold text-[var(--color-ink)]">
                  {getPartyName(savedSuccessInvoice.partyId)}
                </span>
              </div>
              <div>
                <span className="text-[var(--color-muted)] block text-[14px]">صافي الفاتورة</span>
                <MoneyText amount={savedSuccessInvoice.total} size="lg" tone="primary" />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Button
                variant="primary"
                onClick={() => {
                  setInvoiceToPrint(savedSuccessInvoice);
                  setIsPrintModalOpen(true);
                }}
                leftIcon={<Printer className="w-5 h-5" strokeWidth={1.75} />}
              >
                طباعة
              </Button>
              <Button
                variant="secondary"
                onClick={() => initNewForm(savedSuccessInvoice.kind)}
                leftIcon={<Plus className="w-5 h-5" strokeWidth={1.75} />}
              >
                فاتورة جديدة
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  const inv = savedSuccessInvoice;
                  setSavedSuccessInvoice(null);
                  handleOpenDetails(inv);
                }}
                leftIcon={<Eye className="w-5 h-5" strokeWidth={1.75} />}
              >
                فتح
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSaveInvoice(false);
        }}
        onKeyDown={handleFormKeyDown}
        className="space-y-5 pb-28 xl:pb-8"
        dir="rtl"
        noValidate
      >
        <PageHeader
          title={
            formKind === 'sale'
              ? isCashier
                ? 'فاتورة بيع سريعة'
                : 'إنشاء فاتورة بيع'
              : 'إنشاء فاتورة شراء'
          }
          summary={
            isCashier
              ? 'ابحث عن المادة الطبية وأدخل الكمية؛ ينقلك Enter للسطر التالي و Ctrl+Enter للحفظ.'
              : 'شاشة إدخال سريعة بعمودين مع ملخص فوري للمبالغ وأثر الفاتورة قبل الحفظ.'
          }
          breadcrumbs={[
            { label: AR_STRINGS.invoices.title, onClick: handleRequestLeaveForm },
            { label: formKind === 'sale' ? 'فاتورة بيع جديدة' : 'فاتورة شراء جديدة' },
          ]}
          secondaryActions={
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleRequestLeaveForm}
                leftIcon={<ArrowRight className="w-4 h-4" strokeWidth={1.75} />}
              >
                رجوع
              </Button>
              {!isCashier && formKind === 'purchase' && !isReadOnly && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowScannerModal(true)}
                  leftIcon={<Camera className="w-4 h-4" strokeWidth={1.75} />}
                >
                  {AR_STRINGS.scanner.openButton}
                </Button>
              )}
              {!isCashier && (
                <SegmentedControl
                  ariaLabel="نوع الفاتورة"
                  value={formKind}
                  onChange={(v) => {
                    const nextKind = v as 'sale' | 'purchase';
                    if (formKind !== nextKind) initNewForm(nextKind);
                  }}
                  options={[
                    { value: 'sale', label: 'فاتورة بيع' },
                    { value: 'purchase', label: 'فاتورة شراء' },
                  ]}
                />
              )}
            </>
          }
        />

        {formError && (
          <div
            role="alert"
            className="p-4 bg-danger-bg border border-danger-border rounded-[var(--radius-control)] text-[14px] font-semibold text-danger-ink flex items-start gap-2.5"
          >
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
            <span>{formError}</span>
          </div>
        )}

        {/* Two-column Clinical Ledger Entry Layout */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Start side (Right in RTL): Party + Payment Choice + Lines + Extra */}
          <div className="xl:col-span-8 space-y-5 min-w-0">
            {/* Section 1: Party, 3 Large Payment Choice Cards & Smart Defaults */}
            <section className="clinical-card p-5 space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            {/* Customer / Supplier + inline add */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-semibold text-[var(--color-ink)]">
                  {formKind === 'sale' ? 'الزبون / المستشفى' : 'المورد / الشركة'}{' '}
                  <span className="text-[var(--color-danger-ink)]" aria-hidden="true">
                    *
                  </span>
                </span>
                {canCreateParty && (
                  <button
                    type="button"
                    onClick={() => setShowInlinePartyForm((prev) => !prev)}
                    className="text-[14px] font-semibold text-[var(--color-primary-strong)] hover:underline cursor-pointer clinical-focus rounded px-1.5 py-0.5 min-h-[32px]"
                  >
                    {showInlinePartyForm
                      ? 'إغلاق الإضافة'
                      : formKind === 'sale'
                      ? '+ زبون جديد'
                      : '+ مورد جديد'}
                  </button>
                )}
              </div>

              <SearchableSelect
                ariaLabel={formKind === 'sale' ? 'الزبون أو المستشفى' : 'المورد أو الشركة'}
                value={formPartyId}
                onChange={(v) => {
                  setFormPartyId(v);
                  setFormPartyError(undefined);
                  setIsDirty(true);
                }}
                onBlur={() => {
                  if (!formPartyId) {
                    setFormPartyError(
                      formKind === 'sale'
                        ? 'اختيار الزبون مطلوب لحساب المبالغ.'
                        : 'اختيار المورد مطلوب لتوثيق المشتريات.'
                    );
                  }
                }}
                error={formPartyError}
                options={partyOptions}
                placeholder={formKind === 'sale' ? 'اختر الزبون أو المستشفى...' : 'اختر المورد...'}
                searchPlaceholder="اكتب الاسم أو رقم الهاتف..."
                size={isCashier ? 'lg' : 'md'}
                required
              />
            </div>

            <div className="space-y-2.5 md:col-span-2">
              <span className="block text-[14px] font-semibold text-ink">
                طريقة الاستلام / الدفع
              </span>
              <div
                role="group"
                aria-label="اختيار حالة الدفع"
                className="grid grid-cols-1 sm:grid-cols-3 gap-3"
              >
                {(formKind === 'sale'
                  ? [
                      {
                        value: 'full' as const,
                        label: 'استلمت المبلغ كاملاً',
                        hint: 'نقداً أو بتحويل مصرفي',
                        icon: <Wallet className="w-5 h-5" strokeWidth={1.75} />,
                      },
                      {
                        value: 'partial' as const,
                        label: 'استلمت جزءاً',
                        hint: 'دفعة أولى والباقي ذمة',
                        icon: <CreditCard className="w-5 h-5" strokeWidth={1.75} />,
                      },
                      {
                        value: 'credit' as const,
                        label: 'آجل (على الحساب)',
                        hint: 'يُسجل بالكامل كرصيد للتحصيل',
                        icon: <Clock className="w-5 h-5" strokeWidth={1.75} />,
                      },
                    ]
                  : [
                      {
                        value: 'full' as const,
                        label: 'دفعت المبلغ كاملاً',
                        hint: 'نقداً أو بتحويل مصرفي',
                        icon: <Wallet className="w-5 h-5" strokeWidth={1.75} />,
                      },
                      {
                        value: 'partial' as const,
                        label: 'دفعت جزءاً',
                        hint: 'دفعة أولى والباقي للمورد',
                        icon: <CreditCard className="w-5 h-5" strokeWidth={1.75} />,
                      },
                      {
                        value: 'credit' as const,
                        label: 'آجل (على الحساب)',
                        hint: 'يُسجل بالكامل كدين للمورد',
                        icon: <Clock className="w-5 h-5" strokeWidth={1.75} />,
                      },
                    ]
                ).map((opt) => {
                  const active = paymentChoice === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setPaymentChoice(opt.value);
                        setFormPaymentMethod(opt.value === 'full' ? paymentChannel : 'credit');
                        if (opt.value === 'partial' && partialPaidAmount === 0 && formTotals.netTotal > 0) {
                          setPartialPaidAmount(Math.round(formTotals.netTotal / 2));
                        }
                        setIsDirty(true);
                      }}
                      className={`p-4 rounded-[var(--radius-card)] border text-right flex items-start gap-3 transition-[background-color,border-color,transform] duration-150 clinical-press cursor-pointer clinical-focus min-h-[76px] ${
                        active
                          ? 'bg-primary-soft border-primary text-primary-strong shadow-[var(--shadow-level-1)] ring-2 ring-primary/20'
                          : 'bg-surface border-control-border/70 text-ink hover:bg-surface-subtle/60'
                      }`}
                    >
                      <span
                        className={`w-10 h-10 rounded-[var(--radius-control)] flex items-center justify-center shrink-0 ${
                          active
                            ? 'bg-primary text-on-primary shadow-[var(--shadow-level-1)]'
                            : 'bg-surface-subtle text-muted'
                        }`}
                      >
                        {opt.icon}
                      </span>
                      <span className="min-w-0 block space-y-0.5">
                        <span className="block text-[14px] font-bold leading-tight">
                          {opt.label}
                        </span>
                        <span className="block text-[12px] text-muted leading-snug">
                          {opt.hint}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              {paymentChoice !== 'credit' && (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <div className="flex-1 min-w-[180px]">
                    <SegmentedControl
                      ariaLabel="قناة الدفع"
                      value={paymentChannel}
                      onChange={(v) => {
                        const ch = v as 'cash' | 'transfer';
                        setPaymentChannel(ch);
                        if (paymentChoice === 'full') setFormPaymentMethod(ch);
                        setIsDirty(true);
                      }}
                      options={[
                        { value: 'cash', label: 'نقداً (الصندوق)' },
                        { value: 'transfer', label: 'تحويل (المصرف)' },
                      ]}
                    />
                  </div>
                  {paymentChoice === 'partial' && (
                    <div className="flex-1 min-w-[180px]">
                      <MoneyInput
                        label={formKind === 'sale' ? 'المبلغ المستلم الآن' : 'المبلغ المدفوع الآن'}
                        placeholder="مثال: 50,000"
                        value={partialPaidAmount}
                        onChangeValue={(val) => {
                          setPartialPaidAmount(val);
                          setIsDirty(true);
                        }}
                        helperText={`المتبقي: ${formatIqd(
                          Math.max(0, formTotals.netTotal - Math.max(0, partialPaidAmount || 0))
                        )}`}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {formKind === 'purchase' && (
              <Select
                label="المستودع المستلم"
                value={formWarehouseId}
                onChange={(e) => {
                  setFormWarehouseId(e.target.value);
                  setIsDirty(true);
                }}
                options={warehouses.map((w) => ({ value: w.id, label: `${w.name} (${w.city})` }))}
                required
              />
            )}
          </div>

          {/* Secondary header options moved into the unified "خيارات إضافية" panel below */}

          {/* Inline Quick Add Customer / Supplier (Name & Phone only initially) */}
          {showInlinePartyForm && canCreateParty && (
            <div className="p-4 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-[var(--color-ink)]">
                  {formKind === 'sale' ? 'إضافة زبون جديد سريع' : 'إضافة مورد جديد سريع'}
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="الاسم"
                  placeholder={formKind === 'sale' ? 'مثال: صيدلية الشفاء' : 'مثال: شركة دجلة الطبية'}
                  value={newPartyName}
                  onChange={(e) => {
                    setNewPartyName(e.target.value);
                    if (newPartyNameErr) setNewPartyNameErr(undefined);
                  }}
                  onBlur={() => {
                    if (!newPartyName.trim()) {
                      setNewPartyNameErr('الاسم مطلوب؛ أدخل اسم الزبون أو المورد.');
                    }
                  }}
                  error={newPartyNameErr}
                  required
                />

                <Input
                  label="رقم الهاتف"
                  placeholder="مثال: 07701234567"
                  inputMode="tel"
                  value={newPartyPhone}
                  onChange={(e) => {
                    setNewPartyPhone(e.target.value);
                    if (newPartyPhoneErr) setNewPartyPhoneErr(undefined);
                  }}
                  onBlur={() => {
                    if (!newPartyPhone.trim() || newPartyPhone.trim().length < 7) {
                      setNewPartyPhoneErr('رقم الهاتف مطلوب؛ أدخل رقماً صحيحاً.');
                    }
                  }}
                  error={newPartyPhoneErr}
                  required
                />
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setInlinePartyExtraOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--color-primary-strong)] hover:underline cursor-pointer"
                >
                  {inlinePartyExtraOpen ? (
                    <ChevronUp className="w-4 h-4" strokeWidth={1.75} />
                  ) : (
                    <ChevronDown className="w-4 h-4" strokeWidth={1.75} />
                  )}
                  <span>خيارات إضافية (المدينة)</span>
                </button>
                {inlinePartyExtraOpen && (
                  <div className="pt-2 max-w-xs">
                    <Input
                      label="المدينة"
                      placeholder="بغداد"
                      value={newPartyCity}
                      onChange={(e) => setNewPartyCity(e.target.value)}
                    />
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowInlinePartyForm(false)}
                >
                  رجوع
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  isLoading={savingInlineParty}
                  onClick={handleSaveInlineParty}
                >
                  {formKind === 'sale' ? 'حفظ الزبون' : 'حفظ المورد'}
                </Button>
              </div>
            </div>
          )}
        </section>

        {/* Section 2: Invoice Lines */}
        <section className="clinical-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--color-line)]">
            <div>
              <h2 className="clinical-heading-3">بنود الفاتورة</h2>
              <p className="text-[14px] text-[var(--color-muted)]">
                {formKind === 'sale'
                  ? isCashier
                    ? 'اختر المادة وأدخل الكمية والسعر.'
                    : 'يتم اختيار الدفعة تلقائياً حسب الأقرب انتهاءً (FEFO) مع إمكانية التعديل.'
                  : 'أدخل رقم الوجبة وتاريخ الانتهاء لكل مادة مستلمة.'}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                formKind === 'sale' ? appendSaleLine(true) : appendPurchaseLine(true)
              }
            >
              + سطر
            </Button>
          </div>

          {formKind === 'sale' ? (
            <div className="space-y-3">
              {saleLines.map((line, idx) => {
                const prod = products.find((p) => p.id === line.productId);
                const { chosenBatch, availableBatches, availableQty } = getFefoSummaryForLine(
                  line,
                  prod
                );
                const lineTotal = Math.max(
                  0,
                  Math.round(line.quantity * line.unitPrice) - Math.round(line.discount || 0)
                );
                const localShortageError =
                  prod && !office?.allowNegativeStock && line.quantity > availableQty
                    ? `تعذر صرف ${line.quantity} ${prod.unit} لأن المتاح في ${
                        line.manualBatchId ? 'هذه الدفعة' : 'المخزن'
                      } هو ${availableQty} فقط. خفّض الكمية${
                        line.manualBatchId ? ' أو أعد اختيار الأقرب انتهاءً' : ''
                      }.`
                    : undefined;
                const displayLineError = lineErrors[line.uid] || localShortageError;

                return (
                  <div
                    key={line.uid}
                    className={`p-4 rounded-[var(--radius-control)] border space-y-3 ${
                      displayLineError
                        ? 'bg-[var(--color-danger-bg)]/30 border-[var(--color-danger-ink)]'
                        : 'bg-[var(--color-canvas)] border-[var(--color-line)]'
                    }`}
                  >
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                      {/* Product Search */}
                      <div className="md:col-span-12">
                        <SearchableSelect
                          ref={(el) => {
                            productRefs.current[line.uid] = el;
                          }}
                          label={`المادة الطبية (${idx + 1})`}
                          value={line.productId}
                          onChange={(pId) => {
                            const pr = products.find((p) => p.id === pId);
                            setSaleLines((prev) =>
                              prev.map((item) =>
                                item.uid === line.uid
                                  ? {
                                      ...item,
                                      productId: pId,
                                      unitPrice: pr?.salePrice || 0,
                                      manualBatchId: undefined,
                                    }
                                  : item
                              )
                            );
                            setLineErrors((prev) => {
                              const copy = { ...prev };
                              delete copy[line.uid];
                              return copy;
                            });
                            setIsDirty(true);
                          }}
                          onAfterSelect={() => qtyRefs.current[line.uid]?.focus()}
                          options={productSearchOptions}
                          placeholder="ابحث عن مادة طبية..."
                          searchPlaceholder="اكتب اسم المادة الطبية..."
                          size={isCashier ? 'lg' : 'md'}
                          required
                        />
                      </div>

                      {/* Quantity */}
                      <div className="md:col-span-3">
                        <QuantityInput
                          ref={(el) => {
                            qtyRefs.current[line.uid] = el;
                          }}
                          label="الكمية"
                          min={1}
                          unit={prod?.unit}
                          placeholder="مثال: 5"
                          value={line.quantity}
                          onChangeValue={(q) => {
                            setSaleLines((prev) =>
                              prev.map((item) =>
                                item.uid === line.uid ? { ...item, quantity: q } : item
                              )
                            );
                            setLineErrors((prev) => {
                              if (!prev[line.uid]) return prev;
                              const copy = { ...prev };
                              delete copy[line.uid];
                              return copy;
                            });
                            setFormError(null);
                            setIsDirty(true);
                          }}
                          onBlur={() => {
                            if (line.quantity < 1) {
                              setSaleLines((prev) =>
                                prev.map((item) =>
                                  item.uid === line.uid ? { ...item, quantity: 1 } : item
                                )
                              );
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
                              e.preventDefault();
                              priceRefs.current[line.uid]?.focus();
                            }
                          }}
                          required
                        />
                      </div>

                      {/* Unit Price */}
                      <div className="md:col-span-4">
                        <MoneyInput
                          ref={(el) => {
                            priceRefs.current[line.uid] = el;
                          }}
                          label="سعر الوحدة"
                          value={line.unitPrice}
                          onChangeValue={(val) => {
                            setSaleLines((prev) =>
                              prev.map((item) =>
                                item.uid === line.uid ? { ...item, unitPrice: val } : item
                              )
                            );
                            setIsDirty(true);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
                              e.preventDefault();
                              discountRefs.current[line.uid]?.focus();
                            }
                          }}
                        />
                      </div>

                      {/* Line Discount */}
                      <div className="md:col-span-4">
                        <MoneyInput
                          ref={(el) => {
                            discountRefs.current[line.uid] = el;
                          }}
                          label="خصم السطر"
                          value={line.discount}
                          onChangeValue={(val) => {
                            setSaleLines((prev) =>
                              prev.map((item) =>
                                item.uid === line.uid ? { ...item, discount: val } : item
                              )
                            );
                            setIsDirty(true);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
                              e.preventDefault();
                              if (idx < saleLines.length - 1) {
                                const nextUid = saleLines[idx + 1].uid;
                                productRefs.current[nextUid]?.focus();
                              } else {
                                appendSaleLine(true);
                              }
                            }
                          }}
                        />
                      </div>

                      {/* Remove Row */}
                      <div className="md:col-span-1 flex items-center justify-between md:justify-end gap-2">
                        <div className="md:hidden text-[14px]">
                          <span className="text-[var(--color-muted)]">الإجمالي: </span>
                          <MoneyText amount={lineTotal} size="md" tone="primary" />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (saleLines.length <= 1) return;
                            setSaleLines((prev) => prev.filter((item) => item.uid !== line.uid));
                            setIsDirty(true);
                          }}
                          disabled={saleLines.length <= 1}
                          aria-label={`حذف السطر ${idx + 1}`}
                          className="min-w-[44px] min-h-[44px] text-[var(--color-danger-ink)] hover:bg-[var(--color-danger-bg)] disabled:opacity-40 rounded-[var(--radius-control)] flex items-center justify-center clinical-focus cursor-pointer"
                        >
                          <Trash2 className="w-5 h-5" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>

                    {/* Availability + Batch FEFO row (Batch controls hidden for Cashier) */}
                    {prod && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--color-line)] text-[14px]">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                          <span className="text-[var(--color-muted)]">
                            المتاح:{' '}
                            <strong
                              className={`num-tabular ${
                                availableQty === 0
                                  ? 'text-[var(--color-danger-ink)]'
                                  : 'text-[var(--color-ink)]'
                              }`}
                            >
                              {availableQty} {prod.unit}
                            </strong>
                          </span>

                          {!isCashier && chosenBatch && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[8px] bg-[var(--color-primary-soft)] text-[var(--color-primary-strong)] font-medium">
                              <span>
                                من الدفعة{' '}
                                <strong className="num-tabular">{chosenBatch.lotNumber}</strong> تنتهي{' '}
                                <strong className="num-tabular">{chosenBatch.expiryDate}</strong>
                              </span>
                              <TermHelp termKey="fefo" />
                            </span>
                          )}

                          {!isCashier && availableBatches.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setSaleLines((prev) =>
                                  prev.map((item) =>
                                    item.uid === line.uid
                                      ? { ...item, showBatchPicker: !item.showBatchPicker }
                                      : item
                                  )
                                )
                              }
                              className="text-[14px] font-semibold text-[var(--color-primary-strong)] hover:underline cursor-pointer clinical-focus rounded px-1.5 py-0.5 min-h-[36px]"
                            >
                              {line.showBatchPicker ? 'إخفاء الدفعات' : 'تغيير الدفعة'}
                            </button>
                          )}
                        </div>

                        <div className="hidden md:flex items-center gap-2">
                          <span className="text-[var(--color-muted)]">إجمالي السطر:</span>
                          <MoneyText amount={lineTotal} size="md" tone="primary" />
                        </div>
                      </div>
                    )}

                    {/* Optional Batch Picker when "تغيير الدفعة" clicked (non-Cashier only) */}
                    {!isCashier && line.showBatchPicker && prod && (
                      <div className="pt-1">
                        <Select
                          label="اختيار الدفعة يدوياً (الافتراضي: الأقرب انتهاءً أولاً)"
                          value={line.manualBatchId || ''}
                          onChange={(e) => {
                            const bId = e.target.value || undefined;
                            setSaleLines((prev) =>
                              prev.map((item) =>
                                item.uid === line.uid ? { ...item, manualBatchId: bId } : item
                              )
                            );
                            setIsDirty(true);
                          }}
                          options={[
                            { value: '', label: 'تلقائي — الأقرب انتهاءً أولاً' },
                            ...availableBatches.map((b) => ({
                              value: b.id,
                              label: `${b.lotNumber} — المتاح: ${b.quantityOnHand} ${prod.unit} — الانتهاء: ${b.expiryDate}`,
                            })),
                          ]}
                        />
                      </div>
                    )}

                    {/* Inline Stock Error + One-Click Fix Actions */}
                    {displayLineError && (
                      <div
                        role="alert"
                        className="text-[14px] font-semibold text-[var(--color-danger-ink)] space-y-2 pt-1"
                      >
                        <p className="flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                          <span>{displayLineError}</span>
                        </p>
                        {prod && (
                          <div className="flex flex-wrap items-center gap-2 pr-6">
                            {availableQty > 0 && line.quantity > availableQty && (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setSaleLines((prev) =>
                                    prev.map((item) =>
                                      item.uid === line.uid
                                        ? { ...item, quantity: availableQty }
                                        : item
                                    )
                                  );
                                  setLineErrors((prev) => {
                                    const copy = { ...prev };
                                    delete copy[line.uid];
                                    return copy;
                                  });
                                  setFormError(null);
                                  setIsDirty(true);
                                }}
                              >
                                خفض الكمية للمتاح ({availableQty})
                              </Button>
                            )}
                            {!isCashier && availableBatches.length > 0 && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setSaleLines((prev) =>
                                    prev.map((item) =>
                                      item.uid === line.uid
                                        ? { ...item, showBatchPicker: true }
                                        : item
                                    )
                                  )
                                }
                              >
                                اختر دفعة أخرى
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-3">
              {purchaseLines.map((line, idx) => {
                const prod = products.find((p) => p.id === line.productId);
                const lineTotal = Math.max(
                  0,
                  Math.round(line.quantity * line.purchasePrice) - Math.round(line.discount || 0)
                );
                const displayLineError = lineErrors[line.uid];

                return (
                  <div
                    key={line.uid}
                    className={`p-4 rounded-[var(--radius-control)] border space-y-3 ${
                      displayLineError
                        ? 'bg-[var(--color-danger-bg)]/30 border-[var(--color-danger-ink)]'
                        : 'bg-[var(--color-canvas)] border-[var(--color-line)]'
                    }`}
                  >
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                      <div className="md:col-span-12">
                        <SearchableSelect
                          ref={(el) => {
                            productRefs.current[line.uid] = el;
                          }}
                          label={`المادة الطبية (${idx + 1})`}
                          value={line.productId}
                          onChange={(pId) => {
                            const pr = products.find((p) => p.id === pId);
                            setPurchaseLines((prev) =>
                              prev.map((item) =>
                                item.uid === line.uid
                                  ? {
                                      ...item,
                                      productId: pId,
                                      purchasePrice: pr?.purchasePrice || item.purchasePrice,
                                    }
                                  : item
                              )
                            );
                            setIsDirty(true);
                          }}
                          onAfterSelect={() => lotRefs.current[line.uid]?.focus()}
                          options={productSearchOptions}
                          placeholder="ابحث عن مادة..."
                          searchPlaceholder="اسم المادة..."
                          required
                        />
                      </div>

                      <div className="md:col-span-4">
                        <Input
                          ref={(el) => {
                            lotRefs.current[line.uid] = el;
                          }}
                          label="رقم الوجبة"
                          value={line.lotNumber}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPurchaseLines((prev) =>
                              prev.map((item) =>
                                item.uid === line.uid ? { ...item, lotNumber: val } : item
                              )
                            );
                            setIsDirty(true);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
                              e.preventDefault();
                              expiryRefs.current[line.uid]?.focus();
                            }
                          }}
                          required
                        />
                      </div>

                      <div className="md:col-span-8 space-y-1.5">
                        <Input
                          ref={(el) => {
                            expiryRefs.current[line.uid] = el;
                          }}
                          label="تاريخ الانتهاء"
                          type="date"
                          value={line.expiryDate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPurchaseLines((prev) =>
                              prev.map((item) =>
                                item.uid === line.uid ? { ...item, expiryDate: val } : item
                              )
                            );
                            setIsDirty(true);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
                              e.preventDefault();
                              qtyRefs.current[line.uid]?.focus();
                            }
                          }}
                          required
                        />
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { label: '+6 أشهر', months: 6 },
                            { label: '+1 سنة', months: 12 },
                            { label: '+2 سنة', months: 24 },
                          ].map((chip) => (
                            <button
                              key={chip.months}
                              type="button"
                              onClick={() => {
                                const val = addMonthsFromToday(chip.months);
                                setPurchaseLines((prev) =>
                                  prev.map((item) =>
                                    item.uid === line.uid ? { ...item, expiryDate: val } : item
                                  )
                                );
                                setIsDirty(true);
                              }}
                              className="px-2 py-0.5 text-[12px] font-semibold rounded-[8px] border border-[var(--color-control-border)] bg-[var(--color-surface)] hover:bg-[var(--color-primary-soft)] text-[var(--color-ink)] cursor-pointer clinical-focus"
                            >
                              {chip.label}
                            </button>
                          ))}
                        </div>
                      </div>

                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                      <div className="md:col-span-3">
                        <QuantityInput
                          ref={(el) => {
                            qtyRefs.current[line.uid] = el;
                          }}
                          label="الكمية"
                          min={1}
                          unit={prod?.unit}
                          placeholder="مثال: 10"
                          value={line.quantity}
                          onChangeValue={(q) => {
                            setPurchaseLines((prev) =>
                              prev.map((item) =>
                                item.uid === line.uid ? { ...item, quantity: q } : item
                              )
                            );
                            setIsDirty(true);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
                              e.preventDefault();
                              priceRefs.current[line.uid]?.focus();
                            }
                          }}
                          required
                        />
                      </div>

                      <div className="md:col-span-4">
                        <MoneyInput
                          ref={(el) => {
                            priceRefs.current[line.uid] = el;
                          }}
                          label="سعر الشراء"
                          value={line.purchasePrice}
                          onChangeValue={(val) => {
                            setPurchaseLines((prev) =>
                              prev.map((item) =>
                                item.uid === line.uid ? { ...item, purchasePrice: val } : item
                              )
                            );
                            setIsDirty(true);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
                              e.preventDefault();
                              discountRefs.current[line.uid]?.focus();
                            }
                          }}
                        />
                      </div>

                      <div className="md:col-span-4">
                        <MoneyInput
                          ref={(el) => {
                            discountRefs.current[line.uid] = el;
                          }}
                          label="الخصم"
                          value={line.discount}
                          onChangeValue={(val) => {
                            setPurchaseLines((prev) =>
                              prev.map((item) =>
                                item.uid === line.uid ? { ...item, discount: val } : item
                              )
                            );
                            setIsDirty(true);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
                              e.preventDefault();
                              if (idx < purchaseLines.length - 1) {
                                productRefs.current[purchaseLines[idx + 1].uid]?.focus();
                              } else {
                                appendPurchaseLine(true);
                              }
                            }
                          }}
                        />
                      </div>

                      <div className="md:col-span-1 flex items-center justify-between md:justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (purchaseLines.length <= 1) return;
                            setPurchaseLines((prev) => prev.filter((item) => item.uid !== line.uid));
                            setIsDirty(true);
                          }}
                          disabled={purchaseLines.length <= 1}
                          aria-label={`حذف السطر ${idx + 1}`}
                          className="min-w-[44px] min-h-[44px] text-[var(--color-danger-ink)] hover:bg-[var(--color-danger-bg)] disabled:opacity-40 rounded-[var(--radius-control)] flex items-center justify-center clinical-focus cursor-pointer"
                        >
                          <Trash2 className="w-5 h-5" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--color-line)] text-[14px]">
                      <span className="text-[var(--color-muted)]">
                        {prod ? `المتوفر حالياً: ${prod.quantityOnHand} ${prod.unit}` : ''}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[var(--color-muted)]">إجمالي السطر:</span>
                        <MoneyText amount={lineTotal} size="md" tone="primary" />
                      </div>
                    </div>

                    {displayLineError && (
                      <p
                        role="alert"
                        className="text-[14px] font-semibold text-[var(--color-danger-ink)] flex items-start gap-2 pt-1"
                      >
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
                        <span>{displayLineError}</span>
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <KeyboardHintBar
            hints={
              formKind === 'sale'
                ? [
                    { keys: 'Enter', label: 'الحقل التالي / سطر جديد' },
                    { keys: 'Ctrl + Enter', label: 'حفظ الفاتورة' },
                  ]
                : [
                    { keys: 'Enter', label: 'الوجبة ← الصلاحية ← الكمية ← السعر' },
                    { keys: 'Ctrl + Enter', label: 'حفظ الفاتورة' },
                  ]
            }
          />
        </section>

        {/* Section 3: Unified Collapsible Extra Options ("خيارات إضافية") */}
        <CollapsibleOptions
          title="خيارات إضافية"
          summary={`التاريخ: ${formDate}${formDiscount > 0 ? ` · خصم ${formatIqd(formDiscount)}` : ''}${
            formNotes.trim() ? ' · ملاحظات مضافة' : ''
          }`}
          defaultOpen={notesExtraOpen || headerExtraOpen}
          badgeCount={(formDiscount > 0 ? 1 : 0) + (formNotes.trim() ? 1 : 0) + (formDueDate ? 1 : 0)}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <MoneyInput
              label={AR_STRINGS.invoices.invoiceDiscount}
              placeholder="مثال: 5,000"
              value={formDiscount}
              onChangeValue={(val) => {
                setFormDiscount(val);
                setIsDirty(true);
              }}
            />

            <Input
              label="تاريخ الفاتورة"
              type="date"
              value={formDate}
              onChange={(e) => {
                setFormDate(e.target.value);
                setIsDirty(true);
              }}
              required
            />

            {formKind === 'purchase' && formTotals.remaining > 0 && (
              <Input
                label="تاريخ استحقاق السداد للمورد (اختياري)"
                type="date"
                value={formDueDate}
                onChange={(e) => {
                  setFormDueDate(e.target.value);
                  setIsDirty(true);
                }}
                helperText="لإصدار تنبيه تلقائي في مركز الإشعارات قبل الموعد."
              />
            )}

            <div className={formKind === 'purchase' && formTotals.remaining > 0 ? '' : 'md:col-span-2'}>
              <Input
                label={AR_STRINGS.invoices.notes}
                placeholder="ملاحظات التسليم أو رقم أمر التجهيز..."
                value={formNotes}
                onChange={(e) => {
                  setFormNotes(e.target.value);
                  setIsDirty(true);
                }}
              />
            </div>
          </div>
        </CollapsibleOptions>

        {/* Soft Safety Warnings (never hard-block once user confirms) */}
        {activeSoftWarnings.length > 0 && (
          <div
            data-testid="invoice-soft-warnings"
            role="status"
            className="p-4 rounded-[var(--radius-control)] bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] text-[var(--color-warning-ink)] space-y-2.5"
          >
            <div className="flex items-center gap-2 font-bold text-[15px]">
              <AlertTriangle className="w-5 h-5 shrink-0" strokeWidth={1.75} />
              <span>تنبيه مراجعة قبل الحفظ</span>
            </div>
            <ul className="space-y-1 text-[14px] font-medium pr-5 list-disc">
              {activeSoftWarnings.map((w) => (
                <li key={w.key}>{w.messageArabic}</li>
              ))}
            </ul>
            <label className="flex items-center gap-2.5 pt-1 cursor-pointer min-h-[40px] text-[var(--color-ink)] font-bold text-[14px]">
              <input
                type="checkbox"
                checked={warningConfirmed}
                onChange={(e) => {
                  setWarningConfirmed(e.target.checked);
                  if (e.target.checked) setFormError(null);
                }}
                className="w-5 h-5 accent-[var(--color-primary)] cursor-pointer"
              />
              <span>متأكد، احفظ</span>
            </label>
          </div>
        )}

          </div>

          {/* End side (Left in RTL): Sticky Summary Panel */}
          <aside className="xl:col-span-4 xl:sticky xl:top-20 space-y-4">
            <SectionCard
              title="ملخص الفاتورة"
              description={formKind === 'sale' ? 'حساب فوري قبل الحفظ والاعتماد' : 'إجمالي المشتريات والسداد'}
              contentClassName="space-y-4"
            >
              <div className="space-y-2.5 text-[15px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted">المجموع الفرعي</span>
                  <MoneyText amount={formTotals.grossLines} size="md" />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted">الخصم</span>
                  <MoneyText amount={formTotals.totalDiscount} size="md" tone="muted" />
                </div>
                <div className="pt-3 border-t border-line flex items-baseline justify-between gap-2">
                  <span className="font-bold text-primary-strong">الإجمالي النهائي</span>
                  <MoneyText
                    amount={formTotals.netTotal}
                    size={isCashier ? 'xl' : 'lg'}
                    tone="primary"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted">المدفوع</span>
                  <MoneyText amount={formTotals.paid} size="md" tone="success" />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted">المتبقي</span>
                  <MoneyText
                    amount={formTotals.remaining}
                    size="md"
                    tone={formTotals.remaining > 0 ? 'warning' : 'muted'}
                  />
                </div>
              </div>

              <div className="hidden xl:flex flex-col gap-2 pt-3 border-t border-line">
                <Button type="submit" variant="primary" isLoading={submitting} className="w-full justify-center">
                  حفظ الفاتورة
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => handleSaveInvoice(true)}
                  isLoading={submitting}
                  className="w-full justify-center"
                  leftIcon={<Printer className="w-4 h-4" strokeWidth={1.75} />}
                >
                  حفظ وطباعة
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleRequestLeaveForm}
                  disabled={submitting}
                  className="w-full justify-center"
                >
                  رجوع
                </Button>
              </div>
            </SectionCard>

            {/* Live Consequence Box */}
            <ConsequenceBox consequence={activeConsequence} />
          </aside>
        </div>

        {/* StickyActionBar on phones & tablets */}
        <StickyActionBar
          className="xl:hidden"
          summary={
            <div className="flex items-baseline gap-2">
              <span className="text-[13px] font-semibold text-muted">الإجمالي:</span>
              <MoneyText amount={formTotals.netTotal} size="lg" tone="primary" />
            </div>
          }
        >
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => handleSaveInvoice(true)}
            isLoading={submitting}
            leftIcon={<Printer className="w-4 h-4" strokeWidth={1.75} />}
          >
            طباعة
          </Button>
          <Button type="submit" variant="primary" size="sm" isLoading={submitting}>
            حفظ الفاتورة
          </Button>
        </StickyActionBar>
      </form>
    );
  };

  const renderDetailView = () => {
    if (!selectedInvoice) return null;
    const remaining = Math.max(0, selectedInvoice.total - selectedInvoice.paid);
    const planForInvoice = canViewAccounting
      ? installmentPlans.find((p) => p.invoiceId === selectedInvoice.id)
      : undefined;
    const showJournalTab = canViewAccounting && !isSimple;
    const detailTabs: TabItem[] = [
      {
        key: 'lines',
        label: 'البنود',
        icon: <FileText className="w-5 h-5" strokeWidth={1.75} />,
        count: selectedInvoice.lines.length,
      },
      {
        key: 'payments',
        label: 'الدفعات',
        icon: <Banknote className="w-5 h-5" strokeWidth={1.75} />,
        count: planForInvoice ? planForInvoice.items.length : selectedInvoice.paid > 0 ? 1 : 0,
      },
      ...(showJournalTab
        ? [
            {
              key: 'journal',
              label: 'القيود المحاسبية',
              icon: <BookOpen className="w-5 h-5" strokeWidth={1.75} />,
              count: invoiceJournalEntries.length,
            },
          ]
        : []),
      {
        key: 'history',
        label: 'السجل',
        icon: <History className="w-5 h-5" strokeWidth={1.75} />,
      },
    ];

    return (
      <div className="space-y-6" dir="rtl">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--color-line)]">
          <div className="flex items-start gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSelectedInvoice(null);
                setViewMode('list');
              }}
              leftIcon={<ArrowRight className="w-5 h-5" strokeWidth={1.75} />}
            >
              رجوع
            </Button>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="clinical-heading-1 num-tabular">{selectedInvoice.number}</h1>
                {selectedInvoice.status === 'void' ? (
                  <StatusBadge variant="danger">ملغاة</StatusBadge>
                ) : remaining > 0 ? (
                  <StatusBadge variant="warning">غير مسددة بالكامل</StatusBadge>
                ) : (
                  <StatusBadge variant="success">معتمدة</StatusBadge>
                )}
              </div>
              <p className="text-[14px] text-[var(--color-muted)] mt-1">
                {selectedInvoice.kind === 'sale' ? 'فاتورة بيع' : 'فاتورة شراء'} ·{' '}
                {getPartyName(selectedInvoice.partyId)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canViewAccounting &&
              !isReadOnly &&
              selectedInvoice.kind === 'sale' &&
              selectedInvoice.status === 'posted' &&
              !planForInvoice &&
              remaining > 0 && (
                <Button
                  variant="secondary"
                  onClick={() => openCreatePlanModal(selectedInvoice)}
                  leftIcon={<CalendarClock className="w-5 h-5" strokeWidth={1.75} />}
                >
                  {AR_STRINGS.installments.createPlan}
                </Button>
              )}
            {!isCashier && !isReadOnly && selectedInvoice.status === 'posted' && (
              <Button
                variant="secondary"
                onClick={() =>
                  navigateWithIntent('returns', {
                    action: 'create_return',
                    filter: selectedInvoice.id,
                  })
                }
                leftIcon={<RotateCcw className="w-5 h-5" strokeWidth={1.75} />}
              >
                إنشاء مرتجع
              </Button>
            )}
            <Button
              variant="primary"
              onClick={() => {
                setInvoiceToPrint(selectedInvoice);
                setIsPrintModalOpen(true);
              }}
              leftIcon={<Printer className="w-5 h-5" strokeWidth={1.75} />}
            >
              طباعة الفاتورة
            </Button>
          </div>
        </div>

        {/* 1-Line Plain Summary Banner */}
        <div
          data-testid="invoice-one-line-summary"
          className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-primary-soft)]/55 border border-[var(--color-primary)]/30 text-[15px] font-semibold text-[var(--color-ink)] num-tabular"
        >
          {buildInvoiceOneLineSummary({
            status: selectedInvoice.status,
            total: selectedInvoice.total,
            paid: selectedInvoice.paid,
            creatorName: selectedInvoice.createdByName || user?.name || '',
            dateIso: selectedInvoice.date,
          })}
        </div>

        {/* Void notice */}
        {selectedInvoice.status === 'void' && (
          <div
            role="status"
            className="p-4 rounded-[var(--radius-control)] bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] text-[var(--color-danger-ink)] flex items-start gap-3"
          >
            <Ban className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
            <div>
              <p className="font-semibold">هذه الفاتورة ملغاة محاسبياً ومخزنياً</p>
              <p className="text-[14px] mt-0.5">
                السبب: {selectedInvoice.voidReason || 'إلغاء معتمد'}
                {selectedInvoice.voidedAt &&
                  ` · بتاريخ ${new Date(selectedInvoice.voidedAt).toLocaleDateString('ar-IQ')}`}
              </p>
            </div>
          </div>
        )}

        {/* Key Facts Card */}
        <section className="clinical-card p-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-[14px]">
          <div>
            <span className="text-[var(--color-muted)] block">التاريخ</span>
            <span className="font-semibold text-[var(--color-ink)] num-tabular mt-0.5 block">
              {new Date(selectedInvoice.date).toLocaleDateString('ar-IQ')}
            </span>
          </div>
          <div>
            <span className="text-[var(--color-muted)] block">
              {selectedInvoice.kind === 'sale' ? 'العميل' : 'المورد'}
            </span>
            <span className="font-semibold text-[var(--color-ink)] mt-0.5 block">
              {getPartyName(selectedInvoice.partyId)}
            </span>
          </div>
          <div>
            <span className="text-[var(--color-muted)] block">طريقة الدفع</span>
            <span className="font-semibold text-[var(--color-ink)] mt-0.5 block">
              {selectedInvoice.paymentMethod === 'cash'
                ? 'نقدي'
                : selectedInvoice.paymentMethod === 'transfer'
                ? 'تحويل مصرفي'
                : 'آجل'}
            </span>
          </div>
          <div>
            <span className="text-[var(--color-muted)] block">الصافي الإجمالي</span>
            <div className="mt-0.5">
              <MoneyText amount={selectedInvoice.total} size="md" />
            </div>
          </div>
          <div>
            <span className="text-[var(--color-muted)] block">المسدد</span>
            <div className="mt-0.5">
              <MoneyText amount={selectedInvoice.paid} size="md" tone="success" />
            </div>
          </div>
          <div>
            <span className="text-[var(--color-muted)] block">المتبقي</span>
            <div className="mt-0.5">
              <MoneyText
                amount={remaining}
                size="md"
                tone={remaining > 0 && selectedInvoice.status !== 'void' ? 'warning' : 'muted'}
              />
            </div>
          </div>
        </section>

        {selectedInvoice.qrToken && (
          <section className="clinical-card p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <QrCodeSvg
                value={`${typeof window !== 'undefined' ? window.location.origin : ''}/verify/${selectedInvoice.qrToken}`}
                size={68}
              />
              <div>
                <p className="text-[14px] font-semibold text-[var(--color-ink)]">
                  رمز التحقق العام للفاتورة (QR)
                </p>
                <p className="text-[13px] text-[var(--color-muted)] num-tabular">
                  /verify/{selectedInvoice.qrToken}
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('app:open-verify', {
                    detail: { token: selectedInvoice.qrToken },
                  })
                )
              }
              leftIcon={<Eye className="w-4 h-4" strokeWidth={1.75} />}
            >
              معاينة صفحة التحقق العامة
            </Button>
          </section>
        )}

        {/* Tabs */}
        <Tabs
          tabs={detailTabs}
          activeKey={detailTab}
          onChange={(k) => setDetailTab(k as 'lines' | 'payments' | 'journal' | 'history')}
        />

        {detailTab === 'payments' && (
          <SectionCard
            title="ملخص الدفعات والتحصيل"
            description="تفاصيل المبالغ المسددة والمتبقية على هذه الفاتورة"
            contentClassName="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 rounded-[var(--radius-control)] bg-surface-subtle border border-line">
                <span className="text-[13px] text-muted block">صافي الفاتورة</span>
                <MoneyText amount={selectedInvoice.total} size="lg" />
              </div>
              <div className="p-4 rounded-[var(--radius-control)] bg-success-bg/50 border border-success-border">
                <span className="text-[13px] text-success-ink block">المبلغ المسدد</span>
                <MoneyText amount={selectedInvoice.paid} size="lg" tone="success" />
              </div>
              <div className="p-4 rounded-[var(--radius-control)] bg-surface-subtle border border-line">
                <span className="text-[13px] text-muted block">المبلغ المتبقي</span>
                <MoneyText
                  amount={remaining}
                  size="lg"
                  tone={remaining > 0 && selectedInvoice.status !== 'void' ? 'warning' : 'muted'}
                />
              </div>
            </div>
            <div className="text-[14px] text-muted border-t border-line pt-3">
              طريقة الدفع المعتمدة:{' '}
              <strong className="text-ink">
                {selectedInvoice.paymentMethod === 'cash'
                  ? 'نقداً (الصندوق)'
                  : selectedInvoice.paymentMethod === 'transfer'
                  ? 'تحويل مصرفي'
                  : 'آجل (على الحساب)'}
              </strong>
              {selectedInvoice.paid === 0 && !planForInvoice && (
                <span className="block mt-1">لم تُسجل دفعات نقدية أو مصرفية على هذه الفاتورة بعد.</span>
              )}
              {planForInvoice && (
                <span className="block mt-1">
                  مرتبطة بخطة تقسيط ({planForInvoice.items.length} أقساط) — الجدول الكامل معروض أدناه.
                </span>
              )}
            </div>
          </SectionCard>
        )}

        {detailTab === 'lines' && (
          <div className="bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[var(--radius-card)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-right text-[15px]">
                <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[14px] text-[var(--color-muted)]">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      المادة الطبية
                    </th>
                    {!isCashier && (
                      <th scope="col" className="px-4 py-3 font-semibold">
                        الوجبة والصلاحية
                      </th>
                    )}
                    <th scope="col" className="px-4 py-3 font-semibold text-center">
                      الكمية
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold text-left">
                      سعر الوحدة
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold text-left">
                      الخصم
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold text-left">
                      الإجمالي
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]">
                  {selectedInvoice.lines.map((l, idx) => {
                    const prod = products.find((p) => p.id === l.productId);
                    const batch = prod?.batches.find((b) => b.id === l.batchId);
                    return (
                      <tr key={idx}>
                        <td className="px-4 py-3.5 font-semibold text-[var(--color-ink)]">
                          {prod?.name || l.productId}
                        </td>
                        {!isCashier && (
                          <td className="px-4 py-3.5 text-[14px] text-[var(--color-muted)] num-tabular">
                            {batch ? `${batch.lotNumber} · ${batch.expiryDate}` : l.batchId}
                          </td>
                        )}
                        <td className="px-4 py-3.5 text-center num-tabular font-semibold">
                          {l.quantity}
                        </td>
                        <td className="px-4 py-3.5 text-left num-tabular">
                          <MoneyText amount={l.unitPrice} size="sm" />
                        </td>
                        <td className="px-4 py-3.5 text-left num-tabular">
                          <MoneyText amount={l.discount || 0} size="sm" tone="muted" />
                        </td>
                        <td className="px-4 py-3.5 text-left">
                          <MoneyText amount={l.total} size="md" tone="primary" />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Journal Entries Tab — Accountant Mode Only */}
        {detailTab === 'journal' && canViewAccounting && !isSimple && (
          <div className="space-y-4">
            {loadingJournal ? (
              <TableSkeleton rows={4} />
            ) : invoiceJournalEntries.length === 0 ? (
              <div className="clinical-card p-6 text-center text-[var(--color-muted)]">
                لا توجد قيود محاسبية مسجلة لهذه الفاتورة.
              </div>
            ) : (
              invoiceJournalEntries.map((je) => {
                const sumDr = je.lines.reduce((s: number, l: any) => s + (l.debit || 0), 0);
                const sumCr = je.lines.reduce((s: number, l: any) => s + (l.credit || 0), 0);
                return (
                  <div
                    key={je.id}
                    className="bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[var(--radius-card)] overflow-hidden"
                  >
                    <div className="px-4 py-3 bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--color-ink)]">{je.memo}</span>
                      <span className="text-[14px] text-[var(--color-muted)] num-tabular">
                        {new Date(je.date).toLocaleDateString('ar-IQ')}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-right text-[14px]">
                        <thead className="bg-[var(--color-canvas)] border-b border-[var(--color-line)] text-[var(--color-muted)]">
                          <tr>
                            <th scope="col" className="px-4 py-2.5 font-semibold">
                              الحساب
                            </th>
                            <th scope="col" className="px-4 py-2.5 font-semibold text-left">
                              مدين
                            </th>
                            <th scope="col" className="px-4 py-2.5 font-semibold text-left">
                              دائن
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--color-line)]">
                          {je.lines.map((jl: any, i: number) => (
                            <tr key={i}>
                              <td className="px-4 py-2.5 text-[var(--color-ink)] font-medium">
                                {getAccountLabel(jl.accountId)}
                              </td>
                              <td className="px-4 py-2.5 text-left num-tabular font-semibold">
                                {jl.debit > 0 ? <MoneyText amount={jl.debit} size="sm" /> : '—'}
                              </td>
                              <td className="px-4 py-2.5 text-left num-tabular font-semibold">
                                {jl.credit > 0 ? (
                                  <MoneyText amount={jl.credit} size="sm" tone="success" />
                                ) : (
                                  '—'
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-[var(--color-surface-subtle)] border-t border-[var(--color-line)] font-semibold">
                          <tr>
                            <td className="px-4 py-2.5 text-[var(--color-ink)]">الإجمالي</td>
                            <td className="px-4 py-2.5 text-left">
                              <MoneyText amount={sumDr} size="sm" />
                            </td>
                            <td className="px-4 py-2.5 text-left">
                              <MoneyText amount={sumCr} size="sm" tone="success" />
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* History Tab */}
        {detailTab === 'history' && (
          <SectionCard
            title="سجل الفاتورة"
            description="الخط الزمني للإنشاء والتحصيل والملاحظات المرتبطة بهذه الفاتورة"
          >
            <ol className="divide-y divide-[var(--color-line)] text-[14px]">
              <li className="py-3 flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-[var(--color-ink)]">تم إنشاء واعتماد الفاتورة</p>
                  <p className="text-[13px] text-[var(--color-muted)] mt-0.5">
                    بواسطة {selectedInvoice.createdByName || user?.name || 'مستخدم النظام'}
                  </p>
                </div>
                <span className="text-[13px] text-[var(--color-muted)] num-tabular whitespace-nowrap">
                  {new Date(selectedInvoice.date).toLocaleDateString('ar-IQ')}
                </span>
              </li>
              {selectedInvoice.paid > 0 && (
                <li className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-[var(--color-ink)]">دفعات مسجلة</p>
                    <p className="text-[13px] text-[var(--color-muted)] mt-0.5">
                      طريقة الدفع:{' '}
                      {selectedInvoice.paymentMethod === 'cash'
                        ? 'نقدي'
                        : selectedInvoice.paymentMethod === 'transfer'
                        ? 'تحويل مصرفي'
                        : 'آجل'}
                    </p>
                  </div>
                  <MoneyText amount={selectedInvoice.paid} size="sm" tone="success" />
                </li>
              )}
              {selectedInvoice.notes && (
                <li className="py-3">
                  <p className="font-semibold text-[var(--color-ink)]">ملاحظات</p>
                  <p className="text-[13px] text-[var(--color-muted)] mt-0.5">
                    {selectedInvoice.notes}
                  </p>
                </li>
              )}
              {selectedInvoice.status === 'void' && (
                <li className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-[var(--color-danger-ink)]">تم إلغاء الفاتورة</p>
                    <p className="text-[13px] text-[var(--color-muted)] mt-0.5">
                      السبب: {selectedInvoice.voidReason || 'إلغاء معتمد'}
                    </p>
                  </div>
                  {selectedInvoice.voidedAt && (
                    <span className="text-[13px] text-[var(--color-muted)] num-tabular whitespace-nowrap">
                      {new Date(selectedInvoice.voidedAt).toLocaleDateString('ar-IQ')}
                    </span>
                  )}
                </li>
              )}
            </ol>
          </SectionCard>
        )}

        {/* Installment Plan Schedule (Customer Sale Invoices — NO CHEQUES) */}
        {canViewAccounting && planForInvoice && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="clinical-heading-2 flex items-center gap-2">
                  <CalendarClock
                    className="w-5 h-5 text-[var(--color-primary-strong)]"
                    strokeWidth={1.75}
                  />
                  <span>جدول خطة التقسيط (بدون صكوك)</span>
                </h2>
                <p className="text-[14px] text-[var(--color-muted)]">
                  {AR_STRINGS.installments.noChequesNote}
                </p>
              </div>
              <div className="flex items-center gap-4 text-[14px]">
                <span>
                  المدفوع بالأقساط:{' '}
                  <MoneyText amount={planForInvoice.paidAmount} size="sm" tone="success" />
                </span>
                <span>
                  المتبقي:{' '}
                  <MoneyText
                    amount={planForInvoice.remainingBalance}
                    size="sm"
                    tone={planForInvoice.remainingBalance > 0 ? 'warning' : 'muted'}
                  />
                </span>
              </div>
            </div>

            <div className="bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[var(--radius-card)] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-right text-[14px]">
                  <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[var(--color-muted)]">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        القسط
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        تاريخ الاستحقاق
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold text-left">
                        قيمة القسط
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold text-left">
                        المسدد
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold text-left">
                        المتبقي
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        الحالة
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold text-left">
                        السداد
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]">
                    {planForInvoice.items.map((item) => {
                      const itemRem = Math.max(0, item.amount - item.paidAmount);
                      return (
                        <tr key={item.id}>
                          <td className="px-4 py-3 num-tabular font-semibold text-[var(--color-ink)]">
                            القسط {item.index}
                          </td>
                          <td className="px-4 py-3 num-tabular text-[var(--color-ink)]">
                            {item.dueDate.slice(0, 10)}
                          </td>
                          <td className="px-4 py-3 text-left">
                            <MoneyText amount={item.amount} size="sm" />
                          </td>
                          <td className="px-4 py-3 text-left">
                            <MoneyText amount={item.paidAmount} size="sm" tone="success" />
                          </td>
                          <td className="px-4 py-3 text-left">
                            <MoneyText
                              amount={itemRem}
                              size="sm"
                              tone={itemRem > 0 ? 'warning' : 'muted'}
                            />
                          </td>
                          <td className="px-4 py-3">
                            {item.status === 'paid' ? (
                              <StatusBadge variant="success" size="sm">
                                مسدد
                              </StatusBadge>
                            ) : item.status === 'overdue' ? (
                              <StatusBadge variant="danger" size="sm">
                                متأخر
                              </StatusBadge>
                            ) : item.status === 'partial' ? (
                              <StatusBadge variant="warning" size="sm">
                                مسدد جزئياً
                              </StatusBadge>
                            ) : (
                              <StatusBadge variant="teal" size="sm">
                                مجدول
                              </StatusBadge>
                            )}
                          </td>
                          <td className="px-4 py-3 text-left">
                            {itemRem > 0 && !isReadOnly ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => openPayInstallmentModal(planForInvoice, item)}
                                leftIcon={<Banknote className="w-4 h-4" strokeWidth={1.75} />}
                              >
                                {AR_STRINGS.installments.payInstallment}
                              </Button>
                            ) : itemRem === 0 ? (
                              <span className="text-[13px] text-[var(--color-muted)]">مكتمل</span>
                            ) : (
                              <span className="text-[13px] text-[var(--color-muted)]">قراءة فقط</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* Visually Separated Danger Zone for Void Action */}
        {!isCashier && !isReadOnly && selectedInvoice.status !== 'void' && (
          <DangerZoneCard
            title="إجراء حساس: إلغاء الفاتورة"
            description={
              isSimple
                ? 'يؤدي إلغاء الفاتورة إلى إرجاع الكميات إلى المستودع وعكس المبلغ في الصندوق وحساب الزبون مع بقاء السجل ظاهراً.'
                : 'يؤدي إلغاء الفاتورة إلى إنشاء قيد عكسي وإرجاع الكميات إلى المستودع مع بقاء السجل ظاهراً.'
            }
            action={
              <Button
                variant="danger"
                onClick={() => {
                  setVoidReason('');
                  setInvoiceToVoid(selectedInvoice);
                }}
                leftIcon={<Ban className="w-5 h-5" strokeWidth={1.75} />}
              >
                إلغاء الفاتورة
              </Button>
            }
          />
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6" dir="rtl">
      {viewMode === 'new_sale' || viewMode === 'new_purchase' ? (
        renderFormView()
      ) : viewMode === 'detail' && selectedInvoice ? (
        renderDetailView()
      ) : (
        <>
          <PageHeader
            title={AR_STRINGS.invoices.title}
            summary={AR_STRINGS.invoices.subtitle}
            secondaryActions={
              !isReadOnly && activeTab === 'purchases' && !isCashier ? (
                <Button
                  variant="secondary"
                  onClick={() => setShowScannerModal(true)}
                  leftIcon={<Camera className="w-4 h-4" strokeWidth={1.75} />}
                >
                  {AR_STRINGS.scanner.openButton}
                </Button>
              ) : undefined
            }
            primaryAction={
              !isReadOnly ? (
                activeTab === 'purchases' && !isCashier ? (
                  <Button
                    variant="primary"
                    onClick={() => initNewForm('purchase')}
                    leftIcon={<Plus className="w-5 h-5" strokeWidth={1.75} />}
                  >
                    {AR_STRINGS.invoices.newPurchaseInvoice}
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    onClick={() => initNewForm('sale')}
                    leftIcon={<Plus className="w-5 h-5" strokeWidth={1.75} />}
                  >
                    {AR_STRINGS.invoices.newSaleInvoice}
                  </Button>
                )
              ) : undefined
            }
          />

          {!isCashier && (
            <Tabs
              tabs={[
                {
                  key: 'sales',
                  label: 'فواتير البيع',
                  icon: <ShoppingCart className="w-5 h-5" strokeWidth={1.75} />,
                },
                {
                  key: 'purchases',
                  label: 'فواتير الشراء',
                  icon: <Package className="w-5 h-5" strokeWidth={1.75} />,
                },
                ...(canViewAccounting
                  ? [
                      {
                        key: 'installments',
                        label: AR_STRINGS.installments.tabLabel,
                        icon: <CalendarClock className="w-5 h-5" strokeWidth={1.75} />,
                        count: installmentPlans.filter((p) => p.remainingBalance > 0).length,
                      },
                    ]
                  : []),
              ]}
              activeKey={activeTab}
              onChange={(tab) => {
                setActiveTab(tab as 'sales' | 'purchases' | 'installments');
                setStatusFilter('all');
              }}
            />
          )}

          {loadError ? (
            <div
              role="alert"
              className="clinical-card p-6 border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)]/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="w-6 h-6 text-[var(--color-danger-ink)] shrink-0"
                  strokeWidth={1.75}
                />
                <div>
                  <h2 className="text-[16px] font-semibold text-[var(--color-danger-ink)]">
                    تعذر تحميل سجل الفواتير
                  </h2>
                  <p className="text-[14px] text-[var(--color-ink)] mt-0.5">{loadError}</p>
                </div>
              </div>
              <Button
                variant="secondary"
                onClick={loadData}
                leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
              >
                إعادة المحاولة
              </Button>
            </div>
          ) : loading ? (
            <TableSkeleton rows={6} />
          ) : activeTab === 'installments' && canViewAccounting ? (
            <div className="space-y-5">
              <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-primary-soft)] border border-[var(--color-primary)]/30 text-[14px] font-medium text-[var(--color-primary-strong)] flex items-center gap-2">
                <CalendarClock className="w-5 h-5 shrink-0" strokeWidth={1.75} />
                <span>{AR_STRINGS.installments.noChequesNote}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <KpiTile
                  title="خطط تقسيط نشطة"
                  value={
                    <span className="num-tabular">
                      {installmentPlans.filter((p) => p.remainingBalance > 0).length}
                    </span>
                  }
                  variant="slate"
                />
                <KpiTile
                  title="أقساط متأخرة"
                  value={
                    <span className="num-tabular">
                      {installmentPlans.reduce(
                        (sum, p) =>
                          sum + p.items.filter((it) => it.status === 'overdue').length,
                        0
                      )}
                    </span>
                  }
                  variant={
                    installmentPlans.some((p) => p.items.some((it) => it.status === 'overdue'))
                      ? 'rose'
                      : 'slate'
                  }
                />
                <KpiTile
                  title="إجمالي المتبقي للتحصيل"
                  value={
                    <MoneyText
                      amount={installmentPlans.reduce((sum, p) => sum + p.remainingBalance, 0)}
                      size="xl"
                      tone="primary"
                    />
                  }
                  variant="teal"
                />
              </div>

              <div className="bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[var(--radius-card)] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-[14px]">
                    <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[var(--color-muted)]">
                      <tr>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          الفاتورة والعميل
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold text-left">
                          المبلغ المقسط
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold text-left">
                          المسدد
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold text-left">
                          المتبقي
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold">
                          حالة الأقساط
                        </th>
                        <th scope="col" className="px-4 py-3 font-semibold text-left">
                          الإجراء
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-line)]">
                      {installmentPlans.length === 0 ? (
                        <tr>
                          <td
                            colSpan={6}
                            className="px-4 py-10 text-center text-[var(--color-muted)]"
                          >
                            لا توجد خطط تقسيط حالياً. افتح أي فاتورة بيع غير مسددة بالكامل واختر &quot;إنشاء خطة تقسيط (بدون صكوك)&quot;.
                          </td>
                        </tr>
                      ) : (
                        installmentPlans.map((plan) => {
                          const overdueCount = plan.items.filter(
                            (it) => it.status === 'overdue'
                          ).length;
                          const nextItem = plan.items.find((it) => it.status !== 'paid');
                          const linkedInv = invoices.find((i) => i.id === plan.invoiceId);
                          return (
                            <tr key={plan.id} className="hover:bg-[var(--color-canvas)]/50">
                              <td className="px-4 py-3">
                                <span className="num-tabular font-semibold text-[var(--color-ink)] block">
                                  {plan.invoiceNumber}
                                </span>
                                <span className="text-[13px] text-[var(--color-muted)] block">
                                  {plan.partyName}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-left">
                                <MoneyText amount={plan.financedAmount} size="sm" />
                              </td>
                              <td className="px-4 py-3 text-left">
                                <MoneyText amount={plan.paidAmount} size="sm" tone="success" />
                              </td>
                              <td className="px-4 py-3 text-left">
                                <MoneyText
                                  amount={plan.remainingBalance}
                                  size="sm"
                                  tone={plan.remainingBalance > 0 ? 'warning' : 'muted'}
                                />
                              </td>
                              <td className="px-4 py-3">
                                {plan.remainingBalance <= 0 ? (
                                  <StatusBadge variant="success" size="sm">
                                    مكتمل السداد
                                  </StatusBadge>
                                ) : overdueCount > 0 ? (
                                  <StatusBadge variant="danger" size="sm">
                                    {`متأخر (${overdueCount} قسط)`}
                                  </StatusBadge>
                                ) : nextItem ? (
                                  <StatusBadge variant="teal" size="sm">
                                    {`الاستحقاق التالي ${nextItem.dueDate.slice(0, 10)}`}
                                  </StatusBadge>
                                ) : null}
                              </td>
                              <td className="px-4 py-3 text-left">
                                <div className="flex items-center justify-end gap-2">
                                  {nextItem && !isReadOnly && (
                                    <Button
                                      variant="primary"
                                      size="sm"
                                      onClick={() => openPayInstallmentModal(plan, nextItem)}
                                      leftIcon={<Banknote className="w-4 h-4" strokeWidth={1.75} />}
                                    >
                                      {AR_STRINGS.installments.payInstallment}
                                    </Button>
                                  )}
                                  {linkedInv && (
                                    <Button
                                      variant="secondary"
                                      size="sm"
                                      onClick={() => handleOpenDetails(linkedInv)}
                                      leftIcon={<Eye className="w-4 h-4" strokeWidth={1.75} />}
                                    >
                                      الجدول
                                    </Button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <DataTable<Invoice>
              title={activeTab === 'sales' ? 'سجل فواتير البيع' : 'سجل فواتير الشراء'}
              columns={columns}
              data={filteredInvoices}
              keyExtractor={(item) => item.id}
              exportFileName={`invoices_${activeTab}`}
              dateAccessor={(item) => item.date}
              groupByDate={(item) => item.date}
              columnPickerKey={`invoices_${activeTab}`}
              hideEmptyColumns
              filterOptions={[
                { label: 'معتمدة', value: 'posted' },
                { label: 'غير مسددة', value: 'unpaid' },
                { label: 'ملغاة', value: 'void' },
              ]}
              filterValue={statusFilter}
              onFilterChange={setStatusFilter}
              primaryRowAction={getPrimaryRowAction}
              rowActions={getRowActions}
              previewTitle={(item) => `فاتورة ${item.number}`}
              previewSubtitle={(item) =>
                `${getPartyName(item.partyId)} • ${new Date(item.date).toLocaleDateString('ar-IQ')}`
              }
              previewFullPageLabel="فتح الصفحة كاملة"
              onOpenFullPage={handleOpenDetails}
              renderPreview={(item, closePreview) => (
                <div className="space-y-4">
                  <div className="p-4 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] space-y-2.5 text-[14px]">
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--color-muted)]">الجهة:</span>
                      <span className="font-semibold text-[var(--color-ink)]">
                        {getPartyName(item.partyId)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--color-muted)]">الإجمالي:</span>
                      <MoneyText amount={item.total} size="md" />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--color-muted)]">المسدد:</span>
                      <MoneyText amount={item.paid} size="sm" tone="success" />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--color-muted)]">المتبقي:</span>
                      <MoneyText
                        amount={Math.max(0, item.total - item.paid)}
                        size="sm"
                        tone={item.total - item.paid > 0 ? 'warning' : 'muted'}
                      />
                    </div>
                  </div>

                  <div className="border border-[var(--color-line)] rounded-[var(--radius-control)] overflow-hidden">
                    <div className="px-3.5 py-2.5 bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[14px] font-semibold">
                      البنود ({item.lines.length})
                    </div>
                    <div className="divide-y divide-[var(--color-line)]">
                      {item.lines.map((l, idx) => (
                        <div
                          key={idx}
                          className="p-3 flex items-center justify-between gap-3 text-[14px]"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-[var(--color-ink)] block truncate">
                              {products.find((p) => p.id === l.productId)?.name || l.productId}
                            </span>
                            <span className="text-[var(--color-muted)] num-tabular">
                              الكمية: {l.quantity} × {formatWesternInt(l.unitPrice)}
                            </span>
                          </div>
                          <MoneyText amount={l.total} size="sm" />
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        closePreview();
                        setInvoiceToPrint(item);
                        setIsPrintModalOpen(true);
                      }}
                      leftIcon={<Printer className="w-4 h-4" strokeWidth={1.75} />}
                    >
                      طباعة الفاتورة
                    </Button>
                    {!isCashier && !isReadOnly && item.status !== 'void' && (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          closePreview();
                          setVoidReason('');
                          setInvoiceToVoid(item);
                        }}
                        leftIcon={<Ban className="w-4 h-4" strokeWidth={1.75} />}
                      >
                        {AR_STRINGS.invoices.voidInvoice}
                      </Button>
                    )}
                  </div>
                </div>
              )}
              emptyTitle={AR_STRINGS.invoices.emptyTitle}
              emptyDescription={AR_STRINGS.invoices.emptyDesc}
              emptyActionLabel={
                isReadOnly
                  ? undefined
                  : activeTab === 'sales'
                  ? 'إنشاء فاتورة بيع'
                  : !isCashier
                  ? 'إنشاء فاتورة شراء'
                  : undefined
              }
              onEmptyAction={
                isReadOnly
                  ? undefined
                  : activeTab === 'sales'
                  ? () => initNewForm('sale')
                  : !isCashier
                  ? () => initNewForm('purchase')
                  : undefined
              }
            />
          )}
        </>
      )}

      {/* Unsaved Changes Confirm Dialog */}
      <ConfirmDialog
        isOpen={showUnsavedConfirm}
        onClose={() => setShowUnsavedConfirm(false)}
        onConfirm={() => {
          setShowUnsavedConfirm(false);
          setIsDirty(false);
          setViewMode('list');
        }}
        title="مغادرة دون حفظ"
        message="لديك تعديلات غير محفوظة في هذه الفاتورة. هل تريد الرجوع وفقدان البيانات المدخلة؟"
        confirmLabel="مغادرة دون حفظ"
        cancelLabel="البقاء في الفاتورة"
        isDestructive
      />

      {/* Void Invoice Confirmation Dialog */}
      <ConfirmDialog
        isOpen={!!invoiceToVoid}
        onClose={() => setInvoiceToVoid(null)}
        onConfirm={handleConfirmVoid}
        title="إلغاء الفاتورة"
        message={
          invoiceToVoid
            ? `سيتم إلغاء الفاتورة ${invoiceToVoid.number}. راجع ما سيحدث بالأسفل قبل التأكيد.`
            : ''
        }
        confirmLabel="إلغاء الفاتورة"
        cancelLabel="رجوع"
        isDestructive
        isLoading={voiding}
      >
        <div className="space-y-3">
          {invoiceToVoid && (
            <ConsequenceBox
              variant="danger"
              consequence={buildVoidConsequence({
                invoiceNumber: invoiceToVoid.number,
                kind: invoiceToVoid.kind,
                partyName: getPartyName(invoiceToVoid.partyId),
                totalAmount: invoiceToVoid.total,
                paidAmount: invoiceToVoid.paid,
                paymentMethod: invoiceToVoid.paymentMethod,
                totalUnits: invoiceToVoid.lines.reduce((s, l) => s + l.quantity, 0),
              })}
            />
          )}
          <Input
            label="سبب الإلغاء (اختياري)"
            placeholder="مثال: خطأ في الكمية أو ألغى الزبون الطلب"
            value={voidReason}
            onChange={(e) => setVoidReason(e.target.value)}
          />
        </div>
      </ConfirmDialog>

      {/* Official Print Preview Modal (renders InvoicePrint; prints via #print-root) */}
      <Modal
        isOpen={isPrintModalOpen}
        onClose={() => {
          setIsPrintModalOpen(false);
          setInvoiceToPrint(null);
        }}
        title="معاينة طباعة الفاتورة (RTL)"
        maxWidth="xl"
      >
        {invoiceToPrint && (() => {
          const printDoc = (
            <InvoicePrint
              office={office}
              kind={invoiceToPrint.kind}
              number={invoiceToPrint.number}
              date={invoiceToPrint.date}
              status={invoiceToPrint.status}
              partyName={getPartyName(invoiceToPrint.partyId)}
              paymentMethod={invoiceToPrint.paymentMethod}
              lines={invoiceToPrint.lines.map((l) => ({
                productName: products.find((p) => p.id === l.productId)?.name || l.productId,
                quantity: l.quantity,
                unitPrice: l.unitPrice,
                total: l.total,
              }))}
              discount={invoiceToPrint.discount || 0}
              total={invoiceToPrint.total}
              notes={invoiceToPrint.notes}
              createdByName={user?.name}
              qrToken={invoiceToPrint.qrToken}
              qrOrigin={typeof window !== 'undefined' ? window.location.origin : ''}
            />
          );
          const triggerPrint = () => {
            void print(printDoc, {
              title: `${invoiceToPrint.kind === 'sale' ? 'فاتورة بيع' : 'فاتورة شراء'} - ${invoiceToPrint.number}`,
            });
          };
          return (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-3 bg-[var(--color-primary-soft)] border border-[var(--color-primary)] rounded-[var(--radius-control)] text-[14px] text-[var(--color-primary-strong)]">
                <span>فاتورة رسمية منسقة للطباعة باللغة العربية A4.</span>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={triggerPrint}
                  leftIcon={<Printer className="w-5 h-5" strokeWidth={1.75} />}
                >
                  طباعة الآن
                </Button>
              </div>

              {printDoc}

              <div className="flex justify-end gap-3 pt-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setIsPrintModalOpen(false);
                    setInvoiceToPrint(null);
                  }}
                >
                  {AR_STRINGS.common.back}
                </Button>
                <Button
                  variant="primary"
                  onClick={triggerPrint}
                  leftIcon={<Printer className="w-5 h-5" strokeWidth={1.75} />}
                >
                  طباعة الفاتورة
                </Button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Create Installment Plan Modal (NO CHEQUES) */}
      <Modal
        isOpen={!!planInvoiceTarget}
        onClose={() => setPlanInvoiceTarget(null)}
        title={AR_STRINGS.installments.createPlan}
      >
        {planInvoiceTarget && (
          <form onSubmit={handleCreateInstallmentPlan} noValidate className="space-y-4">
            {planFormError && (
              <div
                role="alert"
                className="p-3 bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] rounded-[var(--radius-control)] text-[14px] text-[var(--color-danger-ink)]"
              >
                {planFormError}
              </div>
            )}

            <div className="p-3 rounded-[var(--radius-control)] bg-[var(--color-primary-soft)] border border-[var(--color-primary)]/30 text-[14px] font-medium text-[var(--color-primary-strong)]">
              {AR_STRINGS.installments.noChequesNote}
            </div>

            <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] text-[14px] space-y-1">
              <div className="font-semibold text-[var(--color-ink)]">
                فاتورة <span className="num-tabular">{planInvoiceTarget.number}</span> —{' '}
                {getPartyName(planInvoiceTarget.partyId)}
              </div>
              <div className="flex items-center justify-between text-[var(--color-muted)]">
                <span>المتبقي القابل للتقسيط:</span>
                <MoneyText
                  amount={Math.max(0, planInvoiceTarget.total - planInvoiceTarget.paid)}
                  size="sm"
                  tone="primary"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <MoneyInput
                label="الدفعة المقدمة (اختياري)"
                value={planDownPayment}
                onChangeValue={setPlanDownPayment}
              />
              <Input
                label="تاريخ استحقاق القسط الأول"
                type="date"
                value={planFirstDueDate}
                onChange={(e) => setPlanFirstDueDate(e.target.value)}
                required
              />
            </div>

            {planDownPayment > 0 && (
              <div className="space-y-1.5">
                <span className="block text-[14px] font-semibold text-[var(--color-ink)]">
                  وسيلة استلام الدفعة المقدمة
                </span>
                <SegmentedControl
                  ariaLabel="وسيلة استلام الدفعة المقدمة"
                  value={planDownMethod}
                  onChange={(v) => setPlanDownMethod(v as 'cash' | 'transfer')}
                  options={[
                    { value: 'cash', label: 'نقدي' },
                    { value: 'transfer', label: 'تحويل مصرفي' },
                  ]}
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="عدد الأقساط"
                type="number"
                min={1}
                max={36}
                inputMode="numeric"
                value={planCount}
                onChange={(e) => setPlanCount(Math.max(1, parseInt(e.target.value, 10) || 1))}
                required
              />
              <Input
                label="الفاصل بالأيام بين الأقساط"
                type="number"
                min={1}
                max={365}
                inputMode="numeric"
                value={planIntervalDays}
                onChange={(e) => setPlanIntervalDays(Math.max(1, parseInt(e.target.value, 10) || 30))}
                required
              />
            </div>

            <Input
              label="ملاحظات خطة التقسيط (اختياري)"
              placeholder="مثال: اتفاق تقسيط شهري مباشر بدون صكوك"
              value={planNotes}
              onChange={(e) => setPlanNotes(e.target.value)}
            />

            <div className="flex justify-end gap-3 pt-4 border-t border-[var(--color-line)]">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPlanInvoiceTarget(null)}
                disabled={savingPlan}
              >
                {AR_STRINGS.common.back}
              </Button>
              <Button type="submit" variant="primary" isLoading={savingPlan}>
                {AR_STRINGS.installments.savePlan}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Pay Installment Modal (NO CHEQUES — Cash / Transfer Only) */}
      <Modal
        isOpen={!!installmentPayTarget}
        onClose={() => setInstallmentPayTarget(null)}
        title={AR_STRINGS.installments.payInstallment}
      >
        {installmentPayTarget && (
          <form onSubmit={handlePayInstallment} noValidate className="space-y-4">
            {instPayError && (
              <div
                role="alert"
                className="p-3 bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] rounded-[var(--radius-control)] text-[14px] text-[var(--color-danger-ink)]"
              >
                {instPayError}
              </div>
            )}

            <div className="p-3 rounded-[var(--radius-control)] bg-[var(--color-primary-soft)] border border-[var(--color-primary)]/30 text-[14px] font-medium text-[var(--color-primary-strong)]">
              {AR_STRINGS.installments.noChequesNote}
            </div>

            <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] text-[14px] space-y-1">
              <div className="font-semibold text-[var(--color-ink)]">
                فاتورة <span className="num-tabular">{installmentPayTarget.plan.invoiceNumber}</span> · القسط{' '}
                <span className="num-tabular">{installmentPayTarget.item.index}</span> (استحقاق{' '}
                <span className="num-tabular">{installmentPayTarget.item.dueDate.slice(0, 10)}</span>)
              </div>
              <div className="flex items-center justify-between text-[var(--color-muted)]">
                <span>المتبقي من القسط:</span>
                <MoneyText
                  amount={Math.max(
                    0,
                    installmentPayTarget.item.amount - installmentPayTarget.item.paidAmount
                  )}
                  size="sm"
                  tone="warning"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <MoneyInput
                label="المبلغ المدفوع (يدعم الدفع الجزئي)"
                value={instPayAmount}
                onChangeValue={setInstPayAmount}
                required
              />
              <Input
                label="تاريخ السداد"
                type="date"
                value={instPayDate}
                onChange={(e) => setInstPayDate(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-[14px] font-semibold text-[var(--color-ink)]">
                وسيلة السداد (نقدي أو تحويل فقط)
              </span>
              <SegmentedControl
                ariaLabel="وسيلة سداد القسط"
                value={instPayMethod}
                onChange={(v) => setInstPayMethod(v as 'cash' | 'transfer')}
                options={[
                  { value: 'cash', label: 'نقدي (الصندوق)' },
                  { value: 'transfer', label: 'تحويل مصرفي' },
                ]}
              />
            </div>

            <Input
              label="ملاحظات السداد (اختياري)"
              placeholder="مثال: استلام دفعة جزئية من القسط"
              value={instPayMemo}
              onChange={(e) => setInstPayMemo(e.target.value)}
            />

            <div className="flex justify-end gap-3 pt-4 border-t border-[var(--color-line)]">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setInstallmentPayTarget(null)}
                disabled={payingInstallment}
              >
                {AR_STRINGS.common.back}
              </Button>
              <Button type="submit" variant="primary" isLoading={payingInstallment}>
                {AR_STRINGS.installments.savePayment}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {user && !isCashier && !isReadOnly && (
        <InvoiceScannerModal
          isOpen={showScannerModal}
          onClose={() => setShowScannerModal(false)}
          user={user}
          products={products}
          suppliers={suppliers}
          warehouses={warehouses}
          onCreated={async (created) => {
            setActiveTab('purchases');
            setSavedSuccessInvoice(created);
            setViewMode('new_purchase');
            await loadData();
          }}
        />
      )}
    </div>
  );
};
