/**
 * src/ui/pages/Payroll.tsx
 * Clinical Ledger Monthly Payroll Screen (Owner & Accountant only):
 * - Tab 1: مسير الشهر — edit per-employee bonuses/advances/deductions, see live net pay, post balanced monthly entry
 * - Tab 2: سجل مسيرات الرواتب — history + printable A4 RTL payroll sheet (#printable-section)
 * - Tab 3: ملفات رواتب الكادر — add/edit employee salary profiles
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  Edit3,
  FileText,
  Plus,
  Printer,
  RefreshCw,
  Users,
  Wallet,
} from 'lucide-react';
import { calculatePayrollLine, getMonthKey, summarizePayrollLines } from '../../domain/advancedAccounting';
import { EmployeePayrollProfile, PayrollRun } from '../../domain/types';
import { services } from '../../services';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useUiMode } from '../context/UiModeContext';
import { AR_STRINGS } from '../strings/ar';
import { MoneyText, formatWesternInt } from '../utils/formatMoney';
import { Button } from '../components/Button';
import { Column, DataTable, RowAction } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { MoneyInput } from '../components/MoneyInput';
import { SegmentedControl } from '../components/SegmentedControl';
import { TableSkeleton } from '../components/Skeletons';
import { KpiTile } from '../components/StatCard';
import { StatusBadge } from '../components/StatusBadge';
import { Tabs } from '../components/Tabs';

type PayrollTab = 'run' | 'history' | 'profiles';

interface LineOverride {
  baseSalary: number;
  bonuses: number;
  advances: number;
  deductions: number;
}

export const Payroll: React.FC = () => {
  const { user, office } = useAuth();
  const { showToast } = useToast();
  const { isSimple } = useUiMode();

  const [activeTab, setActiveTab] = useState<PayrollTab>('run');
  const [profiles, setProfiles] = useState<EmployeePayrollProfile[]>([]);
  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Run Month State
  const [monthKey, setMonthKey] = useState<string>(getMonthKey());
  const [runDate, setRunDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [paidFrom, setPaidFrom] = useState<'101' | '102'>('101');
  const [runNotes, setRunNotes] = useState<string>('');
  const [overrides, setOverrides] = useState<Record<string, LineOverride>>({});
  const [submittingRun, setSubmittingRun] = useState<boolean>(false);
  const [runError, setRunError] = useState<string | null>(null);
  const runLockRef = useRef<boolean>(false);

  // Profile Modal
  const [isProfileModalOpen, setIsProfileModalOpen] = useState<boolean>(false);
  const [editingProfileId, setEditingProfileId] = useState<string | undefined>(undefined);
  const [profName, setProfName] = useState<string>('');
  const [profRole, setProfRole] = useState<string>('');
  const [profSalary, setProfSalary] = useState<number>(0);
  const [profBonuses, setProfBonuses] = useState<number>(0);
  const [profAdvances, setProfAdvances] = useState<number>(0);
  const [profDeductions, setProfDeductions] = useState<number>(0);
  const [profActive, setProfActive] = useState<boolean>(true);
  const [profileFormErr, setProfileFormErr] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState<boolean>(false);
  const profileLockRef = useRef<boolean>(false);

  // Print Modal
  const [runToPrint, setRunToPrint] = useState<PayrollRun | null>(null);

  const loadData = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      setLoadError(null);
      const [profData, runData] = await Promise.all([
        services.getPayrollProfiles(user),
        services.getPayrollRuns(user),
      ]);
      setProfiles(profData);
      setRuns(runData);

      setOverrides((prev) => {
        const next: Record<string, LineOverride> = { ...prev };
        for (const p of profData) {
          if (!next[p.id]) {
            next[p.id] = {
              baseSalary: p.baseSalary,
              bonuses: p.defaultBonuses,
              advances: p.defaultAdvances,
              deductions: p.defaultDeductions,
            };
          }
        }
        return next;
      });
    } catch (err: any) {
      setLoadError(err.message || 'تعذر تحميل بيانات الرواتب والأجور.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const activeProfiles = useMemo(() => profiles.filter((p) => p.active), [profiles]);

  const computedLines = useMemo(() => {
    return activeProfiles.map((p) => {
      const ov = overrides[p.id];
      return calculatePayrollLine({
        profileId: p.id,
        employeeName: p.employeeName,
        roleTitle: p.roleTitle,
        baseSalary: ov?.baseSalary ?? p.baseSalary,
        bonuses: ov?.bonuses ?? p.defaultBonuses,
        advances: ov?.advances ?? p.defaultAdvances,
        deductions: ov?.deductions ?? p.defaultDeductions,
      });
    });
  }, [activeProfiles, overrides]);

  const runSummary = useMemo(() => summarizePayrollLines(computedLines), [computedLines]);
  const existingRunForMonth = useMemo(
    () => runs.find((r) => r.monthKey === monthKey),
    [runs, monthKey]
  );

  const handleRunMonthlyPayroll = async () => {
    if (!user || runLockRef.current || submittingRun) return;
    runLockRef.current = true;
    setRunError(null);
    try {
      setSubmittingRun(true);
      const created = await services.runMonthlyPayroll(user, {
        monthKey,
        date: new Date(`${runDate}T12:00:00.000Z`).toISOString(),
        paidFrom,
        notes: runNotes.trim() || undefined,
        overrides: activeProfiles.map((p) => {
          const ov = overrides[p.id];
          return {
            profileId: p.id,
            baseSalary: ov?.baseSalary ?? p.baseSalary,
            bonuses: ov?.bonuses ?? p.defaultBonuses,
            advances: ov?.advances ?? p.defaultAdvances,
            deductions: ov?.deductions ?? p.defaultDeductions,
          };
        }),
      });
      showToast(AR_STRINGS.payroll.runSuccess, 'success');
      setRunNotes('');
      await loadData();
      setActiveTab('history');
      setRunToPrint(created);
    } catch (err: any) {
      setRunError(err.message || 'تعذر حفظ مسير الرواتب.');
    } finally {
      setSubmittingRun(false);
      runLockRef.current = false;
    }
  };

  const openNewProfileModal = () => {
    setEditingProfileId(undefined);
    setProfName('');
    setProfRole('موظف مبيعات');
    setProfSalary(0);
    setProfBonuses(0);
    setProfAdvances(0);
    setProfDeductions(0);
    setProfActive(true);
    setProfileFormErr(null);
    setIsProfileModalOpen(true);
  };

  const openEditProfileModal = (p: EmployeePayrollProfile) => {
    setEditingProfileId(p.id);
    setProfName(p.employeeName);
    setProfRole(p.roleTitle);
    setProfSalary(p.baseSalary);
    setProfBonuses(p.defaultBonuses);
    setProfAdvances(p.defaultAdvances);
    setProfDeductions(p.defaultDeductions);
    setProfActive(p.active);
    setProfileFormErr(null);
    setIsProfileModalOpen(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || profileLockRef.current || savingProfile) return;
    setProfileFormErr(null);
    if (!profName.trim()) {
      setProfileFormErr('اسم الموظف مطلوب لإضافته في مسير الرواتب.');
      return;
    }
    profileLockRef.current = true;
    try {
      setSavingProfile(true);
      await services.upsertPayrollProfile(user, {
        id: editingProfileId,
        employeeName: profName.trim(),
        roleTitle: profRole.trim() || 'موظف',
        baseSalary: profSalary,
        defaultBonuses: profBonuses,
        defaultAdvances: profAdvances,
        defaultDeductions: profDeductions,
        active: profActive,
      });
      showToast('تم حفظ ملف راتب الموظف بنجاح', 'success');
      setIsProfileModalOpen(false);
      // Reset cached override for updated profile so fresh defaults appear
      if (editingProfileId) {
        setOverrides((prev) => {
          const copy = { ...prev };
          delete copy[editingProfileId];
          return copy;
        });
      }
      loadData();
    } catch (err: any) {
      setProfileFormErr(err.message || 'تعذر حفظ ملف الراتب.');
    } finally {
      setSavingProfile(false);
      profileLockRef.current = false;
    }
  };

  const runHistoryColumns: Column<PayrollRun>[] = [
    {
      key: 'monthKey',
      header: 'الشهر',
      sortable: true,
      mobilePriority: 1,
      render: (item) => (
        <div>
          <span className="num-tabular font-semibold text-[var(--color-ink)] block">
            {item.monthKey}
          </span>
          <span className="num-tabular text-[13px] text-[var(--color-muted)]">
            تاريخ الصرف: {item.date.slice(0, 10)}
          </span>
        </div>
      ),
    },
    {
      key: 'employeesCount',
      header: 'عدد الكادر',
      mobilePriority: 'hide',
      render: (item) => <span className="num-tabular font-semibold">{item.lines.length} موظف</span>,
    },
    {
      key: 'totalNetPay',
      header: 'صافي المسير',
      sortable: true,
      align: 'left',
      mobilePriority: 2,
      render: (item) => <MoneyText amount={item.totalNetPay} size="md" tone="primary" />,
    },
    {
      key: 'paidFrom',
      header: 'مصدر الصرف',
      mobilePriority: 'status',
      render: (item) => (
        <StatusBadge variant={item.paidFrom === '102' ? 'teal' : 'success'} size="sm">
          {item.paidFrom === '102' ? 'تحويل مصرفي' : 'صندوق النقد'}
        </StatusBadge>
      ),
    },
  ];

  const getRunActions = (item: PayrollRun): RowAction<PayrollRun>[] => [
    {
      key: 'print',
      label: 'معاينة وطباعة المسير',
      icon: <Printer className="w-4 h-4" strokeWidth={1.75} />,
      onClick: () => setRunToPrint(item),
    },
  ];

  const profileColumns: Column<EmployeePayrollProfile>[] = [
    {
      key: 'employeeName',
      header: 'الموظف',
      sortable: true,
      mobilePriority: 1,
      searchValue: (item) => `${item.employeeName} ${item.roleTitle}`,
      render: (item) => (
        <div>
          <span className="font-semibold text-[var(--color-ink)] block">{item.employeeName}</span>
          <span className="text-[14px] text-[var(--color-muted)]">{item.roleTitle}</span>
        </div>
      ),
    },
    {
      key: 'baseSalary',
      header: AR_STRINGS.payroll.baseSalary,
      align: 'left',
      mobilePriority: 2,
      render: (item) => <MoneyText amount={item.baseSalary} size="sm" />,
    },
    {
      key: 'defaultBonuses',
      header: 'مكافآت افتراضية',
      align: 'left',
      mobilePriority: 'hide',
      render: (item) => <MoneyText amount={item.defaultBonuses} size="sm" tone="success" />,
    },
    {
      key: 'defaultDeductions',
      header: 'سلف واستقطاعات',
      align: 'left',
      mobilePriority: 'hide',
      render: (item) => (
        <MoneyText
          amount={item.defaultAdvances + item.defaultDeductions}
          size="sm"
          tone="warning"
        />
      ),
    },
    {
      key: 'active',
      header: 'الحالة',
      mobilePriority: 'status',
      render: (item) => (
        <StatusBadge variant={item.active ? 'success' : 'neutral'} size="sm">
          {item.active ? 'نشط' : 'موقوف'}
        </StatusBadge>
      ),
    },
  ];

  const getProfileActions = (item: EmployeePayrollProfile): RowAction<EmployeePayrollProfile>[] => [
    {
      key: 'edit',
      label: 'تعديل الراتب والمخصصات',
      icon: <Edit3 className="w-4 h-4" strokeWidth={1.75} />,
      onClick: () => openEditProfileModal(item),
    },
  ];

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--color-line)]">
        <div>
          <h1 className="clinical-heading-1">{AR_STRINGS.payroll.title}</h1>
          <p className="text-[14px] text-[var(--color-muted)] mt-1 clinical-prose">
            {AR_STRINGS.payroll.subtitle}
          </p>
        </div>

        <Button
          variant="secondary"
          onClick={openNewProfileModal}
          leftIcon={<Plus className="w-5 h-5" strokeWidth={1.75} />}
        >
          {AR_STRINGS.payroll.addProfile}
        </Button>
      </div>

      <Tabs
        tabs={[
          {
            key: 'run',
            label: AR_STRINGS.payroll.runTab,
            icon: <Wallet className="w-5 h-5" strokeWidth={1.75} />,
          },
          {
            key: 'history',
            label: AR_STRINGS.payroll.historyTab,
            icon: <FileText className="w-5 h-5" strokeWidth={1.75} />,
            count: runs.length,
          },
          {
            key: 'profiles',
            label: AR_STRINGS.payroll.profilesTab,
            icon: <Users className="w-5 h-5" strokeWidth={1.75} />,
            count: profiles.length,
          },
        ]}
        activeKey={activeTab}
        onChange={(k) => setActiveTab(k as PayrollTab)}
      />

      {loadError ? (
        <div
          role="alert"
          className="clinical-card p-6 border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)]/40 flex items-center justify-between gap-4"
        >
          <span className="text-[14px] font-semibold text-[var(--color-danger-ink)]">
            {loadError}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={loadData}
            leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
          >
            إعادة المحاولة
          </Button>
        </div>
      ) : loading ? (
        <TableSkeleton rows={6} />
      ) : activeTab === 'run' ? (
        <div className="space-y-6">
          {/* Summary KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <KpiTile
              title="الرواتب الأساسية"
              value={<MoneyText amount={runSummary.totalBaseSalary} size="lg" />}
              variant="slate"
            />
            <KpiTile
              title="المكافآت والحوافز"
              value={<MoneyText amount={runSummary.totalBonuses} size="lg" tone="success" />}
              variant="success"
            />
            <KpiTile
              title="السلف والاستقطاعات"
              value={
                <MoneyText
                  amount={runSummary.totalAdvances + runSummary.totalDeductions}
                  size="lg"
                  tone="warning"
                />
              }
              variant="amber"
            />
            <KpiTile
              title="صافي المستحق للصرف"
              value={<MoneyText amount={runSummary.totalNetPay} size="xl" tone="primary" />}
              variant="teal"
            />
          </div>

          {/* Month & Payment Source Controls */}
          <section className="clinical-card p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Input
                label="شهر المسير (YYYY-MM)"
                type="month"
                value={monthKey}
                onChange={(e) => {
                  setMonthKey(e.target.value);
                  setRunError(null);
                }}
              />
              <Input
                label={isSimple ? 'تاريخ الصرف' : 'تاريخ الترحيل'}
                type="date"
                value={runDate}
                onChange={(e) => setRunDate(e.target.value)}
              />
              <div className="space-y-1.5">
                <span className="block text-[14px] font-semibold text-[var(--color-ink)]">
                  مصدر الصرف المالي
                </span>
                <SegmentedControl
                  ariaLabel="مصدر صرف الرواتب"
                  value={paidFrom}
                  onChange={(v) => setPaidFrom(v as '101' | '102')}
                  options={[
                    { value: '101', label: isSimple ? 'الصندوق' : 'صندوق النقد (101)' },
                    { value: '102', label: isSimple ? 'المصرف' : 'المصرف (102)' },
                  ]}
                />
              </div>
            </div>

            {existingRunForMonth && (
              <div
                role="status"
                className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-success-bg)] border border-[var(--color-success-border)] text-[14px] text-[var(--color-success-ink)] flex items-center gap-2.5"
              >
                <CheckCircle2 className="w-5 h-5 shrink-0" strokeWidth={1.75} />
                <span>
                  تم حفظ وصرف رواتب شهر <span className="num-tabular font-bold">{monthKey}</span>{' '}
                  مسبقاً بقيمة {formatWesternInt(existingRunForMonth.totalNetPay)} د.ع. يمكنك معاينته من
                  تبويب سجل مسيرات الرواتب.
                </span>
              </div>
            )}

            {runError && (
              <div
                role="alert"
                className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] text-[14px] text-[var(--color-danger-ink)] flex items-center gap-2"
              >
                <AlertTriangle className="w-5 h-5 shrink-0" strokeWidth={1.75} />
                <span>{runError}</span>
              </div>
            )}
          </section>

          {/* Editable Payroll Sheet */}
          {activeProfiles.length === 0 ? (
            <EmptyState
              icon={<Users className="w-7 h-7" strokeWidth={1.75} />}
              title="لا يوجد موظفون نشطون في قائمة الرواتب"
              description="أضف ملف راتب واحد على الأقل لتتمكن من احتساب وصرف المسير الشهري."
              actionLabel={AR_STRINGS.payroll.addProfile}
              onAction={openNewProfileModal}
            />
          ) : (
            <section className="clinical-card overflow-hidden">
              <div className="px-5 py-4 border-b border-[var(--color-line)] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="clinical-heading-3">كشف احتساب رواتب شهر {monthKey}</h2>
                  <p className="text-[14px] text-[var(--color-muted)]">
                    {isSimple
                      ? 'عدّل المكافآت أو السلف أو الاستقطاعات لكل موظف قبل الحفظ والصرف.'
                      : 'عدّل المكافآت أو السلف أو الاستقطاعات لكل موظف قبل ترحيل القيد المحاسبي.'}
                  </p>
                </div>
                <Button
                  variant="primary"
                  onClick={handleRunMonthlyPayroll}
                  isLoading={submittingRun}
                  disabled={!!existingRunForMonth}
                  leftIcon={<CalendarCheck className="w-5 h-5" strokeWidth={1.75} />}
                >
                  {AR_STRINGS.payroll.runNow}
                </Button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-right text-[14px]">
                  <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] text-[var(--color-muted)]">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        الموظف
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold min-w-[140px]">
                        {AR_STRINGS.payroll.baseSalary}
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold min-w-[140px]">
                        {AR_STRINGS.payroll.bonuses}
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold min-w-[140px]">
                        {AR_STRINGS.payroll.advances}
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold min-w-[140px]">
                        {AR_STRINGS.payroll.deductions}
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold text-left">
                        {AR_STRINGS.payroll.netPay}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]">
                    {activeProfiles.map((prof, idx) => {
                      const line = computedLines[idx];
                      const ov = overrides[prof.id] || {
                        baseSalary: prof.baseSalary,
                        bonuses: prof.defaultBonuses,
                        advances: prof.defaultAdvances,
                        deductions: prof.defaultDeductions,
                      };
                      const updateField = (field: keyof LineOverride, val: number) => {
                        setOverrides((prev) => ({
                          ...prev,
                          [prof.id]: { ...ov, [field]: val },
                        }));
                      };
                      return (
                        <tr key={prof.id}>
                          <td className="px-4 py-3">
                            <span className="font-semibold text-[var(--color-ink)] block">
                              {prof.employeeName}
                            </span>
                            <span className="text-[13px] text-[var(--color-muted)]">
                              {prof.roleTitle}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <MoneyInput
                              aria-label={`الراتب الأساسي ${prof.employeeName}`}
                              value={ov.baseSalary}
                              onChangeValue={(v) => updateField('baseSalary', v)}
                            />
                          </td>
                          <td className="px-4 py-3">
                            <MoneyInput
                              aria-label={`مكافآت ${prof.employeeName}`}
                              value={ov.bonuses}
                              onChangeValue={(v) => updateField('bonuses', v)}
                            />
                          </td>
                          <td className="px-4 py-3">
                            <MoneyInput
                              aria-label={`سلف ${prof.employeeName}`}
                              value={ov.advances}
                              onChangeValue={(v) => updateField('advances', v)}
                            />
                          </td>
                          <td className="px-4 py-3">
                            <MoneyInput
                              aria-label={`استقطاعات ${prof.employeeName}`}
                              value={ov.deductions}
                              onChangeValue={(v) => updateField('deductions', v)}
                            />
                          </td>
                          <td className="px-4 py-3 text-left">
                            <MoneyText amount={line?.netPay || 0} size="md" tone="primary" />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="p-4 bg-[var(--color-surface-subtle)] border-t border-[var(--color-line)] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div className="flex-1 max-w-md">
                  <Input
                    label="ملاحظات مسير الرواتب (اختياري)"
                    placeholder="مثال: رواتب كادر المكتب مع حوافز الجرد الشهري"
                    value={runNotes}
                    onChange={(e) => setRunNotes(e.target.value)}
                  />
                </div>
                <div className="flex items-center gap-4">
                  <div className="text-left">
                    <span className="text-[13px] text-[var(--color-muted)] block">
                      {isSimple
                        ? `إجمالي الرواتب المصروفة من ${paidFrom === '101' ? 'الصندوق' : 'المصرف'}`
                        : `الإجمالي المرحّل (من ح/ 503 إلى ح/ ${paidFrom})`}
                    </span>
                    <MoneyText amount={runSummary.totalNetPay} size="xl" tone="primary" />
                  </div>
                  <Button
                    variant="primary"
                    onClick={handleRunMonthlyPayroll}
                    isLoading={submittingRun}
                    disabled={!!existingRunForMonth}
                  >
                    {AR_STRINGS.payroll.runNow}
                  </Button>
                </div>
              </div>
            </section>
          )}
        </div>
      ) : activeTab === 'history' ? (
        <DataTable<PayrollRun>
          title="سجل مسيرات الرواتب المعتمدة"
          columns={runHistoryColumns}
          data={runs}
          keyExtractor={(item) => item.id}
          exportFileName="payroll_runs"
          rowActions={getRunActions}
          onOpenFullPage={(item) => setRunToPrint(item)}
          emptyTitle="لا توجد مسيرات رواتب محفوظة"
          emptyDescription="انتقل إلى تبويب مسير الشهر لاحتساب وصرف رواتب الشهر الحالي."
          emptyActionLabel="الذهاب إلى مسير الشهر"
          onEmptyAction={() => setActiveTab('run')}
        />
      ) : (
        <DataTable<EmployeePayrollProfile>
          title="ملفات رواتب الكادر"
          columns={profileColumns}
          data={profiles}
          keyExtractor={(item) => item.id}
          rowActions={getProfileActions}
          emptyTitle="لا توجد ملفات رواتب مسجلة"
          emptyDescription="أضف بيانات رواتب الموظفين لتظهر في المسير الشهري."
          emptyActionLabel={AR_STRINGS.payroll.addProfile}
          onEmptyAction={openNewProfileModal}
        />
      )}

      {/* Add/Edit Employee Payroll Profile Modal */}
      <Modal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        title={editingProfileId ? 'تعديل ملف راتب الموظف' : AR_STRINGS.payroll.addProfile}
      >
        <form onSubmit={handleSaveProfile} className="space-y-4">
          {profileFormErr && (
            <div
              role="alert"
              className="p-3 bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] rounded-[var(--radius-control)] text-[14px] text-[var(--color-danger-ink)]"
            >
              {profileFormErr}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="اسم الموظف"
              value={profName}
              onChange={(e) => setProfName(e.target.value)}
              required
            />
            <Input
              label="المسمى الوظيفي"
              value={profRole}
              onChange={(e) => setProfRole(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <MoneyInput
              label={AR_STRINGS.payroll.baseSalary}
              value={profSalary}
              onChangeValue={setProfSalary}
            />
            <MoneyInput
              label="مكافآت افتراضية"
              value={profBonuses}
              onChangeValue={setProfBonuses}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <MoneyInput
              label="سلف افتراضية"
              value={profAdvances}
              onChangeValue={setProfAdvances}
            />
            <MoneyInput
              label="استقطاعات افتراضية"
              value={profDeductions}
              onChangeValue={setProfDeductions}
            />
          </div>

          <label className="flex items-center gap-2.5 text-[14px] text-[var(--color-ink)] cursor-pointer min-h-[44px]">
            <input
              type="checkbox"
              checked={profActive}
              onChange={(e) => setProfActive(e.target.checked)}
              className="w-4 h-4 accent-[var(--color-primary)]"
            />
            <span>الموظف نشط ومشمول في المسير الشهري</span>
          </label>

          <div className="flex justify-end gap-3 pt-4 border-t border-[var(--color-line)]">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsProfileModalOpen(false)}
              disabled={savingProfile}
            >
              {AR_STRINGS.common.back}
            </Button>
            <Button type="submit" variant="primary" isLoading={savingProfile}>
              {AR_STRINGS.payroll.saveProfile}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Printable Payroll Slip Modal */}
      <Modal
        isOpen={!!runToPrint}
        onClose={() => setRunToPrint(null)}
        title={`كشف مسير الرواتب — ${runToPrint?.monthKey || ''}`}
        maxWidth="xl"
      >
        {runToPrint && (
          <div className="space-y-4">
            <div className="flex items-center justify-between p-3 bg-[var(--color-primary-soft)] border border-[var(--color-primary)] rounded-[var(--radius-control)] text-[14px] text-[var(--color-primary-strong)]">
              <span>كشف رواتب رسمي منسق للطباعة باللغة العربية A4.</span>
              <Button
                variant="primary"
                size="sm"
                onClick={() => window.print()}
                leftIcon={<Printer className="w-4 h-4" strokeWidth={1.75} />}
              >
                طباعة الآن
              </Button>
            </div>

            <div
              id="printable-section"
              className="p-8 bg-white border border-[var(--color-line)] rounded-[var(--radius-control)] text-[var(--color-ink)] space-y-6"
              dir="rtl"
              lang="ar"
            >
              <div className="flex items-center justify-between border-b-2 border-[var(--color-ink)] pb-4">
                <div>
                  <h1 className="text-[20px] font-bold">{office?.name || 'مكتب المستلزمات الطبية'}</h1>
                  <p className="text-[14px] text-[var(--color-muted)] mt-1">
                    {office?.city || 'بغداد'} | هاتف:{' '}
                    <span className="num-tabular">{office?.phone}</span>
                  </p>
                </div>
                <div className="text-left text-[14px]">
                  <div className="font-bold">كشف صرف الرواتب الشهرية</div>
                  <div className="font-semibold text-[var(--color-primary-strong)] num-tabular">
                    الشهر: {runToPrint.monthKey}
                  </div>
                  <div className="text-[var(--color-muted)] num-tabular">
                    التاريخ: {runToPrint.date.slice(0, 10)}
                  </div>
                </div>
              </div>

              <table className="w-full text-right text-[14px] border border-[var(--color-line)]">
                <thead className="bg-[var(--color-surface-subtle)] border-b border-[var(--color-line)] font-bold">
                  <tr>
                    <th scope="col" className="p-2.5 border-l border-[var(--color-line)]">
                      الموظف
                    </th>
                    <th scope="col" className="p-2.5 border-l border-[var(--color-line)] text-left">
                      الأساسي
                    </th>
                    <th scope="col" className="p-2.5 border-l border-[var(--color-line)] text-left">
                      المكافآت
                    </th>
                    <th scope="col" className="p-2.5 border-l border-[var(--color-line)] text-left">
                      السلف
                    </th>
                    <th scope="col" className="p-2.5 border-l border-[var(--color-line)] text-left">
                      الاستقطاعات
                    </th>
                    <th scope="col" className="p-2.5 text-left">
                      الصافي (د.ع)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]">
                  {runToPrint.lines.map((l) => (
                    <tr key={l.profileId}>
                      <td className="p-2.5 border-l border-[var(--color-line)]">
                        <span className="font-semibold block">{l.employeeName}</span>
                        <span className="text-[12px] text-[var(--color-muted)]">{l.roleTitle}</span>
                      </td>
                      <td className="p-2.5 border-l border-[var(--color-line)] text-left num-tabular">
                        {formatWesternInt(l.baseSalary)}
                      </td>
                      <td className="p-2.5 border-l border-[var(--color-line)] text-left num-tabular">
                        {formatWesternInt(l.bonuses)}
                      </td>
                      <td className="p-2.5 border-l border-[var(--color-line)] text-left num-tabular">
                        {formatWesternInt(l.advances)}
                      </td>
                      <td className="p-2.5 border-l border-[var(--color-line)] text-left num-tabular">
                        {formatWesternInt(l.deductions)}
                      </td>
                      <td className="p-2.5 text-left font-bold num-tabular">
                        {formatWesternInt(l.netPay)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-[var(--color-surface-subtle)] border-t-2 border-[var(--color-ink)] font-bold">
                  <tr>
                    <td className="p-2.5 border-l border-[var(--color-line)]">الإجمالي</td>
                    <td className="p-2.5 border-l border-[var(--color-line)] text-left num-tabular">
                      {formatWesternInt(runToPrint.totalBaseSalary)}
                    </td>
                    <td className="p-2.5 border-l border-[var(--color-line)] text-left num-tabular">
                      {formatWesternInt(runToPrint.totalBonuses)}
                    </td>
                    <td className="p-2.5 border-l border-[var(--color-line)] text-left num-tabular">
                      {formatWesternInt(runToPrint.totalAdvances)}
                    </td>
                    <td className="p-2.5 border-l border-[var(--color-line)] text-left num-tabular">
                      {formatWesternInt(runToPrint.totalDeductions)}
                    </td>
                    <td className="p-2.5 text-left num-tabular">
                      {formatWesternInt(runToPrint.totalNetPay)} د.ع
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <Button variant="secondary" onClick={() => setRunToPrint(null)}>
                {AR_STRINGS.common.back}
              </Button>
              <Button
                variant="primary"
                onClick={() => window.print()}
                leftIcon={<Printer className="w-4 h-4" strokeWidth={1.75} />}
              >
                طباعة
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
