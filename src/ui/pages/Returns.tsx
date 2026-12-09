/**
 * src/ui/pages/Returns.tsx
 * Clinical Ledger Returns & Credit Notes Screen (Owner & Accountant):
 * - Sales Returns & Purchase Returns linked to posted invoices (original posted invoice never edited)
 * - Per-batch returnable quantity verification, stock restoration/deduction, period-lock check
 * - Balanced reversing double-entry journal entries tab & RTL Credit Note Print Modal
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Eye,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  Account,
  Invoice,
  JournalEntry,
  Party,
  ProductStockInfo,
  ReturnNote,
} from '../../domain/types';
import { getTodayYmd } from '../../domain/advancedAccounting';
import { ReturnableLineSummary } from '../../domain/returnsAndQuotes';
import {
  buildReturnConsequence,
  detectDateDistanceWarning,
} from '../../domain/simpleMode';
import { services } from '../../services';
import { useAuth } from '../context/AuthContext';
import { useNavigationIntent } from '../context/NavigationIntentContext';
import { useToast } from '../context/ToastContext';
import { useUiMode } from '../context/UiModeContext';
import { AR_STRINGS } from '../strings/ar';
import { Button } from '../components/Button';
import { ConsequenceBox } from '../components/ConsequenceBox';
import { Column, DataTable, RowAction } from '../components/DataTable';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { QuantityInput } from '../components/QuantityInput';
import { SearchableSelect } from '../components/SearchableSelect';
import { SegmentedControl } from '../components/SegmentedControl';
import { TableSkeleton } from '../components/Skeletons';
import { StatusBadge } from '../components/StatusBadge';
import { TabItem, Tabs } from '../components/Tabs';
import { formatWesternInt, MoneyText } from '../utils/formatMoney';

function makeReturnOpId(): string {
  return `op_ret_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export const Returns: React.FC = () => {
  const { user, office } = useAuth();
  const { consumeIntent } = useNavigationIntent();
  const { showToast } = useToast();
  const { isSimple } = useUiMode();
  const isReadOnly = user?.role === 'external_accountant';

  const [returnsList, setReturnsList] = useState<ReturnNote[]>([]);
  const [postedInvoices, setPostedInvoices] = useState<Invoice[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [products, setProducts] = useState<ProductStockInfo[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'list' | 'new' | 'detail'>('list');
  const [kindFilter, setKindFilter] = useState<string>('all');

  // Detail state
  const [selectedReturn, setSelectedReturn] = useState<ReturnNote | null>(null);
  const [detailTab, setDetailTab] = useState<'lines' | 'journal'>('lines');
  const [returnJournalEntries, setReturnJournalEntries] = useState<JournalEntry[]>([]);
  const [loadingJournal, setLoadingJournal] = useState(false);

  // Print modal
  const [returnToPrint, setReturnToPrint] = useState<ReturnNote | null>(null);

  // Create form state
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');
  const [summaryInvoice, setSummaryInvoice] = useState<Invoice | null>(null);
  const [returnableLines, setReturnableLines] = useState<ReturnableLineSummary[]>([]);
  const [qtyByKey, setQtyByKey] = useState<Record<string, number>>({});
  const [returnDate, setReturnDate] = useState(getTodayYmd());
  const [refundMethod, setRefundMethod] = useState<'credit' | 'cash' | 'transfer'>('credit');
  const [returnReason, setReturnReason] = useState('');
  const [reasonErr, setReasonErr] = useState<string | undefined>();
  const [warningConfirmed, setWarningConfirmed] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const savingLockRef = useRef(false);
  const opIdRef = useRef<string>(makeReturnOpId());

  const loadData = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      setLoadError(null);
      const [retData, invData, partyData, prodData, accData] = await Promise.all([
        services.getReturns(user),
        services.getInvoices(user),
        services.getParties(user),
        services.getProducts(user),
        services.getAccounts(user),
      ]);
      setReturnsList(retData);
      setPostedInvoices(invData.filter((i) => i.status === 'posted'));
      setParties(partyData);
      setProducts(prodData);
      setAccounts(accData);
    } catch (err: any) {
      setLoadError(err.message || 'تعذر تحميل سجل المرتجعات. اضغط على إعادة المحاولة.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const loadInvoiceSummary = useCallback(
    async (invoiceId: string) => {
      if (!user || !invoiceId) {
        setSummaryInvoice(null);
        setReturnableLines([]);
        setQtyByKey({});
        return;
      }
      try {
        setLoadingSummary(true);
        setFormError(null);
        const res = await services.getInvoiceReturnableSummary(user, invoiceId);
        setSummaryInvoice(res.invoice);
        setReturnableLines(res.lines);
        const initialQty: Record<string, number> = {};
        res.lines.forEach((l) => {
          initialQty[`${l.productId}::${l.batchId}`] = 0;
        });
        setQtyByKey(initialQty);
      } catch (err: any) {
        setFormError(err.message || 'تعذر قراءة تفاصيل الفاتورة المحددة.');
      } finally {
        setLoadingSummary(false);
      }
    },
    [user]
  );

  useEffect(() => {
    if (isSimple && detailTab === 'journal') {
      setDetailTab('lines');
    }
  }, [isSimple, detailTab]);

  // Handle cross-page navigation intent (e.g. from Invoice Detail "إنشاء مرتجع")
  useEffect(() => {
    const intent = consumeIntent('returns');
    if (intent?.action === 'create_return') {
      opIdRef.current = makeReturnOpId();
      setViewMode('new');
      setReturnDate(getTodayYmd());
      setRefundMethod('credit');
      setReturnReason('');
      setReasonErr(undefined);
      setWarningConfirmed(false);
      setFormError(null);
      if (intent.filter) {
        setSelectedInvoiceId(intent.filter);
        loadInvoiceSummary(intent.filter);
      }
    }
  }, [consumeIntent, loadInvoiceSummary]);

  const initNewReturnForm = () => {
    opIdRef.current = makeReturnOpId();
    setSelectedInvoiceId('');
    setSummaryInvoice(null);
    setReturnableLines([]);
    setQtyByKey({});
    setReturnDate(getTodayYmd());
    setRefundMethod('credit');
    setReturnReason('');
    setReasonErr(undefined);
    setWarningConfirmed(false);
    setFormError(null);
    setViewMode('new');
  };

  const handleOpenDetails = async (ret: ReturnNote) => {
    if (!user) return;
    setSelectedReturn(ret);
    setDetailTab('lines');
    setViewMode('detail');
    try {
      setLoadingJournal(true);
      const je = await services.getReturnJournalEntries(user, ret.id);
      setReturnJournalEntries(je);
    } catch {
      setReturnJournalEntries([]);
    } finally {
      setLoadingJournal(false);
    }
  };

  const getPartyName = useCallback(
    (partyId: string) => parties.find((p) => p.id === partyId)?.name || 'جهة غير محددة',
    [parties]
  );

  const getProductName = useCallback(
    (productId: string) => products.find((p) => p.id === productId)?.name || productId,
    [products]
  );

  const getBatchLabel = useCallback(
    (productId: string, batchId: string) => {
      const prod = products.find((p) => p.id === productId);
      const b = prod?.batches.find((x) => x.id === batchId);
      return b ? `${b.lotNumber} (${b.expiryDate})` : batchId;
    },
    [products]
  );

  const getAccountLabel = (accountId: string) => {
    const acc = accounts.find((a) => a.id === accountId);
    return acc ? `${acc.code} — ${acc.name}` : accountId;
  };

  const estimatedTotal = useMemo(() => {
    return returnableLines.reduce((sum, l) => {
      const key = `${l.productId}::${l.batchId}`;
      const q = Math.min(l.remainingQuantity, Math.max(0, qtyByKey[key] || 0));
      return sum + Math.round(l.effectiveCreditPerUnit * q);
    }, 0);
  }, [returnableLines, qtyByKey]);

  const { totalUnitsSelected, estimatedCogs } = useMemo(() => {
    let units = 0;
    let cogs = 0;
    for (const l of returnableLines) {
      const key = `${l.productId}::${l.batchId}`;
      const q = Math.min(l.remainingQuantity, Math.max(0, qtyByKey[key] || 0));
      units += q;
      const prod = products.find((p) => p.id === l.productId);
      cogs += Math.round((prod?.avgCost || 0) * q);
    }
    return { totalUnitsSelected: units, estimatedCogs: cogs };
  }, [returnableLines, qtyByKey, products]);

  const dateWarning = useMemo(
    () => detectDateDistanceWarning(returnDate, getTodayYmd()),
    [returnDate]
  );

  const returnConsequence = useMemo(
    () =>
      buildReturnConsequence({
        kind: summaryInvoice?.kind === 'purchase' ? 'purchase' : 'sale',
        partyName: summaryInvoice ? getPartyName(summaryInvoice.partyId) : '',
        refundMethod,
        totalUnits: totalUnitsSelected,
        totalAmount: estimatedTotal,
        cogsTotal: summaryInvoice?.kind === 'sale' ? estimatedCogs : 0,
      }),
    [summaryInvoice, getPartyName, refundMethod, totalUnitsSelected, estimatedTotal, estimatedCogs]
  );

  const handleSaveReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || savingLockRef.current || submitting) return;
    setFormError(null);

    if (!selectedInvoiceId || !summaryInvoice) {
      setFormError('يرجى اختيار الفاتورة الأصلية المعتمدة أولاً.');
      return;
    }

    const linesToSubmit = returnableLines
      .map((l) => ({
        productId: l.productId,
        batchId: l.batchId,
        quantity: Math.round(qtyByKey[`${l.productId}::${l.batchId}`] || 0),
      }))
      .filter((l) => l.quantity > 0);

    if (linesToSubmit.length === 0) {
      setFormError('حدد كمية مرتجعة أكبر من صفر لصنف واحد على الأقل.');
      return;
    }

    if (!returnReason.trim()) {
      setReasonErr('سبب المرتجع إلزامي لتوثيق الإشعار.');
      setFormError('يرجى كتابة سبب المرتجع.');
      return;
    }

    if (dateWarning && !warningConfirmed) {
      setFormError('التاريخ المختار بعيد عن اليوم. فعّل خيار "متأكد، احفظ" للمتابعة.');
      return;
    }

    savingLockRef.current = true;
    try {
      setSubmitting(true);
      const created = await services.createReturnNote(user, {
        originalInvoiceId: selectedInvoiceId,
        date: new Date(`${returnDate}T12:00:00`).toISOString(),
        refundMethod,
        lines: linesToSubmit,
        reason: returnReason.trim(),
        clientOpId: opIdRef.current,
      });
      opIdRef.current = makeReturnOpId();
      setWarningConfirmed(false);
      showToast(AR_STRINGS.returns.createdSuccess, 'success');
      await loadData();
      await handleOpenDetails(created);
    } catch (err: any) {
      setFormError(err.message || 'تعذر إنشاء إشعار المرتجع.');
    } finally {
      savingLockRef.current = false;
      setSubmitting(false);
    }
  };

  const filteredReturns = useMemo(() => {
    if (kindFilter === 'all') return returnsList;
    return returnsList.filter((r) => r.kind === kindFilter);
  }, [returnsList, kindFilter]);

  const invoiceOptions = postedInvoices.map((inv) => ({
    value: inv.id,
    label: `${inv.number} — ${getPartyName(inv.partyId)}`,
    meta: `${inv.kind === 'sale' ? 'بيع' : 'شراء'} · ${formatWesternInt(inv.total)} د.ع`,
  }));

  const columns: Column<ReturnNote>[] = [
    {
      key: 'number',
      header: 'رقم الإشعار',
      sortable: true,
      mobilePriority: 1,
      searchValue: (item) =>
        `${item.number} ${item.originalInvoiceNumber} ${getPartyName(item.partyId)}`,
      render: (item) => (
        <div>
          <span className="num-tabular font-semibold text-[var(--color-ink)] block">
            {item.number}
          </span>
          <span className="text-[14px] text-[var(--color-muted)] num-tabular block">
            فاتورة: {item.originalInvoiceNumber}
          </span>
        </div>
      ),
    },
    {
      key: 'kind',
      header: 'النوع',
      mobilePriority: 'status',
      render: (item) =>
        item.kind === 'sale_return' ? (
          <StatusBadge variant="teal" size="sm">
            {AR_STRINGS.returns.saleReturn}
          </StatusBadge>
        ) : (
          <StatusBadge variant="warning" size="sm">
            {AR_STRINGS.returns.purchaseReturn}
          </StatusBadge>
        ),
    },
    {
      key: 'partyId',
      header: 'الجهة',
      mobilePriority: 'hide',
      render: (item) => (
        <span className="font-medium text-[var(--color-ink)]">{getPartyName(item.partyId)}</span>
      ),
    },
    {
      key: 'refundMethod',
      header: 'التسوية',
      mobilePriority: 'hide',
      render: (item) => (
        <span className="text-[14px] text-[var(--color-ink)]">
          {item.refundMethod === 'credit'
            ? 'خصم من الرصيد'
            : item.refundMethod === 'cash'
            ? 'نقدي'
            : 'تحويل مصرفي'}
        </span>
      ),
    },
    {
      key: 'total',
      header: 'القيمة الدائنة',
      sortable: true,
      align: 'left',
      mobilePriority: 2,
      render: (item) => <MoneyText amount={item.total} size="md" tone="primary" />,
    },
  ];

  const getRowActions = (item: ReturnNote): RowAction<ReturnNote>[] => [
    {
      key: 'details',
      label: 'التفاصيل والقيود',
      icon: <Eye className="w-4 h-4" strokeWidth={1.75} />,
      onClick: () => handleOpenDetails(item),
    },
    {
      key: 'print',
      label: 'طباعة الإشعار',
      icon: <Printer className="w-4 h-4" strokeWidth={1.75} />,
      onClick: () => setReturnToPrint(item),
    },
  ];

  return (
    <div className="space-y-6" dir="rtl">
      {viewMode === 'new' ? (
        <form onSubmit={handleSaveReturn} className="space-y-5" noValidate>
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--color-line)]">
            <div className="flex items-center gap-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setViewMode('list')}
                leftIcon={<ArrowRight className="w-5 h-5" strokeWidth={1.75} />}
              >
                رجوع
              </Button>
              <div>
                <h1 className="clinical-heading-1">إصدار إشعار مرتجع مرتبط بفاتورة</h1>
                <p className="text-[14px] text-[var(--color-muted)]">
                  {isSimple
                    ? 'لا تُعدّل الفاتورة الأصلية؛ يتم تعديل المخزون ورصيد الزبون أو المورد تلقائياً.'
                    : 'لا تُعدّل الفاتورة الأصلية المعتمدة؛ يتم تعديل المخزون بالوجبة وتسجيل قيود عكسية متوازنة.'}
                </p>
              </div>
            </div>
          </div>

          {formError && (
            <div
              role="alert"
              className="p-4 bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] rounded-[var(--radius-control)] text-[14px] font-semibold text-[var(--color-danger-ink)] flex items-start gap-2.5"
            >
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
              <span>{formError}</span>
            </div>
          )}

          <section className="clinical-card p-5 grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
            <SearchableSelect
              label="الفاتورة الأصلية المعتمدة"
              value={selectedInvoiceId}
              onChange={(id) => {
                setSelectedInvoiceId(id);
                loadInvoiceSummary(id);
              }}
              options={invoiceOptions}
              placeholder="اختر فاتورة بيع أو شراء معتمدة..."
              searchPlaceholder="ابحث برقم الفاتورة أو اسم الجهة..."
              required
            />

            <Input
              label="تاريخ إشعار المرتجع"
              type="date"
              value={returnDate}
              onChange={(e) => {
                setReturnDate(e.target.value);
                setWarningConfirmed(false);
              }}
              required
            />

            <div className="space-y-1.5">
              <span className="block text-[14px] font-semibold text-[var(--color-ink)]">
                طريقة تسوية المرتجع
              </span>
              <SegmentedControl
                ariaLabel="طريقة تسوية المرتجع"
                value={refundMethod}
                onChange={(v) => setRefundMethod(v as 'credit' | 'cash' | 'transfer')}
                options={[
                  { value: 'credit', label: 'خصم من الرصيد' },
                  { value: 'cash', label: 'نقدي' },
                  { value: 'transfer', label: 'تحويل' },
                ]}
              />
            </div>
          </section>

          {loadingSummary ? (
            <TableSkeleton rows={3} />
          ) : summaryInvoice ? (
            <section className="clinical-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--color-line)]">
                <div>
                  <h2 className="clinical-heading-3">
                    بنود الفاتورة <span className="num-tabular">{summaryInvoice.number}</span> (
                    {summaryInvoice.kind === 'sale' ? 'بيع' : 'شراء'})
                  </h2>
                  <p className="text-[14px] text-[var(--color-muted)]">
                    الجهة: {getPartyName(summaryInvoice.partyId)} · حدد الكميات المرتجعة لكل وجبة.
                  </p>
                </div>

                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const all: Record<string, number> = {};
                    returnableLines.forEach((l) => {
                      all[`${l.productId}::${l.batchId}`] = l.remainingQuantity;
                    });
                    setQtyByKey(all);
                  }}
                >
                  إرجاع كامل الكمية المتبقية
                </Button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-right text-[14px]">
                  <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[var(--color-muted)]">
                    <tr>
                      <th scope="col" className="px-3 py-2.5 font-semibold">المادة الطبية</th>
                      <th scope="col" className="px-3 py-2.5 font-semibold">الوجبة</th>
                      <th scope="col" className="px-3 py-2.5 font-semibold text-center">الأصلية</th>
                      <th scope="col" className="px-3 py-2.5 font-semibold text-center">المتاح للإرجاع</th>
                      <th scope="col" className="px-3 py-2.5 font-semibold">الكمية المرتجعة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]">
                    {returnableLines.map((line) => {
                      const key = `${line.productId}::${line.batchId}`;
                      const curVal = qtyByKey[key] || 0;
                      return (
                        <tr key={key}>
                          <td className="px-3 py-3 font-semibold text-[var(--color-ink)]">
                            {getProductName(line.productId)}
                          </td>
                          <td className="px-3 py-3 num-tabular text-[var(--color-muted)]">
                            {getBatchLabel(line.productId, line.batchId)}
                          </td>
                          <td className="px-3 py-3 text-center num-tabular">
                            {line.originalQuantity}
                          </td>
                          <td className="px-3 py-3 text-center num-tabular font-semibold text-[var(--color-primary-strong)]">
                            {line.remainingQuantity}
                          </td>
                          <td className="px-3 py-3 w-44">
                            <QuantityInput
                              value={curVal}
                              min={0}
                              max={line.remainingQuantity}
                              unit={products.find((p) => p.id === line.productId)?.unit}
                              disabled={line.remainingQuantity <= 0}
                              ariaLabel={`الكمية المرتجعة من ${getProductName(line.productId)}`}
                              onChangeValue={(parsed) => {
                                const clamped = Math.max(0, Math.min(line.remainingQuantity, parsed));
                                setQtyByKey((prev) => ({ ...prev, [key]: clamped }));
                              }}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <section className="clinical-card p-5 space-y-4">
            <Input
              label="سبب المرتجع"
              placeholder="مثال: بضاعة قريبة الصلاحية أو اختلاف الكمية المستلمة"
              value={returnReason}
              onChange={(e) => {
                setReturnReason(e.target.value);
                if (reasonErr) setReasonErr(undefined);
              }}
              onBlur={() => {
                if (!returnReason.trim()) setReasonErr('سبب المرتجع مطلوب لتوثيق الإشعار.');
              }}
              error={reasonErr}
              required
            />

            {dateWarning && (
              <div
                role="status"
                className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] text-[var(--color-warning-ink)] space-y-2 text-[14px]"
              >
                <p className="font-semibold">{dateWarning.messageArabic}</p>
                <label className="flex items-center gap-2 cursor-pointer min-h-[36px] font-bold">
                  <input
                    type="checkbox"
                    checked={warningConfirmed}
                    onChange={(e) => setWarningConfirmed(e.target.checked)}
                    className="w-4 h-4 accent-[var(--color-primary)]"
                  />
                  <span>متأكد، احفظ</span>
                </label>
              </div>
            )}

            <ConsequenceBox consequence={returnConsequence} />

            <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-[var(--color-line)]">
              <div>
                <span className="text-[14px] text-[var(--color-muted)] block">
                  قيمة الإشعار التقديرية
                </span>
                <MoneyText amount={estimatedTotal} size="xl" tone="primary" />
              </div>

              <div className="flex items-center gap-2.5">
                <Button type="button" variant="secondary" onClick={() => setViewMode('list')}>
                  رجوع
                </Button>
                <Button type="submit" variant="primary" isLoading={submitting} disabled={submitting}>
                  {AR_STRINGS.returns.saveReturn}
                </Button>
              </div>
            </div>
          </section>
        </form>
      ) : viewMode === 'detail' && selectedReturn ? (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--color-line)]">
            <div className="flex items-start gap-3">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSelectedReturn(null);
                  setViewMode('list');
                }}
                leftIcon={<ArrowRight className="w-5 h-5" strokeWidth={1.75} />}
              >
                رجوع
              </Button>
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="clinical-heading-1 num-tabular">{selectedReturn.number}</h1>
                  {selectedReturn.kind === 'sale_return' ? (
                    <StatusBadge variant="teal">{AR_STRINGS.returns.saleReturn}</StatusBadge>
                  ) : (
                    <StatusBadge variant="warning">{AR_STRINGS.returns.purchaseReturn}</StatusBadge>
                  )}
                </div>
                <p className="text-[14px] text-[var(--color-muted)] mt-1">
                  مرتبط بالفاتورة <span className="num-tabular">{selectedReturn.originalInvoiceNumber}</span> ·{' '}
                  {getPartyName(selectedReturn.partyId)}
                </p>
              </div>
            </div>

            <Button
              variant="primary"
              onClick={() => setReturnToPrint(selectedReturn)}
              leftIcon={<Printer className="w-5 h-5" strokeWidth={1.75} />}
            >
              طباعة الإشعار
            </Button>
          </div>

          <section className="clinical-card p-5 grid grid-cols-2 sm:grid-cols-4 gap-4 text-[14px]">
            <div>
              <span className="text-[var(--color-muted)] block">التاريخ</span>
              <span className="font-semibold num-tabular mt-0.5 block">
                {new Date(selectedReturn.date).toLocaleDateString('en-CA')}
              </span>
            </div>
            <div>
              <span className="text-[var(--color-muted)] block">التسوية</span>
              <span className="font-semibold mt-0.5 block">
                {selectedReturn.refundMethod === 'credit'
                  ? 'خصم من الرصيد'
                  : selectedReturn.refundMethod === 'cash'
                  ? 'نقدي'
                  : 'تحويل مصرفي'}
              </span>
            </div>
            <div>
              <span className="text-[var(--color-muted)] block">السبب</span>
              <span className="font-semibold mt-0.5 block">{selectedReturn.reason}</span>
            </div>
            <div>
              <span className="text-[var(--color-muted)] block">إجمالي الإشعار</span>
              <div className="mt-0.5">
                <MoneyText amount={selectedReturn.total} size="lg" tone="primary" />
              </div>
            </div>
          </section>

          <Tabs
            tabs={[
              {
                key: 'lines',
                label: 'البنود والوجبات',
                icon: <RotateCcw className="w-5 h-5" strokeWidth={1.75} />,
                count: selectedReturn.lines.length,
              },
              ...(!isSimple
                ? [
                    {
                      key: 'journal',
                      label: 'القيود العكسية',
                      icon: <BookOpen className="w-5 h-5" strokeWidth={1.75} />,
                      count: returnJournalEntries.length,
                    },
                  ]
                : []),
            ] as TabItem[]}
            activeKey={detailTab}
            onChange={(k) => setDetailTab(k as 'lines' | 'journal')}
          />

          {detailTab === 'lines' ? (
            <div className="bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[var(--radius-card)] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-right text-[15px]">
                  <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[14px] text-[var(--color-muted)]">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-semibold">المادة الطبية</th>
                      <th scope="col" className="px-4 py-3 font-semibold">الوجبة</th>
                      <th scope="col" className="px-4 py-3 font-semibold text-center">الكمية المرتجعة</th>
                      <th scope="col" className="px-4 py-3 font-semibold text-left">قيمة الوحدة</th>
                      <th scope="col" className="px-4 py-3 font-semibold text-left">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]">
                    {selectedReturn.lines.map((l, idx) => (
                      <tr key={`${l.productId}_${l.batchId}_${idx}`}>
                        <td className="px-4 py-3.5 font-semibold text-[var(--color-ink)]">
                          {getProductName(l.productId)}
                        </td>
                        <td className="px-4 py-3.5 num-tabular text-[14px] text-[var(--color-muted)]">
                          {getBatchLabel(l.productId, l.batchId)}
                        </td>
                        <td className="px-4 py-3.5 text-center num-tabular font-semibold">
                          {l.quantity}
                        </td>
                        <td className="px-4 py-3.5 text-left num-tabular">
                          <MoneyText amount={l.unitPrice} size="sm" />
                        </td>
                        <td className="px-4 py-3.5 text-left">
                          <MoneyText amount={l.total} size="md" tone="primary" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : loadingJournal ? (
            <TableSkeleton rows={3} />
          ) : (
            <div className="space-y-4">
              {returnJournalEntries.map((je) => {
                const sumDr = je.lines.reduce((s, l) => s + l.debit, 0);
                const sumCr = je.lines.reduce((s, l) => s + l.credit, 0);
                return (
                  <div
                    key={je.id}
                    className="bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[var(--radius-card)] overflow-hidden"
                  >
                    <div className="px-4 py-3 bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] flex justify-between gap-2">
                      <span className="font-semibold text-[var(--color-ink)]">{je.memo}</span>
                      <span className="num-tabular text-[14px] text-[var(--color-muted)]">
                        {new Date(je.date).toLocaleDateString('en-CA')}
                      </span>
                    </div>
                    <table className="w-full text-right text-[14px]">
                      <thead className="bg-[var(--color-canvas)] border-b border-[var(--color-line)] text-[var(--color-muted)]">
                        <tr>
                          <th scope="col" className="px-4 py-2.5 font-semibold">الحساب</th>
                          <th scope="col" className="px-4 py-2.5 font-semibold text-left">مدين</th>
                          <th scope="col" className="px-4 py-2.5 font-semibold text-left">دائن</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-line)]">
                        {je.lines.map((jl, i) => (
                          <tr key={i}>
                            <td className="px-4 py-2.5 font-medium">{getAccountLabel(jl.accountId)}</td>
                            <td className="px-4 py-2.5 text-left num-tabular">
                              {jl.debit > 0 ? <MoneyText amount={jl.debit} size="sm" /> : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-left num-tabular">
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
                          <td className="px-4 py-2.5">الإجمالي</td>
                          <td className="px-4 py-2.5 text-left"><MoneyText amount={sumDr} size="sm" /></td>
                          <td className="px-4 py-2.5 text-left"><MoneyText amount={sumCr} size="sm" tone="success" /></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--color-line)]">
            <div>
              <h1 className="clinical-heading-1">{AR_STRINGS.returns.title}</h1>
              <p className="text-[14px] text-[var(--color-muted)] mt-1 clinical-prose">
                {AR_STRINGS.returns.subtitle}
              </p>
            </div>

            {!isReadOnly && (
              <Button
                variant="primary"
                onClick={initNewReturnForm}
                leftIcon={<Plus className="w-5 h-5" strokeWidth={1.75} />}
              >
                {AR_STRINGS.returns.newReturn}
              </Button>
            )}
          </div>

          {loadError ? (
            <div
              role="alert"
              className="clinical-card p-6 border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)]/40 flex items-center justify-between gap-4"
            >
              <span className="text-[14px] font-semibold text-[var(--color-danger-ink)]">
                {loadError}
              </span>
              <Button
                variant="secondary"
                onClick={loadData}
                leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
              >
                إعادة المحاولة
              </Button>
            </div>
          ) : loading ? (
            <TableSkeleton rows={5} />
          ) : (
            <DataTable<ReturnNote>
              title="سجل إشعارات المرتجعات"
              columns={columns}
              data={filteredReturns}
              keyExtractor={(item) => item.id}
              exportFileName="returns_credit_notes"
              dateAccessor={(item) => item.date}
              filterOptions={[
                { label: AR_STRINGS.returns.saleReturn, value: 'sale_return' },
                { label: AR_STRINGS.returns.purchaseReturn, value: 'purchase_return' },
              ]}
              filterValue={kindFilter}
              onFilterChange={setKindFilter}
              rowActions={getRowActions}
              previewTitle={(item) => `إشعار مرتجع ${item.number}`}
              previewSubtitle={(item) =>
                `${getPartyName(item.partyId)} • فاتورة ${item.originalInvoiceNumber}`
              }
              previewFullPageLabel="فتح الإشعار والقيود"
              onOpenFullPage={handleOpenDetails}
              emptyTitle={AR_STRINGS.returns.emptyTitle}
              emptyDescription={AR_STRINGS.returns.emptyDesc}
              emptyActionLabel={isReadOnly ? undefined : AR_STRINGS.returns.newReturn}
              onEmptyAction={isReadOnly ? undefined : initNewReturnForm}
            />
          )}
        </>
      )}

      {/* Credit Note Print Modal */}
      <Modal
        isOpen={!!returnToPrint}
        onClose={() => setReturnToPrint(null)}
        title="معاينة طباعة إشعار المرتجع (RTL)"
        maxWidth="xl"
      >
        {returnToPrint && (
          <div className="space-y-4">
            <div
              id="printable-section"
              className="p-8 bg-white border border-[var(--color-line)] rounded-[var(--radius-control)] text-[var(--color-ink)] space-y-5"
              dir="rtl"
              lang="ar"
            >
              <div className="flex items-center justify-between border-b-2 border-[var(--color-ink)] pb-4">
                <div>
                  <h1 className="text-[20px] font-bold">{office?.name || AR_STRINGS.app.title}</h1>
                  <p className="text-[14px] text-[var(--color-muted)]">
                    {office?.city} | <span className="num-tabular">{office?.phone}</span>
                  </p>
                </div>
                <div className="text-left text-[14px]">
                  <div className="font-bold">
                    {returnToPrint.kind === 'sale_return'
                      ? 'إشعار دائن — مرتجع مبيعات'
                      : 'إشعار مدين — مرتجع مشتريات'}
                  </div>
                  <div className="num-tabular font-bold text-[var(--color-primary-strong)]">
                    {returnToPrint.number}
                  </div>
                  <div className="num-tabular text-[var(--color-muted)]">
                    التاريخ: {new Date(returnToPrint.date).toLocaleDateString('en-CA')}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 p-3 bg-[var(--color-surface-subtle)] border border-[var(--color-line)] rounded-[8px] text-[14px]">
                <div>
                  <span className="text-[var(--color-muted)] block">الجهة:</span>
                  <strong>{getPartyName(returnToPrint.partyId)}</strong>
                </div>
                <div>
                  <span className="text-[var(--color-muted)] block">مرجع الفاتورة الأصلية:</span>
                  <strong className="num-tabular">{returnToPrint.originalInvoiceNumber}</strong>
                </div>
              </div>

              <table className="w-full text-right text-[14px] border border-[var(--color-line)]">
                <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] font-bold">
                  <tr>
                    <th scope="col" className="p-2.5 border-l border-[var(--color-line)]">المادة</th>
                    <th scope="col" className="p-2.5 border-l border-[var(--color-line)]">الوجبة</th>
                    <th scope="col" className="p-2.5 border-l border-[var(--color-line)] text-center">الكمية</th>
                    <th scope="col" className="p-2.5 text-left">القيمة (د.ع)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]">
                  {returnToPrint.lines.map((l, idx) => (
                    <tr key={idx}>
                      <td className="p-2.5 border-l border-[var(--color-line)]">
                        {getProductName(l.productId)}
                      </td>
                      <td className="p-2.5 border-l border-[var(--color-line)] num-tabular">
                        {getBatchLabel(l.productId, l.batchId)}
                      </td>
                      <td className="p-2.5 border-l border-[var(--color-line)] text-center num-tabular">
                        {l.quantity}
                      </td>
                      <td className="p-2.5 text-left font-bold num-tabular">
                        {formatWesternInt(l.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="flex justify-between items-center pt-2 border-t border-[var(--color-line)] font-bold">
                <span>السبب: {returnToPrint.reason}</span>
                <span className="num-tabular text-[16px]">
                  الإجمالي: {formatWesternInt(returnToPrint.total)} د.ع
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-3">
              <Button variant="secondary" onClick={() => setReturnToPrint(null)}>
                {AR_STRINGS.common.back}
              </Button>
              <Button
                variant="primary"
                onClick={() => window.print()}
                leftIcon={<Printer className="w-5 h-5" strokeWidth={1.75} />}
              >
                طباعة الآن
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
