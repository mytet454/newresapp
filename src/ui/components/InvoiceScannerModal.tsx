/**
 * src/ui/components/InvoiceScannerModal.tsx
 * Step 12 Supplier Invoice Scanner Modal (Gemini Vision):
 * - Captures photo via camera (friendly Arabic error when permission denied) OR image file upload
 * - Displays an editable review table for ALL extracted lines (product, lot, expiry, qty, price, discount)
 * - NEVER auto-posts: creates purchase invoice ONLY when user taps "تأكيد وإنشاء فاتورة الشراء"
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FileSpreadsheet,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  addBlankScannedLine,
  buildPurchaseInvoiceParamsFromScan,
  computeScannedInvoiceSummary,
  normalizeScannedInvoiceDraft,
  removeScannedLine,
  scanSupplierInvoiceImage,
  updateScannedLine,
} from '../../ai/invoiceScanner';
import {
  Invoice,
  Party,
  ProductStockInfo,
  ScannedInvoiceDraft,
  User,
  Warehouse,
} from '../../domain/types';
import { services } from '../../services';
import { useToast } from '../context/ToastContext';
import { AR_STRINGS } from '../strings/ar';
import { MoneyText } from '../utils/formatMoney';
import { Button } from './Button';
import { Input } from './Input';
import { Modal } from './Modal';
import { MoneyInput } from './MoneyInput';
import { SearchableSelect } from './SearchableSelect';
import { SegmentedControl } from './SegmentedControl';
import { Select } from './Select';
import { StatusBadge } from './StatusBadge';

export interface InvoiceScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  products: ProductStockInfo[];
  suppliers: Party[];
  warehouses: Warehouse[];
  onCreated: (invoice: Invoice) => void;
}

export const InvoiceScannerModal: React.FC<InvoiceScannerModalProps> = ({
  isOpen,
  onClose,
  user,
  products,
  suppliers,
  warehouses,
  onCreated,
}) => {
  const { showToast } = useToast();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const [draft, setDraft] = useState<ScannedInvoiceDraft | null>(null);
  const [partyId, setPartyId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'transfer' | 'credit'>('credit');
  const [dueDate, setDueDate] = useState('');
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (isOpen) {
      const defWh = warehouses.find((w) => w.isDefault) || warehouses[0];
      setWarehouseId((prev) => prev || defWh?.id || '');
      setPartyId((prev) => prev || suppliers[0]?.id || '');
      setCameraError(null);
      setScanError(null);
      setPostError(null);
    } else {
      stopCamera();
      setPreviewDataUrl(null);
      setDraft(null);
      setScanning(false);
      setPosting(false);
    }
    return () => {
      stopCamera();
    };
  }, [isOpen, warehouses, suppliers]);

  const startCamera = async () => {
    setCameraError(null);
    setScanError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError(AR_STRINGS.scanner.cameraUnavailable);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch (err: any) {
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(AR_STRINGS.scanner.cameraDenied);
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCameraError(AR_STRINGS.scanner.cameraUnavailable);
      } else {
        setCameraError(AR_STRINGS.scanner.cameraGenericError);
      }
      stopCamera();
    }
  };

  const processImageForScan = async (dataUrl: string, mimeType: string) => {
    setPreviewDataUrl(dataUrl);
    setScanError(null);
    setPostError(null);
    setScanning(true);
    try {
      const nextDraft = await scanSupplierInvoiceImage({
        imageBase64: dataUrl,
        mimeType,
        products,
      });
      setDraft(nextDraft);

      // Try matching supplier name politely without forcing
      if (nextDraft.supplierName) {
        const needle = nextDraft.supplierName.toLowerCase();
        const foundSup = suppliers.find((s) => s.name.toLowerCase().includes(needle) || needle.includes(s.name.toLowerCase()));
        if (foundSup) setPartyId(foundSup.id);
      }
      showToast('تم استخراج بنود الفاتورة للمراجعة — راجع كل حقل قبل التأكيد.', 'info');
    } catch (err: any) {
      setScanError(
        err?.message ||
          'تعذر تحليل صورة الفاتورة تلقائياً. يمكنك إعادة التصوير أو فتح جدول المراجعة لإدخال البنود يدوياً.'
      );
    } finally {
      setScanning(false);
    }
  };

  const captureFromVideo = async () => {
    const video = videoRef.current;
    if (!video) return;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    stopCamera();
    await processImageForScan(dataUrl, 'image/jpeg');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        processImageForScan(reader.result, file.type || 'image/jpeg');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleOpenManualReview = () => {
    setScanError(null);
    setPostError(null);
    const firstProd = products.find((p) => p.active);
    setDraft(
      normalizeScannedInvoiceDraft(
        {
          supplierName: '',
          invoiceDate: new Date().toISOString().slice(0, 10),
          notes: 'إدخال ومراجعة عبر شاشة الماسح الضوئي',
          lines: firstProd
            ? [
                {
                  productName: firstProd.name,
                  quantity: 1,
                  unitPrice: firstProd.purchasePrice || 0,
                  discount: 0,
                },
              ]
            : [],
        },
        products
      )
    );
  };

  const summary = useMemo(
    () =>
      draft
        ? computeScannedInvoiceSummary(draft)
        : { lineCount: 0, totalUnits: 0, grossTotal: 0, totalDiscount: 0, netTotal: 0 },
    [draft]
  );

  const handleConfirmCreatePurchase = async () => {
    if (!draft || posting) return;
    setPostError(null);
    try {
      setPosting(true);
      const params = buildPurchaseInvoiceParamsFromScan(draft, {
        partyId,
        warehouseId,
        paymentMethod,
        dueDate: paymentMethod === 'credit' && dueDate ? dueDate : undefined,
      });
      const created = await services.createPurchaseInvoice(user, params);
      showToast(
        `تم إنشاء فاتورة الشراء (${created.number}) وإدخال المخزون بنجاح.`,
        'success'
      );
      onCreated(created);
      onClose();
    } catch (err: any) {
      setPostError(err?.message || 'تعذر إنشاء فاتورة الشراء من البيانات المراجعة.');
    } finally {
      setPosting(false);
    }
  };

  const supplierOptions = suppliers.map((s) => ({
    value: s.id,
    label: `${s.name} (${s.city})`,
    meta: s.phone,
  }));

  const productOptions = products
    .filter((p) => p.active)
    .map((p) => ({
      value: p.id,
      label: p.name,
      meta: `${p.unit}`,
    }));

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={AR_STRINGS.scanner.modalTitle}
      maxWidth="xl"
    >
      <div className="space-y-4" dir="rtl">
        {/* Info note: Never auto-posts */}
        <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-primary-soft)] border border-[var(--color-primary)]/30 text-[14px] text-[var(--color-primary-strong)] flex items-start gap-2.5">
          <Sparkles className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
          <p className="clinical-prose">{AR_STRINGS.scanner.reviewNotice}</p>
        </div>

        {/* Capture Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          {!cameraActive ? (
            <Button
              type="button"
              variant="primary"
              onClick={startCamera}
              disabled={scanning || posting}
              leftIcon={<Camera className="w-4 h-4" strokeWidth={1.75} />}
            >
              {AR_STRINGS.scanner.openCamera}
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              onClick={captureFromVideo}
              leftIcon={<Camera className="w-4 h-4" strokeWidth={1.75} />}
            >
              {AR_STRINGS.scanner.capturePhoto}
            </Button>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={handleFileChange}
            aria-label={AR_STRINGS.scanner.uploadImage}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={scanning || posting}
            onClick={() => fileInputRef.current?.click()}
            leftIcon={<Upload className="w-4 h-4" strokeWidth={1.75} />}
          >
            {AR_STRINGS.scanner.uploadImage}
          </Button>

          {!draft && (
            <Button
              type="button"
              variant="ghost"
              onClick={handleOpenManualReview}
              leftIcon={<FileSpreadsheet className="w-4 h-4" strokeWidth={1.75} />}
            >
              {AR_STRINGS.scanner.manualReviewFallback}
            </Button>
          )}
        </div>

        {/* Camera Error (e.g. Permission Denied) */}
        {cameraError && (
          <div
            role="alert"
            data-testid="scanner-camera-error"
            className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] text-[14px] font-semibold text-[var(--color-warning-ink)] flex items-start gap-2.5"
          >
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
            <span>{cameraError}</span>
          </div>
        )}

        {/* Live Camera Video */}
        {cameraActive && (
          <div className="relative rounded-[var(--radius-card)] overflow-hidden border border-line bg-black shadow-[var(--shadow-level-2)]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full max-h-64 object-contain"
            />
            {/* Corner viewfinder guides */}
            <div className="pointer-events-none absolute inset-4 rounded-[12px] border border-white/25" aria-hidden="true">
              <span className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-primary rounded-tr-[10px]" />
              <span className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-primary rounded-tl-[10px]" />
              <span className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-primary rounded-br-[10px]" />
              <span className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-primary rounded-bl-[10px]" />
            </div>
            <div className="pointer-events-none absolute bottom-3 inset-x-0 flex justify-center">
              <span className="clinical-glass px-3 py-1 rounded-[var(--radius-control)] text-[12px] font-semibold text-ink border border-line/60 shadow-[var(--shadow-level-1)]">
                ضع حدود الفاتورة داخل الإطار
              </span>
            </div>
          </div>
        )}

        {/* Image Preview + Loading indicator */}
        {previewDataUrl && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-[var(--radius-control)] border border-[var(--color-line)] bg-[var(--color-canvas)]">
            <img
              src={previewDataUrl}
              alt="معاينة فاتورة المورد الملتقطة"
              className="w-24 h-24 object-cover rounded-[8px] border border-[var(--color-line)] shrink-0"
            />
            <div className="space-y-1 flex-1">
              <div className="text-[14px] font-semibold text-[var(--color-ink)]">
                {scanning
                  ? 'جارٍ قراءة الفاتورة واستخراج البنود عبر Gemini Vision...'
                  : 'اكتمل التقاط الصورة — يمكنك مراجعة وتعديل كافة الحقول أدناه قبل الحفظ.'}
              </div>
              {draft?.supplierName && (
                <StatusBadge variant="teal" size="sm">
                  المورد المقروء: {draft.supplierName}
                </StatusBadge>
              )}
            </div>
          </div>
        )}

        {scanError && (
          <div
            role="alert"
            data-testid="scanner-api-error"
            className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] text-[14px] font-semibold text-[var(--color-danger-ink)] flex items-start gap-2.5"
          >
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
            <div className="space-y-2 flex-1">
              <p>{scanError}</p>
              {!draft && (
                <Button variant="secondary" size="sm" onClick={handleOpenManualReview}>
                  {AR_STRINGS.scanner.manualReviewFallback}
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Editable Review Table */}
        {draft && (
          <div className="space-y-4 pt-2 border-t border-[var(--color-line)]">
            {/* Header fields */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
              <SearchableSelect
                label="المورد المعتمد"
                value={partyId}
                onChange={setPartyId}
                options={supplierOptions}
                placeholder="اختر المورد..."
                required
              />

              <Select
                label="المستودع المستلم"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                options={warehouses.map((w) => ({ value: w.id, label: `${w.name} (${w.city})` }))}
                required
              />

              <Input
                label="تاريخ الفاتورة"
                type="date"
                value={draft.invoiceDate}
                onChange={(e) => setDraft({ ...draft, invoiceDate: e.target.value })}
                required
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div className="space-y-1.5">
                <span className="block text-[14px] font-semibold text-[var(--color-ink)]">
                  طريقة الدفع
                </span>
                <SegmentedControl
                  ariaLabel="طريقة دفع الفاتورة الممسوحة"
                  value={paymentMethod}
                  onChange={(v) => setPaymentMethod(v as 'cash' | 'transfer' | 'credit')}
                  options={[
                    { value: 'cash', label: 'نقدي' },
                    { value: 'transfer', label: 'تحويل' },
                    { value: 'credit', label: 'آجل' },
                  ]}
                />
              </div>

              {paymentMethod === 'credit' && (
                <Input
                  label="تاريخ استحقاق المورد (اختياري)"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              )}

              <Input
                label="ملاحظات الفاتورة"
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </div>

            {/* Editable Lines Header */}
            <div className="flex items-center justify-between gap-2 pt-2">
              <h3 className="text-[15px] font-bold text-[var(--color-ink)]">
                جدول مراجعة البنود المستخرجة ({draft.lines.length})
              </h3>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setDraft(addBlankScannedLine(draft, products))}
                leftIcon={<Plus className="w-4 h-4" strokeWidth={1.75} />}
              >
                إضافة سطر
              </Button>
            </div>

            {/* Editable Lines List / Table */}
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-0.5">
              {draft.lines.map((line, index) => {
                const lineTotal = Math.max(
                  0,
                  Math.round(line.quantity * line.purchasePrice) - Math.round(line.discount || 0)
                );
                return (
                  <div
                    key={line.uid}
                    data-testid={`scanned-line-${index}`}
                    className="p-3.5 rounded-[var(--radius-control)] border border-[var(--color-line)] bg-[var(--color-canvas)] space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="font-semibold text-[var(--color-muted)]">
                        البند #{index + 1} · المقروء: &quot;{line.rawProductName}&quot;
                      </span>
                      <div className="flex items-center gap-2">
                        <MoneyText amount={lineTotal} size="sm" tone="primary" />
                        <button
                          type="button"
                          aria-label={`حذف البند ${index + 1}`}
                          disabled={draft.lines.length <= 1}
                          onClick={() => setDraft(removeScannedLine(draft, line.uid))}
                          className="min-w-[36px] min-h-[36px] rounded-[var(--radius-control)] text-[var(--color-danger-ink)] hover:bg-[var(--color-danger-bg)] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                      <div className="sm:col-span-6">
                        <SearchableSelect
                          label="المادة بالمستودع"
                          value={line.matchedProductId}
                          onChange={(prodId) => {
                            const prod = products.find((p) => p.id === prodId);
                            setDraft(
                              updateScannedLine(draft, line.uid, {
                                matchedProductId: prodId,
                                purchasePrice:
                                  line.purchasePrice > 0
                                    ? line.purchasePrice
                                    : prod?.purchasePrice || 0,
                              })
                            );
                          }}
                          options={productOptions}
                          placeholder="اختر المادة..."
                          required
                        />
                      </div>

                      <div className="sm:col-span-3">
                        <Input
                          label="رقم الوجبة"
                          value={line.lotNumber}
                          onChange={(e) =>
                            setDraft(
                              updateScannedLine(draft, line.uid, { lotNumber: e.target.value })
                            )
                          }
                          required
                        />
                      </div>

                      <div className="sm:col-span-3">
                        <Input
                          label="الانتهاء"
                          type="date"
                          value={line.expiryDate}
                          onChange={(e) =>
                            setDraft(
                              updateScannedLine(draft, line.uid, { expiryDate: e.target.value })
                            )
                          }
                          required
                        />
                      </div>

                      <div className="sm:col-span-4">
                        <Input
                          label="الكمية"
                          type="number"
                          min={1}
                          inputMode="numeric"
                          value={line.quantity}
                          onChange={(e) =>
                            setDraft(
                              updateScannedLine(draft, line.uid, {
                                quantity: Math.max(1, parseInt(e.target.value, 10) || 1),
                              })
                            )
                          }
                          required
                        />
                      </div>

                      <div className="sm:col-span-4">
                        <MoneyInput
                          label="سعر الشراء"
                          value={line.purchasePrice}
                          onChangeValue={(val) =>
                            setDraft(updateScannedLine(draft, line.uid, { purchasePrice: val }))
                          }
                        />
                      </div>

                      <div className="sm:col-span-4">
                        <MoneyInput
                          label="الخصم"
                          value={line.discount}
                          onChangeValue={(val) =>
                            setDraft(updateScannedLine(draft, line.uid, { discount: val }))
                          }
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {postError && (
              <div
                role="alert"
                className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] text-[14px] font-semibold text-[var(--color-danger-ink)] flex items-start gap-2"
              >
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
                <span>{postError}</span>
              </div>
            )}

            {/* Totals & Explicit Confirm Button */}
            <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4 text-[14px]">
                <span>
                  البنود: <strong className="num-tabular">{summary.lineCount}</strong>
                </span>
                <span>
                  الوحدات: <strong className="num-tabular">{summary.totalUnits}</strong>
                </span>
                <span className="flex items-center gap-1.5">
                  الإجمالي الصافي:
                  <MoneyText amount={summary.netTotal} size="lg" tone="primary" />
                </span>
              </div>

              <div className="flex items-center gap-2 justify-end">
                <Button type="button" variant="ghost" onClick={onClose} disabled={posting}>
                  {AR_STRINGS.common.back}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  isLoading={posting}
                  onClick={handleConfirmCreatePurchase}
                  leftIcon={<CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />}
                >
                  {AR_STRINGS.scanner.confirmCreatePurchase}
                </Button>
              </div>
            </div>
          </div>
        )}

        {!draft && (
          <div className="flex justify-end pt-2 border-t border-[var(--color-line)]">
            <Button type="button" variant="ghost" onClick={onClose}>
              {AR_STRINGS.common.back}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
};
