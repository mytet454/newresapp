/**
 * src/ui/components/KeyboardHintBar.tsx
 * Calm inline keyboard shortcut hints placed directly under invoice entry line tables.
 */
import React from 'react';
import { Keyboard } from 'lucide-react';

export interface KeyboardHintItem {
  keys: string;
  label: string;
}

export interface KeyboardHintBarProps {
  hints: KeyboardHintItem[];
  className?: string;
}

export const KeyboardHintBar: React.FC<KeyboardHintBarProps> = ({
  hints,
  className = '',
}) => {
  return (
    <div
      dir="rtl"
      className={`hidden md:flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2.5 border-t border-line text-[13px] text-muted ${className}`}
    >
      <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
        <Keyboard className="w-4 h-4 text-muted" strokeWidth={1.75} aria-hidden="true" />
        اختصارات لوحة المفاتيح:
      </span>
      {hints.map((h) => (
        <span key={h.keys} className="inline-flex items-center gap-1.5">
          <kbd
            dir="ltr"
            className="px-1.5 py-0.5 rounded-[6px] bg-surface-subtle border border-line text-[12px] font-semibold text-ink num-tabular"
          >
            {h.keys}
          </kbd>
          <span>{h.label}</span>
        </span>
      ))}
    </div>
  );
};
