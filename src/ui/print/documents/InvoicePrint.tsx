/**
 * src/ui/print/documents/InvoicePrint.tsx
 * Pure A4 RTL printable invoice document (sale & purchase).
 * Safe for preview modal, #print-root portal, and renderToStaticMarkup.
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

export interface InvoicePrintLine {
  productName: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface InvoicePrintProps {
  office?: PrintOfficeInfo | null;
  kind: 'sale' | 'purchase';
  number: string;
  date: string;
  status: string;
  partyName: string;
  paymentMethod: 'cash' | 'transfer' | 'credit' | string;
  lines: InvoicePrintLine[];
  discount?: number;
  total: number;
  notes?: string | null;
  createdByName?: string | null;
  qrToken?: string | null;
  qrOrigin?: string;
}

export const InvoicePrint: React.FC<InvoicePrintProps> = ({
  office,
  kind,
  number,
  date,
  status,
  partyName,
  paymentMethod,
  lines,
  discount = 0,
  total,
  notes,
  createdByName,
  qrToken,
  qrOrigin = '',
}) => {
  const paymentLabel =
    paymentMethod === 'cash'
      ? 'نقدي'
      : paymentMethod === 'transfer'
      ? 'تحويل مصرفي'
      : 'آجل';
  const subtotal = total + (discount || 0);

  return (
    <PrintDocumentShell>
      <PrintHeader
        office={office}
        docTitle={kind === 'sale' ? 'فاتورة بيع' : 'فاتورة شراء'}
        docNumber={number}
        dateText={`التاريخ: ${formatPrintDate(date, 'iq')}`}
      />

      {status === 'void' && (
        <div className="print-alert-danger">*** فاتورة ملغاة محاسبياً ***</div>
      )}

      <PrintPartyGrid
        fields={[
          {
            label: kind === 'sale' ? 'العميل / المشتري:' : 'المورد:',
            value: partyName,
          },
          {
            label: 'طريقة السداد:',
            value: paymentLabel,
          },
        ]}
      />

      <table className="print-table">
        <thead>
          <tr>
            <th scope="col" className="print-align-center" style={{ width: '44px' }}>
              ت
            </th>
            <th scope="col">المادة الطبية</th>
            <th scope="col" className="print-align-center" style={{ width: '80px' }}>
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
              <td className="print-align-center print-num">{line.quantity}</td>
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
              <strong>ملاحظات:</strong> {notes}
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
              <span>خصم الفاتورة:</span>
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
        lines={[
          `منظم الفاتورة: ${createdByName || '—'}`,
          'توقيع المستلم: ___________________',
          'ختم المكتب: ___________________',
        ]}
        qrToken={qrToken}
        qrOrigin={qrOrigin}
        qrLabel="التحقق الإلكتروني (QR)"
        qrSize={84}
      />

      <PrintFooter
        leftText={`${office?.name || 'مكتب المستلزمات الطبية'} — فاتورة رسمية`}
        rightText={number}
      />
    </PrintDocumentShell>
  );
};
