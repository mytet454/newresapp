/**
 * src/ui/print/documents/PayrollSheetPrint.tsx
 * Pure A4 RTL printable monthly payroll run sheet.
 */
import React from 'react';
import {
  PrintDocumentShell,
  PrintFooter,
  PrintHeader,
  PrintOfficeInfo,
  PrintSignatures,
  formatPrintInt,
} from '../PrintDocumentLayout';

export interface PayrollSheetPrintLine {
  profileId: string;
  employeeName: string;
  roleTitle: string;
  baseSalary: number;
  bonuses: number;
  advances: number;
  deductions: number;
  netPay: number;
}

export interface PayrollSheetPrintProps {
  office?: PrintOfficeInfo | null;
  monthKey: string;
  date: string;
  lines: PayrollSheetPrintLine[];
  totalBaseSalary: number;
  totalBonuses: number;
  totalAdvances: number;
  totalDeductions: number;
  totalNetPay: number;
  preparedByName?: string | null;
}

export const PayrollSheetPrint: React.FC<PayrollSheetPrintProps> = ({
  office,
  monthKey,
  date,
  lines,
  totalBaseSalary,
  totalBonuses,
  totalAdvances,
  totalDeductions,
  totalNetPay,
  preparedByName,
}) => (
  <PrintDocumentShell>
    <PrintHeader
      office={office}
      showCountryPrefix={false}
      docTitle="كشف صرف الرواتب الشهرية"
      docNumber={monthKey}
      docNumberLabel="الشهر:"
      dateText={`التاريخ: ${date.slice(0, 10)}`}
    />

    <table className="print-table">
      <thead>
        <tr>
          <th scope="col">الموظف</th>
          <th scope="col" className="print-align-left" style={{ width: '96px' }}>الأساسي</th>
          <th scope="col" className="print-align-left" style={{ width: '96px' }}>المكافآت</th>
          <th scope="col" className="print-align-left" style={{ width: '90px' }}>السلف</th>
          <th scope="col" className="print-align-left" style={{ width: '96px' }}>الاستقطاعات</th>
          <th scope="col" className="print-align-left" style={{ width: '115px' }}>الصافي (د.ع)</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.profileId}>
            <td>
              <div className="font-semibold">{l.employeeName}</div>
              <div style={{ fontSize: '11px', color: '#4F6670' }}>{l.roleTitle}</div>
            </td>
            <td className="print-align-left print-num">{formatPrintInt(l.baseSalary)}</td>
            <td className="print-align-left print-num">{formatPrintInt(l.bonuses)}</td>
            <td className="print-align-left print-num">{formatPrintInt(l.advances)}</td>
            <td className="print-align-left print-num">{formatPrintInt(l.deductions)}</td>
            <td className="print-align-left print-num font-bold">{formatPrintInt(l.netPay)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td>الإجمالي</td>
          <td className="print-align-left print-num">{formatPrintInt(totalBaseSalary)}</td>
          <td className="print-align-left print-num">{formatPrintInt(totalBonuses)}</td>
          <td className="print-align-left print-num">{formatPrintInt(totalAdvances)}</td>
          <td className="print-align-left print-num">{formatPrintInt(totalDeductions)}</td>
          <td className="print-align-left print-num">{formatPrintInt(totalNetPay)} د.ع</td>
        </tr>
      </tfoot>
    </table>

    <PrintSignatures
      inlineRow
      lines={[
        `أُعد بواسطة: ${preparedByName || '—'}`,
        'اعتماد الإدارة: ___________________',
        'ختم المكتب: ___________________',
      ]}
    />

    <PrintFooter
      leftText={`${office?.name || 'مكتب المستلزمات الطبية'} — مسير الرواتب`}
      rightText={monthKey}
    />
  </PrintDocumentShell>
);
