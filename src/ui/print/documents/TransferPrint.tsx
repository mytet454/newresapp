/**
 * src/ui/print/documents/TransferPrint.tsx
 * Pure A4 RTL printable stock transfer document.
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
} from '../PrintDocumentLayout';

export interface TransferPrintLine {
  productName: string;
  lotNumber: string;
  expiryDate: string;
  quantity: number;
  unit: string;
}

export interface TransferPrintProps {
  office?: PrintOfficeInfo | null;
  number: string;
  date: string;
  status: string;
  statusLabel: string;
  fromWarehouseName: string;
  toWarehouseName: string;
  lines: TransferPrintLine[];
  totalQuantity: number;
  createdByName: string;
  notes?: string | null;
}

export const TransferPrint: React.FC<TransferPrintProps> = ({
  office,
  number,
  date,
  status,
  statusLabel,
  fromWarehouseName,
  toWarehouseName,
  lines,
  totalQuantity,
  createdByName,
  notes,
}) => (
  <PrintDocumentShell>
    <PrintHeader
      office={office}
      docTitle="مستند تحويل مخزني بين المستودعات"
      docNumber={number}
      docNumberLabel="رقم المستند:"
      dateText={`التاريخ: ${formatPrintDate(date, 'iq')}`}
      badge={{
        label: statusLabel,
        tone: status === 'received' ? 'success' : 'warning',
      }}
    />

    <PrintPartyGrid
      fields={[
        { label: 'من مستودع:', value: fromWarehouseName },
        { label: 'إلى مستودع:', value: toWarehouseName },
      ]}
    />

    <table className="print-table">
      <thead>
        <tr>
          <th scope="col" className="print-align-center" style={{ width: '40px' }}>#</th>
          <th scope="col">المادة الطبية</th>
          <th scope="col" style={{ width: '120px' }}>رقم الوجبة</th>
          <th scope="col" style={{ width: '115px' }}>تاريخ الانتهاء</th>
          <th scope="col" className="print-align-center" style={{ width: '110px' }}>الكمية</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, idx) => (
          <tr
            key={idx}
            className={idx === lines.length - 1 ? 'print-keep-with-totals' : undefined}
          >
            <td className="print-align-center print-num">{idx + 1}</td>
            <td className="font-semibold">{l.productName}</td>
            <td className="print-num">{l.lotNumber}</td>
            <td className="print-num">{l.expiryDate}</td>
            <td className="print-align-center print-num font-bold">
              {l.quantity} {l.unit}
            </td>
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
        <div className="print-total-row print-total-row-final" style={{ borderTop: 'none', marginTop: 0, paddingTop: 0 }}>
          <span>إجمالي الكمية المحولة:</span>
          <span className="print-num">{totalQuantity} وحدة</span>
        </div>
      </div>
    </div>

    <PrintSignatures
      inlineRow
      lines={[
        `بواسطة: ${createdByName}`,
        'توقيع أمين المستودع المرسل: ______________',
        'توقيع أمين المستودع المستلم: ______________',
      ]}
    />

    <PrintFooter
      leftText={`${office?.name || 'مكتب المستلزمات الطبية'} — تحويل مخزني`}
      rightText={number}
    />
  </PrintDocumentShell>
);
