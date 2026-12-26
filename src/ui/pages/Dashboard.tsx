/**
 * src/ui/pages/Dashboard.tsx
 * Clinical Ledger X1 Role-Aware Dashboard:
 * - Owner / Accountant / External Accountant: 3 zones only
 *   (a) "يحتاج تصرف" (<= 4 tiles)
 *   (b) "الأرقام" (<= 4 KPIs with compact amounts + exact on hover/tap, "عرض المزيد" reveals rest)
 *   (c) "آخر النشاط" (last 5 real events) + ONE chart at a time switched by tabs
 * - Cashier: "فاتورة بيع جديدة", today's sales, last 5 invoices
 * - Warehouse Keeper: stock alerts, pending counts, recent receipts
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  Banknote,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  CreditCard,
  FileText,
  Package,
  PieChart as PieIcon,
  Plus,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { services } from '../../services';
import { useAuth } from '../context/AuthContext';
import { useMotionPrefs } from '../context/MotionContext';
import { useNavigationIntent } from '../context/NavigationIntentContext';
import { useUiMode } from '../context/UiModeContext';
import { MoneyText, formatWesternInt } from '../utils/formatMoney';
import { Button } from '../components/Button';
import { PageHeader } from '../components/PageHeader';
import { SectionCard } from '../components/SectionCard';
import { CardSkeleton, Skeleton } from '../components/Skeletons';
import { KpiTile } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { TabItem, Tabs } from '../components/Tabs';
import { TermHelp } from '../components/TermHelp';
import { TiltCard } from '../components/TiltCard';

interface ActionCounts {
  lowStock: number;
  nearExpiry: number;
  overdueCustomers: number;
  unpaidSuppliers: number;
}

interface ActivityItem {
  id: string;
  title: string;
  subtitle: string;
  date: string;
  amount?: number;
  onClick?: () => void;
}

type ChartTabKey = 'trend' | 'breakdown' | 'top';

const CLINICAL_PIE_COLORS = [
  'var(--color-chart-1)',
  'var(--color-chart-2)',
  'var(--color-chart-3)',
  'var(--color-chart-4)',
];

const CHART_TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--color-surface)',
  border: '1px solid var(--color-line)',
  borderRadius: 'var(--radius-control)',
  color: 'var(--color-ink)',
  boxShadow: 'var(--shadow-level-3)',
  fontSize: '13px',
  direction: 'rtl',
};

function buildDailySeries(
  invoices: Array<{ date?: string; total?: number; paid?: number; status?: string }>,
  picker: (inv: { total?: number; paid?: number }) => number
): number[] {
  const days = 7;
  const now = new Date();
  const buckets = new Array(days).fill(0);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  for (const inv of invoices) {
    if (inv.status === 'void' || !inv.date) continue;
    const t = new Date(inv.date).getTime();
    const diffDays = Math.floor((startOfToday - t) / 86400000);
    if (diffDays >= 0 && diffDays < days) {
      buckets[days - 1 - diffDays] += picker(inv);
    }
  }
  return buckets;
}

function buildRunningSpark(
  invoices: Array<{ date?: string; total?: number; paid?: number; status?: string }>,
  currentValue: number
): number[] {
  const deltas = buildDailySeries(invoices, (i) => Math.max(0, (i.total || 0) - (i.paid || 0)));
  const totalDelta = deltas.reduce((a, b) => a + b, 0);
  let acc = Math.max(0, currentValue - totalDelta);
  return deltas.map((d) => {
    acc += d;
    return acc;
  });
}

function formatShortDate(raw?: string): string {
  if (!raw) return '—';
  const d = raw.slice(0, 10);
  return d || '—';
}

export const Dashboard: React.FC = () => {
  const { user, office } = useAuth();
  const { mode, term } = useUiMode();
  const { allowDepthEffects, hasAnimatedOnce, markAnimatedOnce } = useMotionPrefs();
  const { navigateWithIntent } = useNavigationIntent();

  const shouldStaggerRef = React.useRef(!hasAnimatedOnce('dashboard_tiles'));
  const shouldStagger = shouldStaggerRef.current;

  useEffect(() => {
    if (shouldStaggerRef.current) {
      markAnimatedOnce('dashboard_tiles');
    }
  }, [markAnimatedOnce]);

  const role = user?.role;
  const isCashier = role === 'cashier';
  const isKeeper = role === 'warehouse_keeper';
  const isReadOnly = role === 'external_accountant';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Executive / Accountant state
  const [data, setData] = useState<any | null>(null);
  const [actionCounts, setActionCounts] = useState<ActionCounts>({
    lowStock: 0,
    nearExpiry: 0,
    overdueCustomers: 0,
    unpaidSuppliers: 0,
  });
  const [sparks, setSparks] = useState({
    sales: [] as number[],
    cash: [] as number[],
    receivables: [] as number[],
    payables: [] as number[],
    stock: [] as number[],
    profit: [] as number[],
  });
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [showMoreKpis, setShowMoreKpis] = useState(false);
  const [chartTab, setChartTab] = useState<ChartTabKey>('trend');

  // Cashier state
  const [cashierTodaySales, setCashierTodaySales] = useState(0);
  const [cashierTodayCount, setCashierTodayCount] = useState(0);
  const [cashierRecentInvoices, setCashierRecentInvoices] = useState<any[]>([]);

  // Warehouse Keeper state
  const [keeperLowStock, setKeeperLowStock] = useState(0);
  const [keeperNearExpiry, setKeeperNearExpiry] = useState(0);
  const [keeperPendingCounts, setKeeperPendingCounts] = useState(0);
  const [keeperReceipts, setKeeperReceipts] = useState<any[]>([]);

  const loadDashboard = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      setError(null);

      // Cashier dedicated dashboard
      if (user.role === 'cashier') {
        const salesRes = await services.getInvoices(user, { kind: 'sale' });
        const todayStr = new Date().toISOString().slice(0, 10);
        const validSales = salesRes.filter((i: any) => i.status !== 'void');
        const todaySalesList = validSales.filter((i: any) => String(i.date || '').startsWith(todayStr));
        setCashierTodaySales(todaySalesList.reduce((s: number, i: any) => s + (Number(i.total) || 0), 0));
        setCashierTodayCount(todaySalesList.length);
        const sorted = [...salesRes].sort((a: any, b: any) =>
          String(b.date || '').localeCompare(String(a.date || ''))
        );
        setCashierRecentInvoices(sorted.slice(0, 5));
        return;
      }

      // Warehouse Keeper dedicated dashboard
      if (user.role === 'warehouse_keeper') {
        const [productsRes, movementsRes, countsRes] = await Promise.all([
          services.getProducts(user),
          services.getStockMovements(user).catch(() => []),
          services.getStockCounts(user).catch(() => []),
        ]);
        const nameById: Record<string, string> = {};
        for (const p of productsRes as any[]) {
          if (p?.id && p?.name) nameById[p.id] = p.name;
        }
        setKeeperLowStock(productsRes.filter((p: any) => p.active && p.isLowStock).length);
        setKeeperNearExpiry(productsRes.filter((p: any) => p.active && p.isNearExpiry).length);
        setKeeperPendingCounts(
          (countsRes || []).filter((c: any) => c.status === 'draft' || c.status === 'submitted').length
        );
        const incoming = (movementsRes || [])
          .filter(
            (m: any) => Number(m.quantity) > 0 || String(m.type || '').toLowerCase().includes('purchase')
          )
          .map((m: any) => ({
            ...m,
            _displayName: m.productName || nameById[m.productId] || 'مادة طبية',
          }));
        const sorted = [...incoming].sort((a: any, b: any) =>
          String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || ''))
        );
        setKeeperReceipts(sorted.slice(0, 5));
        return;
      }

      // Owner / Accountant / External Accountant dashboard
      const [dashRes, productsRes, salesRes, purchasesRes] = await Promise.all([
        services.getDashboardData(user),
        services.getProducts(user),
        services.getInvoices(user, { kind: 'sale' }),
        services.getInvoices(user, { kind: 'purchase' }),
      ]);

      setData(dashRes);
      setActionCounts({
        lowStock: productsRes.filter((p: any) => p.active && p.isLowStock).length,
        nearExpiry: productsRes.filter((p: any) => p.active && p.isNearExpiry).length,
        overdueCustomers: salesRes.filter((i: any) => i.status !== 'void' && i.total - i.paid > 0).length,
        unpaidSuppliers: purchasesRes.filter((i: any) => i.status !== 'void' && i.total - i.paid > 0).length,
      });

      const monthlyBars: number[] = (dashRes.monthlySalesBarData || []).map(
        (b: any) => Number(b.sales) || 0
      );
      const salesSpark = buildDailySeries(salesRes, (i) => Number(i.total) || 0);
      const cashSpark = buildDailySeries(salesRes, (i) => Number(i.paid) || 0);
      const recSpark = buildRunningSpark(salesRes, Number(dashRes.receivables) || 0);
      const paySpark = buildRunningSpark(purchasesRes, Number(dashRes.payables) || 0);
      const stockVal = Number(dashRes.stockValue) || 0;
      const stockSpark =
        monthlyBars.length >= 2
          ? monthlyBars.map((m, idx) =>
              Math.max(0, stockVal - (monthlyBars.length - 1 - idx) * Math.round(m * 0.08))
            )
          : [stockVal, stockVal];
      const profitVal = Number(dashRes.monthProfit) || 0;
      const avgSales = monthlyBars.reduce((a, b) => a + b, 0) / (monthlyBars.length || 1) || 1;
      const profitRatio = monthlyBars.length
        ? profitVal / (monthlyBars[monthlyBars.length - 1] || avgSales)
        : 0;
      const profitSpark =
        monthlyBars.length >= 2
          ? monthlyBars.map((m) => Math.round(m * profitRatio))
          : [profitVal, profitVal];

      setSparks({
        sales: salesSpark.some((v) => v > 0) ? salesSpark : monthlyBars,
        cash: cashSpark,
        receivables: recSpark,
        payables: paySpark,
        stock: stockSpark,
        profit: profitSpark,
      });

      // Build last 5 recent events from invoices, audit logs, and stock movements (real data, role-safe)
      const invEvents: ActivityItem[] = [
        ...salesRes.map((i: any) => ({
          id: `sal-${i.id}`,
          title: `فاتورة بيع · ${i.invoiceNumber}`,
          subtitle: i.partyName || 'زبون',
          date: String(i.date || i.createdAt || ''),
          amount: Number(i.total) || 0,
          onClick: () => navigateWithIntent('invoices', { subTab: 'sales' }),
        })),
        ...purchasesRes.map((i: any) => ({
          id: `pur-${i.id}`,
          title: `فاتورة شراء · ${i.invoiceNumber}`,
          subtitle: i.partyName || 'مورد',
          date: String(i.date || i.createdAt || ''),
          amount: Number(i.total) || 0,
          onClick: () => navigateWithIntent('invoices', { subTab: 'purchases' }),
        })),
      ];

      if (invEvents.length < 5) {
        const [auditRes, movesRes] = await Promise.all([
          user.role === 'owner' || user.role === 'external_accountant'
            ? services.getAuditLogs(user).catch(() => [])
            : Promise.resolve([]),
          services.getStockMovements(user).catch(() => []),
        ]);

        const ownerNameById: Record<string, string> = {};
        for (const p of productsRes as any[]) {
          if (p?.id && p?.name) ownerNameById[p.id] = p.name;
        }
        const moveEvents: ActivityItem[] = (movesRes || []).slice(0, 8).map((m: any) => ({
          id: `mv-${m.id}`,
          title: m.type === 'in' || Number(m.quantity) > 0 ? 'استلام مخزني' : 'صرف مخزني',
          subtitle: m.productName || ownerNameById[m.productId] || m.reference || 'مخزون',
          date: String(m.createdAt || m.date || ''),
          onClick: () => navigateWithIntent('inventory', { subTab: 'movements' }),
        }));

        const auditEvents: ActivityItem[] = (auditRes || []).slice(0, 8).map((a: any) => ({
          id: `aud-${a.id}`,
          title: String(a.action || 'إجراء بالنظام'),
          subtitle: String(a.actorName || a.entity || 'النظام'),
          date: String(a.timestamp || a.createdAt || ''),
          onClick: () => navigateWithIntent('audit_log'),
        }));

        invEvents.push(...moveEvents, ...auditEvents);
      }

      invEvents.sort((a, b) => b.date.localeCompare(a.date));
      setActivities(invEvents.slice(0, 5));
    } catch (err: any) {
      setError(
        err.message ||
          'تعذر تحميل لوحة اليوم. أعد المحاولة للتحديث.'
      );
    } finally {
      setLoading(false);
    }
  }, [user, navigateWithIntent]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const totalActionsNeeded =
    actionCounts.lowStock +
    actionCounts.nearExpiry +
    actionCounts.overdueCustomers +
    actionCounts.unpaidSuppliers;

  const summarySentence = useMemo(() => {
    if (isCashier) return 'ملخص مبيعاتك اليوم وآخر الفواتير.';
    if (isKeeper) return 'تنبيهات المخزون والجرد وآخر الاستلامات.';
    if (totalActionsNeeded > 0) return `يوجد ${totalActionsNeeded} بند للمراجعة اليوم.`;
    return 'العمليات والمخزون ضمن الوضع الآمن.';
  }, [isCashier, isKeeper, totalActionsNeeded]);

  if (loading) {
    return (
      <div className="space-y-6" dir="rtl" aria-busy="true">
        <div className="pb-4 border-b border-line flex items-end justify-between gap-4">
          <div className="space-y-2 flex-1 max-w-sm">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-4 w-64 max-w-full" />
          </div>
          <Skeleton className="h-11 w-32 rounded-[var(--radius-control)]" />
        </div>
        <CardSkeleton count={4} />
        <div className="clinical-card p-5 h-64">
          <Skeleton className="h-full w-full rounded-[var(--radius-control)]" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6" dir="rtl">
        <PageHeader title="لوحة اليوم" summary="تعذر تحديث البيانات حالياً." />
        <div
          className="p-6 bg-danger-bg border border-danger-border rounded-[var(--radius-card)] text-danger-ink flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          role="alert"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" strokeWidth={1.75} />
            <p className="text-[15px] clinical-prose">{error}</p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={loadDashboard}
            leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
          >
            إعادة المحاولة
          </Button>
        </div>
      </div>
    );
  }

  // ---- ROLE VIEW: CASHIER ----
  if (isCashier) {
    return (
      <div className="space-y-6" dir="rtl">
        <PageHeader
          title="لوحة اليوم"
          summary={summarySentence}
          primaryAction={
            <Button
              variant="primary"
              size="sm"
              onClick={() => navigateWithIntent('invoices', { subTab: 'sales', action: 'new_sale' })}
              leftIcon={<Plus className="w-4 h-4" strokeWidth={2} />}
            >
              فاتورة بيع جديدة
            </Button>
          }
          overflowActions={[
            {
              key: 'pos',
              label: 'فتح الكاشير',
              icon: <ShoppingBag className="w-4 h-4" strokeWidth={1.75} />,
              onClick: () => navigateWithIntent('pos'),
            },
            {
              key: 'refresh',
              label: 'تحديث',
              icon: <RefreshCw className="w-4 h-4" strokeWidth={1.75} />,
              onClick: loadDashboard,
            },
          ]}
        />

        <section aria-labelledby="cashier-kpi-heading" className="space-y-3">
          <h2 id="cashier-kpi-heading" className="clinical-heading-2">
            الأرقام
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <KpiTile
              title="مبيعات اليوم"
              value={<MoneyText amount={cashierTodaySales} size="xl" tone="ink" compact />}
              exactTitle={`${formatWesternInt(cashierTodaySales)} د.ع`}
              subtitle="إجمالي فواتير اليوم"
              icon={<ShoppingBag className="w-5 h-5" strokeWidth={1.75} />}
              variant="teal"
              onClick={() => navigateWithIntent('invoices', { subTab: 'sales' })}
            />
            <KpiTile
              title="فواتير اليوم"
              value={cashierTodayCount}
              unit="فاتورة"
              subtitle="فواتير معتمدة اليوم"
              icon={<FileText className="w-5 h-5" strokeWidth={1.75} />}
              variant="slate"
              onClick={() => navigateWithIntent('invoices', { subTab: 'sales' })}
            />
          </div>
        </section>

        <section aria-labelledby="cashier-recent-heading" className="space-y-3">
          <h2 id="cashier-recent-heading" className="clinical-heading-2">
            آخر 5 فواتير
          </h2>
          {cashierRecentInvoices.length === 0 ? (
            <div className="clinical-card p-6 text-center text-[14px] text-muted">
              لا توجد فواتير مسجلة بعد.
            </div>
          ) : (
            <div className="clinical-card divide-y divide-line overflow-hidden">
              {cashierRecentInvoices.map((inv) => (
                <button
                  key={inv.id}
                  type="button"
                  onClick={() => navigateWithIntent('invoices', { subTab: 'sales' })}
                  className="w-full px-5 py-3.5 min-h-[56px] flex items-center justify-between gap-3 text-right hover:bg-surface-subtle/60 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold text-ink truncate num-tabular">
                      {inv.invoiceNumber} — {inv.partyName || 'زبون نقدي'}
                    </div>
                    <div className="text-[13px] text-muted num-tabular">
                      {formatShortDate(inv.date)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <StatusBadge
                      variant={inv.status === 'void' ? 'danger' : 'success'}
                      size="sm"
                    >
                      {inv.status === 'void' ? 'ملغاة' : 'معتمدة'}
                    </StatusBadge>
                    <MoneyText amount={inv.total} size="sm" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  // ---- ROLE VIEW: WAREHOUSE KEEPER ----
  if (isKeeper) {
    const keeperTotalAlerts = keeperLowStock + keeperNearExpiry + keeperPendingCounts;
    return (
      <div className="space-y-6" dir="rtl">
        <PageHeader
          title="لوحة اليوم"
          summary={summarySentence}
          primaryAction={
            <Button
              variant="primary"
              size="sm"
              onClick={() => navigateWithIntent('inventory', { subTab: 'products' })}
              leftIcon={<Package className="w-4 h-4" strokeWidth={1.75} />}
            >
              فتح المخزون
            </Button>
          }
          overflowActions={[
            {
              key: 'counts',
              label: 'الجرد والتحويل',
              icon: <ClipboardCheck className="w-4 h-4" strokeWidth={1.75} />,
              onClick: () => navigateWithIntent('inventory', { subTab: 'stock_counts' }),
            },
            {
              key: 'refresh',
              label: 'تحديث',
              icon: <RefreshCw className="w-4 h-4" strokeWidth={1.75} />,
              onClick: loadDashboard,
            },
          ]}
        />

        <section aria-labelledby="keeper-alerts-heading" className="space-y-3">
          <h2 id="keeper-alerts-heading" className="clinical-heading-2">
            يحتاج تصرف
          </h2>
          {keeperTotalAlerts === 0 ? (
            <div className="clinical-card p-5 flex items-center gap-3 border border-success-border bg-success-bg/50">
              <CheckCircle2 className="w-6 h-6 text-success-ink shrink-0" strokeWidth={1.75} />
              <p className="text-[15px] font-semibold text-success-ink">
                لا يوجد شيء يحتاج تصرفاً اليوم
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <KpiTile
                title="نقص المخزون"
                value={keeperLowStock}
                unit="صنف"
                needsAction={keeperLowStock > 0}
                variant={keeperLowStock > 0 ? 'amber' : 'success'}
                icon={<Package className="w-5 h-5" strokeWidth={1.75} />}
                onClick={() =>
                  navigateWithIntent('inventory', { subTab: 'products', filter: 'low_stock' })
                }
              />
              <KpiTile
                title="قريب الانتهاء"
                value={keeperNearExpiry}
                unit="صنف"
                needsAction={keeperNearExpiry > 0}
                variant={keeperNearExpiry > 0 ? 'amber' : 'success'}
                icon={<Clock className="w-5 h-5" strokeWidth={1.75} />}
                onClick={() =>
                  navigateWithIntent('inventory', { subTab: 'products', filter: 'near_expiry' })
                }
              />
              <KpiTile
                title="جرد معلق"
                value={keeperPendingCounts}
                unit="طلب"
                needsAction={keeperPendingCounts > 0}
                variant={keeperPendingCounts > 0 ? 'amber' : 'slate'}
                icon={<ClipboardCheck className="w-5 h-5" strokeWidth={1.75} />}
                onClick={() => navigateWithIntent('inventory', { subTab: 'stock_counts' })}
              />
            </div>
          )}
        </section>

        <section aria-labelledby="keeper-receipts-heading" className="space-y-3">
          <h2 id="keeper-receipts-heading" className="clinical-heading-2">
            آخر الاستلامات
          </h2>
          {keeperReceipts.length === 0 ? (
            <div className="clinical-card p-6 text-center text-[14px] text-muted">
              لا توجد حركات استلام حديثة.
            </div>
          ) : (
            <div className="clinical-card divide-y divide-line overflow-hidden">
              {keeperReceipts.map((mv, idx) => (
                <div
                  key={mv.id || idx}
                  className="px-5 py-3.5 min-h-[56px] flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-9 h-9 rounded-[var(--radius-control)] bg-success-bg text-success-ink flex items-center justify-center shrink-0">
                      <ArrowDownLeft className="w-4 h-4" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[15px] font-semibold text-ink truncate">
                        {mv._displayName || mv.productName || 'مادة طبية'}
                      </div>
                      <div className="text-[13px] text-muted num-tabular">
                        {formatShortDate(mv.createdAt || mv.date)}
                      </div>
                    </div>
                  </div>
                  <span
                    dir="rtl"
                    className="inline-flex items-baseline gap-1 text-[14px] font-bold text-success-ink shrink-0"
                  >
                    <span dir="ltr" className="num-tabular">
                      +{formatWesternInt(Math.abs(Number(mv.quantity) || 0))}
                    </span>
                    <span className="text-[12.5px] font-semibold">وحدة</span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  // ---- ROLE VIEW: OWNER / ACCOUNTANT / EXTERNAL ACCOUNTANT ----
  if (!data) return null;

  const pieTotal = (data.pieChartData || []).reduce(
    (sum: number, item: any) => sum + (Number(item.value) || 0),
    0
  );
  const pieAbsTotal = (data.pieChartData || []).reduce(
    (sum: number, item: any) => sum + Math.abs(Number(item.value) || 0),
    0
  );

  const actionItems = [
    {
      key: 'low_stock',
      label: 'نقص المخزون',
      count: actionCounts.lowStock,
      icon: <Package className="w-5 h-5" strokeWidth={1.75} />,
      onClick: () =>
        navigateWithIntent('inventory', { subTab: 'products', filter: 'low_stock' }),
    },
    {
      key: 'near_expiry',
      label: 'قريب الانتهاء',
      count: actionCounts.nearExpiry,
      icon: <Clock className="w-5 h-5" strokeWidth={1.75} />,
      onClick: () =>
        navigateWithIntent('inventory', { subTab: 'products', filter: 'near_expiry' }),
    },
    {
      key: 'overdue_customers',
      label: 'ديون عملاء',
      count: actionCounts.overdueCustomers,
      icon: <Users className="w-5 h-5" strokeWidth={1.75} />,
      onClick: () =>
        navigateWithIntent('invoices', { subTab: 'sales', filter: 'unpaid' }),
    },
    {
      key: 'unpaid_suppliers',
      label: 'فواتير موردين',
      count: actionCounts.unpaidSuppliers,
      icon: <CreditCard className="w-5 h-5" strokeWidth={1.75} />,
      onClick: () =>
        navigateWithIntent('invoices', { subTab: 'purchases', filter: 'unpaid' }),
    },
  ] as const;

  const monthlyBarData = (data.monthlySalesBarData || []).map((b: any) => ({
    ...b,
    shortLabel:
      b.sales >= 1_000_000
        ? `${(b.sales / 1_000_000).toFixed(1)}M`
        : b.sales > 0
          ? `${Math.round(b.sales / 1_000)}k`
          : '',
  }));

  const chartTabs: TabItem[] = [
    {
      key: 'trend',
      label: 'اتجاه المبيعات',
      icon: <BarChart3 className="w-4 h-4" strokeWidth={1.75} />,
    },
    {
      key: 'breakdown',
      label: 'التكاليف والربح',
      icon: <PieIcon className="w-4 h-4" strokeWidth={1.75} />,
    },
    {
      key: 'top',
      label: 'أعلى 5 أصناف',
      icon: <Package className="w-4 h-4" strokeWidth={1.75} />,
    },
  ];

  const todayCashValue = data.todayReceived ?? data.cashBalance;

  return (
    <div className="space-y-6" dir="rtl">
      <PageHeader
        title="لوحة اليوم"
        summary={summarySentence}
        primaryAction={
          !isReadOnly ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => navigateWithIntent('invoices', { subTab: 'sales', action: 'new_sale' })}
              leftIcon={<Plus className="w-4 h-4" strokeWidth={2} />}
            >
              فاتورة بيع
            </Button>
          ) : undefined
        }
        overflowActions={[
          {
            key: 'refresh',
            label: 'تحديث البيانات',
            icon: <RefreshCw className="w-4 h-4" strokeWidth={1.75} />,
            onClick: loadDashboard,
          },
          {
            key: 'reports',
            label: 'التقارير',
            icon: <BarChart3 className="w-4 h-4" strokeWidth={1.75} />,
            onClick: () => navigateWithIntent('reports'),
          },
        ]}
      />

      {/* Zone 1: Needs Action (<= 4 tiles) */}
      <section aria-labelledby="action-today-heading" className="space-y-3">
        <h2 id="action-today-heading" className="clinical-heading-2">
          يحتاج تصرف
        </h2>

        {totalActionsNeeded === 0 ? (
          <div className="clinical-card p-4 flex items-center gap-3 border border-success-border bg-success-bg/50">
            <CheckCircle2
              className="w-5 h-5 text-success-ink shrink-0 clinical-check-pop"
              strokeWidth={1.75}
            />
            <p className="text-[15px] font-semibold text-success-ink">
              لا يوجد شيء يحتاج تصرفاً اليوم
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {actionItems.map((item, idx) => {
              const needs = item.count > 0;
              return (
                <TiltCard
                  key={item.key}
                  style={
                    shouldStagger
                      ? ({ '--stagger-idx': idx } as React.CSSProperties)
                      : undefined
                  }
                  className={`relative clinical-card ${shouldStagger ? 'w1-stagger-rise' : ''}`}
                >
                  {needs && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute right-0 top-3.5 bottom-3.5 w-1 rounded-l-full bg-accent"
                    />
                  )}
                  <button
                    type="button"
                    onClick={item.onClick}
                    className="w-full h-full p-4 sm:p-5 text-right flex flex-col justify-between gap-2.5 hover:bg-surface-subtle/50 transition-colors duration-150 clinical-press clinical-focus cursor-pointer rounded-[var(--radius-card)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[14px] font-semibold text-ink truncate">
                        {item.label}
                      </span>
                      <span
                        className={`w-9 h-9 rounded-[var(--radius-control)] flex items-center justify-center shrink-0 ${
                          needs
                            ? 'bg-accent-bg text-accent-ink'
                            : 'bg-success-bg text-success-ink'
                        }`}
                      >
                        {item.icon}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[28px] font-bold num-tabular text-ink leading-none">
                        {item.count}
                      </span>
                      <span className="text-[12.5px] font-semibold text-primary-strong">
                        {needs ? 'مراجعة' : 'سليم'}
                      </span>
                    </div>
                  </button>
                </TiltCard>
              );
            })}
          </div>
        )}
      </section>

      {/* Zone 2: Key Numbers (<= 4 KPIs + "عرض المزيد" revealing rest) */}
      <section aria-labelledby="kpi-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="kpi-heading" className="clinical-heading-2">
            الأرقام
          </h2>
          <button
            type="button"
            onClick={() => setShowMoreKpis((v) => !v)}
            aria-expanded={showMoreKpis}
            data-testid="dashboard-toggle-more-kpis"
            className="inline-flex items-center gap-1 min-h-[38px] px-2.5 rounded-[var(--radius-control)] text-[13.5px] font-semibold text-primary-strong hover:bg-primary-soft/60 transition-colors cursor-pointer clinical-focus"
          >
            <span>{showMoreKpis ? 'عرض أقل' : 'عرض المزيد'}</span>
            {showMoreKpis ? (
              <ChevronUp className="w-4 h-4" strokeWidth={1.75} />
            ) : (
              <ChevronDown className="w-4 h-4" strokeWidth={1.75} />
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiTile
            title="مبيعات اليوم"
            value={<MoneyText amount={data.todaySales} size="lg" tone="ink" compact />}
            exactTitle={`${formatWesternInt(data.todaySales)} د.ع`}
            icon={<ShoppingBag className="w-5 h-5" strokeWidth={1.75} />}
            variant="teal"
            sparkline={sparks.sales}
            className={shouldStagger ? 'w1-stagger-rise' : ''}
            style={shouldStagger ? ({ '--stagger-idx': 4 } as React.CSSProperties) : undefined}
            onClick={() => navigateWithIntent('invoices', { subTab: 'sales' })}
          />

          <KpiTile
            title={mode === 'simple' ? 'المستلم اليوم' : 'الصندوق'}
            value={<MoneyText amount={todayCashValue} size="lg" tone="primary" compact />}
            exactTitle={`${formatWesternInt(todayCashValue)} د.ع`}
            icon={<Wallet className="w-5 h-5" strokeWidth={1.75} />}
            variant="slate"
            sparkline={sparks.cash}
            className={shouldStagger ? 'w1-stagger-rise' : ''}
            style={shouldStagger ? ({ '--stagger-idx': 5 } as React.CSSProperties) : undefined}
            onClick={() => navigateWithIntent('accounting', { subTab: 'cash_box' })}
          />

          <KpiTile
            title={term('receivables')}
            value={<MoneyText amount={data.receivables} size="lg" tone="primary" compact />}
            exactTitle={`${formatWesternInt(data.receivables)} د.ع`}
            icon={<Users className="w-5 h-5" strokeWidth={1.75} />}
            variant="teal"
            sparkline={sparks.receivables}
            className={shouldStagger ? 'w1-stagger-rise' : ''}
            style={shouldStagger ? ({ '--stagger-idx': 6 } as React.CSSProperties) : undefined}
            onClick={() => navigateWithIntent('parties', { subTab: 'customers' })}
          />

          <KpiTile
            title={term('payables')}
            value={<MoneyText amount={data.payables} size="lg" tone="warning" compact />}
            exactTitle={`${formatWesternInt(data.payables)} د.ع`}
            icon={<Banknote className="w-5 h-5" strokeWidth={1.75} />}
            variant="amber"
            needsAction={actionCounts.unpaidSuppliers > 0}
            sparkline={sparks.payables}
            className={shouldStagger ? 'w1-stagger-rise' : ''}
            style={shouldStagger ? ({ '--stagger-idx': 7 } as React.CSSProperties) : undefined}
            onClick={() => navigateWithIntent('parties', { subTab: 'suppliers' })}
          />
        </div>

        {showMoreKpis && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <KpiTile
              title={term('inventory')}
              help={<TermHelp termKey="stockValue" />}
              value={<MoneyText amount={data.stockValue} size="lg" tone="ink" compact />}
              exactTitle={`${formatWesternInt(data.stockValue)} د.ع`}
              subtitle={
                mode === 'simple'
                  ? 'قيمة البضاعة بالمستودع حالياً'
                  : 'التقييم بالمتوسط المرجح للتكلفة'
              }
              icon={<Package className="w-5 h-5" strokeWidth={1.75} />}
              variant="slate"
              sparkline={sparks.stock}
              onClick={() => navigateWithIntent('inventory', { subTab: 'products' })}
            />

            <KpiTile
              title={term('netProfit')}
              help={<TermHelp termKey="netProfit" />}
              value={
                <MoneyText
                  amount={data.monthProfit}
                  size="lg"
                  tone={data.monthProfit >= 0 ? 'success' : 'danger'}
                  compact
                />
              }
              exactTitle={`${formatWesternInt(data.monthProfit)} د.ع`}
              subtitle="صافي ربح الشهر الحالي"
              icon={<TrendingUp className="w-5 h-5" strokeWidth={1.75} />}
              variant={data.monthProfit >= 0 ? 'success' : 'rose'}
              sparkline={sparks.profit}
              onClick={() => navigateWithIntent('accounting', { subTab: 'profit_loss' })}
            />
          </div>
        )}
      </section>

      {/* Zone 3: ONE chart at a time (tabbed) + Last 5 Activity Events */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 space-y-3" aria-labelledby="chart-section-heading">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <h2 id="chart-section-heading" className="clinical-heading-2">
              التحليل
            </h2>
            <Tabs
              tabs={chartTabs}
              activeKey={chartTab}
              onChange={(key) => setChartTab(key as ChartTabKey)}
            />
          </div>

          <SectionCard
            title={
              chartTab === 'trend'
                ? 'المبيعات الشهرية'
                : chartTab === 'breakdown'
                  ? 'توزيع التكاليف والربح'
                  : 'أعلى 5 أصناف مبيعاً'
            }
            action={
              chartTab === 'breakdown' ? (
                <MoneyText amount={pieTotal} size="sm" tone="muted" />
              ) : (
                <span className="text-[13px] text-muted">
                  {chartTab === 'trend' ? 'آخر 6 أشهر' : 'حسب الكمية'}
                </span>
              )
            }
            contentClassName="space-y-4"
          >
            {chartTab === 'trend' && (
              <>
                <div className="h-60 w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={monthlyBarData}
                      margin={{ top: 22, right: 12, left: 12, bottom: 4 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="var(--color-line)"
                      />
                      <XAxis
                        dataKey="month"
                        stroke="var(--color-muted)"
                        fontSize={12}
                        tickLine={false}
                      />
                      <YAxis
                        stroke="var(--color-muted)"
                        fontSize={12}
                        tickLine={false}
                        tickFormatter={(val) => `${(val / 1_000_000).toFixed(1)}M`}
                      />
                      <Tooltip
                        contentStyle={CHART_TOOLTIP_STYLE}
                        itemStyle={{ color: 'var(--color-ink)' }}
                        cursor={{ fill: 'var(--color-surface-subtle)', opacity: 0.5 }}
                        formatter={(val: any) => [
                          `${formatWesternInt(Number(val))} د.ع`,
                          'المبيعات',
                        ]}
                      />
                      <Bar
                        dataKey="sales"
                        fill="var(--color-chart-1)"
                        radius={[6, 6, 0, 0]}
                        isAnimationActive={allowDepthEffects && shouldStagger}
                        animationDuration={320}
                      >
                        <LabelList
                          dataKey="shortLabel"
                          position="top"
                          fill="var(--color-ink)"
                          fontSize={11}
                          fontWeight={600}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                {(() => {
                  const bars = data.monthlySalesBarData || [];
                  const latest = bars[bars.length - 1];
                  return (
                    <p className="text-[13.5px] text-muted pt-2 border-t border-line">
                      الشهر الحالي ({latest?.month || '—'}):{' '}
                      <span className="num-tabular font-semibold text-ink">
                        {formatWesternInt(latest?.sales || 0)} د.ع
                      </span>
                    </p>
                  );
                })()}
              </>
            )}

            {chartTab === 'breakdown' && (
              <>
                {(() => {
                  const positiveSlices = (data.pieChartData || [])
                    .map((s: any, origIdx: number) => ({
                      ...s,
                      _color: CLINICAL_PIE_COLORS[origIdx % CLINICAL_PIE_COLORS.length],
                    }))
                    .filter((s: any) => Number(s.value) > 0);
                  if (positiveSlices.length === 0) {
                    return (
                      <div className="h-56 w-full rounded-[var(--radius-control)] border border-dashed border-line bg-canvas flex flex-col items-center justify-center text-center px-4 gap-2">
                        <PieIcon className="w-7 h-7 text-muted" strokeWidth={1.75} />
                        <p className="text-[14px] font-semibold text-ink">
                          لا توجد مبالغ موجبة كافية للرسم
                        </p>
                      </div>
                    );
                  }
                  return (
                    <div className="h-56 w-full" dir="ltr">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={positiveSlices}
                            cx="50%"
                            cy="50%"
                            innerRadius={54}
                            outerRadius={82}
                            paddingAngle={3}
                            dataKey="value"
                            isAnimationActive={allowDepthEffects}
                            animationDuration={320}
                            label={({ percent }: any) =>
                              percent && percent >= 0.06 ? `${Math.round(percent * 100)}%` : ''
                            }
                            labelLine={false}
                          >
                            {positiveSlices.map((slice: any, index: number) => (
                              <Cell key={`cell-${index}`} fill={slice._color} />
                            ))}
                          </Pie>
                          <Tooltip
                            contentStyle={CHART_TOOLTIP_STYLE}
                            itemStyle={{ color: 'var(--color-ink)' }}
                            formatter={(value: any) => [
                              `${formatWesternInt(Number(value))} د.ع`,
                              'المبلغ',
                            ]}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                  );
                })()}

                <div className="space-y-2 pt-3 border-t border-line">
                  {data.pieChartData.map((slice: any, index: number) => {
                    const pct =
                      pieAbsTotal > 0 ? Math.round((Math.abs(slice.value) / pieAbsTotal) * 100) : 0;
                    const displayName =
                      mode === 'simple'
                        ? String(slice.name)
                            .replace(/\s*\(COGS\)/g, '')
                            .replace('تكلفة المبيعات', 'تكلفة ما بعته')
                            .replace('تكلفة البضاعة المباعة', 'تكلفة ما بعته')
                            .replace('الإيرادات', 'المبيعات')
                        : slice.name;
                    return (
                      <div
                        key={slice.name}
                        className="flex items-center justify-between gap-3 text-[13.5px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                            style={{
                              backgroundColor:
                                CLINICAL_PIE_COLORS[index % CLINICAL_PIE_COLORS.length],
                            }}
                            aria-hidden="true"
                          />
                          <span className="font-semibold text-ink truncate">{displayName}</span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="num-tabular text-muted">{pct}%</span>
                          <MoneyText amount={slice.value} size="sm" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {chartTab === 'top' && (
              <>
                {data.topProductsData.length === 0 ? (
                  <div className="h-52 rounded-[var(--radius-control)] border border-dashed border-line bg-canvas flex items-center justify-center text-[14px] text-muted">
                    لا توجد مبيعات أصناف مسجلة بعد.
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="h-52 w-full" dir="ltr">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={data.topProductsData}
                          layout="vertical"
                          margin={{ top: 4, right: 32, left: 12, bottom: 4 }}
                        >
                          <CartesianGrid
                            strokeDasharray="3 3"
                            horizontal={false}
                            stroke="var(--color-line)"
                          />
                          <XAxis
                            type="number"
                            stroke="var(--color-muted)"
                            fontSize={12}
                            tickLine={false}
                          />
                          <YAxis
                            type="category"
                            dataKey="name"
                            width={135}
                            stroke="var(--color-ink)"
                            fontSize={12}
                            tickLine={false}
                            tickFormatter={(v: string) =>
                              v.length > 18 ? v.slice(0, 16) + '…' : v
                            }
                          />
                          <Tooltip
                            contentStyle={CHART_TOOLTIP_STYLE}
                            itemStyle={{ color: 'var(--color-ink)' }}
                            cursor={{ fill: 'var(--color-surface-subtle)', opacity: 0.5 }}
                            formatter={(val: any) => [
                              `${formatWesternInt(Number(val))} وحدة`,
                              'الكمية',
                            ]}
                          />
                          <Bar
                            dataKey="quantity"
                            fill="var(--color-chart-2)"
                            radius={[0, 6, 6, 0]}
                            isAnimationActive={allowDepthEffects}
                            animationDuration={320}
                          >
                            <LabelList
                              dataKey="quantity"
                              position="right"
                              fill="var(--color-ink)"
                              fontSize={11}
                              fontWeight={600}
                            />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="divide-y divide-line border-t border-line pt-1">
                      {data.topProductsData.map((item: any, idx: number) => (
                        <div
                          key={item.name}
                          className="py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-6 h-6 rounded-[6px] bg-primary-soft text-primary-strong flex items-center justify-center font-bold text-[12px] num-tabular shrink-0">
                              {idx + 1}
                            </span>
                            <span className="text-[14px] font-semibold text-ink truncate">
                              {item.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="text-[12.5px] text-muted num-tabular">
                              {item.quantity} وحدة
                            </span>
                            <MoneyText amount={item.revenue} size="sm" />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </SectionCard>
        </section>

        {/* Last 5 Events */}
        <section className="space-y-3" aria-labelledby="recent-activity-heading">
          <div className="flex items-center justify-between gap-2">
            <h2 id="recent-activity-heading" className="clinical-heading-2">
              آخر النشاط
            </h2>
            <span className="text-[12.5px] text-muted">{office?.city || ''}</span>
          </div>

          <div className="clinical-card divide-y divide-line overflow-hidden">
            {activities.length === 0 ? (
              <div className="p-6 text-center space-y-2 text-muted">
                <Activity className="w-6 h-6 mx-auto" strokeWidth={1.75} />
                <p className="text-[14px]">لا توجد حركات حديثة بعد.</p>
              </div>
            ) : (
              activities.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={ev.onClick}
                  className="w-full px-4 py-3.5 min-h-[56px] flex items-center justify-between gap-3 text-right hover:bg-surface-subtle/60 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold text-ink truncate num-tabular">
                      {ev.title}
                    </div>
                    <div className="text-[12.5px] text-muted truncate">
                      {ev.subtitle} · {formatShortDate(ev.date)}
                    </div>
                  </div>
                  {ev.amount !== undefined && (
                    <MoneyText amount={ev.amount} size="sm" tone="ink" className="shrink-0" />
                  )}
                </button>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
