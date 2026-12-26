/**
 * src/ui/components/Switch.tsx
 * iOS-inspired accessible toggle switch (RTL-aware, 44px touch target, compositor-only thumb transform).
 */
import React from 'react';

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  testId?: string;
  className?: string;
}

export const Switch: React.FC<SwitchProps> = ({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  testId,
  className = '',
}) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={`w-full flex items-center justify-between gap-3 min-h-[44px] text-right rounded-[var(--radius-control)] clinical-focus cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
    >
      <div className="min-w-0">
        <span className="block text-[14px] font-semibold text-ink leading-snug">{label}</span>
        {description && (
          <span className="block text-[12px] text-muted leading-snug mt-0.5">{description}</span>
        )}
      </div>

      <span
        aria-hidden="true"
        className={`relative inline-flex w-11 h-[26px] shrink-0 rounded-full p-[3px] transition-colors duration-200 border ${
          checked
            ? 'bg-primary border-primary'
            : 'bg-surface-subtle border-control-border/60'
        }`}
      >
        <span
          className={`w-5 h-5 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.22)] transition-transform duration-200 ease-[cubic-bezier(0.2,0.8,0.2,1)] ${
            checked ? '-translate-x-[18px]' : 'translate-x-0'
          }`}
        />
      </span>
    </button>
  );
};
