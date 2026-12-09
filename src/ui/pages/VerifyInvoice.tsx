/**
 * src/ui/pages/VerifyInvoice.tsx
 * Public unauthenticated invoice QR verification page (/verify/:token).
 * Displays STRICTLY ONLY:
 * 1. Invoice Number (رقم الفاتورة)
 * 2. Invoice Date (تاريخ الفاتورة)
 * 3. Total Amount (المبلغ الإجمالي)
 * 4. Office Name (اسم المكتب الطبي)
 * No login required; no customer, line item, stock, or internal accounting data exposed.
 */
import '../styles/tokens.css';
import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  FileText,
  QrCode,
  ShieldCheck,
} from 'lucide-react';
import { PublicInvoiceVerification } from '../../domain/types';
import { services } from '../../services';
import { AR_STRINGS } from '../strings/ar';
import { MoneyText } from '../utils/formatMoney';
import { Button } from '../components/Button';
import { CardSkeleton } from '../components/Skeletons';
import { StatusBadge } from '../components/StatusBadge';

export interface VerifyInvoiceProps {
  token: string;
  onBackHome: () => void;
}

export const VerifyInvoice: React.FC<VerifyInvoiceProps> = ({ token, onBackHome }) => {
  const [data, setData] = useState<PublicInvoiceVerification | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const verify = async () => {
      try {
        setLoading(true);
        setError(null);
        const res = await services.verifyInvoiceByQrToken(token);
        if (active) {
          setData(res);
        }
      } catch (err: any) {
        if (active) {
          setData(null);
          setError(err.message || AR_STRINGS.verify.invalidTitle);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };
    verify();
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <div
      className="min-h-screen bg-[var(--color-canvas)] text-[var(--color-ink)] flex flex-col justify-center py-10 px-4 sm:px-6"
      dir="rtl"
      lang="ar"
    >
      <div className="w-full max-w-lg mx-auto space-y-6">
        {/* Platform Brand Header */}
        <div className="text-center space-y-2">
          <div className="mx-auto w-14 h-14 rounded-[var(--radius-card)] bg-[var(--color-primary)] text-[var(--color-surface)] flex items-center justify-center shadow-[var(--shadow-card)]">
            <QrCode className="w-7 h-7" strokeWidth={1.75} />
          </div>
          <h1 className="clinical-heading-1">{AR_STRINGS.verify.title}</h1>
          <p className="text-[14px] text-[var(--color-muted)] clinical-prose">
            {AR_STRINGS.verify.subtitle}
          </p>
        </div>

        {/* Verification Card */}
        {loading ? (
          <CardSkeleton count={2} />
        ) : error || !data ? (
          <div
            role="alert"
            className="clinical-card p-6 sm:p-8 border border-[var(--color-danger-border)] bg-[var(--color-surface)] space-y-5 text-center"
          >
            <div className="mx-auto w-14 h-14 rounded-[var(--radius-card)] bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] text-[var(--color-danger-ink)] flex items-center justify-center">
              <AlertTriangle className="w-7 h-7" strokeWidth={1.75} />
            </div>
            <div className="space-y-1.5">
              <h2 className="clinical-heading-2 text-[var(--color-danger-ink)]">
                {AR_STRINGS.verify.invalidTitle}
              </h2>
              <p className="text-[15px] text-[var(--color-muted)] clinical-prose">
                {error || 'رمز التحقق غير مسجل في النظام.'}
              </p>
            </div>
            <div className="pt-2 flex justify-center">
              <Button
                variant="secondary"
                onClick={onBackHome}
                leftIcon={<ArrowRight className="w-5 h-5" strokeWidth={1.75} />}
              >
                {AR_STRINGS.verify.backToHome}
              </Button>
            </div>
          </div>
        ) : (
          <div className="clinical-card p-6 sm:p-8 space-y-6 border-2 border-[var(--color-success-border)]">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--color-line)]">
              <div className="flex items-center gap-2.5 text-[var(--color-success-ink)]">
                <CheckCircle2 className="w-6 h-6 shrink-0" strokeWidth={1.75} />
                <span className="text-[16px] font-bold">{AR_STRINGS.verify.validBadge}</span>
              </div>
              <StatusBadge variant="success" size="sm">
                موثق QR
              </StatusBadge>
            </div>

            {/* Strictly ONLY the 4 allowed fields */}
            <dl className="space-y-3.5 text-[15px]">
              <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] flex items-center justify-between gap-3">
                <dt className="text-[var(--color-muted)] flex items-center gap-2">
                  <FileText className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                  <span>رقم الفاتورة</span>
                </dt>
                <dd
                  data-testid="verify-invoice-number"
                  className="font-bold text-[var(--color-ink)] num-tabular"
                >
                  {data.invoiceNumber}
                </dd>
              </div>

              <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] flex items-center justify-between gap-3">
                <dt className="text-[var(--color-muted)] flex items-center gap-2">
                  <Calendar className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                  <span>التاريخ</span>
                </dt>
                <dd
                  data-testid="verify-invoice-date"
                  className="font-semibold text-[var(--color-ink)] num-tabular"
                >
                  {new Date(data.date).toLocaleDateString('en-CA')}
                </dd>
              </div>

              <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] flex items-center justify-between gap-3">
                <dt className="text-[var(--color-muted)] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                  <span>المبلغ الإجمالي</span>
                </dt>
                <dd data-testid="verify-invoice-total">
                  <MoneyText amount={data.total} size="lg" tone="primary" />
                </dd>
              </div>

              <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] flex items-center justify-between gap-3">
                <dt className="text-[var(--color-muted)] flex items-center gap-2">
                  <Building2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                  <span>اسم المكتب الطبي</span>
                </dt>
                <dd
                  data-testid="verify-office-name"
                  className="font-bold text-[var(--color-ink)]"
                >
                  {data.officeName}
                </dd>
              </div>
            </dl>

            <div className="pt-4 border-t border-[var(--color-line)] flex justify-between items-center gap-3">
              <span className="text-[13px] text-[var(--color-muted)]">
                {AR_STRINGS.app.title}
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={onBackHome}
                leftIcon={<ArrowRight className="w-4 h-4" strokeWidth={1.75} />}
              >
                {AR_STRINGS.verify.backToHome}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
