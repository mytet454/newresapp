/**
 * src/ui/components/StatCard.tsx
 * Clinical Ledger KPI Tile (also exported as KpiTile):
 * - Card used only for an independent KPI object (16px radius + layered shadow)
 * - Western tabular numerals, optional action/click target
 * - V1 optional additions: sparkline SVG, needsAction amber edge, muted unit suffix
 */
import React, { useId } from 'react';
import { TiltCard } from './TiltCard';

export interface StatCardProps {
  title: React.ReactNode;
  ariaLabel?: string;
  help?: React.ReactNode;
  value: React.ReactNode;
  subtitle?: string;
  icon?: React.ReactNode;
  trend?: {
    value: string;
    isPositive?: boolean;
  };
  variant?: 'teal' | 'slate' | 'amber' | 'rose' | 'success';
  onClick?: () => void;
  className?: string;
  sparkline?: number[];
  needsAction?: boolean;
  unit?: string;
  style?: React.CSSProperties;
  exactTitle?: string;
}

const SparklineSvg: React.FC<{ data: number[]; strokeVar: string }> = ({ data, strokeVar }) => {
  const gradId = useId();
  if (data.length < 2) return null;
  const max = Math.max(...data);
  const min = Math.min(...data);
  const span = max - min || 1;
  const w = 96;
  const h = 28;
  const pad = 2;
  const pts = data.map((v, i) => {
    const x = pad + (i / (data.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - min) / span) * (h - pad * 2);
    return { x, y };
  });
  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${h} L${pts[0].x.toFixed(1)},${h} Z`;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-20 h-7 shrink-0 w1-sparkline-draw"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeVar} stopOpacity="0.22" />
          <stop offset="100%" stopColor={strokeVar} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={strokeVar}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

export const StatCard: React.FC<StatCardProps> = ({
  title,
  ariaLabel,
  help,
  value,
  subtitle,
  icon,
  trend,
  variant = 'teal',
  onClick,
  className = '',
  sparkline,
  needsAction = false,
  unit,
  style,
  exactTitle,
}) => {
  const iconVariants: Record<NonNullable<StatCardProps['variant']>, string> = {
    teal: 'bg-primary-soft text-primary-strong',
    slate: 'bg-surface-subtle text-ink',
    amber: 'bg-warning-bg text-warning-ink',
    rose: 'bg-danger-bg text-danger-ink',
    success: 'bg-success-bg text-success-ink',
  };

  const sparkStroke: Record<NonNullable<StatCardProps['variant']>, string> = {
    teal: 'var(--color-chart-1)',
    slate: 'var(--color-chart-4)',
    amber: 'var(--color-accent)',
    rose: 'var(--color-danger-ink)',
    success: 'var(--color-chart-2)',
  };

  const accentStrip = needsAction ? (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute right-0 top-3.5 bottom-3.5 w-1 rounded-l-full bg-accent z-20"
    />
  ) : null;

  const innerContent = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[14px] font-semibold text-muted">{title}</span>
          {help && <span className="pointer-events-auto relative z-20 shrink-0">{help}</span>}
        </div>
        {icon && (
          <div
            className={`w-10 h-10 rounded-[var(--radius-control)] flex items-center justify-center shrink-0 ${iconVariants[variant]}`}
          >
            {icon}
          </div>
        )}
      </div>

      <div className="mt-2.5 flex items-end justify-between gap-2">
        <div className="flex items-baseline gap-1.5 min-w-0" title={exactTitle}>
          <span className="text-[24px] font-bold text-ink num-tabular leading-tight">
            {value}
          </span>
          {unit && (
            <span className="text-[14px] font-medium text-muted shrink-0">{unit}</span>
          )}
        </div>
        {sparkline && sparkline.length >= 2 && (
          <SparklineSvg data={sparkline} strokeVar={sparkStroke[variant]} />
        )}
      </div>

      {(subtitle || trend) && (
        <div className="flex flex-wrap items-center gap-2 mt-2">
          {trend && (
            <span
              className={`text-[13px] font-semibold px-2 py-0.5 rounded-[6px] num-tabular ${
                trend.isPositive
                  ? 'bg-success-bg text-success-ink'
                  : 'bg-danger-bg text-danger-ink'
              }`}
            >
              {trend.value}
            </span>
          )}
          {subtitle && (
            <p className="text-[13px] text-muted leading-snug">{subtitle}</p>
          )}
        </div>
      )}
    </>
  );

  if (onClick) {
    const computedLabel = ariaLabel || (typeof title === 'string' ? title : 'فتح التفاصيل');
    return (
      <TiltCard
        dir="rtl"
        style={style}
        className={`relative clinical-card p-5 text-right hover:bg-surface-subtle/50 ${className}`}
      >
        {accentStrip}
        <button
          type="button"
          onClick={onClick}
          aria-label={exactTitle ? `${computedLabel}: ${exactTitle}` : computedLabel}
          title={exactTitle}
          className="absolute inset-0 rounded-[var(--radius-card)] cursor-pointer clinical-focus"
        />
        <div className="relative z-10 pointer-events-none">{innerContent}</div>
      </TiltCard>
    );
  }

  return (
    <TiltCard
      dir="rtl"
      style={style}
      className={`relative clinical-card p-5 text-right ${className}`}
    >
      {accentStrip}
      {innerContent}
    </TiltCard>
  );
};

export const KpiTile = StatCard;

