import React from 'react';
import { AR_STRINGS } from '../strings/ar';

/**
 * Formats an integer amount in IQD using Western digits (0-9) and thousands separators.
 */
export function formatWesternInt(amount: number | null | undefined): string {
  const num = Number(amount) || 0;
  return Math.round(num).toLocaleString('en-US');
}

export function formatCompactMoneyParts(amount: number | null | undefined): {
  num: string;
  unit: string;
} {
  const numeric = Math.round(Number(amount) || 0);
  const abs = Math.abs(numeric);
  const sign = numeric < 0 ? '-' : '';

  if (abs >= 1_000_000_000) {
    const val = (abs / 1_000_000_000)
      .toFixed(abs % 1_000_000_000 === 0 ? 0 : 1)
      .replace(/\.0$/, '');
    return { num: `${sign}${val}`, unit: 'مليار' };
  }
  if (abs >= 1_000_000) {
    const val = (abs / 1_000_000)
      .toFixed(abs % 1_000_000 === 0 ? 0 : 1)
      .replace(/\.0$/, '');
    return { num: `${sign}${val}`, unit: 'مليون' };
  }
  if (abs >= 10_000) {
    const val = Math.round(abs / 1_000);
    return { num: `${sign}${val.toLocaleString('en-US')}`, unit: 'ألف' };
  }
  if (abs >= 1_000) {
    const val = (abs / 1_000).toFixed(abs % 1_000 === 0 ? 0 : 1).replace(/\.0$/, '');
    return { num: `${sign}${val}`, unit: 'ألف' };
  }
  return { num: `${sign}${abs.toLocaleString('en-US')}`, unit: '' };
}

/**
 * Formats an IQD amount compactly for KPI tiles (e.g. 1.2 مليون, 450 ألف).
 * Tables and printed documents must always use exact formatWesternInt / MoneyText.
 */
export function formatCompactMoney(amount: number | null | undefined): string {
  const { num, unit } = formatCompactMoneyParts(amount);
  return unit ? `${num} ${unit}` : num;
}

export interface MoneyTextProps {
  amount: number | null | undefined;
  currency?: string;
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  tone?: 'ink' | 'primary' | 'success' | 'warning' | 'danger' | 'muted';
  showSign?: boolean;
  /** Compact KPI display (e.g. "1.2 مليون") with exact value in hover title & aria-label. */
  compact?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<MoneyTextProps['size']>, string> = {
  sm: 'text-[14px] font-semibold',
  md: 'text-[16px] font-semibold',
  lg: 'text-[20px] font-bold',
  xl: 'text-[24px] font-bold',
};

const TONE_COLOR: Record<NonNullable<MoneyTextProps['tone']>, string> = {
  ink: 'text-[var(--color-ink)]',
  primary: 'text-[var(--color-primary-strong)]',
  success: 'text-[var(--color-success-ink)]',
  warning: 'text-[var(--color-warning-ink)]',
  danger: 'text-[var(--color-danger-ink)]',
  muted: 'text-[var(--color-muted)]',
};

/**
 * Displays IQD monetary values with Western tabular digits, thousands separators,
 * a lighter currency suffix ("د.ع"), and consistent column alignment.
 */
export const MoneyText: React.FC<MoneyTextProps> = ({
  amount,
  currency = AR_STRINGS.app.currency,
  className = '',
  size = 'md',
  tone = 'ink',
  showSign = false,
  compact = false,
}) => {
  const numeric = Math.round(Number(amount) || 0);
  const absFormatted = Math.abs(numeric).toLocaleString('en-US');
  const sign = numeric < 0 ? '-' : showSign && numeric > 0 ? '+' : '';
  const exactText = `${sign}${absFormatted} ${currency}`;
  const compactParts = compact ? formatCompactMoneyParts(numeric) : null;
  const displayNum = compactParts
    ? `${numeric > 0 && showSign ? '+' : ''}${compactParts.num}`
    : `${sign}${absFormatted}`;

  return (
    <span
      dir="rtl"
      title={compact ? exactText : undefined}
      aria-label={compact ? exactText : undefined}
      data-exact-amount={compact ? exactText : undefined}
      className={`inline-flex items-baseline gap-1 whitespace-nowrap ${SIZE_CLASSES[size]} ${TONE_COLOR[tone]} ${className}`}
    >
      <span className="num-tabular" dir="ltr">
        {displayNum}
      </span>
      {compactParts?.unit && (
        <span className="text-[0.85em] font-semibold">{compactParts.unit}</span>
      )}
      <span className="text-[0.75em] font-normal text-[var(--color-muted)]">{currency}</span>
    </span>
  );
};

