/**
 * src/ui/components/compact/QuickActionChipsBar.tsx
 * Top bar with M3 shortcut chips (Add, Search, Filter), built-in instant search input,
 * and a collapsible row of interactive filter chips.
 */
import React, { useRef } from 'react';
import { Filter, Plus, Search, X } from 'lucide-react';

export interface QuickFilterOption {
  key: string;
  label: string;
  count?: number;
}

export interface QuickActionChipsBarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchPlaceholder?: string;
  addLabel?: string;
  onAdd?: () => void;
  filterOptions?: QuickFilterOption[];
  activeFilterKey?: string;
  onFilterChange?: (key: string) => void;
  showFilters: boolean;
  onToggleFilters: () => void;
  activeFilterCount?: number;
  resultCount?: number;
  trailing?: React.ReactNode;
}

export const QuickActionChipsBar: React.FC<QuickActionChipsBarProps> = ({
  searchQuery,
  onSearchChange,
  searchPlaceholder = 'ابحث بالاسم أو الهاتف أو الدور...',
  addLabel = 'إضافة',
  onAdd,
  filterOptions = [],
  activeFilterKey,
  onFilterChange,
  showFilters,
  onToggleFilters,
  activeFilterCount = 0,
  resultCount,
  trailing,
}) => {
  const searchInputRef = useRef<HTMLInputElement>(null);

  const focusSearch = () => {
    searchInputRef.current?.focus();
    searchInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  return (
    <div
      className="bg-surface rounded-[var(--radius-card)] shadow-[var(--shadow-level-1)] p-4 space-y-3"
      dir="rtl"
    >
      {/* Row 1: Quick-action shortcut chips (Add, Search, Filter) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="اختصارات سريعة">
          {onAdd && (
            <button
              type="button"
              onClick={onAdd}
              className="min-h-[44px] px-4 rounded-full bg-primary text-on-primary hover:bg-primary-hover text-[14px] font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 clinical-press clinical-focus cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" strokeWidth={2} />
              <span>{addLabel}</span>
            </button>
          )}

          <button
            type="button"
            onClick={focusSearch}
            className="min-h-[44px] px-4 rounded-full bg-surface-subtle text-ink hover:bg-line/70 border border-line/60 text-[14px] font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 clinical-press clinical-focus cursor-pointer transition-colors"
          >
            <Search className="w-4 h-4 text-muted" strokeWidth={1.9} />
            <span>بحث</span>
          </button>

          {filterOptions.length > 0 && (
            <button
              type="button"
              onClick={onToggleFilters}
              aria-expanded={showFilters}
              className={`min-h-[44px] px-4 rounded-full text-[14px] font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 border clinical-press clinical-focus cursor-pointer transition-colors ${
                showFilters || activeFilterCount > 0
                  ? 'bg-primary-soft text-primary-strong border-primary/35'
                  : 'bg-surface-subtle text-ink hover:bg-line/70 border-line/60'
              }`}
            >
              <Filter className="w-4 h-4" strokeWidth={1.9} />
              <span>تصفية</span>
              {activeFilterCount > 0 && (
                <span className="num-tabular text-[12px] font-bold px-1.5 py-0.5 rounded-full bg-primary text-on-primary leading-none">
                  {activeFilterCount}
                </span>
              )}
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {typeof resultCount === 'number' && (
            <span className="text-[13px] text-muted whitespace-nowrap inline-flex items-center gap-1" dir="rtl">
              <span className="num-tabular font-semibold text-ink">{resultCount}</span>
              <span>{resultCount === 1 ? 'عنصر' : 'عناصر'}</span>
            </span>
          )}
          {trailing}
        </div>
      </div>

      {/* Row 2: Built-in instant search input */}
      <div className="relative">
        <Search
          className="w-4.5 h-4.5 text-muted absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
          strokeWidth={1.8}
          aria-hidden="true"
        />
        <input
          ref={searchInputRef}
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          className="w-full min-h-[46px] pr-11 pl-11 rounded-[var(--radius-control)] bg-input-bg/75 border border-line/70 text-[15px] text-ink placeholder:text-placeholder focus:bg-surface focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 transition-colors"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange('')}
            aria-label="مسح البحث"
            className="min-w-[36px] min-h-[36px] rounded-full hover:bg-line/60 text-muted hover:text-ink inline-flex items-center justify-center absolute left-1.5 top-1/2 -translate-y-1/2 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </button>
        )}
      </div>

      {/* Row 3: Collapsible interactive filter chips */}
      {showFilters && filterOptions.length > 0 && onFilterChange && (
        <div
          className="flex flex-wrap items-center gap-2 pt-2 border-t border-line/60"
          role="group"
          aria-label="خيارات التصفية"
        >
          {filterOptions.map((opt) => {
            const active = activeFilterKey === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => onFilterChange(opt.key)}
                aria-pressed={active}
                className={`min-h-[38px] px-3.5 rounded-full text-[13.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border clinical-press clinical-focus cursor-pointer transition-colors ${
                  active
                    ? 'bg-primary text-on-primary border-primary'
                    : 'bg-surface text-ink border-line hover:bg-surface-subtle'
                }`}
              >
                <span>{opt.label}</span>
                {typeof opt.count === 'number' && (
                  <span
                    className={`num-tabular text-[12px] ${
                      active ? 'text-on-primary/90' : 'text-muted'
                    }`}
                  >
                    {opt.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
