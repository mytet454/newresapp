/**
 * src/ui/components/StickyActionBar.tsx
 * Clinical Ledger StickyActionBar:
 * Persistent bottom action strip for long forms displaying live totals alongside Save / Back controls.
 */
import React from 'react';

export interface StickyActionBarProps {
  summary?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const StickyActionBar: React.FC<StickyActionBarProps> = ({
  summary,
  children,
  className = '',
}) => {
  return (
    <div
      dir="rtl"
      className={`sticky bottom-16 md:bottom-0 z-[var(--z-sticky)] -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8 py-3 clinical-glass border-t border-line/70 shadow-[var(--shadow-level-2)] ${className}`}
    >
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {summary ? (
          <div className="flex flex-wrap items-center gap-3 min-w-0">{summary}</div>
        ) : (
          <div />
        )}
        <div className="flex items-center justify-end gap-2.5 shrink-0">
          {children}
        </div>
      </div>
    </div>
  );
};
