/**
 * src/ui/print/documents/ClosingReportPrint.tsx
 * Pure A4 RTL printable period closing report document.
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

export interface ClosingReportPrintProps {
  office?: PrintOfficeInfo | null;
  periodKey: string;
  kindLabel: string;
  periodStart: string;
  periodEnd: string;
  report: {
    salesRevenue: number;
    costOfGoodsSold: number;
    grossProfit: number;
    operatingExpenses: number;
    netProfit: number;
    cashAndBankBalance: number;
    receivablesBalance: number;
    inventoryBalance: number;
    payablesBalance: number;
    totalAssets: number;
  };
  preparedByName?: string | null;
}

export const ClosingReportPrint: React.FC<ClosingReportPrintProps> = ({
  office,
  periodKey,
  kindLabel,
  periodStart,
  periodEnd,
  report,
  preparedByName,
}) => (
  <PrintDocumentShell>
    <PrintHeader
      office={office}
      fallbackOfficeName="سوق المستلزمات الطبية"
      docTitle="تقرير الإقفال المالي"
      docNumber={periodKey}
      docNumberLabel="الفترة:"
      dateText={`التاريخ: ${formatPrintDate(new Date(), 'iq')}`}
    />

    <div className="print-section-heading">
      <h2>تقرير الإقفال المالي المعتمد ({periodKey})</h2>
      <p className="print-num">
        {kindLabel} · من {periodStart} إلى {periodEnd}
      </p>
    </div>

    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px' }}>
      <div className="print-kv-card">
        <div className="print-kv-card-title">ملخص نتائج الفترة</div>
        <div className="print-kv-row">
          <span>إيرادات المبيعات:</span>
          <span className="print-num font-semibold">{formatPrintInt(report.salesRevenue)} د.ع</span>
        </div>
        <div className="print-kv-row">
          <span>تكلفة البضاعة المباعة:</span>
          <span className="print-num">{formatPrintInt(report.costOfGoodsSold)} د.ع</span>
        </div>
        <div className="print-kv-row">
          <span>مجمل الربح:</span>
          <span className="print-num font-semibold">{formatPrintInt(report.grossProfit)} د.ع</span>
        </div>
        <div className="print-kv-row">
          <span>المصاريف التشغيلية:</span>
          <span className="print-num">{formatPrintInt(report.operatingExpenses)} د.ع</span>
        </div>
        <div className="print-kv-row font-bold" style={{ borderTop: '1px solid #D5DEE1', paddingTop: '6px' }}>
          <span>صافي الربح:</span>
          <span className="print-num" style={{ color: '#095C6B' }}>
            {formatPrintInt(report.netProfit)} د.ع
          </span>
        </div>
      </div>

      <div className="print-kv-card">
        <div className="print-kv-card-title">ملخص المركز المالي عند الإقفال</div>
        <div className="print-kv-row">
          <span>النقدية والمصرف:</span>
          <span className="print-num font-semibold">{formatPrintInt(report.cashAndBankBalance)} د.ع</span>
        </div>
        <div className="print-kv-row">
          <span>ذمم العملاء:</span>
          <span className="print-num">{formatPrintInt(report.receivablesBalance)} د.ع</span>
        </div>
        <div className="print-kv-row">
          <span>قيمة المخزون:</span>
          <span className="print-num">{formatPrintInt(report.inventoryBalance)} د.ع</span>
        </div>
        <div className="print-kv-row">
          <span>ذمم الموردين:</span>
          <span className="print-num">{formatPrintInt(report.payablesBalance)} د.ع</span>
        </div>
        <div className="print-kv-row font-bold" style={{ borderTop: '1px solid #D5DEE1', paddingTop: '6px' }}>
          <span>إجمالي الأصول = الخصوم + الملكية:</span>
          <span className="print-num">{formatPrintInt(report.totalAssets)} د.ع</span>
        </div>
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
      leftText={`${office?.name || 'سوق المستلزمات الطبية'} — تقرير الإقفال المالي`}
      rightText={periodKey}
    />
  </PrintDocumentShell>
);
