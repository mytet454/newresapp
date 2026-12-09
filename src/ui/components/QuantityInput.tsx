/**
 * src/ui/components/QuantityInput.tsx
 * Numeric integer quantity input with:
 * - Visible label above
 * - inputMode="numeric" for mobile numeric keypad
 * - Western tabular numerals with thousands separator (e.g. 1,500)
 * - Unit suffix (e.g. علبة / كيس)
 * - Example placeholder
 */
import React, { useId } from 'react';
import { formatWesternNumber, normalizeDigitsToWestern } from '../../domain/simpleMode';

export interface QuantityInputProps {
  label?: string;
  value: number | string;
  onChangeValue: (numericValue: number) => void;
  unit?: string;
  placeholder?: string;
  error?: string;
  helperText?: string;
  required?: boolean;
  disabled?: boolean;
  min?: number;
  max?: number;
  id?: string;
  className?: string;
  ariaLabel?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
}

export const QuantityInput = React.forwardRef<HTMLInputElement, QuantityInputProps>(
  (
    {
      label,
      value,
      onChangeValue,
      unit,
      placeholder = 'مثال: 10',
      error,
      helperText,
      required,
      disabled,
      min = 0,
      max,
      id,
      className = '',
      ariaLabel,
      onKeyDown,
      onBlur,
    },
    ref
  ) => {
    const generatedId = useId();
    const inputId = id || `qty_${generatedId}`;
    const errorId = `${inputId}_err`;
    const helperId = `${inputId}_help`;
    const describedBy = error ? errorId : helperText ? helperId : undefined;

    const numericValue =
      typeof value === 'number' ? value : Number(String(value).replace(/,/g, '')) || 0;
    const formattedDisplay =
      value === '' || value === undefined || value === null
        ? ''
        : numericValue === 0 && String(value) === ''
        ? ''
        : formatWesternNumber(Math.max(0, numericValue));

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const digitsOnly = normalizeDigitsToWestern(e.target.value);
      if (!digitsOnly) {
        onChangeValue(min > 0 ? 0 : 0);
        return;
      }
      let parsed = parseInt(digitsOnly, 10);
      if (Number.isNaN(parsed)) parsed = 0;
      if (max !== undefined && parsed > max) parsed = max;
      onChangeValue(parsed);
    };

    return (
      <div className={`w-full space-y-1.5 text-right ${className}`} dir="rtl">
        {label && (
          <label
            htmlFor={inputId}
            className="block text-[14px] font-semibold text-[var(--color-ink)]"
          >
            {label}
            {required && (
              <span className="text-[var(--color-danger-ink)] mr-1" aria-hidden="true">
                *
              </span>
            )}
          </label>
        )}

        <div className="relative flex items-center">
          <input
            ref={ref}
            id={inputId}
            type="text"
            inputMode="numeric"
            dir="ltr"
            value={formattedDisplay}
            onChange={handleChange}
            onKeyDown={onKeyDown}
            onBlur={onBlur}
            placeholder={placeholder}
            disabled={disabled}
            required={required}
            aria-label={ariaLabel}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={describedBy}
            className={`w-full bg-[var(--color-surface)] border rounded-[var(--radius-control)] text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] text-[16px] font-semibold num-tabular text-right pr-3.5 ${
              unit ? 'pl-14' : 'pl-3.5'
            } transition-colors duration-150 min-h-[44px] clinical-focus
              ${
                error
                  ? 'border-[var(--color-danger-ink)] bg-[var(--color-danger-bg)]/30'
                  : 'border-[var(--color-control-border)] hover:border-[var(--color-primary)] focus:border-[var(--color-primary)]'
              }
              ${disabled ? 'bg-[var(--color-surface-subtle)] cursor-not-allowed opacity-75' : ''}
            `}
          />
          {unit && (
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[14px] font-normal text-[var(--color-muted)] pointer-events-none select-none">
              {unit}
            </span>
          )}
        </div>

        {error && (
          <p id={errorId} className="text-[14px] font-medium text-[var(--color-danger-ink)] mt-1" role="alert">
            {error}
          </p>
        )}
        {helperText && !error && (
          <p id={helperId} className="text-[14px] text-[var(--color-muted)] mt-1">
            {helperText}
          </p>
        )}
      </div>
    );
  }
);

QuantityInput.displayName = 'QuantityInput';
