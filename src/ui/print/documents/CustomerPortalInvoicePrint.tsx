/**
 * src/ui/print/documents/CustomerPortalInvoicePrint.tsx
 * Pure A4 RTL printable invoice view for the Customer Portal.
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

export interface CustomerPortalInvoiceLine {
  productName: string;
  quantity: number;
  unitPrice: number;
  discount?: number;
  total: number;
}

export interface CustomerPortalInvoicePrintProps {
  office?: PrintOfficeInfo | null;
  number: string;
  date: string;
  partyName?: string;
  paymentMethod: string;
  paid: number;
  total: number;
  lines: CustomerPortalInvoiceLine[];
}

export const CustomerPortalInvoicePrint: React.FC<CustomerPortalInvoicePrintProps> = ({
  office,
  number,
  date,
  partyName,
  paymentMethod,
  paid,
  total,
  lines,
}) => {
  const remaining = Math.max(0, total - paid);
  const paymentLabel =
    paymentMethod === 'cash'
      ? 'نقدي'
      : paymentMethod === 'transfer'
      ? 'تحويل مصرفي'
      : 'آجل';

  return (
    <PrintDocumentShell>
      <PrintHeader
        office={office}
        docTitle="فاتورة مبيعات"
        docNumber={number}
        dateText={`التاريخ: ${formatPrintDate(date, 'iq')}`}
      />

      <PrintPartyGrid
        columns={4}
        fields={[
          { label: 'التاريخ:', value: <span className="print-num">{formatPrintDate(date, 'iq')}</span> },
          { label: 'طريقة الدفع:', value: paymentLabel },
          { label: 'المدفوع:', value: <span className="print-num">{formatPrintInt(paid)} د.ع</span> },
          { label: 'المتبقي:', value: <span className="print-num">{formatPrintInt(remaining)} د.ع</span> },
        ]}
      />

      {partyName && (
        <div style={{ marginBottom: '10px', fontSize: '12.5px', color: '#4F6670' }}>
          العميل: <strong style={{ color: '#14323B' }}>{partyName}</strong>
        </div>
      )}

      <table className="print-table">
        <thead>
          <tr>
            <th scope="col">المادة الطبية</th>
            <th scope="col" className="print-align-center" style={{ width: '80px' }}>الكمية</th>
            <th scope="col" className="print-align-left" style={{ width: '115px' }}>السعر</th>
            <th scope="col" className="print-align-left" style={{ width: '105px' }}>الخصم</th>
            <th scope="col" className="print-align-left" style={{ width: '120px' }}>الإجمالي</th>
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
              <td className="print-align-left print-num">{formatPrintInt(l.unitPrice)} د.ع</td>
              <td className="print-align-left print-num">{formatPrintInt(l.discount || 0)} د.ع</td>
              <td className="print-align-left print-num font-bold">{formatPrintInt(l.total)} د.ع</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="print-totals-wrap">
        <div className="print-notes-box" />
        <div className="print-totals-box">
          <div className="print-total-row">
            <span>المدفوع:</span>
            <span className="print-num">{formatPrintInt(paid)} د.ع</span>
          </div>
          <div className="print-total-row">
            <span>المتبقي:</span>
            <span className="print-num">{formatPrintInt(remaining)} د.ع</span>
          </div>
          <div className="print-total-row print-total-row-final">
            <span>الإجمالي:</span>
            <span className="print-num">{formatPrintInt(total)} د.ع</span>
          </div>
        </div>
      </div>

      <PrintSignatures
        inlineRow
        lines={[
          `المكتب المجهز: ${office?.name || '—'}`,
          'توقيع المستلم: ___________________',
        ]}
      />

      <PrintFooter
        leftText={`${office?.name || 'مكتب المستلزمات الطبية'} — فاتورة مبيعات`}
        rightText={number}
      />
    </PrintDocumentShell>
  );
};
