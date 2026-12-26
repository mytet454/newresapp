/**
 * src/ui/components/ExpiryBar.tsx
 * Clinical Ledger Progress Bars for batch expiry (>90d green, <=90d amber, expired red)
 * and stock level against reorder threshold.
 */
import React from 'react';

export interface ExpiryProgressBarProps {
  expiryDate: string;
  className?: string;
}

export function getExpiryDaysLeft(expiryDate: string): number {
  const target = new Date(expiryDate).getTime();
  if (Number.isNaN(target)) return 999;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.ceil((target - today) / 86400000);
}

export const ExpiryProgressBar: React.FC<ExpiryProgressBarProps> = ({
  expiryDate,
  className = '',
}) => {
  const daysLeft = getExpiryDaysLeft(expiryDate);
  const expired = daysLeft <= 0;
  const near = daysLeft > 0 && daysLeft <= 90;

  // Map 0..365 days onto 0..100% fill
  const pct = expired ? 100 : Math.max(6, Math.min(100, Math.round((daysLeft / 365) * 100)));

  const barColor = expired
    ? 'bg-danger-solid'
    : near
    ? 'bg-accent'
    : 'bg-success-ink';

  const textColor = expired
    ? 'text-danger-ink'
    : near
    ? 'text-accent-ink'
    : 'text-success-ink';

  const label = expired
    ? `منتهي الصلاحية (${Math.abs(daysLeft)} ي)`
    : near
    ? `ينتهي خلال ${daysLeft} يوم`
    : `متبقٍ ${daysLeft} يوم`;

  return (
    <div className={`min-w-[130px] space-y-1 ${className}`} dir="rtl">
      <div className="flex items-center justify-between gap-2 text-[12px]">
        <span className={`font-semibold whitespace-nowrap ${textColor}`}>{label}</span>
        <span className="num-tabular text-muted whitespace-nowrap">{expiryDate}</span>
      </div>
      <div
        className="w-full h-1.5 rounded-full bg-surface-subtle overflow-hidden"
        role="progressbar"
        aria-valuenow={expired ? 0 : Math.min(100, pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div
          className={`h-full rounded-full transition-[width] duration-200 ${barColor}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
};

export interface StockLevelBarProps {
  quantity: number;
  reorderLevel: number;
  unit?: string;
  className?: string;
}

export const StockLevelBar: React.FC<StockLevelBarProps> = ({
  quantity,
  reorderLevel,
  unit = '',
  className = '',
}) => {
  const safeReorder = Math.max(1, reorderLevel || 1);
  const fullScale = safeReorder * 3;
  const pct = Math.max(quantity > 0 ? 5 : 0, Math.min(100, Math.round((quantity / fullScale) * 100)));
  const isOut = quantity <= 0;
  const isLow = quantity > 0 && quantity <= reorderLevel;

  const barColor = isOut
    ? 'bg-danger-solid'
    : isLow
    ? 'bg-accent'
    : 'bg-success-ink';

  const markerLeftPct = Math.round((safeReorder / fullScale) * 100);

  return (
    <div className={`min-w-[120px] space-y-1 ${className}`} dir="rtl">
      <div className="flex items-baseline justify-between gap-2 text-[12px]">
        <span
          className={`num-tabular font-bold ${
            isOut ? 'text-danger-ink' : isLow ? 'text-accent-ink' : 'text-ink'
          }`}
        >
          {quantity} {unit}
        </span>
        <span className="num-tabular text-muted">حد الطلب: {reorderLevel}</span>
      </div>
      <div className="relative w-full h-1.5 rounded-full bg-surface-subtle overflow-visible">
        <div
          className={`h-full rounded-full transition-[width] duration-200 ${barColor}`}
          style={{ width: `${pct}%` }}
        />
        <span
          className="absolute -top-0.5 w-0.5 h-2.5 bg-ink/50 rounded-full"
          style={{ insetInlineStart: `${markerLeftPct}%` }}
          title={`حد إعادة الطلب: ${reorderLevel}`}
          aria-hidden="true"
        />
      </div>
    </div>
  );
};
