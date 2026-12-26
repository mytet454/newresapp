/**
 * src/ui/pages/Expenses.tsx
 * Clinical Ledger Expenses & Payments Screen:
 * - Consumes NavigationIntent (subTab: 'expenses' | 'payments', action: 'new_expense' | 'new_receipt' | 'new_payout')
 * - Unified List Pattern with date range filtering, Drawer preview, ⋮ menu
 * - Uses MoneyInput, SearchableSelect, SegmentedControl, and StatusBadge
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Banknote, CalendarClock, ChevronDown, ChevronUp, DollarSign, PauseCircle, PlayCircle, Plus, Repeat, Users } from 'lucide-react';
import { Expense, InstallmentPlan, Party, Payment, RecurringExpense } from '../../domain/types';
import { getMonthKey, getTodayYmd } from '../../domain/advancedAccounting';
import {
  buildExpenseConsequence,
  buildPaymentConsequence,
  detectDateDistanceWarning,
  formatIqd,
} from '../../domain/simpleMode';
import { services } from '../../services';
import { secureRandomId } from '../../utils/random';
import { useAuth } from '../context/AuthContext';
import { useNavigationIntent } from '../context/NavigationIntentContext';
import { useToast } from '../context/ToastContext';
import { useUiMode } from '../context/UiModeContext';
import { AR_STRINGS } from '../strings/ar';
import { MoneyText } from '../utils/formatMoney';
import { Button } from '../components/Button';
import { ConsequenceBox } from '../components/ConsequenceBox';
import { Column, DataTable } from '../components/DataTable';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { MoneyInput } from '../components/MoneyInput';
import { PageHeader } from '../components/PageHeader';
import { InlineErrorCard } from '../components/PageStateCards';
import { SearchableSelect } from '../components/SearchableSelect';
import { SegmentedControl } from '../components/SegmentedControl';
import { Select } from '../components/Select';
import { TableSkeleton } from '../components/Skeletons';
import { StatusBadge } from '../components/StatusBadge';
import { Tabs } from '../components/Tabs';
import { CategoryChips, QuickAmountChips } from '../components/QuickAmountChips';
import { Payroll } from './Payroll';

const EXPENSE_CHIPS = [
  { chip: 'إيجار', category: 'مصاريف إيجار المستودعات', accountCode: '502' },
  { chip: 'كهرباء', category: 'مصاريف كهرباء ومولدات', accountCode: '505' },
  { chip: 'إنترنت', category: 'مصاريف إنترنت واتصالات', accountCode: '502' },
  { chip: 'نقل وتوصيل', category: 'مصاريف نقل وتوزيع وتفريغ', accountCode: '504' },
  { chip: 'صيانة', category: 'مصاريف صيانة وتشغيل عامة', accountCode: '502' },
];

const QUICK_AMOUNTS = [25000, 50000, 100000, 250000, 500000];

function makeClientOpId(prefix: string): string {
  return secureRandomId(prefix, '', 6);
}

export const Expenses: React.FC = () => {
  const { user } = useAuth();
  const { intent, consumeIntent, navigateWithIntent } = useNavigationIntent();
  const { showToast } = useToast();
  const { isSimple } = useUiMode();

  const canViewPayroll =
    user?.role === 'owner' || user?.role === 'accountant' || user?.role === 'external_accountant';

  const [activeTab, setActiveTab] = useState<
    'payments' | 'expenses' | 'installments' | 'payroll' | 'recurring'
  >('payments');
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [recurringList, setRecurringList] = useState<RecurringExpense[]>([]);
  const [installmentPlans, setInstallmentPlans] = useState<InstallmentPlan[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState<boolean>(false);
  const [expCategory, setExpCategory] = useState<string>('مصاريف إيجار المستودعات');
  const [expAmount, setExpAmount] = useState<number>(0);
  const [expPaidFrom, setExpPaidFrom] = useState<string>('cash');
  const [expDate, setExpDate] = useState<string>(getTodayYmd());
  const [expMemo, setExpMemo] = useState<string>('');
  const [expExtraOpen, setExpExtraOpen] = useState<boolean>(false);
  const [expWarningConfirmed, setExpWarningConfirmed] = useState<boolean>(false);
  const [expFieldErrors, setExpFieldErrors] = useState<{ amount?: string }>({});

  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState<boolean>(false);
  const [payPartyId, setPayPartyId] = useState<string>('');
  const [payPartyBalance, setPayPartyBalance] = useState<number | null>(null);
  const [payDirection, setPayDirection] = useState<'in' | 'out'>('in');
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payMethod, setPayMethod] = useState<'cash' | 'transfer'>('cash');
  const [payDate, setPayDate] = useState<string>(getTodayYmd());
  const [payMemo, setPayMemo] = useState<string>('');
  const [payExtraOpen, setPayExtraOpen] = useState<boolean>(false);
  const [payWarningConfirmed, setPayWarningConfirmed] = useState<boolean>(false);
  const [payFieldErrors, setPayFieldErrors] = useState<{ partyId?: string; amount?: string }>({});

  // Recurring Expense Modal
  const [isRecurringModalOpen, setIsRecurringModalOpen] = useState<boolean>(false);
  const [recTitle, setRecTitle] = useState<string>('');
  const [recCategory, setRecCategory] = useState<string>('مصاريف إيجار المستودعات');
  const [recAccountCode, setRecAccountCode] = useState<string>('502');
  const [recAmount, setRecAmount] = useState<number>(0);
  const [recPaidFrom, setRecPaidFrom] = useState<'cash' | 'bank'>('cash');
  const [recDay, setRecDay] = useState<number>(5);
  const [recMemo, setRecMemo] = useState<string>('');
  const [runningRecurring, setRunningRecurring] = useState<boolean>(false);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);

  const expSavingLockRef = useRef(false);
  const expOpIdRef = useRef<string>(makeClientOpId('op_exp'));
  const paySavingLockRef = useRef(false);
  const payOpIdRef = useRef<string>(makeClientOpId('op_pay'));

  const validateExpAmount = (val: number) =>
    !val || val <= 0
      ? 'مبلغ المصروف غير صحيح لأن القيمة يجب أن تفوق الصفر. أدخل المبلغ بالدينار العراقي.'
      : undefined;

  const validatePayParty = (val: string) =>
    !val
      ? 'الطرف غير محدد لأنه مطلوب لربط السند بالحساب. اختر العميل أو المورد من القائمة.'
      : undefined;

  const validatePayAmount = (val: number) =>
    !val || val <= 0
      ? 'مبلغ السند غير صحيح لأن القيمة يجب أن تفوق الصفر. أدخل المبلغ بالدينار العراقي.'
      : undefined;

  const loadData = async () => {
    if (!user) return;
    try {
      setLoading(true);
      setLoadError(null);
      const [expData, payData, partData, recData, instData] = await Promise.all([
        services.getExpenses(user),
        services.getPayments(user),
        services.getParties(user),
        services.getRecurringExpenses(user),
        services.getInstallmentPlans(user).catch(() => [] as InstallmentPlan[]),
      ]);
      setExpenses(expData);
      setPayments(payData);
      setParties(partData);
      setRecurringList(recData);
      setInstallmentPlans(instData);
    } catch (err: any) {
      setLoadError(
        err.message ||
          'تعذر تحميل سجل المصاريف والسندات بسبب خطأ في الاتصال بالبيانات. اضغط على إعادة المحاولة.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [user, activeTab]);

  useEffect(() => {
    if (!user || !isPaymentModalOpen || !payPartyId) {
      setPayPartyBalance(null);
      return;
    }
    let cancelled = false;
    services
      .getPartyStatement(user, payPartyId)
      .then((stmt) => {
        if (!cancelled) {
          setPayPartyBalance(Math.max(0, Math.round(stmt.balance || 0)));
        }
      })
      .catch(() => {
        if (!cancelled) setPayPartyBalance(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user, isPaymentModalOpen, payPartyId]);

  const openExpenseModal = () => {
    expOpIdRef.current = makeClientOpId('op_exp');
    setFormError(null);
    setExpFieldErrors({});
    setExpDate(getTodayYmd());
    setExpExtraOpen(false);
    setExpWarningConfirmed(false);
    setIsExpenseModalOpen(true);
  };

  const openPaymentModal = (direction: 'in' | 'out') => {
    payOpIdRef.current = makeClientOpId('op_pay');
    setPayDirection(direction);
    setPayPartyId('');
    setPayPartyBalance(null);
    setPayDate(getTodayYmd());
    setPayExtraOpen(false);
    setPayWarningConfirmed(false);
    setFormError(null);
    setPayFieldErrors({});
    setIsPaymentModalOpen(true);
  };

  useEffect(() => {
    if (!intent || intent.target !== 'expenses') return;
    const consumed = consumeIntent('expenses');
    if (!consumed) return;

    if (
      consumed.subTab === 'payments' ||
      consumed.subTab === 'expenses' ||
      consumed.subTab === 'installments' ||
      consumed.subTab === 'payroll' ||
      consumed.subTab === 'recurring'
    ) {
      setActiveTab(consumed.subTab);
    }

    if (consumed.action === 'new_expense') {
      setActiveTab('expenses');
      openExpenseModal();
    } else if (consumed.action === 'new_receipt') {
      setActiveTab('payments');
      openPaymentModal('in');
    } else if (consumed.action === 'new_payout') {
      setActiveTab('payments');
      openPaymentModal('out');
    }
  }, [intent, consumeIntent]);

  const expDateWarning = useMemo(
    () => detectDateDistanceWarning(expDate, getTodayYmd()),
    [expDate]
  );

  const payDateWarning = useMemo(
    () => detectDateDistanceWarning(payDate, getTodayYmd()),
    [payDate]
  );

  const selectedPayPartyName = useMemo(
    () => parties.find((p) => p.id === payPartyId)?.name || '',
    [parties, payPartyId]
  );

  const expAccountCode = useMemo(() => {
    return EXPENSE_CHIPS.find((c) => c.category === expCategory)?.accountCode || '502';
  }, [expCategory]);

  const expConsequence = useMemo(
    () =>
      buildExpenseConsequence({
        categoryName: expCategory,
        amount: expAmount,
        paidFromCode: expPaidFrom === 'bank' ? '102' : '101',
        expenseAccountCode: expAccountCode,
      }),
    [expCategory, expAmount, expPaidFrom, expAccountCode]
  );

  const payConsequence = useMemo(
    () =>
      buildPaymentConsequence({
        direction: payDirection,
        partyName: selectedPayPartyName,
        amount: payAmount,
        method: payMethod,
        currentBalance: payPartyBalance !== null ? payPartyBalance : undefined,
      }),
    [payDirection, selectedPayPartyName, payAmount, payMethod, payPartyBalance]
  );

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || expSavingLockRef.current || submitting) return;
    setFormError(null);

    const amountErr = validateExpAmount(expAmount);
    setExpFieldErrors({ amount: amountErr });
    if (amountErr) {
      setFormError(amountErr);
      return;
    }

    if (expDateWarning && !expWarningConfirmed) {
      setFormError('التاريخ المختار بعيد عن اليوم. فعّل خيار "متأكد، احفظ" للمتابعة.');
      return;
    }

    expSavingLockRef.current = true;
    try {
      setSubmitting(true);
      await services.createExpense(user, {
        category: expCategory,
        amount: expAmount,
        date: expDate ? new Date(`${expDate}T12:00:00.000Z`).toISOString() : new Date().toISOString(),
        paidFrom: expPaidFrom === 'bank' ? 'bank' : 'cash',
        memo: expMemo.trim(),
        clientOpId: expOpIdRef.current,
      });

      showToast(AR_STRINGS.expenses.createdSuccess, 'success');
      expOpIdRef.current = makeClientOpId('op_exp');
      setIsExpenseModalOpen(false);
      setExpAmount(0);
      setExpMemo('');
      setExpWarningConfirmed(false);
      setExpFieldErrors({});
      loadData();
    } catch (err: any) {
      setFormError(err.message || 'تعذر حفظ المصروف. تحقق من البيانات وأعد المحاولة.');
    } finally {
      expSavingLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleCreatePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || paySavingLockRef.current || submitting) return;
    setFormError(null);

    const partyErr = validatePayParty(payPartyId);
    const amountErr = validatePayAmount(payAmount);
    setPayFieldErrors({ partyId: partyErr, amount: amountErr });
    if (partyErr || amountErr) {
      setFormError(partyErr || amountErr || null);
      return;
    }

    if (payDateWarning && !payWarningConfirmed) {
      setFormError('التاريخ المختار بعيد عن اليوم. فعّل خيار "متأكد، احفظ" للمتابعة.');
      return;
    }

    paySavingLockRef.current = true;
    try {
      setSubmitting(true);
      await services.createPayment(user, {
        partyId: payPartyId,
        direction: payDirection,
        amount: payAmount,
        method: payMethod,
        date: payDate ? new Date(`${payDate}T12:00:00.000Z`).toISOString() : new Date().toISOString(),
        memo: payMemo.trim(),
        clientOpId: payOpIdRef.current,
      });

      showToast(AR_STRINGS.payments.createdSuccess, 'success');
      payOpIdRef.current = makeClientOpId('op_pay');
      setIsPaymentModalOpen(false);
      setPayAmount(0);
      setPayMemo('');
      setPayWarningConfirmed(false);
      setPayFieldErrors({});
      loadData();
    } catch (err: any) {
      setFormError(err.message || 'تعذر حفظ السند. تحقق من البيانات وأعد المحاولة.');
    } finally {
      paySavingLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleCreateRecurring = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setFormError(null);
    if (!recTitle.trim()) {
      setFormError('عنوان المصروف المتكرر مطلوب.');
      return;
    }
    if (!recAmount || recAmount <= 0) {
      setFormError('مبلغ المصروف المتكرر يجب أن يكون أكبر من صفر.');
      return;
    }
    try {
      setSubmitting(true);
      await services.createRecurringExpense(user, {
        title: recTitle.trim(),
        category: recCategory,
        accountCode: recAccountCode,
        amount: recAmount,
        paidFrom: recPaidFrom,
        dayOfMonth: recDay,
        memo: recMemo.trim() || undefined,
      });
      showToast('تم حفظ المصروف الثابت المتكرر بنجاح', 'success');
      setIsRecurringModalOpen(false);
      setRecTitle('');
      setRecAmount(0);
      setRecMemo('');
      loadData();
    } catch (err: any) {
      setFormError(err.message || 'تعذر حفظ المصروف المتكرر.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRunRecurringNow = async () => {
    if (!user) return;
    try {
      setRunningRecurring(true);
      const res = await services.runDueRecurringExpenses(user);
      if (res.postedCount > 0) {
        showToast(
          `تم تسجيل ${res.postedCount} مصاريف ثابتة لشهر ${res.monthKey} في السجل والأرباح والخسائر.`,
          'success'
        );
      } else {
        showToast(AR_STRINGS.recurringExpenses.noDueNotice, 'info');
      }
      loadData();
    } catch (err: any) {
      showToast(err.message || 'تعذر تشغيل المصاريف المتكررة.', 'error');
    } finally {
      setRunningRecurring(false);
    }
  };

  const currentMonthKey = getMonthKey();

  const expenseColumns: Column<Expense>[] = [
    {
      key: 'category',
      header: AR_STRINGS.expenses.category,
      mobilePriority: 1,
      searchValue: (item) => `${item.category} ${item.memo || ''}`,
      render: (item) => (
        <div>
          <span className="font-semibold text-[var(--color-ink)] block">{item.category}</span>
          {item.memo && (
            <span className="text-[14px] text-[var(--color-muted)]">{item.memo}</span>
          )}
        </div>
      ),
    },
    {
      key: 'date',
      header: AR_STRINGS.expenses.date,
      sortable: true,
      mobilePriority: 'hide',
      render: (item) => (
        <span className="num-tabular text-[14px] text-[var(--color-muted)]">
          {new Date(item.date).toLocaleDateString('ar-IQ')}
        </span>
      ),
    },
    {
      key: 'amount',
      header: AR_STRINGS.expenses.amount,
      sortable: true,
      align: 'left',
      mobilePriority: 2,
      render: (item) => <MoneyText amount={item.amount} size="md" />,
    },
    {
      key: 'paidFrom',
      header: AR_STRINGS.expenses.paidFrom,
      mobilePriority: 'status',
      render: (item) => (
        <StatusBadge variant={item.paidFrom === 'bank' ? 'teal' : 'neutral'} size="sm">
          {item.paidFrom === 'bank' ? 'تحويل مصرفي' : 'صندوق النقد'}
        </StatusBadge>
      ),
    },
  ];

  const paymentColumns: Column<Payment>[] = [
    {
      key: 'partyId',
      header: AR_STRINGS.payments.party,
      mobilePriority: 1,
      searchValue: (item) =>
        `${parties.find((p) => p.id === item.partyId)?.name || item.partyId} ${item.memo || ''}`,
      render: (item) => (
        <div>
          <span className="font-semibold text-[var(--color-ink)] block">
            {parties.find((p) => p.id === item.partyId)?.name || item.partyId}
          </span>
          <span className="text-[14px] text-[var(--color-muted)] num-tabular">
            {new Date(item.date).toLocaleDateString('ar-IQ')}
          </span>
        </div>
      ),
    },
    {
      key: 'direction',
      header: 'نوع السند',
      mobilePriority: 'status',
      render: (item) => (
        <StatusBadge variant={item.direction === 'in' ? 'success' : 'warning'} size="sm">
          {item.direction === 'in' ? 'سند قبض' : 'سند دفع'}
        </StatusBadge>
      ),
    },
    {
      key: 'amount',
      header: AR_STRINGS.payments.amount,
      sortable: true,
      align: 'left',
      mobilePriority: 2,
      render: (item) => <MoneyText amount={item.amount} size="md" />,
    },
    {
      key: 'method',
      header: AR_STRINGS.payments.method,
      mobilePriority: 'hide',
      render: (item) => (
        <span className="text-[14px] text-[var(--color-muted)]">
          {item.method === 'cash' ? 'نقداً' : 'تحويل مصرفي'}
        </span>
      ),
    },
  ];

  const recurringColumns: Column<RecurringExpense>[] = [
    {
      key: 'title',
      header: 'المصروف الثابت',
      mobilePriority: 1,
      searchValue: (item) => `${item.title} ${item.category}`,
      render: (item) => (
        <div>
          <span className="font-semibold text-[var(--color-ink)] block">{item.title}</span>
          <span className="text-[14px] text-[var(--color-muted)]">
            {item.category} · اليوم <span className="num-tabular">{item.dayOfMonth}</span> شهرياً
          </span>
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'المبلغ الشهري',
      align: 'left',
      mobilePriority: 2,
      render: (item) => <MoneyText amount={item.amount} size="md" />,
    },
    {
      key: 'postedMonths',
      header: `حالة شهر ${currentMonthKey}`,
      mobilePriority: 'status',
      render: (item) => {
        const postedThisMonth =
          item.lastPostedMonth === currentMonthKey ||
          (item.postedMonths || []).includes(currentMonthKey);
        if (!item.active) {
          return (
            <StatusBadge variant="neutral" size="sm">
              متوقف مؤقتاً
            </StatusBadge>
          );
        }
        return postedThisMonth ? (
          <StatusBadge variant="success" size="sm">
            {isSimple ? `مسجل (${currentMonthKey})` : `مرحّل (${currentMonthKey})`}
          </StatusBadge>
        ) : (
          <StatusBadge variant="warning" size="sm">
            {isSimple ? 'بانتظار التسجيل' : 'بانتظار الترحيل'}
          </StatusBadge>
        );
      },
    },
    {
      key: 'actions',
      header: 'التحكم',
      mobilePriority: 'hide',
      render: (item) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={async () => {
            if (!user) return;
            await services.toggleRecurringExpense(user, item.id);
            loadData();
          }}
          leftIcon={
            item.active ? (
              <PauseCircle className="w-4 h-4" strokeWidth={1.75} />
            ) : (
              <PlayCircle className="w-4 h-4" strokeWidth={1.75} />
            )
          }
        >
          {item.active ? 'إيقاف' : 'تفعيل'}
        </Button>
      ),
    },
  ];

  const installmentColumns: Column<InstallmentPlan>[] = [
    {
      key: 'invoiceNumber',
      header: 'الفاتورة والعميل',
      sortable: true,
      alwaysVisible: true,
      mobilePriority: 1,
      searchValue: (item) => `${item.invoiceNumber} ${item.partyName}`,
      render: (item) => (
        <div>
          <span className="num-tabular font-semibold text-[var(--color-ink)] block">
            {item.invoiceNumber}
          </span>
          <span className="text-[13px] text-[var(--color-muted)] block">{item.partyName}</span>
        </div>
      ),
    },
    {
      key: 'financedAmount',
      header: 'المبلغ المقسط',
      align: 'left',
      mobilePriority: 'hide',
      render: (item) => <MoneyText amount={item.financedAmount} size="sm" />,
    },
    {
      key: 'remainingBalance',
      header: 'المتبقي',
      align: 'left',
      alwaysVisible: true,
      mobilePriority: 2,
      render: (item) => (
        <MoneyText
          amount={item.remainingBalance}
          size="md"
          tone={item.remainingBalance > 0 ? 'warning' : 'muted'}
        />
      ),
    },
    {
      key: 'status',
      header: 'الحالة',
      alwaysVisible: true,
      mobilePriority: 'status',
      render: (item) => {
        const overdueCount = item.items.filter((it) => it.status === 'overdue').length;
        if (item.remainingBalance <= 0) {
          return (
            <StatusBadge variant="success" size="sm">
              مكتمل
            </StatusBadge>
          );
        }
        if (overdueCount > 0) {
          return (
            <StatusBadge variant="danger" size="sm">
              متأخر ({overdueCount})
            </StatusBadge>
          );
        }
        return (
          <StatusBadge variant="teal" size="sm">
            نشط
          </StatusBadge>
        );
      },
    },
  ];

  return (
    <div className="space-y-6" dir="rtl">
      <PageHeader
        title="المال"
        summary="السندات، المصاريف، الأقساط، الرواتب والمصاريف الثابتة في مكان واحد."
        secondaryActions={
          activeTab === 'recurring' ? (
            <Button
              variant="secondary"
              onClick={handleRunRecurringNow}
              isLoading={runningRecurring}
              leftIcon={<Repeat className="w-4 h-4" strokeWidth={1.75} />}
            >
              {AR_STRINGS.recurringExpenses.runNow}
            </Button>
          ) : undefined
        }
        primaryAction={
          activeTab === 'expenses' ? (
            <Button
              variant="primary"
              onClick={openExpenseModal}
              leftIcon={<Plus className="w-5 h-5" strokeWidth={1.75} />}
            >
              {AR_STRINGS.expenses.addExpense}
            </Button>
          ) : activeTab === 'payments' ? (
            <Button
              variant="primary"
              onClick={() => openPaymentModal('in')}
              leftIcon={<Plus className="w-5 h-5" strokeWidth={1.75} />}
            >
              {AR_STRINGS.payments.addPayment}
            </Button>
          ) : activeTab === 'recurring' ? (
            <Button
              variant="primary"
              onClick={() => {
                setFormError(null);
                setIsRecurringModalOpen(true);
              }}
              leftIcon={<Plus className="w-5 h-5" strokeWidth={1.75} />}
            >
              {AR_STRINGS.recurringExpenses.addTemplate}
            </Button>
          ) : activeTab === 'installments' ? (
            <Button
              variant="secondary"
              onClick={() => navigateWithIntent('invoices', { subTab: 'installments' })}
            >
              إدارة الخطط
            </Button>
          ) : undefined
        }
      />

      <Tabs
        tabs={[
          {
            key: 'payments',
            label: 'سندات',
            icon: <Banknote className="w-5 h-5" strokeWidth={1.75} />,
          },
          {
            key: 'expenses',
            label: 'مصاريف',
            icon: <DollarSign className="w-5 h-5" strokeWidth={1.75} />,
          },
          {
            key: 'installments',
            label: 'أقساط',
            icon: <CalendarClock className="w-5 h-5" strokeWidth={1.75} />,
            count: installmentPlans.filter((p) => p.remainingBalance > 0).length || undefined,
          },
          ...(canViewPayroll
            ? [
                {
                  key: 'payroll',
                  label: 'رواتب',
                  icon: <Users className="w-5 h-5" strokeWidth={1.75} />,
                },
              ]
            : []),
          {
            key: 'recurring',
            label: 'متكررة',
            icon: <Repeat className="w-5 h-5" strokeWidth={1.75} />,
            count: recurringList.length || undefined,
          },
        ]}
        activeKey={activeTab}
        onChange={(tab) =>
          setActiveTab(
            tab as 'payments' | 'expenses' | 'installments' | 'payroll' | 'recurring'
          )
        }
      />

      {loadError && activeTab !== 'payroll' && (
        <InlineErrorCard
          title="تعذر تحميل المصاريف والمدفوعات"
          message={loadError}
          onRetry={loadData}
        />
      )}

      {activeTab === 'payroll' && canViewPayroll ? (
        <Payroll embedded />
      ) : loading ? (
        <TableSkeleton rows={6} />
      ) : activeTab === 'expenses' ? (
        <DataTable<Expense>
          title="سجل المصاريف التشغيلية"
          columns={expenseColumns}
          data={expenses}
          keyExtractor={(item) => item.id}
          exportFileName="expenses"
          dateAccessor={(item) => item.date}
          groupByDate={(item) => item.date}
          columnPickerKey="money_expenses"
          hideEmptyColumns
          emptyTitle="لا توجد مصاريف مسجلة"
          emptyDescription="تعرض هذه الشاشة مصاريف المكتب التشغيلية؛ سجّل أول مصروف لتحديث الصندوق."
          emptyActionLabel={AR_STRINGS.expenses.addExpense}
          onEmptyAction={openExpenseModal}
        />
      ) : activeTab === 'payments' ? (
        <DataTable<Payment>
          title="سجل سندات القبض والدفع"
          columns={paymentColumns}
          data={payments}
          keyExtractor={(item) => item.id}
          exportFileName="payments"
          dateAccessor={(item) => item.date}
          groupByDate={(item) => item.date}
          columnPickerKey="money_payments"
          hideEmptyColumns
          emptyTitle="لا توجد سندات مسجلة"
          emptyDescription="تعرض هذه الشاشة سندات القبض من العملاء وسندات الدفع للموردين؛ سجّل أول سند للبدء."
          emptyActionLabel={AR_STRINGS.payments.addPayment}
          onEmptyAction={() => openPaymentModal('in')}
        />
      ) : activeTab === 'installments' ? (
        <DataTable<InstallmentPlan>
          title="خطط الأقساط"
          columns={installmentColumns}
          data={installmentPlans}
          keyExtractor={(item) => item.id}
          exportFileName="installment_plans"
          columnPickerKey="money_installments"
          hideEmptyColumns
          emptyTitle="لا توجد خطط تقسيط"
          emptyDescription="يمكنك إنشاء خطة تقسيط من داخل أي فاتورة بيع غير مسددة بالكامل."
          emptyActionLabel="فتح الفواتير"
          onEmptyAction={() => navigateWithIntent('invoices', { subTab: 'installments' })}
          onRowClick={() => navigateWithIntent('invoices', { subTab: 'installments' })}
        />
      ) : (
        <div className="space-y-4">
          <div className="p-4 rounded-[var(--radius-control)] bg-[var(--color-primary-soft)] border border-[var(--color-primary)]/40 text-[14px] text-[var(--color-primary-strong)] flex flex-wrap items-center justify-between gap-3">
            <span>
              تُسجّل المصاريف الثابتة تلقائياً مرة واحدة فقط لكل شهر (<span className="num-tabular font-bold">{currentMonthKey}</span>) وتُحتسب مباشرة في قائمة الأرباح والخسائر دون تكرار.
            </span>
          </div>
          <DataTable<RecurringExpense>
            title="قوالب المصاريف الثابتة الشهرية (إيجار، كهرباء، إنترنت، رواتب)"
            columns={recurringColumns}
            data={recurringList}
            keyExtractor={(item) => item.id}
            columnPickerKey="money_recurring"
            hideEmptyColumns
            emptyTitle="لا توجد مصاريف متكررة مبرمجة"
            emptyDescription="أضف مصروف الإيجار أو الكهرباء أو الإنترنت ليتم تسجيله شهرياً تلقائياً."
            emptyActionLabel={AR_STRINGS.recurringExpenses.addTemplate}
            onEmptyAction={() => {
              setFormError(null);
              setIsRecurringModalOpen(true);
            }}
          />
        </div>
      )}

      {/* Add Expense Modal */}
      <Modal
        isOpen={isExpenseModalOpen}
        onClose={() => setIsExpenseModalOpen(false)}
        title={AR_STRINGS.expenses.addExpense}
      >
        <form onSubmit={handleCreateExpense} className="space-y-4">
          {formError && (
            <div
              role="alert"
              className="p-3 bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] rounded-[var(--radius-control)] text-[14px] text-[var(--color-danger-ink)]"
            >
              {formError}
            </div>
          )}

          <CategoryChips
            label="تصنيف سريع"
            items={EXPENSE_CHIPS.map((c) => ({ value: c.category, label: c.chip }))}
            value={expCategory}
            onChange={(val) => setExpCategory(val)}
          />

          <Select
            label={AR_STRINGS.expenses.category}
            value={expCategory}
            onChange={(e) => setExpCategory(e.target.value)}
            options={[
              {
                value: 'مصاريف إيجار المستودعات',
                label: isSimple ? 'مصاريف إيجار المستودعات' : 'مصاريف إيجار المستودعات (502)',
              },
              {
                value: 'رواتب وأجور الكادر',
                label: isSimple ? 'رواتب وأجور الكادر' : 'رواتب وأجور الكادر (503)',
              },
              {
                value: 'مصاريف نقل وتوزيع وتفريغ',
                label: isSimple ? 'مصاريف نقل وتوصيل' : 'مصاريف نقل وتوزيع وتفريغ (504)',
              },
              {
                value: 'مصاريف كهرباء ومولدات',
                label: isSimple ? 'مصاريف كهرباء ومولدات' : 'مصاريف كهرباء ومولدات (505)',
              },
              {
                value: 'مصاريف إنترنت واتصالات',
                label: 'مصاريف إنترنت واتصالات',
              },
              {
                value: 'مصاريف صيانة وتشغيل عامة',
                label: 'مصاريف صيانة وتشغيل عامة',
              },
            ]}
          />

          <MoneyInput
            label={AR_STRINGS.expenses.amount}
            placeholder="مثال: 50,000"
            value={expAmount}
            onChangeValue={(val) => {
              setExpAmount(val);
              if (expFieldErrors.amount) setExpFieldErrors({ amount: validateExpAmount(val) });
            }}
            onBlur={() => setExpFieldErrors({ amount: validateExpAmount(expAmount) })}
            error={expFieldErrors.amount}
            required
          />

          <QuickAmountChips
            amounts={QUICK_AMOUNTS}
            selectedAmount={expAmount}
            onSelectAmount={(amt) => {
              setExpAmount(amt);
              setExpFieldErrors({});
            }}
          />

          <div className="space-y-1.5">
            <span className="block text-[14px] font-semibold text-[var(--color-ink)]">
              {AR_STRINGS.expenses.paidFrom}
            </span>
            <SegmentedControl
              ariaLabel="مصدر دفع المصروف"
              value={expPaidFrom}
              onChange={(v) => setExpPaidFrom(v)}
              options={[
                { value: 'cash', label: isSimple ? 'الصندوق' : 'صندوق النقد الرئيسي (101)' },
                { value: 'bank', label: isSimple ? 'المصرف' : 'الحساب المصرفي (102)' },
              ]}
            />
          </div>

          <div className="rounded-[var(--radius-control)] border border-[var(--color-line)] bg-[var(--color-surface-subtle)]/50">
            <button
              type="button"
              onClick={() => setExpExtraOpen((v) => !v)}
              aria-expanded={expExtraOpen}
              className="w-full min-h-[44px] px-3.5 flex items-center justify-between text-[14px] font-semibold text-[var(--color-ink)] cursor-pointer clinical-focus"
            >
              <span>
                خيارات إضافية{' '}
                <span className="text-[var(--color-muted)] font-normal num-tabular">
                  (التاريخ: {expDate})
                </span>
              </span>
              {expExtraOpen ? (
                <ChevronUp className="w-4 h-4 text-[var(--color-muted)]" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[var(--color-muted)]" />
              )}
            </button>
            {expExtraOpen && (
              <div className="p-3.5 pt-1 space-y-3 border-t border-[var(--color-line)]">
                <Input
                  label={AR_STRINGS.expenses.date}
                  type="date"
                  value={expDate}
                  onChange={(e) => {
                    setExpDate(e.target.value);
                    setExpWarningConfirmed(false);
                  }}
                />
                <Input
                  label={AR_STRINGS.expenses.memo}
                  placeholder="مثال: إيجار مستودع شارع الرشيد"
                  value={expMemo}
                  onChange={(e) => setExpMemo(e.target.value)}
                />
              </div>
            )}
          </div>

          {expDateWarning && (
            <div
              role="status"
              className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] text-[var(--color-warning-ink)] space-y-2 text-[14px]"
            >
              <p className="font-semibold">{expDateWarning.messageArabic}</p>
              <label className="flex items-center gap-2 cursor-pointer min-h-[36px] font-bold">
                <input
                  type="checkbox"
                  checked={expWarningConfirmed}
                  onChange={(e) => setExpWarningConfirmed(e.target.checked)}
                  className="w-4 h-4 accent-[var(--color-primary)]"
                />
                <span>متأكد، احفظ</span>
              </label>
            </div>
          )}

          <ConsequenceBox consequence={expConsequence} />

          <div className="flex justify-end gap-3 pt-4 border-t border-[var(--color-line)]">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsExpenseModalOpen(false)}
              disabled={submitting}
            >
              {AR_STRINGS.common.back}
            </Button>
            <Button type="submit" variant="primary" isLoading={submitting} disabled={submitting}>
              {AR_STRINGS.expenses.saveExpense}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Payment Modal */}
      <Modal
        isOpen={isPaymentModalOpen}
        onClose={() => setIsPaymentModalOpen(false)}
        title={AR_STRINGS.payments.addPayment}
      >
        <form onSubmit={handleCreatePayment} className="space-y-4">
          {formError && (
            <div
              role="alert"
              className="p-3 bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] rounded-[var(--radius-control)] text-[14px] text-[var(--color-danger-ink)]"
            >
              {formError}
            </div>
          )}

          <div className="space-y-1.5">
            <span className="block text-[14px] font-semibold text-[var(--color-ink)]">
              نوع السند
            </span>
            <SegmentedControl
              ariaLabel="تحديد نوع السند"
              value={payDirection}
              onChange={(v) => {
                setPayDirection(v as 'in' | 'out');
                setPayPartyId('');
                setPayPartyBalance(null);
                setPayFieldErrors((p) => ({ ...p, partyId: undefined }));
              }}
              options={[
                { value: 'in', label: 'استلام من زبون (سند قبض)' },
                { value: 'out', label: 'دفع لمورد (سند دفع)' },
              ]}
            />
          </div>

          <SearchableSelect
            label={AR_STRINGS.payments.party}
            value={payPartyId}
            onChange={(val) => {
              setPayPartyId(val);
              if (payFieldErrors.partyId) {
                setPayFieldErrors((p) => ({ ...p, partyId: validatePayParty(val) }));
              }
            }}
            onBlur={() => setPayFieldErrors((p) => ({ ...p, partyId: validatePayParty(payPartyId) }))}
            error={payFieldErrors.partyId}
            options={parties
              .filter((p) => p.kind === (payDirection === 'in' ? 'customer' : 'supplier'))
              .map((p) => ({
                value: p.id,
                label: `${p.name} (${p.city})`,
                meta: p.phone,
              }))}
            placeholder="اختر الطرف المعني..."
            searchPlaceholder="ابحث بالاسم أو الهاتف..."
            required
          />

          {payPartyId && payPartyBalance !== null && (
            <div className="p-3 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] flex flex-wrap items-center justify-between gap-2 text-[14px]">
              <div>
                <span className="text-[var(--color-muted)]">
                  {payDirection === 'in' ? 'المبلغ المطلوب حالياً: ' : 'الدين الذي عليك: '}
                </span>
                <strong className="num-tabular text-[var(--color-primary-strong)]">
                  {formatIqd(payPartyBalance)}
                </strong>
              </div>
              {payPartyBalance > 0 && (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setPayAmount(payPartyBalance);
                      setPayFieldErrors((p) => ({ ...p, amount: undefined }));
                    }}
                  >
                    المبلغ كاملاً
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setPayAmount(Math.round(payPartyBalance / 2));
                      setPayFieldErrors((p) => ({ ...p, amount: undefined }));
                    }}
                  >
                    نصف المبلغ
                  </Button>
                </div>
              )}
            </div>
          )}

          <MoneyInput
            label={AR_STRINGS.payments.amount}
            placeholder="مثال: 100,000"
            value={payAmount}
            onChangeValue={(val) => {
              setPayAmount(val);
              if (payFieldErrors.amount) {
                setPayFieldErrors((p) => ({ ...p, amount: validatePayAmount(val) }));
              }
            }}
            onBlur={() => setPayFieldErrors((p) => ({ ...p, amount: validatePayAmount(payAmount) }))}
            error={payFieldErrors.amount}
            required
          />

          <QuickAmountChips
            amounts={QUICK_AMOUNTS}
            selectedAmount={payAmount}
            onSelectAmount={(amt) => {
              setPayAmount(amt);
              setPayFieldErrors((p) => ({ ...p, amount: undefined }));
            }}
          />

          <div className="space-y-1.5">
            <span className="block text-[14px] font-semibold text-[var(--color-ink)]">
              {AR_STRINGS.payments.method}
            </span>
            <SegmentedControl
              ariaLabel="طريقة الدفع"
              value={payMethod}
              onChange={(v) => setPayMethod(v as 'cash' | 'transfer')}
              options={[
                { value: 'cash', label: isSimple ? 'نقدي (الصندوق)' : 'نقداً (صندوق النقد)' },
                { value: 'transfer', label: 'تحويل مصرفي' },
              ]}
            />
          </div>

          <div className="rounded-[var(--radius-control)] border border-[var(--color-line)] bg-[var(--color-surface-subtle)]/50">
            <button
              type="button"
              onClick={() => setPayExtraOpen((v) => !v)}
              aria-expanded={payExtraOpen}
              className="w-full min-h-[44px] px-3.5 flex items-center justify-between text-[14px] font-semibold text-[var(--color-ink)] cursor-pointer clinical-focus"
            >
              <span>
                خيارات إضافية{' '}
                <span className="text-[var(--color-muted)] font-normal num-tabular">
                  (التاريخ: {payDate})
                </span>
              </span>
              {payExtraOpen ? (
                <ChevronUp className="w-4 h-4 text-[var(--color-muted)]" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[var(--color-muted)]" />
              )}
            </button>
            {payExtraOpen && (
              <div className="p-3.5 pt-1 space-y-3 border-t border-[var(--color-line)]">
                <Input
                  label="تاريخ السند"
                  type="date"
                  value={payDate}
                  onChange={(e) => {
                    setPayDate(e.target.value);
                    setPayWarningConfirmed(false);
                  }}
                />
                <Input
                  label={AR_STRINGS.payments.memo}
                  placeholder="مثال: دفعة تحت الحساب"
                  value={payMemo}
                  onChange={(e) => setPayMemo(e.target.value)}
                />
              </div>
            )}
          </div>

          {payDateWarning && (
            <div
              role="status"
              className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] text-[var(--color-warning-ink)] space-y-2 text-[14px]"
            >
              <p className="font-semibold">{payDateWarning.messageArabic}</p>
              <label className="flex items-center gap-2 cursor-pointer min-h-[36px] font-bold">
                <input
                  type="checkbox"
                  checked={payWarningConfirmed}
                  onChange={(e) => setPayWarningConfirmed(e.target.checked)}
                  className="w-4 h-4 accent-[var(--color-primary)]"
                />
                <span>متأكد، احفظ</span>
              </label>
            </div>
          )}

          <ConsequenceBox consequence={payConsequence} />

          <div className="flex justify-end gap-3 pt-4 border-t border-[var(--color-line)]">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsPaymentModalOpen(false)}
              disabled={submitting}
            >
              {AR_STRINGS.common.back}
            </Button>
            <Button type="submit" variant="primary" isLoading={submitting} disabled={submitting}>
              {AR_STRINGS.payments.savePayment}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Recurring Expense Template Modal */}
      <Modal
        isOpen={isRecurringModalOpen}
        onClose={() => setIsRecurringModalOpen(false)}
        title={AR_STRINGS.recurringExpenses.addTemplate}
      >
        <form onSubmit={handleCreateRecurring} className="space-y-4">
          {formError && (
            <div
              role="alert"
              className="p-3 bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] rounded-[var(--radius-control)] text-[14px] text-[var(--color-danger-ink)]"
            >
              {formError}
            </div>
          )}

          <Input
            label="عنوان المصروف المتكرر"
            placeholder="مثال: إيجار المخزن الثانوي أو اشتراك الإنترنت"
            value={recTitle}
            onChange={(e) => setRecTitle(e.target.value)}
            required
          />

          <Select
            label={AR_STRINGS.expenses.category}
            value={recCategory}
            onChange={(e) => {
              const val = e.target.value;
              setRecCategory(val);
              if (val.includes('كهرباء')) setRecAccountCode('505');
              else if (val.includes('رواتب')) setRecAccountCode('503');
              else if (val.includes('نقل')) setRecAccountCode('504');
              else setRecAccountCode('502');
            }}
            options={[
              {
                value: 'مصاريف إيجار المستودعات',
                label: isSimple ? 'مصاريف إيجار / إنترنت' : 'مصاريف إيجار / إنترنت (502)',
              },
              {
                value: 'مصاريف كهرباء ومولدات',
                label: isSimple ? 'مصاريف كهرباء ومولدات' : 'مصاريف كهرباء ومولدات (505)',
              },
              {
                value: 'رواتب وأجور الكادر',
                label: isSimple ? 'رواتب وأجور الكادر' : 'رواتب وأجور الكادر (503)',
              },
              {
                value: 'مصاريف نقل وتوزيع وتفريغ',
                label: isSimple ? 'مصاريف نقل وتوصيل' : 'مصاريف نقل وتوزيع (504)',
              },
            ]}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <MoneyInput
              label="المبلغ الشهري"
              value={recAmount}
              onChangeValue={setRecAmount}
              required
            />
            <Input
              label="يوم التسجيل بالشهر (1-28)"
              type="number"
              min={1}
              max={28}
              value={String(recDay)}
              onChange={(e) => setRecDay(Number(e.target.value) || 1)}
            />
          </div>

          <Select
            label={AR_STRINGS.expenses.paidFrom}
            value={recPaidFrom}
            onChange={(e) => setRecPaidFrom(e.target.value as 'cash' | 'bank')}
            options={[
              { value: 'cash', label: isSimple ? 'الصندوق' : 'صندوق النقد الرئيسي (101)' },
              { value: 'bank', label: isSimple ? 'المصرف' : 'الحساب المصرفي (102)' },
            ]}
          />

          <Input
            label="ملاحظات (اختياري)"
            placeholder="مثال: استحقاق شهري ثابت"
            value={recMemo}
            onChange={(e) => setRecMemo(e.target.value)}
          />

          <div className="flex justify-end gap-3 pt-4 border-t border-[var(--color-line)]">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsRecurringModalOpen(false)}
              disabled={submitting}
            >
              {AR_STRINGS.common.back}
            </Button>
            <Button type="submit" variant="primary" isLoading={submitting}>
              {AR_STRINGS.recurringExpenses.saveTemplate}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
