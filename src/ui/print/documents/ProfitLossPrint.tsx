/**
 * src/ui/print/documents/ProfitLossPrint.tsx
 * Pure A4 RTL printable Profit & Loss statement document.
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

export interface ProfitLossPrintProps {
  office?: PrintOfficeInfo | null;
  startDate: string;
  endDate: string;
  salesRevenue: number;
  costOfGoodsSold: number;
  grossProfit: number;
  operatingExpenses: number;
  netProfit: number;
  revenueLabel?: string;
  cogsLabel?: string;
  grossProfitLabel?: string;
  netProfitLabel?: string;
  preparedByName?: string | null;
}

export const ProfitLossPrint: React.FC<ProfitLossPrintProps> = ({
  office,
  startDate,
  endDate,
  salesRevenue,
  costOfGoodsSold,
  grossProfit,
  operatingExpenses,
  netProfit,
  revenueLabel = 'إيرادات المبيعات',
  cogsLabel = 'تكلفة البضاعة المباعة',
  grossProfitLabel = 'مجمل الربح',
  netProfitLabel = 'صافي الربح',
  preparedByName,
}) => (
  <PrintDocumentShell>
    <PrintHeader
      office={office}
      fallbackOfficeName="سوق المستلزمات الطبية"
      docTitle="النظام المحاسبي المعتمد"
      dateText={`التاريخ: ${formatPrintDate(new Date(), 'iq')}`}
    />

    <div className="print-section-heading">
      <h2>قائمة الأرباح والخسائر</h2>
      <p className="print-num">
        عن الفترة من {startDate} إلى {endDate}
      </p>
    </div>

    <div className="print-kv-card">
      <div className="print-kv-row font-bold">
        <span>{revenueLabel}:</span>
        <span className="print-num">{formatPrintInt(salesRevenue)} د.ع</span>
      </div>
      <div className="print-kv-row">
        <span>يُطرح: {cogsLabel}:</span>
        <span className="print-num" style={{ color: '#991B1B' }}>
          ({formatPrintInt(costOfGoodsSold)}) د.ع
        </span>
      </div>
      <div className="print-kv-row print-kv-highlight">
        <span>{grossProfitLabel}:</span>
        <span className="print-num" style={{ color: '#095C6B' }}>
          {formatPrintInt(grossProfit)} د.ع
        </span>
      </div>
      <div className="print-kv-row">
        <span>يُطرح: إجمالي المصاريف التشغيلية:</span>
        <span className="print-num" style={{ color: '#991B1B' }}>
          ({formatPrintInt(operatingExpenses)}) د.ع
        </span>
      </div>
      <div
        className="print-kv-row print-kv-highlight"
        style={{ fontSize: '15px', border: '1px solid #D5DEE1', marginTop: '6px' }}
      >
        <span>{netProfitLabel}:</span>
        <span className="print-num">{formatPrintInt(netProfit)} د.ع</span>
      </div>
    </div>

    <PrintSignatures
      inlineRow
      lines={[
        `المحاسب المسؤول: ${preparedByName || '—'}`,
        'ختم وتوقيع الإدارة: ___________________',
      ]}
    />

    <PrintFooter
      leftText={`${office?.name || 'سوق المستلزمات الطبية'} — قائمة الأرباح والخسائر`}
      rightText={`${startDate} — ${endDate}`}
    />
  </PrintDocumentShell>
);
