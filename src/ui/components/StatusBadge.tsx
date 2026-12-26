/**
 * src/ui/components/StatusBadge.tsx
 * Clinical Ledger StatusBadge:
 * Never expresses status by hue alone — always renders a Lucide icon + clear Arabic word.
 */
import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  MinusCircle,
  XCircle,
} from 'lucide-react';

export type StatusBadgeVariant = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'teal';

export interface StatusBadgeProps {
  children: React.ReactNode;
  variant?: StatusBadgeVariant;
  size?: 'sm' | 'md';
  icon?: React.ReactNode;
  className?: string;
}

const DEFAULT_ICON_MAP: Record<StatusBadgeVariant, React.ReactNode> = {
  success: <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />,
  warning: <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />,
  danger: <XCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />,
  info: <Info className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />,
  teal: <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />,
  neutral: <MinusCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />,
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  children,
  variant = 'neutral',
  size = 'md',
  icon,
  className = '',
}) => {
  const sizeClasses: Record<'sm' | 'md', string> = {
    sm: 'text-[13px] px-2.5 py-0.5 gap-1.5',
    md: 'text-[14px] px-3 py-1 gap-1.5',
  };

  const variantClasses: Record<StatusBadgeVariant, string> = {
    success: 'bg-success-bg text-success-ink border border-success-border',
    warning: 'bg-warning-bg text-warning-ink border border-warning-border',
    danger: 'bg-danger-bg text-danger-ink border border-danger-border',
    info: 'bg-primary-soft text-primary-strong border border-primary/50',
    teal: 'bg-primary-soft text-primary-strong border border-primary/50',
    neutral: 'bg-surface-subtle text-ink border border-control-border',
  };

  return (
    <span
      className={`inline-flex items-center font-semibold rounded-[8px] whitespace-nowrap ${sizeClasses[size]} ${variantClasses[variant]} ${className}`}
    >
      {icon !== undefined ? icon : DEFAULT_ICON_MAP[variant]}
      <span>{children}</span>
    </span>
  );
};
