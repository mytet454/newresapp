/**
 * src/ui/components/PageHeader.tsx
 * Clinical Ledger PageHeader:
 * Breadcrumb (optional) + title + one-line plain summary + one primary action + optional secondary actions.
 */
import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, MoreHorizontal } from 'lucide-react';

export interface BreadcrumbItem {
  label: string;
  onClick?: () => void;
}

export interface PageHeaderOverflowAction {
  key: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  variant?: 'default' | 'danger';
}

export interface PageHeaderProps {
  title: string;
  summary?: string;
  breadcrumbs?: BreadcrumbItem[];
  primaryAction?: React.ReactNode;
  secondaryActions?: React.ReactNode;
  overflowActions?: PageHeaderOverflowAction[];
  className?: string;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  summary,
  breadcrumbs,
  primaryAction,
  secondaryActions,
  overflowActions,
  className = '',
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const hasOverflow = Boolean(overflowActions && overflowActions.length > 0);

  return (
    <header
      dir="rtl"
      className={`flex flex-col gap-3 pb-5 border-b border-line/80 sm:flex-row sm:items-center sm:justify-between ${className}`}
    >
      <div className="min-w-0 flex-1 space-y-1.5">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="مسار التنقل" className="flex flex-wrap items-center gap-1 text-[13px] text-muted">
            {breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={idx}>
                {idx > 0 && (
                  <ChevronLeft className="w-3.5 h-3.5 text-muted shrink-0" strokeWidth={1.75} aria-hidden="true" />
                )}
                {crumb.onClick ? (
                  <button
                    type="button"
                    onClick={crumb.onClick}
                    className="hover:text-ink underline-offset-2 hover:underline cursor-pointer clinical-focus rounded-[4px]"
                  >
                    {crumb.label}
                  </button>
                ) : (
                  <span className="text-ink font-medium">{crumb.label}</span>
                )}
              </React.Fragment>
            ))}
          </nav>
        )}
        <h1 className="clinical-heading-1 truncate">{title}</h1>
        {summary && (
          <p className="text-[15px] text-muted clinical-prose max-w-2xl leading-relaxed">
            {summary}
          </p>
        )}
      </div>

      {(primaryAction || secondaryActions || hasOverflow) && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {secondaryActions}
          {primaryAction}
          {hasOverflow && overflowActions && (
            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="المزيد من الإجراءات"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                data-testid="page-header-overflow-btn"
                className="min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] border border-control-border bg-surface hover:bg-surface-subtle text-ink inline-flex items-center justify-center clinical-press clinical-focus cursor-pointer"
              >
                <MoreHorizontal className="w-5 h-5" strokeWidth={1.75} />
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  aria-label="إجراءات إضافية"
                  className="absolute left-0 top-full mt-2 min-w-[190px] clinical-popover w1-popover-in py-1.5 z-[var(--z-popover)]"
                >
                  {overflowActions.map((act) => (
                    <button
                      key={act.key}
                      type="button"
                      role="menuitem"
                      disabled={act.disabled}
                      onClick={() => {
                        setMenuOpen(false);
                        act.onClick();
                      }}
                      className={`w-full flex items-center gap-2.5 px-3.5 min-h-[44px] text-right text-[14px] font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                        act.variant === 'danger'
                          ? 'text-danger-ink hover:bg-danger-bg'
                          : 'text-ink hover:bg-surface-subtle'
                      }`}
                    >
                      {act.icon && <span className="shrink-0 text-muted">{act.icon}</span>}
                      <span className="truncate">{act.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </header>
  );
};

