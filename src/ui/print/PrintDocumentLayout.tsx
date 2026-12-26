/**
 * src/ui/print/PrintDocumentLayout.tsx
 * Pure, context-free A4 RTL print document layout primitives.
 * Safe for both live preview, #print-root portal, and renderToStaticMarkup fallback export.
 */
import React from 'react';
import { QrCodeSvg } from '../components/QrCodeSvg';

export interface PrintOfficeInfo {
  name?: string | null;
  city?: string | null;
  phone?: string | null;
}

export function formatPrintInt(amount: number | null | undefined): string {
  const num = Number(amount) || 0;
  return Math.round(num).toLocaleString('en-US');
}

export function formatPrintDate(dateInput?: string | Date | null, mode: 'iq' | 'iso' | 'datetime' = 'iq'): string {
  if (!dateInput) return '—';
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return String(dateInput);
  if (mode === 'iso') return d.toLocaleDateString('en-CA');
  if (mode === 'datetime') return d.toLocaleString('en-GB');
  return d.toLocaleDateString('ar-IQ');
}

export interface PrintDocumentShellProps {
  children: React.ReactNode;
  className?: string;
}

export const PrintDocumentShell: React.FC<PrintDocumentShellProps> = ({
  children,
  className = '',
}) => (
  <article className={`print-doc ${className}`} dir="rtl" lang="ar">
    {children}
  </article>
);

export interface PrintHeaderProps {
  office?: PrintOfficeInfo | null;
  fallbackOfficeName?: string;
  showCountryPrefix?: boolean;
  docTitle: string;
  docNumber?: string;
  docNumberLabel?: string;
  dateText?: string;
  extraMetaLines?: React.ReactNode[];
  badge?: {
    label: string;
    tone?: 'success' | 'warning' | 'danger' | 'teal' | 'neutral';
  };
}

export const PrintHeader: React.FC<PrintHeaderProps> = ({
  office,
  fallbackOfficeName = 'مكتب المستلزمات الطبية',
  showCountryPrefix = true,
  docTitle,
  docNumber,
  docNumberLabel = 'رقم:',
  dateText,
  extraMetaLines,
  badge,
}) => {
  const city = office?.city || 'بغداد';
  const phone = office?.phone || '07701234567';
  const badgeClass =
    badge?.tone === 'success'
      ? 'print-badge print-badge-success'
      : badge?.tone === 'warning'
      ? 'print-badge print-badge-warning'
      : badge?.tone === 'danger'
      ? 'print-badge print-badge-danger'
      : badge?.tone === 'teal'
      ? 'print-badge print-badge-teal'
      : 'print-badge';

  return (
    <header className="print-header">
      <div>
        <h1 className="print-brand-name">{office?.name || fallbackOfficeName}</h1>
        <p className="print-brand-meta">
          {showCountryPrefix ? `الجمهورية العراقية - ${city}` : city} | هاتف:{' '}
          <span className="print-num" dir="ltr">
            {phone}
          </span>
        </p>
      </div>
      <div className="print-doc-meta">
        <div className="print-doc-title">{docTitle}</div>
        {docNumber && (
          <div className="print-doc-number">
            {docNumberLabel}{' '}
            <span className="print-num" dir="ltr" style={{ display: 'inline-block' }}>
              {docNumber}
            </span>
          </div>
        )}
        {dateText && <div className="print-doc-sub print-num">{dateText}</div>}
        {extraMetaLines?.map((line, i) => (
          <div key={i} className="print-doc-sub print-num">
            {line}
          </div>
        ))}
        {badge && (
          <div style={{ marginTop: 4 }}>
            <span className={badgeClass}>{badge.label}</span>
          </div>
        )}
      </div>
    </header>
  );
};

export interface PrintPartyField {
  label: string;
  value: React.ReactNode;
}

export const PrintPartyGrid: React.FC<{ fields: PrintPartyField[]; columns?: 2 | 4 }> = ({
  fields,
  columns = 2,
}) => (
  <section className={`print-party-grid ${columns === 4 ? 'print-party-grid-4' : ''}`}>
    {fields.map((f, idx) => (
      <div key={idx}>
        <span className="print-party-label">{f.label}</span>
        <span className="print-party-value">{f.value}</span>
      </div>
    ))}
  </section>
);

export interface PrintSignaturesProps {
  lines: string[];
  qrToken?: string | null;
  qrOrigin?: string;
  qrLabel?: string;
  qrSize?: number;
  inlineRow?: boolean;
}

export const PrintSignatures: React.FC<PrintSignaturesProps> = ({
  lines,
  qrToken,
  qrOrigin = '',
  qrLabel = 'التحقق الإلكتروني (QR)',
  qrSize = 84,
  inlineRow = false,
}) => {
  const verifyPath = qrToken ? `/verify/${qrToken}` : '';
  const qrValue = qrToken ? `${qrOrigin}${verifyPath}` : '';

  return (
    <section className="print-signatures">
      {inlineRow && !qrToken ? (
        <div className="print-signature-row">
          {lines.map((line, idx) => (
            <div key={idx}>{line}</div>
          ))}
        </div>
      ) : (
        <div className="print-signature-lines">
          {lines.map((line, idx) => (
            <div key={idx}>{line}</div>
          ))}
        </div>
      )}

      {qrToken && (
        <div className="print-qr-wrap">
          <div className="print-qr-text">
            <div className="print-qr-title">{qrLabel}</div>
            <div className="print-qr-url print-num">{verifyPath}</div>
          </div>
          <QrCodeSvg value={qrValue} size={qrSize} label={qrLabel} />
        </div>
      )}
    </section>
  );
};

export const PrintFooter: React.FC<{ leftText: string; rightText?: string }> = ({
  leftText,
  rightText,
}) => (
  <footer className="print-footer-bar">
    <span>{leftText}</span>
    {rightText && <span className="print-num">{rightText}</span>}
  </footer>
);
