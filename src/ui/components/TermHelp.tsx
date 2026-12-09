/**
 * src/ui/components/TermHelp.tsx
 * Accessible "؟" button next to accounting or inventory concepts.
 * Clicking opens a 1-sentence plain-Arabic explanation with a tiny IQD/unit example.
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import { HelpCircle, X } from 'lucide-react';
import { TERM_HELP_ENTRIES, TermHelpKey } from '../../domain/simpleMode';

export interface TermHelpProps {
  termKey: TermHelpKey;
  labelOverride?: string;
  className?: string;
}

export const TermHelp: React.FC<TermHelpProps> = ({
  termKey,
  labelOverride,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const entry = TERM_HELP_ENTRIES[termKey];

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!entry) return null;

  const title = labelOverride || entry.title;

  return (
    <div ref={wrapRef} className={`relative inline-flex items-center ${className}`}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={`شرح ${title}`}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        className="w-6 h-6 min-w-[24px] min-h-[24px] rounded-[8px] border border-[var(--color-control-border)] bg-[var(--color-surface)] hover:bg-[var(--color-primary-soft)] hover:border-[var(--color-primary)] text-[var(--color-primary-strong)] inline-flex items-center justify-center text-[13px] font-bold cursor-pointer clinical-focus hit-target-44"
        title={`ما معنى ${title}؟`}
      >
        <span aria-hidden="true">؟</span>
      </button>

      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label={`توضيح ${title}`}
          onClick={(e) => e.stopPropagation()}
          className="absolute right-0 top-full mt-2 w-72 sm:w-80 p-3.5 clinical-dialog border border-[var(--color-line)] z-50 text-right space-y-2"
          dir="rtl"
        >
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--color-line)]">
            <div className="flex items-center gap-1.5 text-[14px] font-bold text-[var(--color-primary-strong)]">
              <HelpCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
              <span>{title}</span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="إغلاق الشرح"
              className="w-7 h-7 rounded-[8px] hover:bg-[var(--color-surface-subtle)] text-[var(--color-muted)] inline-flex items-center justify-center cursor-pointer clinical-focus"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
          <p className="text-[14px] text-[var(--color-ink)] leading-relaxed font-medium">
            {entry.explanation}
          </p>
          <div className="p-2.5 rounded-[var(--radius-control)] bg-[var(--color-canvas)] border border-[var(--color-line)] text-[13px] text-[var(--color-muted)] num-tabular leading-relaxed">
            {entry.example}
          </div>
        </div>
      )}
    </div>
  );
};
