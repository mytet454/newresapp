/**
 * src/ui/print/documents/ReturnPrint.tsx
 * Pure A4 RTL printable sales/purchase return credit/debit note.
 */
import React from 'react';
import {
  PrintDocumentShell,
  PrintFooter,
  PrintHeader,
  PrintOfficeInfo,
  PrintPartyGrid,
  PrintSignatures,
  formatPrintDate,
  formatPrintInt,
} from '../PrintDocumentLayout';

export interface ReturnPrintLine {
  productName: string;
  batchLabel: string;
  quantity: number;
  total: number;
}

export interface ReturnPrintProps {
  office?: PrintOfficeInfo | null;
  fallbackOfficeName?: string;
  kind: 'sale_return' | 'purchase_return' | string;
  number: string;
  date: string;
  partyName: string;
  originalInvoiceNumber: string;
  lines: ReturnPrintLine[];
  reason: string;
  total: number;
  preparedByName?: string | null;
}

export const ReturnPrint: React.FC<ReturnPrintProps> = ({
  office,
  fallbackOfficeName = 'سوق المستلزمات الطبية',
  kind,
  number,
  date,
  partyName,
  originalInvoiceNumber,
  lines,
  reason,
  total,
  preparedByName,
}) => {
  const title =
    kind === 'sale_return'
      ? 'إشعار دائن — مرتجع مبيعات'
      : 'إشعار مدين — مرتجع مشتريات';

  return (
    <PrintDocumentShell>
      <PrintHeader
        office={office}
        fallbackOfficeName={fallbackOfficeName}
        showCountryPrefix={false}
        docTitle={title}
        docNumber={number}
        docNumberLabel=""
        dateText={`التاريخ: ${formatPrintDate(date, 'iso')}`}
      />

      <PrintPartyGrid
        fields={[
          { label: 'الجهة:', value: partyName },
          {
            label: 'مرجع الفاتورة الأصلية:',
            value: <span className="print-num" dir="ltr">{originalInvoiceNumber}</span>,
          },
        ]}
      />

      <table className="print-table">
        <thead>
          <tr>
            <th scope="col">المادة</th>
            <th scope="col" style={{ width: '140px' }}>الوجبة</th>
            <th scope="col" className="print-align-center" style={{ width: '80px' }}>الكمية</th>
            <th scope="col" className="print-align-left" style={{ width: '130px' }}>القيمة (د.ع)</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, idx) => (
            <tr
              key={idx}
              className={idx === lines.length - 1 ? 'print-keep-with-totals' : undefined}
            >
              <td className="font-semibold">{l.productName}</td>
              <td className="print-num">{l.batchLabel}</td>
              <td className="print-align-center print-num">{l.quantity}</td>
              <td className="print-align-left print-num font-bold">{formatPrintInt(l.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="print-totals-wrap">
        <div className="print-notes-box">
          <p>
            <strong>السبب:</strong> {reason}
          </p>
        </div>
        <div className="print-totals-box">
          <div
            className="print-total-row print-total-row-final"
            style={{ borderTop: 'none', marginTop: 0, paddingTop: 0 }}
          >
            <span>الإجمالي:</span>
            <span className="print-num">{formatPrintInt(total)} د.ع</span>
          </div>
        </div>
      </div>

      <PrintSignatures
        inlineRow
        lines={[
          `منظم الإشعار: ${preparedByName || '—'}`,
          'توقيع المستلم: ___________________',
          'ختم المكتب: ___________________',
        ]}
      />

      <PrintFooter
        leftText={`${office?.name || fallbackOfficeName} — ${title}`}
        rightText={number}
      />
    </PrintDocumentShell>
  );
};
