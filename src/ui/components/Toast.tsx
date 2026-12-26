/**
 * src/ui/components/Toast.tsx
 * Standalone Clinical Ledger Toast Component for page-local feedback.
 * Includes calm slide-in and 200ms success checkmark draw (disabled under prefers-reduced-motion).
 */
import React, { useEffect } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastProps {
  message: string;
  variant?: 'success' | 'error' | 'info';
  onClose: () => void;
  duration?: number;
}

export const Toast: React.FC<ToastProps> = ({
  message,
  variant = 'info',
  onClose,
  duration = 4000,
}) => {
  useEffect(() => {
    const timer = setTimeout(() => {
      onClose();
    }, duration);
    return () => clearTimeout(timer);
  }, [duration, onClose]);

  const borderStyles = {
    success: 'border-success-border',
    error: 'border-danger-border',
    info: 'border-primary',
  };

  const iconWrap = {
    success: 'bg-success-bg text-success-ink',
    error: 'bg-danger-bg text-danger-ink',
    info: 'bg-primary-soft text-primary-strong',
  };

  const icons = {
    success: <CheckCircle2 className="w-5 h-5 w1-check-pulse" strokeWidth={1.75} />,
    error: <AlertCircle className="w-5 h-5" strokeWidth={1.75} />,
    info: <Info className="w-5 h-5" strokeWidth={1.75} />,
  };

  return (
    <div
      className="fixed bottom-20 md:bottom-5 left-4 right-4 md:right-auto md:left-5 z-[var(--z-toast)] md:max-w-sm clinical-toast-in"
      dir="rtl"
      role="status"
      aria-live="polite"
    >
      <div
        className={`flex items-center justify-between gap-3 px-4 py-3 clinical-glass rounded-[var(--radius-card)] shadow-[var(--shadow-level-5)] border ${borderStyles[variant]}`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`w-9 h-9 rounded-[var(--radius-control)] flex items-center justify-center shrink-0 ${iconWrap[variant]}`}
          >
            {icons[variant]}
          </span>
          <p className="text-[14px] font-medium text-ink leading-snug clinical-prose">
            {message}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="إغلاق الإشعار"
          className="min-w-[44px] min-h-[44px] -ml-2 rounded-[var(--radius-control)] text-muted hover:text-ink hover:bg-surface-subtle flex items-center justify-center clinical-press clinical-focus cursor-pointer shrink-0"
        >
          <X className="w-5 h-5" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
};
