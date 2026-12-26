/**
 * src/ui/pages/Quotations.tsx
 * Clinical Ledger Quotations Screen:
 * - List view with status filter (ساري / محول لفاتورة / منتهي الصلاحية) & Drawer preview
 * - Create quotation with lines, validity date, discount, blur validation
 * - Detail view with one-click "تحويل إلى فاتورة" (identical lines & totals)
 * - Official Arabic RTL Print / Save to PDF modal (QuotationPrint + usePrint())
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  FileCheck2,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { Party, ProductStockInfo, Quotation } from '../../domain/types';
import { services } from '../../services';
import { secureRandomId } from '../../utils/random';
import { useAuth } from '../context/AuthContext';
import { useNavigationIntent } from '../context/NavigationIntentContext';
import { useToast } from '../context/ToastContext';
import { AR_STRINGS } from '../strings/ar';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Column, DataTable, RowAction } from '../components/DataTable';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { MoneyInput } from '../components/MoneyInput';
import { PageHeader } from '../components/PageHeader';
import { InlineErrorCard } from '../components/PageStateCards';
import { QuantityInput } from '../components/QuantityInput';
import { SearchableSelect } from '../components/SearchableSelect';
import { SegmentedControl } from '../components/SegmentedControl';
import { TableSkeleton } from '../components/Skeletons';
import { StatusBadge } from '../components/StatusBadge';
import { formatWesternInt, MoneyText } from '../utils/formatMoney';

interface DraftQuoteLine {
  uid: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  discount: number;
}

function makeUid(): string {
  return secureRandomId('ql', '', 6);
}

function addDaysYmd(days: number): string {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

import { QuotationPrint, usePrint } from '../print';

export const Quotations: React.FC = () => {
  const { user, office } = useAuth();
  const { print } = usePrint();
  const { navigateWithIntent } = useNavigationIntent();
  const { showToast } = useToast();
  const isReadOnly = user?.role === 'external_accountant';

  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [customers, setCustomers] = useState<Party[]>([]);
  const [products, setProducts] = useState<ProductStockInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'list' | 'new' | 'detail'>('list');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedQuote, setSelectedQuote] = useState<Quotation | null>(null);

  // Print modal
  const [quoteToPrint, setQuoteToPrint] = useState<Quotation | null>(null);

  // Convert dialog
  const [quoteToConvert, setQuoteToConvert] = useState<Quotation | null>(null);
  const [convertPayMethod, setConvertPayMethod] = useState<'credit' | 'cash' | 'transfer'>('credit');
  const [converting, setConverting] = useState(false);

  // Form state
  const [formPartyId, setFormPartyId] = useState('');
  const [formDate, setFormDate] = useState(new Date().toISOString().slice(0, 10));
  const [formValidUntil, setFormValidUntil] = useState(addDaysYmd(14));
  const [formDiscount, setFormDiscount] = useState(0);
  const [formNotes, setFormNotes] = useState('');
  const [draftLines, setDraftLines] = useState<DraftQuoteLine[]>([
    { uid: makeUid(), productId: '', quantity: 1, unitPrice: 0, discount: 0 },
  ]);
  const [formPartyErr, setFormPartyErr] = useState<string | undefined>();
  const [formValidErr, setFormValidErr] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const saveLockRef = useRef(false);
  const convertLockRef = useRef(false);

  const loadData = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      setLoadError(null);
      const [qList, custList, prodList] = await Promise.all([
        services.getQuotations(user),
        services.getParties(user, 'customer'),
        services.getProducts(user),
      ]);
      setQuotations(qList);
      setCustomers(custList);
      setProducts(prodList.filter((p) => p.active));
    } catch (err: any) {
      setLoadError(
        err.message || 'تعذر تحميل عروض الأسعار حالياً. اضغط على إعادة المحاولة.'
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const getPartyName = useCallback(
    (partyId: string) => customers.find((c) => c.id === partyId)?.name || 'عميل غير محدد',
    [customers]
  );

  const initNewQuotation = () => {
    setFormPartyId(customers[0]?.id || '');
    setFormDate(new Date().toISOString().slice(0, 10));
    setFormValidUntil(addDaysYmd(14));
    setFormDiscount(0);
    setFormNotes('');
    setDraftLines([{ uid: makeUid(), productId: '', quantity: 1, unitPrice: 0, discount: 0 }]);
    setFormPartyErr(undefined);
    setFormValidErr(undefined);
    setFormError(null);
    setViewMode('new');
  };

  const draftTotals = useMemo(() => {
    const subtotal = draftLines.reduce((sum, l) => {
      const lineNet = Math.max(0, Math.round(l.quantity * l.unitPrice) - Math.round(l.discount || 0));
      return sum + lineNet;
    }, 0);
    const disc = Math.max(0, Math.round(formDiscount || 0));
    return {
      subtotal,
      discount: disc,
      total: Math.max(0, subtotal - disc),
    };
  }, [draftLines, formDiscount]);

  const handleSaveQuotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || saveLockRef.current || submitting) return;
    setFormError(null);

    if (!formPartyId) {
      setFormPartyErr('يرجى اختيار العميل أو المستشفى لعرض السعر.');
      setFormError('تعذر حفظ عرض السعر لعدم تحديد العميل.');
      return;
    }
    if (!formValidUntil || formValidUntil < formDate) {
      setFormValidErr('تاريخ انتهاء الصلاحية يجب أن يكون مساوياً لتاريخ الإصدار أو بعده.');
      setFormError('تاريخ انتهاء الصلاحية غير صالح.');
      return;
    }

    const validLines = draftLines.filter((l) => l.productId && l.quantity > 0);
    if (validLines.length === 0) {
      setFormError('يرجى اختيار مادة طبية واحدة على الأقل بكمية أكبر من صفر.');
      return;
    }

    saveLockRef.current = true;
    try {
      setSubmitting(true);
      const created = await services.createQuotation(user, {
        date: new Date(`${formDate}T10:00:00`).toISOString(),
        validUntil: formValidUntil,
        partyId: formPartyId,
        discount: Math.round(formDiscount || 0),
        notes: formNotes.trim() || undefined,
        lines: validLines.map((l) => ({
          productId: l.productId,
          quantity: Math.round(l.quantity),
          unitPrice: Math.round(l.unitPrice),
          discount: Math.round(l.discount || 0),
        })),
      });

      showToast(AR_STRINGS.quotations.createdSuccess, 'success');
      await loadData();
      setSelectedQuote(created);
      setViewMode('detail');
    } catch (err: any) {
      setFormError(err.message || 'تعذر حفظ عرض السعر. راجع البيانات المدخلة.');
    } finally {
      setSubmitting(false);
      saveLockRef.current = false;
    }
  };

  const handleConfirmConvert = async () => {
    if (!user || !quoteToConvert || convertLockRef.current || converting) return;
    convertLockRef.current = true;
    try {
      setConverting(true);
      const res = await services.convertQuotationToInvoice(user, quoteToConvert.id, {
        paymentMethod: convertPayMethod,
      });
      showToast(
        `${AR_STRINGS.quotations.convertedSuccess} (${res.invoice.number})`,
        'success'
      );
      setQuoteToConvert(null);
      await loadData();
      setSelectedQuote(res.quotation);
      setViewMode('detail');
    } catch (err: any) {
      showToast(err.message || 'تعذر تحويل عرض السعر إلى فاتورة.', 'error');
    } finally {
      setConverting(false);
      convertLockRef.current = false;
    }
  };

  const filteredQuotations = useMemo(() => {
    if (statusFilter === 'all') return quotations;
    return quotations.filter((q) => q.status === statusFilter);
  }, [quotations, statusFilter]);

  const renderStatusBadge = (status: Quotation['status']) => {
    if (status === 'converted') {
      return (
        <StatusBadge variant="success" size="sm">
          {AR_STRINGS.quotations.statusConverted}
        </StatusBadge>
      );
    }
    if (status === 'expired') {
      return (
        <StatusBadge variant="danger" size="sm">
          {AR_STRINGS.quotations.statusExpired}
        </StatusBadge>
      );
    }
    return (
      <StatusBadge variant="teal" size="sm">
        {AR_STRINGS.quotations.statusSent}
      </StatusBadge>
    );
  };

  const columns: Column<Quotation>[] = [
    {
      key: 'number',
      header: 'رقم العرض',
      sortable: true,
      mobilePriority: 1,
      searchValue: (item) => `${item.number} ${getPartyName(item.partyId)}`,
      render: (item) => (
        <div>
          <span className="num-tabular font-semibold text-[var(--color-ink)] block">
            {item.number}
          </span>
          <span className="text-[14px] text-[var(--color-muted)] block md:hidden">
            {getPartyName(item.partyId)}
          </span>
          <span className="text-[14px] text-[var(--color-muted)] num-tabular hidden md:block">
            {new Date(item.date).toLocaleDateString('en-CA')}
          </span>
        </div>
      ),
    },
    {
      key: 'partyId',
      header: 'العميل / المستشفى',
      mobilePriority: 'hide',
      searchValue: (item) => getPartyName(item.partyId),
      render: (item) => (
        <span className="font-medium text-[var(--color-ink)]">{getPartyName(item.partyId)}</span>
      ),
    },
    {
      key: 'validUntil',
      header: AR_STRINGS.quotations.validUntil,
      sortable: true,
      mobilePriority: 'hide',
      render: (item) => <span className="num-tabular text-[14px]">{item.validUntil}</span>,
    },
    {
      key: 'total',
      header: 'الإجمالي',
      sortable: true,
      align: 'left',
      mobilePriority: 2,
      render: (item) => <MoneyText amount={item.total} size="md" />,
    },
    {
      key: 'status',
      header: 'الحالة',
      mobilePriority: 'status',
      render: (item) => renderStatusBadge(item.status),
    },
  ];

  const getRowActions = (item: Quotation): RowAction<Quotation>[] => [
    {
      key: 'details',
      label: 'عرض التفاصيل',
      icon: <Eye className="w-4 h-4" strokeWidth={1.75} />,
      onClick: () => {
        setSelectedQuote(item);
        setViewMode('detail');
      },
    },
    {
      key: 'print',
      label: AR_STRINGS.quotations.printPdf,
      icon: <Printer className="w-4 h-4" strokeWidth={1.75} />,
      onClick: () => setQuoteToPrint(item),
    },
    {
      key: 'convert',
      label: AR_STRINGS.quotations.convertToInvoice,
      icon: <FileCheck2 className="w-4 h-4" strokeWidth={1.75} />,
      hidden: (row) => isReadOnly || row.status === 'converted' || row.status === 'expired',
      onClick: () => {
        setConvertPayMethod('credit');
        setQuoteToConvert(item);
      },
    },
  ];

  const partyOptions = customers.map((c) => ({
    value: c.id,
    label: `${c.name} (${c.city})`,
    meta: c.phone,
  }));

  const productOptions = products.map((p) => ({
    value: p.id,
    label: p.name,
    meta: `السعر: ${formatWesternInt(p.salePrice)} د.ع · المتاح: ${p.quantityOnHand} ${p.unit}`,
  }));

  return (
    <div className="space-y-6" dir="rtl">
      {viewMode === 'new' ? (
        <form onSubmit={handleSaveQuotation} className="space-y-5" noValidate>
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
                <h1 className="clinical-heading-1">إنشاء عرض سعر جديد</h1>
                <p className="text-[14px] text-[var(--color-muted)]">
                  جهز عرض سعر رسمي بصلاحية محددة واطبعه PDF أو حوله لاحقاً لفاتورة بيع بنفس البنود.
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
              label="العميل / المستشفى"
              value={formPartyId}
              onChange={(v) => {
                setFormPartyId(v);
                setFormPartyErr(undefined);
              }}
              onBlur={() => {
                if (!formPartyId) setFormPartyErr('اختيار العميل مطلوب لعرض السعر.');
              }}
              error={formPartyErr}
              options={partyOptions}
              placeholder="اختر العميل أو المستشفى..."
              searchPlaceholder="ابحث باسم العميل أو رقم الهاتف..."
              required
            />

            <Input
              label="تاريخ الإصدار"
              type="date"
              value={formDate}
              onChange={(e) => setFormDate(e.target.value)}
              required
            />

            <Input
              label={AR_STRINGS.quotations.validUntil}
              type="date"
              value={formValidUntil}
              onChange={(e) => {
                setFormValidUntil(e.target.value);
                setFormValidErr(undefined);
              }}
              onBlur={() => {
                if (!formValidUntil || formValidUntil < formDate) {
                  setFormValidErr('تاريخ الانتهاء يجب أن يكون بعد تاريخ الإصدار أو مساوياً له.');
                }
              }}
              error={formValidErr}
              required
            />
          </section>

          <section className="clinical-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--color-line)]">
              <h2 className="clinical-heading-3">بنود عرض السعر</h2>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  setDraftLines((prev) => [
                    ...prev,
                    { uid: makeUid(), productId: '', quantity: 1, unitPrice: 0, discount: 0 },
                  ])
                }
              >
                + سطر
              </Button>
            </div>

            <div className="space-y-3">
              {draftLines.map((line, idx) => {
                const lineTotal = Math.max(
                  0,
                  Math.round(line.quantity * line.unitPrice) - Math.round(line.discount || 0)
                );
                return (
                  <div
                    key={line.uid}
                    className="p-4 rounded-[var(--radius-control)] border border-[var(--color-line)] bg-[var(--color-canvas)] grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
                  >
                    <div className="md:col-span-5">
                      <SearchableSelect
                        label={`المادة الطبية (${idx + 1})`}
                        value={line.productId}
                        onChange={(pId) => {
                          const prod = products.find((p) => p.id === pId);
                          setDraftLines((prev) =>
                            prev.map((item) =>
                              item.uid === line.uid
                                ? { ...item, productId: pId, unitPrice: prod?.salePrice || 0 }
                                : item
                            )
                          );
                        }}
                        options={productOptions}
                        placeholder="ابحث عن مادة طبية..."
                        required
                      />
                    </div>

                    <div className="md:col-span-2">
                      <QuantityInput
                        label="الكمية"
                        min={1}
                        unit={products.find((p) => p.id === line.productId)?.unit}
                        value={line.quantity}
                        onChangeValue={(q) => {
                          setDraftLines((prev) =>
                            prev.map((item) =>
                              item.uid === line.uid ? { ...item, quantity: Math.max(1, q) } : item
                            )
                          );
                        }}
                        required
                      />
                    </div>

                    <div className="md:col-span-2">
                      <MoneyInput
                        label="سعر الوحدة"
                        value={line.unitPrice}
                        onChangeValue={(val) =>
                          setDraftLines((prev) =>
                            prev.map((item) =>
                              item.uid === line.uid ? { ...item, unitPrice: val } : item
                            )
                          )
                        }
                      />
                    </div>

                    <div className="md:col-span-2">
                      <span className="block text-[14px] text-[var(--color-muted)] mb-1.5">
                        المجموع
                      </span>
                      <div className="min-h-[44px] flex items-center">
                        <MoneyText amount={lineTotal} size="md" tone="primary" />
                      </div>
                    </div>

                    <div className="md:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          setDraftLines((prev) =>
                            prev.length > 1 ? prev.filter((item) => item.uid !== line.uid) : prev
                          )
                        }
                        disabled={draftLines.length <= 1}
                        aria-label={`حذف السطر ${idx + 1}`}
                        className="min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] flex items-center justify-center text-[var(--color-danger-ink)] hover:bg-[var(--color-danger-bg)] disabled:opacity-40 cursor-pointer"
                      >
                        <Trash2 className="w-5 h-5" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="clinical-card p-5 grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div className="md:col-span-2">
              <Input
                label="ملاحظات العرض وشروط التجهيز"
                placeholder="مثال: الأسعار شاملة التوصيل داخل بغداد خلال 24 ساعة"
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
              />
            </div>

            <MoneyInput
              label="خصم إضافي على العرض"
              value={formDiscount}
              onChangeValue={setFormDiscount}
            />
          </section>

          <div className="clinical-card p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-6">
              <div>
                <span className="text-[14px] text-[var(--color-muted)] block">المجموع الفرعي</span>
                <MoneyText amount={draftTotals.subtotal} size="md" />
              </div>
              <div>
                <span className="text-[14px] text-[var(--color-muted)] block">الإجمالي الصافي</span>
                <MoneyText amount={draftTotals.total} size="xl" tone="primary" />
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <Button type="button" variant="secondary" onClick={() => setViewMode('list')}>
                رجوع
              </Button>
              <Button type="submit" variant="primary" isLoading={submitting}>
                {AR_STRINGS.quotations.saveQuotation}
              </Button>
            </div>
          </div>
        </form>
      ) : viewMode === 'detail' && selectedQuote ? (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--color-line)]">
            <div className="flex items-start gap-3">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSelectedQuote(null);
                  setViewMode('list');
                }}
                leftIcon={<ArrowRight className="w-5 h-5" strokeWidth={1.75} />}
              >
                رجوع
              </Button>
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="clinical-heading-1 num-tabular">{selectedQuote.number}</h1>
                  {renderStatusBadge(selectedQuote.status)}
                </div>
                <p className="text-[14px] text-[var(--color-muted)] mt-1">
                  عرض سعر · {getPartyName(selectedQuote.partyId)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="secondary"
                onClick={() => setQuoteToPrint(selectedQuote)}
                leftIcon={<Printer className="w-5 h-5" strokeWidth={1.75} />}
              >
                {AR_STRINGS.quotations.printPdf}
              </Button>
              {!isReadOnly && selectedQuote.status !== 'converted' && selectedQuote.status !== 'expired' && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setConvertPayMethod('credit');
                    setQuoteToConvert(selectedQuote);
                  }}
                  leftIcon={<FileCheck2 className="w-5 h-5" strokeWidth={1.75} />}
                >
                  {AR_STRINGS.quotations.convertToInvoice}
                </Button>
              )}
            </div>
          </div>

          {selectedQuote.status === 'converted' && (
            <div
              role="status"
              className="p-4 rounded-[var(--radius-control)] bg-[var(--color-success-bg)] border border-[var(--color-success-border)] text-[var(--color-success-ink)] flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 shrink-0" strokeWidth={1.75} />
                <span className="font-semibold">
                  تم تحويل عرض السعر إلى فاتورة بيع رقم{' '}
                  <span className="num-tabular">{selectedQuote.convertedInvoiceNumber}</span> بنجاح.
                </span>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigateWithIntent('invoices', { subTab: 'sales' })}
              >
                الانتقال إلى الفواتير
              </Button>
            </div>
          )}

          <section className="clinical-card p-5 grid grid-cols-2 sm:grid-cols-4 gap-4 text-[14px]">
            <div>
              <span className="text-[var(--color-muted)] block">تاريخ الإصدار</span>
              <span className="font-semibold text-[var(--color-ink)] num-tabular mt-0.5 block">
                {new Date(selectedQuote.date).toLocaleDateString('en-CA')}
              </span>
            </div>
            <div>
              <span className="text-[var(--color-muted)] block">صالح حتى</span>
              <span className="font-semibold text-[var(--color-ink)] num-tabular mt-0.5 block">
                {selectedQuote.validUntil}
              </span>
            </div>
            <div>
              <span className="text-[var(--color-muted)] block">العميل / المستشفى</span>
              <span className="font-semibold text-[var(--color-ink)] mt-0.5 block">
                {getPartyName(selectedQuote.partyId)}
              </span>
            </div>
            <div>
              <span className="text-[var(--color-muted)] block">الصافي الإجمالي</span>
              <div className="mt-0.5">
                <MoneyText amount={selectedQuote.total} size="lg" tone="primary" />
              </div>
            </div>
          </section>

          <div className="bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[var(--radius-card)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-right text-[15px]">
                <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[14px] text-[var(--color-muted)]">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">المادة الطبية</th>
                    <th scope="col" className="px-4 py-3 font-semibold text-center">الكمية</th>
                    <th scope="col" className="px-4 py-3 font-semibold text-left">سعر الوحدة</th>
                    <th scope="col" className="px-4 py-3 font-semibold text-left">الخصم</th>
                    <th scope="col" className="px-4 py-3 font-semibold text-left">الإجمالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]">
                  {selectedQuote.lines.map((l, idx) => (
                    <tr key={`${l.productId}_${idx}`}>
                      <td className="px-4 py-3.5 font-semibold text-[var(--color-ink)]">
                        {l.productName}
                      </td>
                      <td className="px-4 py-3.5 text-center num-tabular font-semibold">
                        {l.quantity} {l.unit}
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
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <>
          <PageHeader
            title={AR_STRINGS.quotations.title}
            summary={AR_STRINGS.quotations.subtitle}
            primaryAction={
              !isReadOnly ? (
                <Button
                  variant="primary"
                  onClick={initNewQuotation}
                  leftIcon={<Plus className="w-5 h-5" strokeWidth={1.75} />}
                >
                  {AR_STRINGS.quotations.newQuotation}
                </Button>
              ) : undefined
            }
          />

          {loadError ? (
            <InlineErrorCard
              title="تعذر تحميل عروض الأسعار"
              message={loadError}
              onRetry={loadData}
            />
          ) : loading ? (
            <TableSkeleton rows={5} />
          ) : (
            <DataTable<Quotation>
              title="سجل عروض الأسعار"
              columns={columns}
              data={filteredQuotations}
              keyExtractor={(item) => item.id}
              exportFileName="quotations"
              dateAccessor={(item) => item.date}
              filterOptions={[
                { label: AR_STRINGS.quotations.statusSent, value: 'sent' },
                { label: AR_STRINGS.quotations.statusConverted, value: 'converted' },
                { label: AR_STRINGS.quotations.statusExpired, value: 'expired' },
              ]}
              filterValue={statusFilter}
              onFilterChange={setStatusFilter}
              rowActions={getRowActions}
              previewTitle={(item) => `عرض سعر ${item.number}`}
              previewSubtitle={(item) =>
                `${getPartyName(item.partyId)} • صالح حتى ${item.validUntil}`
              }
              previewFullPageLabel="فتح عرض السعر"
              onOpenFullPage={(item) => {
                setSelectedQuote(item);
                setViewMode('detail');
              }}
              renderPreview={(item, closePreview) => (
                <div className="space-y-4">
                  <div className="p-4 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] space-y-2 text-[14px]">
                    <div className="flex justify-between">
                      <span className="text-[var(--color-muted)]">العميل:</span>
                      <span className="font-semibold">{getPartyName(item.partyId)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--color-muted)]">صالح حتى:</span>
                      <span className="num-tabular font-semibold">{item.validUntil}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--color-muted)]">الصافي:</span>
                      <MoneyText amount={item.total} size="md" tone="primary" />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        closePreview();
                        setQuoteToPrint(item);
                      }}
                      leftIcon={<Printer className="w-4 h-4" strokeWidth={1.75} />}
                    >
                      {AR_STRINGS.quotations.printPdf}
                    </Button>
                    {!isReadOnly && item.status !== 'converted' && item.status !== 'expired' && (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          closePreview();
                          setConvertPayMethod('credit');
                          setQuoteToConvert(item);
                        }}
                        leftIcon={<FileCheck2 className="w-4 h-4" strokeWidth={1.75} />}
                      >
                        {AR_STRINGS.quotations.convertToInvoice}
                      </Button>
                    )}
                  </div>
                </div>
              )}
              emptyTitle={AR_STRINGS.quotations.emptyTitle}
              emptyDescription={AR_STRINGS.quotations.emptyDesc}
              emptyActionLabel={isReadOnly ? undefined : AR_STRINGS.quotations.newQuotation}
              onEmptyAction={isReadOnly ? undefined : initNewQuotation}
            />
          )}
        </>
      )}

      {/* Convert Quotation to Invoice Confirm Dialog */}
      <ConfirmDialog
        isOpen={!!quoteToConvert}
        onClose={() => setQuoteToConvert(null)}
        onConfirm={handleConfirmConvert}
        title="تحويل عرض السعر إلى فاتورة بيع"
        message={
          quoteToConvert
            ? `سيتم إنشاء فاتورة بيع معتمدة مطابقة لعرض السعر ${quoteToConvert.number} بقيمة ${formatWesternInt(
                quoteToConvert.total
              )} د.ع وصرف المخزون حسب الأقرب انتهاءً (FEFO).`
            : ''
        }
        confirmLabel="تحويل إلى فاتورة"
        cancelLabel="رجوع"
        isDestructive={false}
        isLoading={converting}
      >
        <div className="space-y-1.5">
          <span className="block text-[14px] font-semibold text-[var(--color-ink)]">
            طريقة الدفع للفاتورة الجديدة
          </span>
          <SegmentedControl
            ariaLabel="طريقة دفع الفاتورة المحولة"
            value={convertPayMethod}
            onChange={(v) => setConvertPayMethod(v as 'credit' | 'cash' | 'transfer')}
            options={[
              { value: 'credit', label: 'آجل' },
              { value: 'cash', label: 'نقدي' },
              { value: 'transfer', label: 'تحويل' },
            ]}
          />
        </div>
      </ConfirmDialog>

      {/* Arabic RTL PDF Print Preview Modal */}
      <Modal
        isOpen={!!quoteToPrint}
        onClose={() => setQuoteToPrint(null)}
        title="معاينة وطباعة عرض السعر (PDF RTL)"
        maxWidth="xl"
      >
        {quoteToPrint && (() => {
          const printDoc = (
            <QuotationPrint
              office={office}
              number={quoteToPrint.number}
              date={quoteToPrint.date}
              validUntil={quoteToPrint.validUntil}
              partyName={getPartyName(quoteToPrint.partyId)}
              status={quoteToPrint.status}
              convertedInvoiceNumber={quoteToPrint.convertedInvoiceNumber}
              lines={quoteToPrint.lines.map((l) => ({
                productName: l.productName,
                quantity: l.quantity,
                unit: l.unit,
                unitPrice: l.unitPrice,
                total: l.total,
              }))}
              subtotal={quoteToPrint.subtotal}
              discount={quoteToPrint.discount}
              total={quoteToPrint.total}
              notes={quoteToPrint.notes}
              preparedByName={user?.name}
            />
          );
          const triggerPrint = () => {
            void print(printDoc, { title: `عرض سعر - ${quoteToPrint.number}` });
          };
          return (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-3 bg-[var(--color-primary-soft)] border border-[var(--color-primary)] rounded-[var(--radius-control)] text-[14px] text-[var(--color-primary-strong)]">
                <span>وثيقة عرض سعر رسمية منسقة باللغة العربية للحفظ أو الطباعة كملف PDF.</span>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={triggerPrint}
                  leftIcon={<Printer className="w-5 h-5" strokeWidth={1.75} />}
                >
                  طباعة / حفظ PDF
                </Button>
              </div>

              {printDoc}

              <div className="flex justify-end gap-3 pt-2">
                <Button variant="secondary" onClick={() => setQuoteToPrint(null)}>
                  {AR_STRINGS.common.back}
                </Button>
                <Button
                  variant="primary"
                  onClick={triggerPrint}
                  leftIcon={<Printer className="w-5 h-5" strokeWidth={1.75} />}
                >
                  طباعة الآن
                </Button>
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
};
