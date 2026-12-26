/**
 * src/ui/components/FormSection.tsx
 * Clinical Ledger FormSection:
 * Structured form grouping with clear title, helper text, and responsive 1 or 2 column layout.
 */
import React from 'react';

export interface FormSectionProps {
  title: string;
  description?: string;
  columns?: 1 | 2;
  children: React.ReactNode;
  className?: string;
}

export const FormSection: React.FC<FormSectionProps> = ({
  title,
  description,
  columns = 2,
  children,
  className = '',
}) => {
  return (
    <fieldset
      dir="rtl"
      className={`clinical-card p-5 sm:p-6 space-y-4 min-w-0 ${className}`}
    >
      <div className="pb-3 border-b border-line space-y-0.5">
        <legend className="clinical-heading-3 float-none w-full">{title}</legend>
        {description && (
          <p className="text-[14px] text-muted clinical-prose leading-snug">
            {description}
          </p>
        )}
      </div>

      <div
        className={
          columns === 2
            ? 'grid grid-cols-1 md:grid-cols-2 gap-4'
            : 'grid grid-cols-1 gap-4'
        }
      >
        {children}
      </div>
    </fieldset>
  );
};
