/**
 * src/ui/print/documents/TrialBalancePrint.tsx
 * Pure A4 RTL printable Trial Balance document.
 */
import React from 'react';
import {
  PrintDocumentShell,
  PrintFooter,
  PrintHeader,
  PrintOfficeInfo,
  PrintSignatures,
  formatPrintDate,
  formatPrintInt,
} from '../PrintDocumentLayout';

export interface TrialBalancePrintRow {
  accountId: string;
  code: string;
  name: string;
  debit: number;
  credit: number;
  balanceDebit: number;
  balanceCredit: number;
}

export interface TrialBalancePrintProps {
  office?: PrintOfficeInfo | null;
  rows: TrialBalancePrintRow[];
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
  preparedByName?: string | null;
  dateText?: string;
}

export const TrialBalancePrint: React.FC<TrialBalancePrintProps> = ({
  office,
  rows,
  totalDebit,
  totalCredit,
  isBalanced,
  preparedByName,
  dateText,
}) => (
  <PrintDocumentShell>
    <PrintHeader
      office={office}
      fallbackOfficeName="سوق المستلزمات الطبية"
      docTitle="النظام المحاسبي المعتمد"
      dateText={dateText || `التاريخ: ${formatPrintDate(new Date(), 'iq')}`}
    />

    <div className="print-section-heading">
      <h2>ميزان المراجعة الشامل</h2>
      <p>حالة التوازن: {isBalanced ? 'متوازن' : 'غير متوازن'}</p>
    </div>

    <table className="print-table">
      <thead>
        <tr>
          <th scope="col" style={{ width: '80px' }}>الرمز</th>
          <th scope="col">اسم الحساب</th>
          <th scope="col" className="print-align-left" style={{ width: '110px' }}>مجموع المدين</th>
          <th scope="col" className="print-align-left" style={{ width: '110px' }}>مجموع الدائن</th>
          <th scope="col" className="print-align-left" style={{ width: '110px' }}>رصيد مدين</th>
          <th scope="col" className="print-align-left" style={{ width: '110px' }}>رصيد دائن</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.accountId}>
            <td className="print-num">{r.code}</td>
            <td className="font-semibold">{r.name}</td>
            <td className="print-align-left print-num">
              {r.debit > 0 ? formatPrintInt(r.debit) : '—'}
            </td>
            <td className="print-align-left print-num">
              {r.credit > 0 ? formatPrintInt(r.credit) : '—'}
            </td>
            <td className="print-align-left print-num font-bold">
              {r.balanceDebit > 0 ? formatPrintInt(r.balanceDebit) : '—'}
            </td>
            <td className="print-align-left print-num font-bold">
              {r.balanceCredit > 0 ? formatPrintInt(r.balanceCredit) : '—'}
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={2}>الإجمالي المتطابق:</td>
          <td className="print-align-left print-num">{formatPrintInt(totalDebit)}</td>
          <td className="print-align-left print-num">{formatPrintInt(totalCredit)}</td>
          <td colSpan={2} />
        </tr>
      </tfoot>
    </table>

    <PrintSignatures
      inlineRow
      lines={[
        `المحاسب المسؤول: ${preparedByName || '—'}`,
        'ختم وتوقيع الإدارة: ___________________',
      ]}
    />

    <PrintFooter
      leftText={`${office?.name || 'سوق المستلزمات الطبية'} — ميزان المراجعة`}
      rightText={formatPrintDate(new Date(), 'iso')}
    />
  </PrintDocumentShell>
);
