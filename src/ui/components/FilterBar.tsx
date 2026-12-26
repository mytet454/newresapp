/**
 * src/ui/components/FilterBar.tsx
 * Clinical Ledger FilterBar:
 * Unified list toolbar with search, status chips, optional date range, density toggle, and CSV export.
 */
import React, { useState } from 'react';
import { Calendar, Download, Search, SlidersHorizontal, X } from 'lucide-react';
import { Button } from './Button';

export interface FilterChipOption {
  label: string;
  value: string;
  count?: number;
}

export interface FilterBarProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  statusOptions?: FilterChipOption[];
  statusValue?: string;
  onStatusChange?: (value: string) => void;
  dateFrom?: string;
  dateTo?: string;
  onDateFromChange?: (value: string) => void;
  onDateToChange?: (value: string) => void;
  density?: 'comfortable' | 'compact';
  onDensityChange?: (density: 'comfortable' | 'compact') => void;
  onExport?: () => void;
  exportDisabled?: boolean;
  exportLabel?: string;
  extraActions?: React.ReactNode;
  className?: string;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  searchQuery,
  onSearchChange,
  searchPlaceholder = 'بحث في القائمة...',
  statusOptions,
  statusValue = 'all',
  onStatusChange,
  dateFrom = '',
  dateTo = '',
  onDateFromChange,
  onDateToChange,
  density,
  onDensityChange,
  onExport,
  exportDisabled = false,
  exportLabel = 'تصدير CSV',
  extraActions,
  className = '',
}) => {
  const [showDates, setShowDates] = useState(Boolean(dateFrom || dateTo));
  const hasDateRange = Boolean(onDateFromChange && onDateToChange);

  return (
    <div
      dir="rtl"
      className={`space-y-3 pb-3 border-b border-line bg-canvas ${className}`}
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 min-w-0">
          <div className="relative w-full sm:w-72 shrink-0">
            <Search
              className="w-5 h-5 text-muted absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="w-full bg-input-bg/75 focus:bg-surface border border-control-border/70 rounded-[var(--radius-control)] pr-10 pl-9 text-[14px] text-ink placeholder:text-placeholder min-h-[44px] w1-input-focus transition-colors duration-150"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="مسح البحث"
                className="absolute left-2 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-muted hover:text-ink cursor-pointer hit-target-44"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            )}
          </div>

          {statusOptions && onStatusChange && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {statusOptions.map((opt) => {
                const active = statusValue === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onStatusChange(opt.value)}
                    aria-pressed={active}
                    className={`inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-[var(--radius-control)] text-[14px] font-semibold whitespace-nowrap border transition-colors duration-150 cursor-pointer clinical-focus ${
                      active
                        ? 'bg-primary-soft text-primary-strong border-primary'
                        : 'bg-surface text-ink border-control-border hover:bg-surface-subtle'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {opt.count !== undefined && (
                      <span className="num-tabular text-[13px] opacity-80">{opt.count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {extraActions}
          {hasDateRange && (
            <Button
              variant={showDates || dateFrom || dateTo ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setShowDates((s) => !s)}
              leftIcon={<Calendar className="w-5 h-5" strokeWidth={1.75} />}
            >
              التاريخ
            </Button>
          )}
          {density && onDensityChange && (
            <button
              type="button"
              onClick={() => onDensityChange(density === 'comfortable' ? 'compact' : 'comfortable')}
              className="hidden md:inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-[var(--radius-control)] bg-surface border border-control-border text-[14px] font-semibold text-ink hover:bg-surface-subtle cursor-pointer clinical-press clinical-focus"
            >
              <SlidersHorizontal className="w-4 h-4 text-muted" strokeWidth={1.75} />
              <span>{density === 'comfortable' ? 'كثافة: مريح' : 'كثافة: مضغوط'}</span>
            </button>
          )}
          {onExport && (
            <Button
              variant="secondary"
              size="sm"
              onClick={onExport}
              disabled={exportDisabled}
              leftIcon={<Download className="w-5 h-5" strokeWidth={1.75} />}
            >
              {exportLabel}
            </Button>
          )}
        </div>
      </div>

      {hasDateRange && showDates && (
        <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-line">
          <div className="space-y-1">
            <label className="block text-[13px] font-semibold text-muted">من تاريخ</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => onDateFromChange?.(e.target.value)}
              className="bg-surface border border-control-border rounded-[var(--radius-control)] px-3 min-h-[44px] text-[14px] num-tabular text-ink clinical-focus"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[13px] font-semibold text-muted">إلى تاريخ</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => onDateToChange?.(e.target.value)}
              className="bg-surface border border-control-border rounded-[var(--radius-control)] px-3 min-h-[44px] text-[14px] num-tabular text-ink clinical-focus"
            />
          </div>
          {(dateFrom || dateTo) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                onDateFromChange?.('');
                onDateToChange?.('');
              }}
            >
              مسح التاريخ
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
