/**
 * src/ui/components/PageStateCards.tsx
 * Shared W2 reusable blocks for daily-work pages:
 * - InlineErrorCard: consistent error state with a Retry button
 * - SuccessCheckBadge: compositor-only animated drawn checkmark badge
 * - InsetSummaryStrip: one-line summary strip for reports and party statements
 * - DangerZoneCard: clearly separated danger zone for destructive actions
 */
import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './Button';

export interface InlineErrorCardProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

export const InlineErrorCard: React.FC<InlineErrorCardProps> = ({
  title = 'تعذر تحميل البيانات',
  message,
  onRetry,
  retryLabel = 'إعادة المحاولة',
  className = '',
}) => (
  <div
    role="alert"
    dir="rtl"
    className={`clinical-card p-6 sm:p-8 flex flex-col items-center text-center gap-3 border border-danger-border bg-danger-bg/40 ${className}`}
  >
    <div className="w-12 h-12 rounded-[var(--radius-control)] bg-danger-bg text-danger-ink flex items-center justify-center">
      <AlertTriangle className="w-6 h-6" strokeWidth={1.75} aria-hidden="true" />
    </div>
    <div className="space-y-1 max-w-md">
      <h3 className="clinical-heading-3 text-danger-ink">{title}</h3>
      <p className="text-[14px] text-ink/90 leading-relaxed">{message}</p>
    </div>
    {onRetry && (
      <Button
        variant="secondary"
        size="md"
        onClick={onRetry}
        leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
      >
        {retryLabel}
      </Button>
    )}
  </div>
);

export interface SuccessCheckBadgeProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const SuccessCheckBadge: React.FC<SuccessCheckBadgeProps> = ({
  size = 'lg',
  className = '',
}) => {
  const dims =
    size === 'sm'
      ? 'w-10 h-10'
      : size === 'md'
        ? 'w-14 h-14'
        : 'w-20 h-20';
  const iconDims =
    size === 'sm'
      ? 'w-5 h-5'
      : size === 'md'
        ? 'w-7 h-7'
        : 'w-10 h-10';

  return (
    <div
      className={`${dims} rounded-full bg-success-bg border-2 border-success-border text-success-ink flex items-center justify-center w1-check-pulse ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        className={`${iconDims} clinical-check-pop`}
      >
        <path
          d="M5 12.5L9.5 17L19 7.5"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
};

export interface SummaryStripItem {
  label: string;
  value: React.ReactNode;
  hint?: string;
  tone?: 'ink' | 'primary' | 'success' | 'warning' | 'danger' | 'muted';
}

export interface InsetSummaryStripProps {
  items: SummaryStripItem[];
  className?: string;
}

const TONE_CLASS: Record<NonNullable<SummaryStripItem['tone']>, string> = {
  ink: 'text-ink',
  primary: 'text-primary-strong',
  success: 'text-success-ink',
  warning: 'text-warning-ink',
  danger: 'text-danger-ink',
  muted: 'text-muted',
};

export const InsetSummaryStrip: React.FC<InsetSummaryStripProps> = ({
  items,
  className = '',
}) => (
  <div
    dir="rtl"
    className={`clinical-card grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-line overflow-hidden ${className}`}
  >
    {items.map((item, idx) => (
      <div key={idx} className="px-4 py-3.5 sm:px-5 sm:py-4 min-w-0">
        <div className="text-[13px] font-semibold text-muted truncate">{item.label}</div>
        <div className={`text-[20px] sm:text-[22px] font-bold num-tabular mt-1 ${TONE_CLASS[item.tone || 'ink']}`}>
          {item.value}
        </div>
        {item.hint && <div className="text-[12px] text-muted mt-0.5 truncate">{item.hint}</div>}
      </div>
    ))}
  </div>
);

export interface DangerZoneCardProps {
  title?: string;
  description: string;
  action: React.ReactNode;
  className?: string;
}

export const DangerZoneCard: React.FC<DangerZoneCardProps> = ({
  title = 'منطقة الإجراءات الحساسة',
  description,
  action,
  className = '',
}) => (
  <section
    dir="rtl"
    aria-label={title}
    className={`clinical-card p-5 border border-danger-border/70 bg-danger-bg/25 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${className}`}
  >
    <div className="space-y-1 min-w-0">
      <h3 className="text-[15px] font-bold text-danger-ink">{title}</h3>
      <p className="text-[13px] text-muted leading-relaxed">{description}</p>
    </div>
    <div className="shrink-0 flex flex-wrap items-center gap-2">{action}</div>
  </section>
);
