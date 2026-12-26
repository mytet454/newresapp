/**
 * src/ui/components/SectionCard.tsx
 * Clinical Ledger SectionCard:
 * Standalone surface card with clear title, optional subtitle/help, and optional header action.
 */
import React from 'react';

export interface SectionCardProps {
  title?: React.ReactNode;
  description?: string;
  help?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  needsAction?: boolean;
}

export const SectionCard: React.FC<SectionCardProps> = ({
  title,
  description,
  help,
  action,
  children,
  className = '',
  contentClassName = '',
  needsAction = false,
}) => {
  return (
    <section
      dir="rtl"
      className={`clinical-card overflow-hidden ${needsAction ? 'border-r-4 border-r-accent' : ''} ${className}`}
    >
      {(title || description || action) && (
        <div className="px-5 py-4 border-b border-line flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            {title && (
              <div className="flex items-center gap-2">
                <h2 className="clinical-heading-3">{title}</h2>
                {help && <span className="shrink-0">{help}</span>}
              </div>
            )}
            {description && (
              <p className="text-[14px] text-muted clinical-prose leading-snug">
                {description}
              </p>
            )}
          </div>
          {action && <div className="flex items-center gap-2 shrink-0">{action}</div>}
        </div>
      )}
      <div className={`p-5 ${contentClassName}`}>{children}</div>
    </section>
  );
};
