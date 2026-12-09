/**
 * src/ui/components/ConsequenceBox.tsx
 * Live "What will happen when saved" preview shown directly above Save buttons
 * and inside Void confirmation dialogs.
 * - Simple mode ("بسيط"): ONLY plain Arabic sentences (no debit/credit, no account codes).
 * - Accountant mode ("محاسب"): plain sentences + balanced Debit/Credit preview table.
 */
import React from 'react';
import { CheckCircle2, Info } from 'lucide-react';
import { FormConsequenceResult } from '../../domain/simpleMode';
import { useUiMode } from '../context/UiModeContext';
import { MoneyText } from '../utils/formatMoney';

export interface ConsequenceBoxProps {
  consequence: FormConsequenceResult;
  variant?: 'default' | 'danger';
  className?: string;
}

export const ConsequenceBox: React.FC<ConsequenceBoxProps> = ({
  consequence,
  variant = 'default',
  className = '',
}) => {
  const { mode } = useUiMode();

  const wrapperColors =
    variant === 'danger'
      ? 'bg-[var(--color-danger-bg)]/55 border-[var(--color-danger-border)] text-[var(--color-danger-ink)]'
      : 'bg-[var(--color-primary-soft)]/55 border-[var(--color-primary)]/30 text-[var(--color-ink)]';

  const headingColor =
    variant === 'danger'
      ? 'text-[var(--color-danger-ink)]'
      : 'text-[var(--color-primary-strong)]';

  return (
    <div
      data-testid="consequence-box"
      className={`p-3.5 rounded-[var(--radius-control)] border text-right space-y-2.5 ${wrapperColors} ${className}`}
      dir="rtl"
    >
      <div className={`flex items-center gap-2 text-[14px] font-bold ${headingColor}`}>
        {variant === 'danger' ? (
          <Info className="w-4 h-4 shrink-0" strokeWidth={1.75} />
        ) : (
          <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
        )}
        <span>{consequence.title}</span>
      </div>

      <ul className="space-y-1.5 text-[14px] font-medium leading-relaxed pr-1">
        {consequence.plainSentences.map((sentence, idx) => (
          <li key={idx} className="flex items-start gap-2 num-tabular">
            <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-current shrink-0 opacity-70" />
            <span>{sentence}</span>
          </li>
        ))}
      </ul>

      {mode === 'accountant' && consequence.journalPreview.length > 0 && (
        <div className="pt-2 border-t border-[var(--color-line)] overflow-x-auto">
          <div className="text-[13px] font-semibold text-[var(--color-muted)] mb-1.5">
            القيد المحاسبي التلقائي المتوقع:
          </div>
          <table className="w-full text-[13px] bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[8px] overflow-hidden">
            <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[var(--color-muted)]">
              <tr>
                <th className="py-1.5 px-2.5 text-right font-semibold">الحساب</th>
                <th className="py-1.5 px-2.5 text-right font-semibold">مدين</th>
                <th className="py-1.5 px-2.5 text-right font-semibold">دائن</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-line)]">
              {consequence.journalPreview.map((line, idx) => (
                <tr key={idx}>
                  <td className="py-1.5 px-2.5 font-medium text-[var(--color-ink)]">
                    {line.accountName}
                  </td>
                  <td className="py-1.5 px-2.5">
                    {line.debit > 0 ? <MoneyText amount={line.debit} size="sm" /> : '—'}
                  </td>
                  <td className="py-1.5 px-2.5">
                    {line.credit > 0 ? <MoneyText amount={line.credit} size="sm" /> : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
