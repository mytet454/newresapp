/**
 * src/ui/components/Logo.tsx
 * Clinical Ledger inline SVG brand mark (medical cross + ledger sheet + amber rule)
 * paired with an optional Arabic wordmark. Zero external image dependencies.
 */
import React from 'react';
import { AR_STRINGS } from '../strings/ar';

export interface LogoProps {
  size?: 'sm' | 'md' | 'lg';
  tone?: 'default' | 'inverted';
  showWordmark?: boolean;
  subtitle?: string;
  className?: string;
}

const MARK_SIZE: Record<NonNullable<LogoProps['size']>, string> = {
  sm: 'w-8 h-8',
  md: 'w-10 h-10',
  lg: 'w-12 h-12',
};

const TITLE_SIZE: Record<NonNullable<LogoProps['size']>, string> = {
  sm: 'text-[14px]',
  md: 'text-[15px]',
  lg: 'text-[18px]',
};

export const Logo: React.FC<LogoProps> = ({
  size = 'md',
  tone = 'default',
  showWordmark = true,
  subtitle,
  className = '',
}) => {
  const isInverted = tone === 'inverted';

  return (
    <div
      className={`inline-flex items-center gap-2.5 ${showWordmark ? 'min-w-0' : 'shrink-0'} ${className}`}
      dir="rtl"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 64 64"
        className={`${MARK_SIZE[size]} shrink-0`}
        role="img"
        aria-label={AR_STRINGS.app.title}
      >
        <rect
          width="64"
          height="64"
          rx="16"
          fill={isInverted ? 'rgba(255, 255, 255, 0.14)' : 'var(--color-primary)'}
          stroke={isInverted ? 'rgba(255, 255, 255, 0.24)' : 'none'}
          strokeWidth={isInverted ? 2 : 0}
        />
        <rect
          x="14"
          y="13"
          width="36"
          height="38"
          rx="6"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="3.2"
        />
        <path
          d="M32 21v14M25 28h14"
          stroke="#FFFFFF"
          strokeWidth="4.2"
          strokeLinecap="round"
        />
        <path
          d="M22 42h20"
          stroke="#F2B134"
          strokeWidth="3.6"
          strokeLinecap="round"
        />
      </svg>

      {showWordmark && (
        <div className="min-w-0 text-right">
          <span
            className={`block font-bold truncate leading-tight ${TITLE_SIZE[size]} ${
              isInverted ? 'text-sidebar-ink' : 'text-ink'
            }`}
          >
            {AR_STRINGS.app.title}
          </span>
          {subtitle && (
            <span
              className={`block text-[13px] truncate leading-tight mt-0.5 ${
                isInverted ? 'text-sidebar-muted' : 'text-muted'
              }`}
            >
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
