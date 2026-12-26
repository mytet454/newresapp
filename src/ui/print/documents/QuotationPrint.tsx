/**
 * src/ui/print/documents/QuotationPrint.tsx
 * Pure A4 RTL printable quotation document.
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

export interface QuotationPrintLine {
  productName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  total: number;
}

export interface QuotationPrintProps {
  office?: PrintOfficeInfo | null;
  number: string;
  date: string;
  validUntil: string;
  partyName: string;
  status: 'active' | 'converted' | 'expired' | string;
  convertedInvoiceNumber?: string | null;
  lines: QuotationPrintLine[];
  subtotal: number;
  discount: number;
  total: number;
  notes?: string | null;
  preparedByName?: string | null;
}

export const QuotationPrint: React.FC<QuotationPrintProps> = ({
  office,
  number,
  date,
  validUntil,
  partyName,
  status,
  convertedInvoiceNumber,
  lines,
  subtotal,
  discount,
  total,
  notes,
  preparedByName,
}) => {
  const statusLabel =
    status === 'converted'
      ? `محول للفاتورة ${convertedInvoiceNumber || ''}`
      : status === 'expired'
      ? 'منتهي الصلاحية'
      : 'عرض سعر ساري';

  return (
    <PrintDocumentShell>
      <PrintHeader
        office={office}
        docTitle="عرض سعر رسمي"
        docNumber={number}
        dateText={`التاريخ: ${formatPrintDate(date, 'iso')}`}
        extraMetaLines={[`صالح حتى: ${validUntil}`]}
      />

      <PrintPartyGrid
        fields={[
          { label: 'مقدم إلى:', value: partyName },
          { label: 'حالة العرض:', value: statusLabel },
        ]}
      />

      <table className="print-table">
        <thead>
          <tr>
            <th scope="col" className="print-align-center" style={{ width: '44px' }}>
              ت
            </th>
            <th scope="col">المادة الطبية</th>
            <th scope="col" className="print-align-center" style={{ width: '100px' }}>
              الكمية
            </th>
            <th scope="col" className="print-align-left" style={{ width: '130px' }}>
              سعر الوحدة (د.ع)
            </th>
            <th scope="col" className="print-align-left" style={{ width: '130px' }}>
              المجموع (د.ع)
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, idx) => (
            <tr
              key={idx}
              className={idx === lines.length - 1 ? 'print-keep-with-totals' : undefined}
            >
              <td className="print-align-center print-num">{idx + 1}</td>
              <td className="font-semibold">{line.productName}</td>
              <td className="print-align-center print-num">
                {line.quantity} {line.unit}
              </td>
              <td className="print-align-left print-num">{formatPrintInt(line.unitPrice)}</td>
              <td className="print-align-left print-num font-bold">{formatPrintInt(line.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="print-totals-wrap">
        <div className="print-notes-box">
          {notes && (
            <p>
              <strong>ملاحظات وشروط التجهيز:</strong> {notes}
            </p>
          )}
        </div>

        <div className="print-totals-box">
          <div className="print-total-row">
            <span>المجموع الفرعي:</span>
            <span className="print-num">{formatPrintInt(subtotal)} د.ع</span>
          </div>
          {discount > 0 && (
            <div className="print-total-row print-total-row-danger">
              <span>الخصم:</span>
              <span className="print-num">- {formatPrintInt(discount)} د.ع</span>
            </div>
          )}
          <div className="print-total-row print-total-row-final">
            <span>الصافي الإجمالي:</span>
            <span className="print-num">{formatPrintInt(total)} د.ع</span>
          </div>
        </div>
      </div>

      <PrintSignatures
        inlineRow
        lines={[
          `معد العرض: ${preparedByName || '—'}`,
          `صالح حتى: ${validUntil}`,
          'ختم المكتب: ___________________',
        ]}
      />

      <PrintFooter
        leftText={`${office?.name || 'مكتب المستلزمات الطبية'} — عرض سعر رسمي`}
        rightText={number}
      />
    </PrintDocumentShell>
  );
};
