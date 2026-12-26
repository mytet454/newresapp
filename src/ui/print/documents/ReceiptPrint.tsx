/**
 * src/ui/print/documents/ReceiptPrint.tsx
 * Pure A4 RTL printable POS sale receipt document with QR code.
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

export interface ReceiptPrintLine {
  productName: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface ReceiptPrintProps {
  office?: PrintOfficeInfo | null;
  fallbackOfficeName?: string;
  number: string;
  date: string;
  partyName: string;
  paymentMethod: string;
  lines: ReceiptPrintLine[];
  total: number;
  qrToken?: string | null;
  qrOrigin?: string;
  cashierName?: string | null;
}

export const ReceiptPrint: React.FC<ReceiptPrintProps> = ({
  office,
  fallbackOfficeName = 'سوق المستلزمات الطبية',
  number,
  date,
  partyName,
  paymentMethod,
  lines,
  total,
  qrToken,
  qrOrigin = '',
  cashierName,
}) => (
  <PrintDocumentShell>
    <PrintHeader
      office={office}
      fallbackOfficeName={fallbackOfficeName}
      showCountryPrefix={false}
      docTitle="إيصال مبيعات مباشر"
      docNumber={number}
      docNumberLabel=""
      dateText={formatPrintDate(date, 'datetime')}
    />

    <PrintPartyGrid
      fields={[
        { label: 'العميل:', value: partyName },
        {
          label: 'السداد:',
          value: paymentMethod === 'cash' ? 'نقدي' : 'تحويل مصرفي',
        },
      ]}
    />

    <table className="print-table">
      <thead>
        <tr>
          <th scope="col">المادة</th>
          <th scope="col" className="print-align-center" style={{ width: '80px' }}>الكمية</th>
          <th scope="col" className="print-align-left" style={{ width: '110px' }}>السعر</th>
          <th scope="col" className="print-align-left" style={{ width: '120px' }}>المجموع</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, idx) => (
          <tr
            key={idx}
            className={idx === lines.length - 1 ? 'print-keep-with-totals' : undefined}
          >
            <td className="font-semibold">{l.productName}</td>
            <td className="print-align-center print-num">{l.quantity}</td>
            <td className="print-align-left print-num">{formatPrintInt(l.unitPrice)}</td>
            <td className="print-align-left print-num font-bold">{formatPrintInt(l.total)}</td>
          </tr>
        ))}
      </tbody>
    </table>

    <div className="print-totals-wrap">
      <div className="print-notes-box" />
      <div className="print-totals-box">
        <div
          className="print-total-row print-total-row-final"
          style={{ borderTop: 'none', marginTop: 0, paddingTop: 0 }}
        >
          <span>الإجمالي المستلم:</span>
          <span className="print-num" style={{ color: '#095C6B' }}>
            {formatPrintInt(total)} د.ع
          </span>
        </div>
      </div>
    </div>

    <PrintSignatures
      lines={[
        cashierName ? `أمين الصندوق: ${cashierName}` : 'شكراً لتعاملكم معنا',
        'توقيع المستلم: ___________________',
      ]}
      qrToken={qrToken}
      qrOrigin={qrOrigin}
      qrLabel="امسح الرمز للتحقق من الفاتورة"
      qrSize={76}
    />

    <PrintFooter
      leftText={`${office?.name || fallbackOfficeName} — إيصال مبيعات`}
      rightText={number}
    />
  </PrintDocumentShell>
);
