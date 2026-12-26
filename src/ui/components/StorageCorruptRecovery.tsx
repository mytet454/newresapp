/**
 * src/ui/components/StorageCorruptRecovery.tsx
 * Full-screen RTL recovery screen shown whenever localStorage fails JSON parsing
 * or is missing required schema fields (STORAGE_CORRUPT).
 * Never silently falls back to seed data.
 */
import React, { useRef, useState } from 'react';
import { AlertTriangle, Download, RotateCcw, Trash2, Upload } from 'lucide-react';
import { CorruptBackupInfo, DatabaseSchema, repository } from '../../data/repository';
import { Button } from './Button';
import { Input } from './Input';
import { Logo } from './Logo';
import { Modal } from './Modal';

export interface StorageCorruptRecoveryProps {
  info: CorruptBackupInfo;
  onRecovered: () => void;
}

const CONFIRM_WORDS = new Set(['حذف والبدء من جديد', 'EMPTY']);

function isValidBackupObject(val: unknown): val is DatabaseSchema {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const obj = val as Record<string, unknown>;
  const required = [
    'offices',
    'users',
    'warehouses',
    'products',
    'batches',
    'stockMovements',
    'parties',
    'invoices',
    'payments',
    'accounts',
    'journalEntries',
  ];
  return required.every((k) => Array.isArray(obj[k]));
}

export const StorageCorruptRecovery: React.FC<StorageCorruptRecoveryProps> = ({
  info,
  onRecovered,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [showEmptyModal, setShowEmptyModal] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [confirmError, setConfirmError] = useState<string | undefined>(undefined);

  const handleDownloadRaw = () => {
    try {
      const blob = new Blob([info.rawText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${info.corruptKey}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      setStatusError('تعذر تنزيل النسخة الخام تلقائياً من المتصفح.');
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusError(null);
    setIsRestoring(true);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      const candidate = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;
      if (!isValidBackupObject(candidate)) {
        setStatusError(
          'ملف النسخة الاحتياطية غير مكتمل أو يفتقد إلى الجداول الأساسية المطلوبة.'
        );
        return;
      }
      repository.restoreRawDatabase(candidate);
      onRecovered();
    } catch (err: any) {
      setStatusError(
        err?.message || 'تعذر قراءة ملف JSON الاحتياطي؛ تأكد من سلامة الملف وأعد المحاولة.'
      );
    } finally {
      e.target.value = '';
      setIsRestoring(false);
    }
  };

  const handleConfirmStartEmpty = () => {
    if (!CONFIRM_WORDS.has(confirmText.trim())) {
      setConfirmError('اكتب عبارة "حذف والبدء من جديد" أو EMPTY للمتابعة.');
      return;
    }
    try {
      setConfirmError(undefined);
      repository.startEmptyDatabase();
      setShowEmptyModal(false);
      onRecovered();
    } catch (err: any) {
      setConfirmError(err?.message || 'تعذر إنشاء قاعدة بيانات فارغة.');
    }
  };

  return (
    <div
      className="min-h-screen bg-canvas text-ink flex items-center justify-center p-4 sm:p-6"
      dir="rtl"
      lang="ar"
    >
      <div className="w-full max-w-2xl clinical-card p-6 sm:p-8 space-y-6 border border-danger-border">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-line">
          <Logo size="md" />
          <span className="text-[13px] font-semibold px-2.5 py-1 rounded-[8px] bg-danger-bg text-danger-ink border border-danger-border">
            حالة استرداد البيانات
          </span>
        </div>

        <div className="flex items-start gap-3.5 p-4 rounded-[var(--radius-control)] bg-danger-bg/60 border border-danger-border">
          <AlertTriangle className="w-6 h-6 text-danger-ink shrink-0 mt-0.5" strokeWidth={1.75} />
          <div className="space-y-1.5 min-w-0">
            <h1 className="clinical-heading-2 text-danger-ink">
              تم اكتشاف تلف في بيانات التخزين المحلي
            </h1>
            <p className="text-[14px] text-ink leading-relaxed">
              توقف النظام عن التحميل لحماية بياناتك، ولم يتم استبدالها ببيانات تجريبية. تم حفظ نسخة
              احتياطية من البيانات الخام كما هي تحت المفتاح التالي:
            </p>
            <p className="text-[13px] num-tabular font-semibold text-danger-ink break-all">
              {info.corruptKey}
            </p>
            {info.reason && (
              <p className="text-[13px] text-muted">تفاصيل الخطأ: {info.reason}</p>
            )}
          </div>
        </div>

        {statusError && (
          <div
            role="alert"
            className="p-3.5 rounded-[var(--radius-control)] bg-warning-bg border border-warning-border text-[14px] font-semibold text-warning-ink"
          >
            {statusError}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            aria-label="اختيار ملف نسخة احتياطية JSON"
            onChange={handleRestoreFile}
          />
          <Button
            type="button"
            variant="primary"
            isLoading={isRestoring}
            onClick={() => fileInputRef.current?.click()}
            leftIcon={<Upload className="w-4 h-4" strokeWidth={1.75} />}
          >
            استعادة نسخة احتياطية
          </Button>

          <Button
            type="button"
            variant="secondary"
            onClick={handleDownloadRaw}
            leftIcon={<Download className="w-4 h-4" strokeWidth={1.75} />}
          >
            تنزيل النسخة الخام
          </Button>
        </div>

        <div className="pt-4 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-[13px] text-muted">
            تبقى النسخة التالفة محفوظة في التخزين حتى بعد الاستعادة أو التنزيل.
          </p>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={() => {
              setConfirmText('');
              setConfirmError(undefined);
              setShowEmptyModal(true);
            }}
            leftIcon={<Trash2 className="w-4 h-4" strokeWidth={1.75} />}
          >
            البدء بقاعدة فارغة
          </Button>
        </div>
      </div>

      <Modal
        isOpen={showEmptyModal}
        onClose={() => setShowEmptyModal(false)}
        title="تأكيد البدء بقاعدة بيانات فارغة"
        description="سيؤدي هذا الإجراء إلى استبدال قاعدة البيانات الحالية بقاعدة فارغة مع بقاء النسخة الخام المحفوظة."
        maxWidth="sm"
      >
        <div className="space-y-4">
          <div className="p-3 rounded-[var(--radius-control)] bg-warning-bg border border-warning-border text-[13px] text-warning-ink font-semibold">
            للتأكيد اكتب: <span className="underline">حذف والبدء من جديد</span> أو{' '}
            <span className="num-tabular">EMPTY</span>
          </div>
          <Input
            label="عبارة التأكيد"
            value={confirmText}
            onChange={(e) => {
              setConfirmText(e.target.value);
              if (confirmError) setConfirmError(undefined);
            }}
            error={confirmError}
            placeholder="حذف والبدء من جديد"
            autoFocus
          />
          <div className="flex justify-end gap-2.5 pt-2 border-t border-line">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowEmptyModal(false)}
            >
              إلغاء
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={handleConfirmStartEmpty}
              leftIcon={<RotateCcw className="w-4 h-4" strokeWidth={1.75} />}
            >
              تأكيد البدء فارغاً
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
