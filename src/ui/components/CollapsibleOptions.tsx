/**
 * src/ui/components/CollapsibleOptions.tsx
 * Calm, accessible disclosure section for secondary form fields ("خيارات إضافية").
 * Follows X1/X2 declutter rules: essential inputs first, optional fields collapsed by default.
 */
import React, { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export interface CollapsibleOptionsProps {
  title?: string;
  summary?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
  badgeCount?: number;
  testId?: string;
}

export const CollapsibleOptions: React.FC<CollapsibleOptionsProps> = ({
  title = 'خيارات إضافية',
  summary,
  defaultOpen = false,
  children,
  className = '',
  badgeCount,
  testId,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();

  return (
    <div
      className={`border border-[var(--color-line)] rounded-[var(--radius-card)] bg-[var(--color-surface)] overflow-hidden ${className}`}
      data-testid={testId}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={contentId}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 min-h-[44px] text-right hover:bg-[var(--color-surface-subtle)]/60 transition-colors cursor-pointer clinical-focus"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[14px] font-bold text-[var(--color-ink)]">{title}</span>
          {typeof badgeCount === 'number' && badgeCount > 0 && (
            <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-[var(--radius-badge)] bg-[var(--color-primary-soft)] text-[var(--color-primary-strong)] text-[12px] font-bold num-tabular">
              {badgeCount}
            </span>
          )}
          {summary && !open && (
            <span className="text-[13px] text-[var(--color-muted)] truncate">{summary}</span>
          )}
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[var(--color-muted)] shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
          strokeWidth={1.75}
        />
      </button>

      {open && (
        <div
          id={contentId}
          className="px-4 pb-4 pt-2 border-t border-[var(--color-line)] space-y-3"
        >
          {children}
        </div>
      )}
    </div>
  );
};
