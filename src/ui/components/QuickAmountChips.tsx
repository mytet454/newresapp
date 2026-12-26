/**
 * src/ui/components/QuickAmountChips.tsx
 * Reusable quick IQD amount selector buttons and category chips for Money / Expense forms.
 */
import React from 'react';
import { formatWesternInt } from '../utils/formatMoney';

export interface QuickAmountChipsProps {
  amounts?: number[];
  selectedAmount?: number;
  onSelectAmount: (amount: number) => void;
  label?: string;
  className?: string;
}

const DEFAULT_AMOUNTS = [10000, 25000, 50000, 100000, 250000, 500000];

export const QuickAmountChips: React.FC<QuickAmountChipsProps> = ({
  amounts = DEFAULT_AMOUNTS,
  selectedAmount,
  onSelectAmount,
  label = 'مبالغ سريعة',
  className = '',
}) => {
  return (
    <div className={`space-y-1.5 ${className}`} dir="rtl">
      {label && (
        <span className="block text-[12px] font-semibold text-[var(--color-muted)]">{label}</span>
      )}
      <div className="flex flex-wrap gap-1.5">
        {amounts.map((amt) => {
          const active = selectedAmount === amt;
          return (
            <button
              key={amt}
              type="button"
              onClick={() => onSelectAmount(amt)}
              aria-pressed={active}
              className={`px-3 min-h-[36px] rounded-[var(--radius-control)] text-[13px] font-semibold num-tabular border transition-colors cursor-pointer clinical-focus ${
                active
                  ? 'bg-[var(--color-primary-soft)] text-[var(--color-primary-strong)] border-[var(--color-primary)]'
                  : 'bg-[var(--color-surface)] text-[var(--color-ink)] border-[var(--color-control-border)] hover:bg-[var(--color-surface-subtle)]'
              }`}
            >
              <span dir="ltr" className="num-tabular">
                {formatWesternInt(amt)}
              </span>{' '}
              د.ع
            </button>
          );
        })}
      </div>
    </div>
  );
};

export interface CategoryChipItem {
  value: string;
  label: string;
}

export interface CategoryChipsProps {
  items: CategoryChipItem[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
  className?: string;
}

export const CategoryChips: React.FC<CategoryChipsProps> = ({
  items,
  value,
  onChange,
  label = 'التصنيف',
  className = '',
}) => {
  return (
    <div className={`space-y-1.5 ${className}`} dir="rtl">
      {label && (
        <span className="block text-[12px] font-semibold text-[var(--color-muted)]">{label}</span>
      )}
      <div className="flex flex-wrap gap-1.5">
        {items.map((item) => {
          const active = value === item.value;
          return (
            <button
              key={item.value}
              type="button"
              onClick={() => onChange(item.value)}
              aria-pressed={active}
              className={`px-3 min-h-[36px] rounded-[var(--radius-control)] text-[13px] font-semibold border transition-colors cursor-pointer clinical-focus whitespace-nowrap ${
                active
                  ? 'bg-[var(--color-primary-soft)] text-[var(--color-primary-strong)] border-[var(--color-primary)]'
                  : 'bg-[var(--color-surface)] text-[var(--color-ink)] border-[var(--color-control-border)] hover:bg-[var(--color-surface-subtle)]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};
