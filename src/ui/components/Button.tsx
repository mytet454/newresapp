/**
 * src/ui/components/Button.tsx
 * Clinical Ledger Design System Button.
 * - Variants: primary | secondary | ghost | danger (outline mapped to secondary for compatibility)
 * - Uses --color-on-primary / --color-on-danger so solid buttons stay crisp in light AND dark modes
 * - Touch target >= 44px
 * - Preserves exact width during isLoading (invisible label + centered spinner)
 * - Active press scale(0.96), no transition:all, visible focus ring
 */
import React from 'react';
import { Loader2 } from 'lucide-react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'outline' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      children,
      variant = 'primary',
      size = 'md',
      isLoading = false,
      leftIcon,
      rightIcon,
      className = '',
      disabled,
      type = 'button',
      ...props
    },
    ref
  ) => {
    const normalizedVariant = variant === 'outline' ? 'secondary' : variant;

    const baseClasses =
      'relative inline-flex items-center justify-center font-semibold rounded-[var(--radius-control)] clinical-press clinical-focus select-none disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer min-h-[44px] whitespace-nowrap';

    const sizeClasses: Record<'sm' | 'md' | 'lg', string> = {
      sm: 'text-[14px] px-3.5 py-2 gap-1.5',
      md: 'text-[15px] px-4 py-2.5 gap-2',
      lg: 'text-[16px] px-6 py-3 gap-2.5',
    };

    const variantClasses: Record<'primary' | 'secondary' | 'danger' | 'ghost', string> = {
      primary:
        'w1-btn-primary text-on-primary border border-transparent',
      secondary:
        'bg-surface hover:bg-surface-subtle text-ink border border-control-border/75 shadow-[var(--shadow-level-1)] active:shadow-[var(--shadow-press)]',
      danger:
        'bg-danger-solid hover:opacity-90 text-on-danger border border-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]',
      ghost:
        'bg-transparent hover:bg-surface-subtle text-ink border border-transparent',
    };

    return (
      <button
        ref={ref}
        type={type}
        className={`${baseClasses} ${sizeClasses[size]} ${variantClasses[normalizedVariant]} ${className}`}
        disabled={disabled || isLoading}
        aria-busy={isLoading || undefined}
        {...props}
      >
        <span
          className={`inline-flex items-center justify-center ${
            isLoading ? 'opacity-0' : 'opacity-100'
          }`}
          style={{ gap: 'inherit' }}
        >
          {leftIcon && <span className="shrink-0 inline-flex items-center">{leftIcon}</span>}
          <span>{children}</span>
          {rightIcon && <span className="shrink-0 inline-flex items-center">{rightIcon}</span>}
        </span>

        {isLoading && (
          <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} />
          </span>
        )}
      </button>
    );
  }
);

Button.displayName = 'Button';
