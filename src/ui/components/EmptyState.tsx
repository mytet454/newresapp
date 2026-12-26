/**
 * src/ui/components/EmptyState.tsx
 * Clinical Ledger EmptyState:
 * Explains what this screen is + why it is empty + 1 clear action button to start.
 * Default state shows a subtle inline SVG line illustration in brand colors.
 */
import React from 'react';
import { Button } from './Button';

export interface EmptyStateProps {
  title: string;
  description: string;
  icon?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
}

const LedgerEmptyIllustration: React.FC = () => (
  <svg
    viewBox="0 0 96 72"
    className="w-24 h-18"
    fill="none"
    aria-hidden="true"
  >
    <rect
      x="18"
      y="8"
      width="60"
      height="54"
      rx="10"
      fill="var(--color-primary-soft)"
      stroke="var(--color-primary)"
      strokeWidth="1.75"
    />
    <rect
      x="28"
      y="20"
      width="40"
      height="4"
      rx="2"
      fill="var(--color-primary)"
      opacity="0.7"
    />
    <rect
      x="28"
      y="30"
      width="28"
      height="4"
      rx="2"
      fill="var(--color-muted)"
      opacity="0.45"
    />
    <rect
      x="28"
      y="40"
      width="34"
      height="4"
      rx="2"
      fill="var(--color-muted)"
      opacity="0.35"
    />
    <circle cx="72" cy="54" r="10" fill="var(--color-surface)" stroke="var(--color-accent)" strokeWidth="2" />
    <path d="M72 49.5v9M67.5 54h9" stroke="var(--color-accent-ink)" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  icon,
  actionLabel,
  onAction,
}) => {
  return (
    <div
      className="flex flex-col items-center justify-center p-8 sm:p-12 text-center clinical-card"
      dir="rtl"
    >
      {icon ? (
        <div className="w-12 h-12 rounded-[var(--radius-control)] bg-primary-soft text-primary-strong flex items-center justify-center mb-4">
          {icon}
        </div>
      ) : (
        <div className="mb-4">
          <LedgerEmptyIllustration />
        </div>
      )}
      <h3 className="clinical-heading-3 mb-1.5">{title}</h3>
      <p className="text-[14px] text-muted max-w-md leading-relaxed mb-5 clinical-prose">
        {description}
      </p>
      {actionLabel && onAction && (
        <Button onClick={onAction} variant="primary" size="md">
          {actionLabel}
        </Button>
      )}
    </div>
  );
};
