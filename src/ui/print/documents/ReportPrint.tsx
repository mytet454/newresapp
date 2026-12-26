/**
 * src/ui/print/documents/ReportPrint.tsx
 * Pure A4 RTL printable wrapper for all financial & operational reports.
 */
import React from 'react';
import {
  PrintDocumentShell,
  PrintFooter,
  PrintHeader,
  PrintOfficeInfo,
  PrintSignatures,
  formatPrintDate,
} from '../PrintDocumentLayout';

export interface ReportPrintProps {
  office?: PrintOfficeInfo | null;
  fallbackOfficeName?: string;
  reportTitle: string;
  periodText: string;
  preparedByName?: string | null;
  printDate?: string;
  children: React.ReactNode;
}

export const ReportPrint: React.FC<ReportPrintProps> = ({
  office,
  fallbackOfficeName = 'سوق المستلزمات الطبية',
  reportTitle,
  periodText,
  preparedByName,
  printDate,
  children,
}) => {
  const effectiveDate = printDate || formatPrintDate(new Date(), 'iso');

  return (
    <PrintDocumentShell>
      <PrintHeader
        office={office}
        fallbackOfficeName={fallbackOfficeName}
        showCountryPrefix={false}
        docTitle={reportTitle}
        dateText={periodText}
      />

      <div style={{ marginBottom: '12px' }}>{children}</div>

      <PrintSignatures
        inlineRow
        lines={[
          `أُعد بواسطة: ${preparedByName || '—'}`,
          `تاريخ الطباعة: ${effectiveDate}`,
          'ختم المكتب: ___________________',
        ]}
      />

      <PrintFooter
        leftText={`${office?.name || fallbackOfficeName} — ${reportTitle}`}
        rightText={effectiveDate}
      />
    </PrintDocumentShell>
  );
};
