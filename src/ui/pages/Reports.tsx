/**
 * src/ui/pages/Reports.tsx
 * Clinical Ledger Financial & Supervisory Reports Suite (Step 10):
 * 1. الأرباح والخسائر حسب الفترة (Profit & Loss)
 * 2. الميزانية العمومية (Balance Sheet)
 * 3. قائمة التدفقات النقدية (Cash Flow Statement)
 * 4. أعمار ذمم العملاء (Customer Ageing: 0-30, 31-60, 61-90, +90)
 * 5. أفضل العملاء (Top Customers)
 * 6. أفضل المواد الطبية (Top Products)
 * Every report supports period/as-of filters, RTL A4 ReportPrint printing, and UTF-8 BOM CSV export.
 * Accessible to Owner, Accountant, and Read-Only External Accountant.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Download,
  Eye,
  Package,
  Printer,
  RefreshCw,
  Scale,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { ProfitAndLossResult } from '../../domain/accounting';
import {
  BalanceSheetReport,
  CashFlowReport,
  CustomerAgeingReport,
  TopCustomerRow,
  TopProductRow,
} from '../../domain/closingAndReports';
import { services } from '../../services';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useUiMode } from '../context/UiModeContext';
import { AR_STRINGS } from '../strings/ar';
import { exportToCsv } from '../utils/exportCsv';
import { formatWesternInt, MoneyText } from '../utils/formatMoney';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/PageHeader';
import { InlineErrorCard } from '../components/PageStateCards';
import { TableSkeleton } from '../components/Skeletons';
import { KpiTile } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { Tabs } from '../components/Tabs';
import { TermHelp } from '../components/TermHelp';

type ReportTabKey =
  | 'profit_loss'
  | 'balance_sheet'
  | 'cash_flow'
  | 'customer_ageing'
  | 'top_customers'
  | 'top_products';

import { ReportPrint, usePrint } from '../print';

export const Reports: React.FC = () => {
  const { user, office } = useAuth();
  const { print } = usePrint();
  const { mode, term } = useUiMode();
  const { showToast } = useToast();

  const isReadOnly = user?.role === 'external_accountant';

  const now = new Date();
  const defaultYearStart = `${now.getFullYear()}-01-01`;
  const defaultToday = now.toISOString().slice(0, 10);

  const [viewMode, setViewMode] = useState<'index' | 'detail'>('index');
  const [activeTab, setActiveTab] = useState<ReportTabKey>('profit_loss');
  const [periodStart, setPeriodStart] = useState<string>(defaultYearStart);
  const [periodEnd, setPeriodEnd] = useState<string>(defaultToday);
  const [asOfDate, setAsOfDate] = useState<string>(defaultToday);

  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [plData, setPlData] = useState<ProfitAndLossResult | null>(null);
  const [balanceSheet, setBalanceSheet] = useState<BalanceSheetReport | null>(null);
  const [cashFlow, setCashFlow] = useState<CashFlowReport | null>(null);
  const [ageing, setAgeing] = useState<CustomerAgeingReport | null>(null);
  const [topCustomers, setTopCustomers] = useState<TopCustomerRow[]>([]);
  const [topProducts, setTopProducts] = useState<TopProductRow[]>([]);

  const [printModalOpen, setPrintModalOpen] = useState<boolean>(false);

  const loadActiveReport = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      setLoadError(null);
      if (activeTab === 'profit_loss') {
        const res = await services.getProfitAndLoss(user, periodStart, periodEnd);
        setPlData(res);
      } else if (activeTab === 'balance_sheet') {
        const res = await services.getBalanceSheetReport(user, asOfDate);
        setBalanceSheet(res);
      } else if (activeTab === 'cash_flow') {
        const res = await services.getCashFlowReport(user, periodStart, periodEnd);
        setCashFlow(res);
      } else if (activeTab === 'customer_ageing') {
        const res = await services.getCustomerAgeingReport(user, asOfDate);
        setAgeing(res);
      } else if (activeTab === 'top_customers') {
        const res = await services.getTopCustomersReport(user, periodStart, periodEnd);
        setTopCustomers(res);
      } else if (activeTab === 'top_products') {
        const res = await services.getTopProductsReport(user, periodStart, periodEnd);
        setTopProducts(res);
      }
    } catch (err: any) {
      const msg = err.message || 'تعذر تحميل بيانات التقرير.';
      setLoadError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [user, activeTab, periodStart, periodEnd, asOfDate]);

  useEffect(() => {
    loadActiveReport();
  }, [loadActiveReport]);

  const usesPeriodRange =
    activeTab === 'profit_loss' ||
    activeTab === 'cash_flow' ||
    activeTab === 'top_customers' ||
    activeTab === 'top_products';

  const handleExportCsv = () => {
    const suffix = usesPeriodRange ? `${periodStart}_to_${periodEnd}` : asOfDate;

    if (activeTab === 'profit_loss' && plData) {
      exportToCsv(
        `profit_and_loss_${suffix}`,
        [
          { item: 'إيرادات المبيعات', amount: plData.salesRevenue },
          { item: 'تكلفة البضاعة المباعة (COGS)', amount: -plData.costOfGoodsSold },
          { item: 'مجمل الربح', amount: plData.grossProfit },
          { item: 'المصاريف التشغيلية والرواتب', amount: -plData.operatingExpenses },
          { item: 'صافي الربح النهائي', amount: plData.netProfit },
        ],
        [
          { key: 'item', header: 'البند' },
          { key: 'amount', header: 'المبلغ (د.ع)' },
        ]
      );
      showToast('تم تصدير تقرير الأرباح والخسائر بصيغة CSV.', 'success');
      return;
    }

    if (activeTab === 'balance_sheet' && balanceSheet) {
      const rows = [
        ...balanceSheet.assets.map((a) => ({
          section: 'الأصول',
          code: a.code,
          name: a.name,
          amount: a.amount,
        })),
        { section: 'إجمالي الأصول', code: '', name: 'المجموع', amount: balanceSheet.totalAssets },
        ...balanceSheet.liabilities.map((l) => ({
          section: 'الخصوم',
          code: l.code,
          name: l.name,
          amount: l.amount,
        })),
        {
          section: 'إجمالي الخصوم',
          code: '',
          name: 'المجموع',
          amount: balanceSheet.totalLiabilities,
        },
        ...balanceSheet.equity.map((eq) => ({
          section: 'حقوق الملكية',
          code: eq.code,
          name: eq.name,
          amount: eq.amount,
        })),
        {
          section: 'إجمالي الخصوم وحقوق الملكية',
          code: '',
          name: 'المجموع',
          amount: balanceSheet.totalLiabilitiesAndEquity,
        },
      ];
      exportToCsv(`balance_sheet_${suffix}`, rows, [
        { key: 'section', header: 'التصنيف' },
        { key: 'code', header: 'الرمز' },
        { key: 'name', header: 'الحساب' },
        { key: 'amount', header: 'الرصيد (د.ع)' },
      ]);
      showToast('تم تصدير الميزانية العمومية بصيغة CSV.', 'success');
      return;
    }

    if (activeTab === 'cash_flow' && cashFlow) {
      const rows = [
        { direction: 'رصيد افتتاحي', label: 'رصيد النقدية والمصرف أول الفترة', amount: cashFlow.openingCashBalance },
        ...cashFlow.inflows.map((r) => ({ direction: 'تدفق داخل (+)', label: r.label, amount: r.amount })),
        ...cashFlow.outflows.map((r) => ({ direction: 'تدفق خارج (−)', label: r.label, amount: -r.amount })),
        { direction: 'صافي التغير', label: 'صافي التدفقات النقدية', amount: cashFlow.netCashChange },
        { direction: 'رصيد ختامي', label: 'رصيد النقدية والمصرف آخر الفترة', amount: cashFlow.closingCashBalance },
      ];
      exportToCsv(`cash_flow_${suffix}`, rows, [
        { key: 'direction', header: 'النوع' },
        { key: 'label', header: 'البيان' },
        { key: 'amount', header: 'المبلغ (د.ع)' },
      ]);
      showToast('تم تصدير قائمة التدفقات النقدية بصيغة CSV.', 'success');
      return;
    }

    if (activeTab === 'customer_ageing' && ageing) {
      if (ageing.rows.length === 0) {
        showToast('لا توجد ذمم عملاء مفتوحة للتصدير.', 'info');
        return;
      }
      exportToCsv(`customer_ageing_${suffix}`, ageing.rows, [
        { key: 'partyName', header: 'العميل / المستشفى' },
        { key: 'city', header: 'المدينة' },
        { key: 'bucket0To30', header: '0-30 يوم (د.ع)' },
        { key: 'bucket31To60', header: '31-60 يوم (د.ع)' },
        { key: 'bucket61To90', header: '61-90 يوم (د.ع)' },
        { key: 'bucketOver90', header: '+90 يوم (د.ع)' },
        { key: 'totalDue', header: 'إجمالي المستحق (د.ع)' },
        { key: 'maxDaysLate', header: 'أقدم تأخير (يوم)' },
      ]);
      showToast('تم تصدير تقرير أعمار ذمم العملاء بصيغة CSV.', 'success');
      return;
    }

    if (activeTab === 'top_customers') {
      if (topCustomers.length === 0) {
        showToast('لا توجد مبيعات عملاء ضمن الفترة المحددة.', 'info');
        return;
      }
      exportToCsv(`top_customers_${suffix}`, topCustomers, [
        { key: 'partyName', header: 'العميل / المستشفى' },
        { key: 'city', header: 'المدينة' },
        { key: 'invoicesCount', header: 'عدد الفواتير' },
        { key: 'grossSales', header: 'إجمالي المبيعات (د.ع)' },
        { key: 'returnsTotal', header: 'المرتجعات (د.ع)' },
        { key: 'netSales', header: 'صافي المبيعات (د.ع)' },
        { key: 'paidAmount', header: 'المسدد (د.ع)' },
      ]);
      showToast('تم تصدير تقرير أفضل العملاء بصيغة CSV.', 'success');
      return;
    }

    if (activeTab === 'top_products') {
      if (topProducts.length === 0) {
        showToast('لا توجد مبيعات مواد ضمن الفترة المحددة.', 'info');
        return;
      }
      exportToCsv(`top_products_${suffix}`, topProducts, [
        { key: 'productName', header: 'المادة الطبية' },
        { key: 'unit', header: 'الوحدة' },
        { key: 'quantitySold', header: 'الكمية المباعة' },
        { key: 'returnedQuantity', header: 'الكمية المرتجعة' },
        { key: 'netQuantity', header: 'صافي الكمية' },
        { key: 'grossRevenue', header: 'إجمالي الإيراد (د.ع)' },
        { key: 'returnsAmount', header: 'قيمة المرتجعات (د.ع)' },
        { key: 'netRevenue', header: 'صافي الإيراد (د.ع)' },
      ]);
      showToast('تم تصدير تقرير أفضل المواد الطبية بصيغة CSV.', 'success');
    }
  };

  const REPORT_TITLES: Record<ReportTabKey, string> = {
    profit_loss: 'قائمة الأرباح والخسائر',
    balance_sheet: 'الميزانية العمومية',
    cash_flow: 'قائمة التدفقات النقدية',
    customer_ageing: 'تقرير أعمار ذمم العملاء',
    top_customers: 'تقرير أفضل العملاء',
    top_products: 'تقرير أفضل المواد الطبية',
  };

  const renderReportBody = (isPrintView = false) => {
    if (activeTab === 'profit_loss' && plData) {
      return (
        <div className="space-y-4">
          {!isPrintView && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiTile
                title={term('revenue')}
                ariaLabel={term('revenue')}
                help={<TermHelp termKey="revenue" />}
                value={<MoneyText amount={plData.salesRevenue} size="lg" />}
                variant="slate"
              />
              <KpiTile
                title={term('cogs')}
                ariaLabel={term('cogs')}
                help={<TermHelp termKey="cogs" />}
                value={<MoneyText amount={plData.costOfGoodsSold} size="lg" tone="warning" />}
                variant="amber"
              />
              <KpiTile
                title="المصاريف التشغيلية والرواتب"
                value={<MoneyText amount={plData.operatingExpenses} size="lg" tone="danger" />}
                variant="rose"
              />
              <KpiTile
                title={term('netProfit')}
                ariaLabel={term('netProfit')}
                help={<TermHelp termKey="netProfit" />}
                value={
                  <MoneyText
                    amount={plData.netProfit}
                    size="lg"
                    tone={plData.netProfit >= 0 ? 'success' : 'danger'}
                  />
                }
                variant={plData.netProfit >= 0 ? 'success' : 'rose'}
              />
            </div>
          )}

          <div className="clinical-card overflow-hidden">
            <div className="px-5 py-3.5 bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] flex items-center justify-between">
              <span className="font-semibold text-[var(--color-ink)]">
                قائمة الدخل للفترة <span className="num-tabular">{periodStart}</span> إلى{' '}
                <span className="num-tabular">{periodEnd}</span>
              </span>
            </div>
            <div className="divide-y divide-[var(--color-line)] text-[15px]">
              <div className="px-5 py-3.5 flex justify-between">
                <span>{term('revenue')}</span>
                <MoneyText amount={plData.salesRevenue} size="md" />
              </div>
              <div className="px-5 py-3.5 flex justify-between">
                <span>يُطرح: {term('cogs')}</span>
                <span className="num-tabular font-semibold text-[var(--color-danger-ink)]" dir="rtl">
                  (<span className="inline-block">{formatWesternInt(plData.costOfGoodsSold)} د.ع</span>)
                </span>
              </div>
              <div className="px-5 py-3.5 flex justify-between bg-[var(--color-surface-subtle)] font-bold">
                <span>{term('grossProfit')}</span>
                <MoneyText amount={plData.grossProfit} size="md" tone="primary" />
              </div>
              <div className="px-5 py-3.5 flex justify-between">
                <span>يُطرح: المصاريف التشغيلية والرواتب</span>
                <span className="num-tabular font-semibold text-[var(--color-danger-ink)]" dir="rtl">
                  (<span className="inline-block">{formatWesternInt(plData.operatingExpenses)} د.ع</span>)
                </span>
              </div>
              <div className="px-5 py-4 flex justify-between bg-[var(--color-surface-subtle)] font-bold text-[16px]">
                <span>{term('netProfit')}</span>
                <MoneyText
                  amount={plData.netProfit}
                  size="lg"
                  tone={plData.netProfit >= 0 ? 'success' : 'danger'}
                />
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (activeTab === 'balance_sheet' && balanceSheet) {
      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[14px] text-[var(--color-muted)] num-tabular">
              المركز المالي كما في تاريخ: {balanceSheet.asOfDate}
            </span>
            <StatusBadge variant={balanceSheet.isBalanced ? 'success' : 'danger'} size="sm">
              {balanceSheet.isBalanced
                ? 'الميزانية متوازنة (الأصول = الخصوم + حقوق الملكية)'
                : 'الميزانية غير متوازنة'}
            </StatusBadge>
          </div>

          {!isPrintView && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <KpiTile
                title="إجمالي الأصول"
                value={<MoneyText amount={balanceSheet.totalAssets} size="xl" tone="primary" />}
                variant="teal"
              />
              <KpiTile
                title="إجمالي الخصوم"
                value={<MoneyText amount={balanceSheet.totalLiabilities} size="xl" />}
                variant="slate"
              />
              <KpiTile
                title="إجمالي حقوق الملكية والأرباح"
                value={<MoneyText amount={balanceSheet.totalEquity} size="xl" tone="success" />}
                variant="success"
              />
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Assets Side */}
            <div className="clinical-card overflow-hidden">
              <div className="px-4 py-3 bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] font-semibold text-[var(--color-ink)]">
                الأصول (الموجودات)
              </div>
              <table className="w-full text-right text-[14px]">
                <tbody className="divide-y divide-[var(--color-line)]">
                  {balanceSheet.assets.map((row) => (
                    <tr key={row.code}>
                      {mode === 'accountant' && (
                        <td className="px-4 py-2.5 num-tabular text-[var(--color-muted)]">{row.code}</td>
                      )}
                      <td className="px-4 py-2.5 font-medium">{row.name}</td>
                      <td className="px-4 py-2.5 text-left num-tabular font-semibold">
                        {formatWesternInt(row.amount)} د.ع
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-[var(--color-surface-subtle)] border-t-2 border-[var(--color-line)] font-bold">
                  <tr>
                    <td colSpan={mode === 'accountant' ? 2 : 1} className="px-4 py-3">
                      إجمالي الأصول
                    </td>
                    <td className="px-4 py-3 text-left num-tabular text-[var(--color-primary-strong)]">
                      {formatWesternInt(balanceSheet.totalAssets)} د.ع
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Liabilities & Equity Side */}
            <div className="clinical-card overflow-hidden">
              <div className="px-4 py-3 bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] font-semibold text-[var(--color-ink)]">
                الخصوم وحقوق الملكية
              </div>
              <table className="w-full text-right text-[14px]">
                <tbody className="divide-y divide-[var(--color-line)]">
                  {balanceSheet.liabilities.map((row) => (
                    <tr key={row.code}>
                      {mode === 'accountant' && (
                        <td className="px-4 py-2.5 num-tabular text-[var(--color-muted)]">{row.code}</td>
                      )}
                      <td className="px-4 py-2.5 font-medium">{row.name}</td>
                      <td className="px-4 py-2.5 text-left num-tabular font-semibold">
                        {formatWesternInt(row.amount)} د.ع
                      </td>
                    </tr>
                  ))}
                  {balanceSheet.equity.map((row) => (
                    <tr key={row.code} className="bg-[var(--color-canvas)]/40">
                      {mode === 'accountant' && (
                        <td className="px-4 py-2.5 num-tabular text-[var(--color-muted)]">{row.code}</td>
                      )}
                      <td className="px-4 py-2.5 font-medium">{row.name}</td>
                      <td className="px-4 py-2.5 text-left num-tabular font-semibold">
                        {formatWesternInt(row.amount)} د.ع
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-[var(--color-surface-subtle)] border-t-2 border-[var(--color-line)] font-bold">
                  <tr>
                    <td colSpan={mode === 'accountant' ? 2 : 1} className="px-4 py-3">
                      إجمالي الخصوم وحقوق الملكية
                    </td>
                    <td className="px-4 py-3 text-left num-tabular text-[var(--color-success-ink)]">
                      {formatWesternInt(balanceSheet.totalLiabilitiesAndEquity)} د.ع
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      );
    }

    if (activeTab === 'cash_flow' && cashFlow) {
      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[14px] text-[var(--color-muted)] num-tabular">
              {mode === 'simple'
                ? `حركة الأموال (الصندوق والمصرف) من ${cashFlow.periodStart} إلى ${cashFlow.periodEnd}`
                : `التدفقات النقدية (الصندوق 101 + المصرف 102) من ${cashFlow.periodStart} إلى ${cashFlow.periodEnd}`}
            </span>
            <StatusBadge variant={cashFlow.isReconciled ? 'success' : 'danger'} size="sm">
              {cashFlow.isReconciled ? 'رصيد النقدية مطابق ومتوازن' : 'يوجد فرق في التسوية'}
            </StatusBadge>
          </div>

          {!isPrintView && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiTile
                title="رصيد النقدية الافتتاحي"
                value={<MoneyText amount={cashFlow.openingCashBalance} size="lg" />}
                variant="slate"
              />
              <KpiTile
                title="إجمالي التدفقات الداخلة (+)"
                value={<MoneyText amount={cashFlow.totalInflows} size="lg" tone="success" />}
                variant="success"
              />
              <KpiTile
                title="إجمالي التدفقات الخارجة (−)"
                value={<MoneyText amount={cashFlow.totalOutflows} size="lg" tone="danger" />}
                variant="rose"
              />
              <KpiTile
                title="رصيد النقدية الختامي"
                value={<MoneyText amount={cashFlow.closingCashBalance} size="lg" tone="primary" />}
                variant="teal"
              />
            </div>
          )}

          <div className="bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[var(--radius-card)] overflow-hidden">
            <table className="w-full text-right text-[14px]">
              <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[var(--color-muted)]">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    البيان
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    الاتجاه
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-left">
                    المبلغ (د.ع)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]">
                <tr>
                  <td className="px-4 py-3 font-semibold">الرصيد النقدي في بداية الفترة</td>
                  <td className="px-4 py-3 text-[var(--color-muted)]">افتتاحي</td>
                  <td className="px-4 py-3 text-left num-tabular font-semibold">
                    {formatWesternInt(cashFlow.openingCashBalance)} د.ع
                  </td>
                </tr>
                {cashFlow.inflows.map((row) => (
                  <tr key={`in_${row.key}`}>
                    <td className="px-4 py-3 font-medium">{row.label}</td>
                    <td className="px-4 py-3">
                      <StatusBadge variant="success" size="sm">
                        مقبوضات (+)
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-3 text-left num-tabular font-semibold text-[var(--color-success-ink)]">
                      + {formatWesternInt(row.amount)} د.ع
                    </td>
                  </tr>
                ))}
                {cashFlow.outflows.map((row) => (
                  <tr key={`out_${row.key}`}>
                    <td className="px-4 py-3 font-medium">{row.label}</td>
                    <td className="px-4 py-3">
                      <StatusBadge variant="danger" size="sm">
                        مدفوعات (−)
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-3 text-left num-tabular font-semibold text-[var(--color-danger-ink)]">
                      − {formatWesternInt(row.amount)} د.ع
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-[var(--color-surface-subtle)] border-t-2 border-[var(--color-line)] font-bold">
                <tr>
                  <td colSpan={2} className="px-4 py-3">
                    صافي التغير النقدي ({cashFlow.netCashChange >= 0 ? '+' : '−'})
                  </td>
                  <td className="px-4 py-3 text-left num-tabular">
                    {formatWesternInt(cashFlow.netCashChange)} د.ع
                  </td>
                </tr>
                <tr>
                  <td colSpan={2} className="px-4 py-3">
                    الرصيد النقدي في نهاية الفترة
                  </td>
                  <td className="px-4 py-3 text-left num-tabular text-[var(--color-primary-strong)]">
                    {formatWesternInt(cashFlow.closingCashBalance)} د.ع
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      );
    }

    if (activeTab === 'customer_ageing' && ageing) {
      return (
        <div className="space-y-4">
          {!isPrintView && (
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <KpiTile
                title="0–30 يوم"
                value={<MoneyText amount={ageing.totals.bucket0To30} size="md" />}
                variant="slate"
              />
              <KpiTile
                title="31–60 يوم"
                value={<MoneyText amount={ageing.totals.bucket31To60} size="md" tone="warning" />}
                variant="amber"
              />
              <KpiTile
                title="61–90 يوم"
                value={<MoneyText amount={ageing.totals.bucket61To90} size="md" tone="warning" />}
                variant="amber"
              />
              <KpiTile
                title="أكثر من 90 يوم"
                value={<MoneyText amount={ageing.totals.bucketOver90} size="md" tone="danger" />}
                variant={ageing.totals.bucketOver90 > 0 ? 'rose' : 'slate'}
              />
              <KpiTile
                title="إجمالي الذمم"
                value={<MoneyText amount={ageing.totals.totalDue} size="md" tone="primary" />}
                variant="teal"
              />
            </div>
          )}

          {ageing.rows.length === 0 ? (
            <EmptyState
              title="لا توجد ذمم عملاء مستحقة"
              description="جميع حسابات العملاء مسددة بالكامل حتى التاريخ المحدد."
            />
          ) : (
            <div className="bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[var(--radius-card)] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-right text-[14px]">
                  <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[var(--color-muted)]">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        العميل / المستشفى
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold text-left">
                        0–30 يوم
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold text-left">
                        31–60 يوم
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold text-left">
                        61–90 يوم
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold text-left">
                        +90 يوم
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold text-left">
                        إجمالي الذمة
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]">
                    {ageing.rows.map((r) => (
                      <tr key={r.partyId}>
                        <td className="px-4 py-3">
                          <span className="font-semibold text-[var(--color-ink)] block">
                            {r.partyName}
                          </span>
                          <span className="text-[13px] text-[var(--color-muted)] num-tabular">
                            {r.city} · {r.phone}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-left num-tabular">
                          {r.bucket0To30 > 0 ? formatWesternInt(r.bucket0To30) : '—'}
                        </td>
                        <td className="px-4 py-3 text-left num-tabular">
                          {r.bucket31To60 > 0 ? formatWesternInt(r.bucket31To60) : '—'}
                        </td>
                        <td className="px-4 py-3 text-left num-tabular">
                          {r.bucket61To90 > 0 ? formatWesternInt(r.bucket61To90) : '—'}
                        </td>
                        <td className="px-4 py-3 text-left num-tabular font-semibold text-[var(--color-danger-ink)]">
                          {r.bucketOver90 > 0 ? formatWesternInt(r.bucketOver90) : '—'}
                        </td>
                        <td className="px-4 py-3 text-left num-tabular font-bold text-[var(--color-primary-strong)]">
                          {formatWesternInt(r.totalDue)} د.ع
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-[var(--color-surface-subtle)] border-t-2 border-[var(--color-line)] font-bold">
                    <tr>
                      <td className="px-4 py-3">الإجمالي</td>
                      <td className="px-4 py-3 text-left num-tabular">
                        {formatWesternInt(ageing.totals.bucket0To30)}
                      </td>
                      <td className="px-4 py-3 text-left num-tabular">
                        {formatWesternInt(ageing.totals.bucket31To60)}
                      </td>
                      <td className="px-4 py-3 text-left num-tabular">
                        {formatWesternInt(ageing.totals.bucket61To90)}
                      </td>
                      <td className="px-4 py-3 text-left num-tabular text-[var(--color-danger-ink)]">
                        {formatWesternInt(ageing.totals.bucketOver90)}
                      </td>
                      <td className="px-4 py-3 text-left num-tabular text-[var(--color-primary-strong)]">
                        {formatWesternInt(ageing.totals.totalDue)} د.ع
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </div>
      );
    }

    if (activeTab === 'top_customers') {
      return topCustomers.length === 0 ? (
        <EmptyState
          title="لا توجد مبيعات عملاء في الفترة المحددة"
          description="وسّع نطاق التاريخ لعرض ترتيب أفضل العملاء والمستشفيات."
        />
      ) : (
        <div className="bg-[var(--color-surface)] border border-[var(--color-line)] rounded-[var(--radius-card)] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-[14px]">
              <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[var(--color-muted)]">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    ت
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    العميل / المستشفى
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-center">
                    الفواتير
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-left">
                    إجمالي المبيعات
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-left">
                    المرتجعات
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-left">
                    صافي المبيعات
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]">
                {topCustomers.map((c, idx) => (
                  <tr key={c.partyId}>
                    <td className="px-4 py-3 num-tabular font-bold text-[var(--color-muted)]">
                      {idx + 1}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-[var(--color-ink)] block">
                        {c.partyName}
                      </span>
                      <span className="text-[13px] text-[var(--color-muted)]">{c.city}</span>
                    </td>
                    <td className="px-4 py-3 text-center num-tabular font-semibold">
                      {c.invoicesCount}
                    </td>
                    <td className="px-4 py-3 text-left num-tabular">
                      {formatWesternInt(c.grossSales)} د.ع
                    </td>
                    <td className="px-4 py-3 text-left num-tabular text-[var(--color-danger-ink)]">
                      {c.returnsTotal > 0 ? formatWesternInt(c.returnsTotal) : '—'}
                    </td>
                    <td className="px-4 py-3 text-left num-tabular font-bold text-[var(--color-primary-strong)]">
                      {formatWesternInt(c.netSales)} د.ع
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (activeTab === 'top_products') {
      return topProducts.length === 0 ? (
        <EmptyState
          title="لا توجد مبيعات مواد في الفترة المحددة"
          description="وسّع نطاق التاريخ لعرض قائمة أكثر المواد الطبية مبيعاً."
        />
      ) : (
        <div className="clinical-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-[14px]">
              <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[var(--color-muted)]">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    ت
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold">
                    المادة الطبية
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-center">
                    الكمية المباعة
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-center">
                    المرتجع
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-center">
                    صافي الكمية
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-left">
                    صافي الإيراد (د.ع)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]">
                {topProducts.map((p, idx) => (
                  <tr key={p.productId}>
                    <td className="px-4 py-3 num-tabular font-bold text-[var(--color-muted)]">
                      {idx + 1}
                    </td>
                    <td className="px-4 py-3 font-semibold text-[var(--color-ink)]">
                      {p.productName}
                    </td>
                    <td className="px-4 py-3 text-center num-tabular">
                      {p.quantitySold} {p.unit}
                    </td>
                    <td className="px-4 py-3 text-center num-tabular text-[var(--color-danger-ink)]">
                      {p.returnedQuantity > 0 ? p.returnedQuantity : '—'}
                    </td>
                    <td className="px-4 py-3 text-center num-tabular font-semibold">
                      {p.netQuantity} {p.unit}
                    </td>
                    <td className="px-4 py-3 text-left num-tabular font-bold text-[var(--color-primary-strong)]">
                      {formatWesternInt(p.netRevenue)} د.ع
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    return null;
  };

  const reportGroups: {
    groupTitle: string;
    items: {
      key: ReportTabKey;
      title: string;
      desc: string;
      icon: React.ReactNode;
    }[];
  }[] = [
    {
      groupTitle: 'مبيعات ومخزون',
      items: [
        {
          key: 'top_customers',
          title: 'أفضل العملاء',
          desc: 'ترتيب المستشفيات والعملاء حسب حجم المشتريات.',
          icon: <Award className="w-5 h-5" strokeWidth={1.75} />,
        },
        {
          key: 'top_products',
          title: 'أفضل المواد',
          desc: 'المواد الأكثر مبيعاً ومساهمتها في الإيرادات.',
          icon: <Package className="w-5 h-5" strokeWidth={1.75} />,
        },
      ],
    },
    {
      groupTitle: 'ذمم',
      items: [
        {
          key: 'customer_ageing',
          title: 'أعمار ذمم العملاء',
          desc: 'تحليل الديون المستحقة حسب الفترات (0–30، 31–60، 61–90، +90 يوماً).',
          icon: <Clock className="w-5 h-5" strokeWidth={1.75} />,
        },
      ],
    },
    {
      groupTitle: 'مالية',
      items: [
        {
          key: 'profit_loss',
          title: 'الأرباح والخسائر',
          desc: 'ملخص المبيعات، تكلفة البضاعة، المصاريف، وصافي الربح.',
          icon: <TrendingUp className="w-5 h-5" strokeWidth={1.75} />,
        },
        {
          key: 'balance_sheet',
          title: 'الميزانية العمومية',
          desc: 'الأصول والالتزامات وحقوق الملكية كما في تاريخ محدد.',
          icon: <Scale className="w-5 h-5" strokeWidth={1.75} />,
        },
        {
          key: 'cash_flow',
          title: 'التدفقات النقدية',
          desc: 'حركة النقد الداخل والخارج خلال الفترة المختارة.',
          icon: <Wallet className="w-5 h-5" strokeWidth={1.75} />,
        },
      ],
    },
  ];

  const openReport = (key: ReportTabKey) => {
    setActiveTab(key);
    setViewMode('detail');
  };

  return (
    <div className="space-y-6" dir="rtl">
      <PageHeader
        title={viewMode === 'index' ? AR_STRINGS.reports.title : REPORT_TITLES[activeTab]}
        summary={
          viewMode === 'index'
            ? 'اختر تقريراً لاستعراض الملخص والتفاصيل والطباعة أو التصدير.'
            : AR_STRINGS.reports.subtitle
        }
        breadcrumbs={
          viewMode === 'detail'
            ? [
                { label: AR_STRINGS.reports.title, onClick: () => setViewMode('index') },
                { label: REPORT_TITLES[activeTab] },
              ]
            : undefined
        }
        secondaryActions={
          viewMode === 'detail' ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setViewMode('index')}
              leftIcon={<ArrowRight className="w-4 h-4" strokeWidth={1.75} />}
            >
              التقارير
            </Button>
          ) : undefined
        }
        overflowActions={
          viewMode === 'detail'
            ? [
                {
                  key: 'print',
                  label: AR_STRINGS.reports.printReport,
                  icon: <Printer className="w-4 h-4" strokeWidth={1.75} />,
                  onClick: () => setPrintModalOpen(true),
                },
                {
                  key: 'csv',
                  label: AR_STRINGS.reports.exportCsv,
                  icon: <Download className="w-4 h-4" strokeWidth={1.75} />,
                  onClick: handleExportCsv,
                },
              ]
            : undefined
        }
      />

      {isReadOnly && (
        <div
          role="status"
          className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-primary-soft)] border border-[var(--color-primary)]/40 text-[var(--color-primary-strong)] text-[14px] font-medium flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <Eye className="w-5 h-5 shrink-0" strokeWidth={1.75} />
            <span>
              وضع المحاسب الخارجي (للقراءة فقط) — يمكنك استعراض كافة التقارير وطباعتها وتصديرها بصيغة CSV دون إمكانية تعديل البيانات.
            </span>
          </div>
          {user?.expiresAt && (
            <StatusBadge variant="teal" size="sm">
              صالح حتى {user.expiresAt.slice(0, 10)}
            </StatusBadge>
          )}
        </div>
      )}

      {viewMode === 'index' ? (
        <div className="space-y-6">
          {reportGroups.map((group) => (
            <section key={group.groupTitle} className="space-y-3">
              <h2 className="text-[14px] font-bold text-[var(--color-muted)]">
                {group.groupTitle}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {group.items.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => openReport(item.key)}
                    className="clinical-card p-4 text-right flex items-start justify-between gap-3 hover:border-[var(--color-primary)] hover:bg-[var(--color-primary-soft)]/25 transition-colors cursor-pointer clinical-focus group"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="w-10 h-10 rounded-[var(--radius-control)] bg-[var(--color-primary-soft)] text-[var(--color-primary-strong)] flex items-center justify-center shrink-0">
                        {item.icon}
                      </span>
                      <div className="min-w-0">
                        <p className="text-[15px] font-bold text-[var(--color-ink)]">
                          {item.title}
                        </p>
                        <p className="text-[13px] text-[var(--color-muted)] mt-0.5 leading-snug">
                          {item.desc}
                        </p>
                      </div>
                    </div>
                    <ChevronLeft
                      className="w-4 h-4 text-[var(--color-muted)] group-hover:text-[var(--color-primary-strong)] shrink-0 mt-1"
                      strokeWidth={1.75}
                    />
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <>
          {/* Filter Bar */}
          <div className="clinical-card p-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            {usesPeriodRange ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1 max-w-xl">
                <Input
                  label="من تاريخ"
                  type="date"
                  value={periodStart}
                  onChange={(e) => setPeriodStart(e.target.value)}
                />
                <Input
                  label="إلى تاريخ"
                  type="date"
                  value={periodEnd}
                  onChange={(e) => setPeriodEnd(e.target.value)}
                />
              </div>
            ) : (
              <div className="max-w-xs flex-1">
                <Input
                  label="كما في تاريخ"
                  type="date"
                  value={asOfDate}
                  onChange={(e) => setAsOfDate(e.target.value)}
                />
              </div>
            )}

            <Button
              variant="secondary"
              size="sm"
              onClick={loadActiveReport}
              leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
            >
              تحديث التقرير
            </Button>
          </div>

          {loadError ? (
            <InlineErrorCard
              title="تعذر تحميل التقرير"
              message={loadError}
              onRetry={loadActiveReport}
            />
          ) : loading ? (
            <TableSkeleton rows={5} />
          ) : (
            renderReportBody(false)
          )}
        </>
      )}

      {/* Printable Report Modal (renders ReportPrint; prints via #print-root) */}
      <Modal
        isOpen={printModalOpen}
        onClose={() => setPrintModalOpen(false)}
        title={`معاينة طباعة: ${REPORT_TITLES[activeTab]}`}
        maxWidth="xl"
      >
        {(() => {
          const periodText = usesPeriodRange
            ? `الفترة: ${periodStart} — ${periodEnd}`
            : `كما في: ${asOfDate}`;
          const printDoc = (
            <ReportPrint
              office={office}
              fallbackOfficeName={AR_STRINGS.app.title}
              reportTitle={REPORT_TITLES[activeTab]}
              periodText={periodText}
              preparedByName={user?.name}
            >
              {renderReportBody(true)}
            </ReportPrint>
          );
          const triggerPrint = () => {
            void print(printDoc, { title: `${REPORT_TITLES[activeTab]} - ${periodText}` });
          };
          return (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-3 bg-[var(--color-primary-soft)] border border-[var(--color-primary)] rounded-[var(--radius-control)] text-[14px] text-[var(--color-primary-strong)]">
                <span>تقرير مالي رسمي منسق للطباعة بالاتجاه العربي (RTL).</span>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={triggerPrint}
                  leftIcon={<Printer className="w-5 h-5" strokeWidth={1.75} />}
                >
                  طباعة الآن
                </Button>
              </div>

              {printDoc}

              <div className="flex justify-end gap-3 pt-2">
                <Button variant="secondary" onClick={() => setPrintModalOpen(false)}>
                  {AR_STRINGS.common.back}
                </Button>
                <Button
                  variant="primary"
                  onClick={triggerPrint}
                  leftIcon={<Printer className="w-5 h-5" strokeWidth={1.75} />}
                >
                  طباعة الآن
                </Button>
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
};
