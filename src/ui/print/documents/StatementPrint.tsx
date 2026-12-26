/**
 * src/ui/print/documents/StatementPrint.tsx
 * Pure A4 RTL printable account statement document.
 * Shared by Parties, Accounting statement preview, and CustomerPortal statement.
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

export interface StatementPrintTransaction {
  id?: string;
  date: string;
  description: string;
  ref?: string | null;
  debit: number;
  credit: number;
  runningBalance: number;
}

export interface StatementPrintProps {
  office?: PrintOfficeInfo | null;
  title?: string;
  partyName: string;
  partyKindLabel?: string;
  partyPhone?: string | null;
  dateText?: string;
  debitLabel?: string;
  creditLabel?: string;
  balanceLabel?: string;
  transactions: StatementPrintTransaction[];
  finalBalance: number;
  finalBalanceLabel?: string;
  totalOwed?: number;
  totalPaid?: number;
  preparedByName?: string | null;
}

export const StatementPrint: React.FC<StatementPrintProps> = ({
  office,
  title = 'كشف حساب تفصيلي',
  partyName,
  partyKindLabel,
  partyPhone,
  dateText,
  debitLabel = 'مدين (د.ع)',
  creditLabel = 'دائن (د.ع)',
  balanceLabel = 'الرصيد (د.ع)',
  transactions,
  finalBalance,
  finalBalanceLabel = 'الرصيد النهائي المتبقي:',
  totalOwed,
  totalPaid,
  preparedByName,
}) => {
  const showSummary = typeof totalOwed === 'number' || typeof totalPaid === 'number';

  return (
    <PrintDocumentShell>
      <PrintHeader
        office={office}
        showCountryPrefix={false}
        docTitle={title}
        docNumber={partyName}
        docNumberLabel=""
        dateText={dateText || `التاريخ: ${formatPrintDate(new Date(), 'iq')}`}
      />

      {(partyKindLabel || partyPhone || showSummary) && (
        <PrintPartyGrid
          columns={showSummary ? 4 : 2}
          fields={[
            { label: 'الجهة:', value: partyKindLabel ? `${partyName} (${partyKindLabel})` : partyName },
            ...(partyPhone ? [{ label: 'الهاتف:', value: <span className="print-num" dir="ltr">{partyPhone}</span> }] : []),
            ...(typeof totalOwed === 'number'
              ? [{ label: 'إجمالي المشتريات:', value: `${formatPrintInt(totalOwed)} د.ع` }]
              : []),
            ...(typeof totalPaid === 'number'
              ? [{ label: 'المسدد:', value: `${formatPrintInt(totalPaid)} د.ع` }]
              : []),
          ]}
        />
      )}

      <table className="print-table">
        <thead>
          <tr>
            <th scope="col" style={{ width: '96px' }}>التاريخ</th>
            <th scope="col">البيان</th>
            <th scope="col" style={{ width: '115px' }}>المرجع</th>
            <th scope="col" className="print-align-left" style={{ width: '110px' }}>{debitLabel}</th>
            <th scope="col" className="print-align-left" style={{ width: '110px' }}>{creditLabel}</th>
            <th scope="col" className="print-align-left" style={{ width: '115px' }}>{balanceLabel}</th>
          </tr>
        </thead>
        <tbody>
          {transactions.length === 0 ? (
            <tr>
              <td colSpan={6} className="print-align-center" style={{ padding: '20px', color: '#4F6670' }}>
                لا توجد حركات مسجلة في كشف الحساب حتى الآن.
              </td>
            </tr>
          ) : (
            transactions.map((tx, idx) => (
              <tr key={tx.id || idx}>
                <td className="print-num">{formatPrintDate(tx.date, 'iq')}</td>
                <td>{tx.description}</td>
                <td className="print-num">{tx.ref || '—'}</td>
                <td className="print-align-left print-num">
                  {tx.debit > 0 ? formatPrintInt(tx.debit) : '—'}
                </td>
                <td className="print-align-left print-num">
                  {tx.credit > 0 ? formatPrintInt(tx.credit) : '—'}
                </td>
                <td className="print-align-left print-num font-bold">
                  {formatPrintInt(tx.runningBalance)}
                </td>
              </tr>
            ))
          )}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={5}>{finalBalanceLabel}</td>
            <td className="print-align-left print-num">{formatPrintInt(finalBalance)} د.ع</td>
          </tr>
        </tfoot>
      </table>

      <PrintSignatures
        inlineRow
        lines={[
          preparedByName ? `المحاسب المسؤول: ${preparedByName}` : 'المحاسب المسؤول: ___________________',
          'ختم وتوقيع الإدارة: ___________________',
        ]}
      />

      <PrintFooter
        leftText={`${office?.name || 'مكتب المستلزمات الطبية'} — ${title}`}
        rightText={partyName}
      />
    </PrintDocumentShell>
  );
};
