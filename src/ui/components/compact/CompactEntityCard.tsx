/**
 * src/ui/components/compact/CompactEntityCard.tsx
 * Clean compact list card:
 * - Essential info only at rest: icon + title + ONE subtitle + colored status badge
 * - Secondary details cleanly tucked behind "عرض المزيد" / tap
 * - Accessible quick Edit & Archive/Restore buttons mirror swipe gestures for desktop/keyboard users
 */
import React from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

export interface CompactDetailRow {
  label: string;
  value: React.ReactNode;
}

export interface CompactEntityCardProps {
  icon: React.ReactNode;
  iconTone?: 'primary' | 'success' | 'warning' | 'danger' | 'neutral';
  title: string;
  subtitle: React.ReactNode;
  statusBadge?: React.ReactNode;
  expanded: boolean;
  onToggleExpand: () => void;
  details?: CompactDetailRow[];
  actions?: React.ReactNode;
  footerNote?: React.ReactNode;
  muted?: boolean;
  testId?: string;
}

const ICON_TONE_CLASS: Record<NonNullable<CompactEntityCardProps['iconTone']>, string> = {
  primary: 'bg-primary-soft text-primary-strong',
  success: 'bg-success-bg text-success-ink',
  warning: 'bg-warning-bg text-warning-ink',
  danger: 'bg-danger-bg text-danger-ink',
  neutral: 'bg-surface-subtle text-muted',
};

export const CompactEntityCard: React.FC<CompactEntityCardProps> = ({
  icon,
  iconTone = 'primary',
  title,
  subtitle,
  statusBadge,
  expanded,
  onToggleExpand,
  details = [],
  actions,
  footerNote,
  muted = false,
  testId,
}) => {
  const handleKeyToggle = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onToggleExpand();
    }
  };

  return (
    <article
      data-testid={testId}
      className={`p-3.5 sm:px-5 sm:py-4 transition-colors select-none ${muted ? 'opacity-80' : ''}`}
      dir="rtl"
    >
      {/* Essential compact row: Icon + Title + 1 Subtitle + Status Badge */}
      <div className="flex items-center gap-3 sm:gap-3.5">
        <div
          className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full shrink-0 flex items-center justify-center ${ICON_TONE_CLASS[iconTone]}`}
          aria-hidden="true"
        >
          {icon}
        </div>

        <div
          role="button"
          tabIndex={0}
          data-swipe-allow="true"
          onClick={onToggleExpand}
          onKeyDown={handleKeyToggle}
          aria-expanded={expanded}
          className="flex-1 min-w-0 flex flex-col items-start text-start cursor-pointer clinical-focus rounded-[var(--radius-control)] py-1 -my-1"
        >
          <h3 className="text-[15px] sm:text-[15.5px] font-bold text-ink leading-snug truncate w-full text-start">
            {title}
          </h3>
          <p className="text-[13px] sm:text-[13.5px] text-muted mt-0.5 truncate w-full text-start">
            {subtitle}
          </p>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {statusBadge}

          <button
            type="button"
            onClick={onToggleExpand}
            aria-expanded={expanded}
            aria-label={expanded ? `إخفاء تفاصيل ${title}` : `عرض المزيد عن ${title}`}
            className="min-w-[40px] min-h-[44px] sm:min-w-[44px] rounded-full text-muted hover:text-ink hover:bg-surface-subtle inline-flex items-center justify-center clinical-press clinical-focus cursor-pointer transition-colors"
          >
            {expanded ? (
              <ChevronUp className="w-5 h-5" strokeWidth={1.8} />
            ) : (
              <ChevronDown className="w-5 h-5" strokeWidth={1.8} />
            )}
          </button>
        </div>
      </div>

      {/* Expandable secondary details */}
      {expanded && (
        <div className="mt-3.5 pt-3.5 border-t border-line/60 space-y-3 select-text">
          {details.length > 0 && (
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 text-[13.5px]">
              {details.map((row, idx) => (
                <div key={idx} className="flex items-center justify-between sm:block gap-2">
                  <dt className="text-muted text-[12.5px]">{row.label}</dt>
                  <dd className="text-ink font-medium mt-0.5 break-words">{row.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {(footerNote || actions) && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-line/40">
              <div className="text-[12.5px] text-muted">{footerNote}</div>
              {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
            </div>
          )}
        </div>
      )}
    </article>
  );
};
