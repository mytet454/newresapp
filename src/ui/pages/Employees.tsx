/**
 * src/ui/pages/Employees.tsx
 * Redesigned Employees & Permissions Screen (Material Design 3 inspired + Clinical Ledger tokens):
 * - QuickActionChipsBar with shortcut chips (Add, Search, Filter) + instant search
 * - Grouped compact sections: Active Staff & Archived/Disabled Accounts
 * - CompactEntityCard: icon + name + single subtitle (role · phone) + colored StatusBadge
 * - Secondary metadata tucked cleanly behind tap / "عرض المزيد"
 * - Swipe right -> Quick Edit BottomSheet (services.updateEmployee) without leaving the screen
 * - Swipe left  -> Archive/Disable or Restore (services.toggleEmployeeStatus) with confirmation
 * - Full keyboard/button accessibility parity + Light & Dark Mode support
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Briefcase,
  Calculator,
  CalendarClock,
  Eye,
  Package,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { isExternalAccountantExpired } from '../../domain/closingAndReports';
import { validatePasswordPolicy } from '../../domain/security';
import { User, UserRole } from '../../domain/types';
import { services } from '../../services';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { AR_STRINGS } from '../strings/ar';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { Input } from '../components/Input';
import { PageHeader } from '../components/PageHeader';
import { InlineErrorCard } from '../components/PageStateCards';
import { Select } from '../components/Select';
import { TableSkeleton } from '../components/Skeletons';
import { StatusBadge } from '../components/StatusBadge';
import {
  BottomSheet,
  CompactDetailRow,
  CompactEntityCard,
  QuickActionChipsBar,
  QuickFilterOption,
  SwipeableActionCard,
} from '../components/compact';

type FilterKey = 'all' | 'accountant' | 'warehouse_keeper' | 'cashier' | 'external_accountant' | 'disabled';

const ROLE_SCOPE_SUMMARY: Record<UserRole, string> = {
  owner: 'صلاحيات كاملة لإدارة المكتب والموظفين والحسابات والتقارير.',
  accountant: 'الحسابات، الفواتير، المصاريف، والتقارير المالية.',
  warehouse_keeper: 'المخزون والوجبات والجرد دون عرض الأسعار.',
  cashier: 'نقطة البيع وفواتير البيع والعملاء فقط.',
  external_accountant: 'صلاحية قراءة فقط لكافة السجلات والتقارير.',
  customer: 'بوابة المشتري.',
  platform_admin: 'إدارة تراخيص المنصة.',
};

const ROLE_ICON: Record<UserRole, { icon: React.ReactNode; tone: 'primary' | 'success' | 'warning' | 'neutral' }> = {
  owner: { icon: <ShieldCheck className="w-5 h-5" strokeWidth={1.8} />, tone: 'primary' },
  accountant: { icon: <Calculator className="w-5 h-5" strokeWidth={1.8} />, tone: 'primary' },
  warehouse_keeper: { icon: <Package className="w-5 h-5" strokeWidth={1.8} />, tone: 'warning' },
  cashier: { icon: <Briefcase className="w-5 h-5" strokeWidth={1.8} />, tone: 'success' },
  external_accountant: { icon: <Eye className="w-5 h-5" strokeWidth={1.8} />, tone: 'neutral' },
  customer: { icon: <Users className="w-5 h-5" strokeWidth={1.8} />, tone: 'neutral' },
  platform_admin: { icon: <ShieldCheck className="w-5 h-5" strokeWidth={1.8} />, tone: 'primary' },
};

const STAFF_ROLE_OPTIONS = [
  { value: 'accountant', label: 'المحاسب المالي (حسابات، فواتير، تقارير)' },
  { value: 'warehouse_keeper', label: 'أمين المستودع (بضاعة ووجبات فقط بلا أسعار)' },
  { value: 'cashier', label: 'مندوب مبيعات / كاشير (فواتير بيع فقط)' },
  {
    value: 'external_accountant',
    label: 'محاسب خارجي (صلاحية قراءة فقط لكافة السجلات والتقارير)',
  },
];

export const Employees: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [employees, setEmployees] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Quick actions & compact list UI state
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [activeFilter, setActiveFilter] = useState<FilterKey>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Create Bottom Sheet state
  const [showCreateSheet, setShowCreateSheet] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('accountant');
  const [expiresAt, setExpiresAt] = useState('');
  const [password, setPassword] = useState('MedStaff@2026');
  const [createErrors, setCreateErrors] = useState<{
    name?: string;
    phone?: string;
    password?: string;
  }>({});
  const [createFormError, setCreateFormError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // Quick Edit Bottom Sheet state
  const [editTarget, setEditTarget] = useState<User | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('accountant');
  const [editExpiresAt, setEditExpiresAt] = useState('');
  const [editErrors, setEditErrors] = useState<{ name?: string; phone?: string }>({});
  const [editFormError, setEditFormError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Archive / Restore confirmation state
  const [targetEmployee, setTargetEmployee] = useState<User | null>(null);
  const [showConfirmToggle, setShowConfirmToggle] = useState(false);

  const validateName = (v: string) =>
    !v.trim()
      ? 'اسم الموظف مطلوب لأنه يظهر في سجل الرقابة والفواتير. اكتب الاسم الكامل للموظف.'
      : undefined;

  const validatePhone = (v: string) =>
    v.trim().length < 8
      ? 'رقم الهاتف غير مكتمل لأنه يُستخدم لتسجيل الدخول. أدخل رقماً لا يقل عن 8 أرقام.'
      : undefined;

  const validatePassword = (v: string) => {
    const check = validatePasswordPolicy(v);
    return check.valid ? undefined : check.message;
  };

  const loadEmployees = async () => {
    if (!user) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await services.getEmployees(user);
      setEmployees(data);
    } catch (err: any) {
      setLoadError(
        err.message ||
          'تعذر تحميل قائمة الموظفين بسبب خطأ في البيانات. اضغط على إعادة المحاولة.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEmployees();
  }, [user]);

  const filterOptions = useMemo<QuickFilterOption[]>(
    () => [
      { key: 'all', label: 'الكل', count: employees.length },
      {
        key: 'accountant',
        label: 'محاسبون',
        count: employees.filter((e) => e.role === 'accountant').length,
      },
      {
        key: 'warehouse_keeper',
        label: 'أمناء مستودع',
        count: employees.filter((e) => e.role === 'warehouse_keeper').length,
      },
      {
        key: 'cashier',
        label: 'كاشير / مبيعات',
        count: employees.filter((e) => e.role === 'cashier').length,
      },
      {
        key: 'external_accountant',
        label: 'محاسب خارجي',
        count: employees.filter((e) => e.role === 'external_accountant').length,
      },
      {
        key: 'disabled',
        label: 'موقوفون',
        count: employees.filter((e) => !e.active).length,
      },
    ],
    [employees]
  );

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return employees.filter((emp) => {
      if (activeFilter === 'disabled' && emp.active) return false;
      if (activeFilter !== 'all' && activeFilter !== 'disabled' && emp.role !== activeFilter) {
        return false;
      }
      if (!q) return true;
      const roleLabel = (AR_STRINGS.roles[emp.role] || '').toLowerCase();
      return (
        emp.name.toLowerCase().includes(q) ||
        emp.phone.toLowerCase().includes(q) ||
        (emp.email || '').toLowerCase().includes(q) ||
        roleLabel.includes(q)
      );
    });
  }, [employees, searchQuery, activeFilter]);

  const activeStaff = useMemo(
    () => filteredEmployees.filter((e) => e.active),
    [filteredEmployees]
  );
  const archivedStaff = useMemo(
    () => filteredEmployees.filter((e) => !e.active),
    [filteredEmployees]
  );

  const openCreateSheet = () => {
    setCreateFormError(null);
    setCreateErrors({});
    setShowCreateSheet(true);
  };

  const openEditSheet = (emp: User) => {
    setEditTarget(emp);
    setEditName(emp.name);
    setEditPhone(emp.phone);
    setEditEmail(emp.email || '');
    setEditRole(emp.role);
    setEditExpiresAt(emp.expiresAt ? emp.expiresAt.slice(0, 10) : '');
    setEditErrors({});
    setEditFormError(null);
  };

  const requestToggleStatus = (emp: User) => {
    if (emp.id === user?.id) {
      showToast('لا يمكنك تعطيل حساب مالك المكتب النشط حالياً.', 'error');
      return;
    }
    setTargetEmployee(emp);
    setShowConfirmToggle(true);
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setCreateFormError(null);

    const nextErrors = {
      name: validateName(name),
      phone: validatePhone(phone),
      password: validatePassword(password),
    };
    setCreateErrors(nextErrors);
    if (nextErrors.name || nextErrors.phone || nextErrors.password) {
      setCreateFormError('يرجى تصحيح الحقول المحددة قبل الحفظ.');
      return;
    }

    setIsCreating(true);
    try {
      await services.createEmployee(user, {
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim(),
        role,
        passwordPlain: password,
        expiresAt:
          role === 'external_accountant' && expiresAt.trim() ? expiresAt.trim() : null,
      });
      showToast(AR_STRINGS.employees.createdSuccess, 'success');
      setShowCreateSheet(false);
      setName('');
      setPhone('');
      setEmail('');
      setExpiresAt('');
      setPassword('MedStaff@2026');
      setCreateErrors({});
      loadEmployees();
    } catch (err: any) {
      setCreateFormError(err.message || 'تعذر حفظ بيانات الموظف. تحقق من رقم الهاتف وأعد المحاولة.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !editTarget) return;
    setEditFormError(null);

    const nextErrors = {
      name: validateName(editName),
      phone: validatePhone(editPhone),
    };
    setEditErrors(nextErrors);
    if (nextErrors.name || nextErrors.phone) {
      setEditFormError('يرجى مراجعة الاسم ورقم الهاتف قبل حفظ التعديلات.');
      return;
    }

    setIsSavingEdit(true);
    try {
      await services.updateEmployee(user, editTarget.id, {
        name: editName.trim(),
        phone: editPhone.trim(),
        email: editEmail.trim(),
        role: editTarget.role === 'owner' ? 'owner' : editRole,
        expiresAt:
          editRole === 'external_accountant'
            ? editExpiresAt.trim()
              ? editExpiresAt.trim()
              : null
            : null,
      });
      showToast('تم حفظ تعديلات بيانات الموظف بنجاح.', 'success');
      setEditTarget(null);
      loadEmployees();
    } catch (err: any) {
      setEditFormError(err.message || 'تعذر حفظ تعديلات الموظف.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!user || !targetEmployee) return;
    try {
      const newStatus = !targetEmployee.active;
      await services.toggleEmployeeStatus(user, targetEmployee.id, newStatus);
      showToast(AR_STRINGS.employees.statusChangedSuccess, 'success');
      setShowConfirmToggle(false);
      setTargetEmployee(null);
      loadEmployees();
    } catch (err: any) {
      showToast(err.message || 'تعذر تغيير حالة الموظف.', 'error');
    }
  };

  const renderStatusBadge = (emp: User) => {
    if (!emp.active) {
      return (
        <StatusBadge variant="danger" size="sm">
          {AR_STRINGS.employees.disabled}
        </StatusBadge>
      );
    }
    if (isExternalAccountantExpired(emp)) {
      return (
        <StatusBadge variant="danger" size="sm">
          منتهي الصلاحية
        </StatusBadge>
      );
    }
    return (
      <StatusBadge variant="success" size="sm">
        {AR_STRINGS.employees.active}
      </StatusBadge>
    );
  };

  const renderEmployeeCard = (emp: User) => {
    const isSelf = emp.id === user?.id;
    const isExpanded = expandedId === emp.id;
    const roleMeta = ROLE_ICON[emp.role] || ROLE_ICON.external_accountant;

    const details: CompactDetailRow[] = [
      { label: 'البريد الإلكتروني', value: emp.email || 'غير مضاف' },
      { label: 'الدور الوظيفي', value: AR_STRINGS.roles[emp.role] },
      { label: 'نطاق الصلاحيات', value: ROLE_SCOPE_SUMMARY[emp.role] },
      ...(emp.role === 'external_accountant'
        ? [
            {
              label: 'تاريخ انتهاء الحساب',
              value: (
                <span className="num-tabular inline-flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4 text-muted" strokeWidth={1.75} />
                  {emp.expiresAt
                    ? isExternalAccountantExpired(emp)
                      ? `منتهي (${emp.expiresAt.slice(0, 10)})`
                      : `صالح حتى ${emp.expiresAt.slice(0, 10)}`
                    : 'صلاحية مفتوحة (قراءة فقط)'}
                </span>
              ),
            },
          ]
        : []),
    ];

    return (
      <SwipeableActionCard
        key={emp.id}
        testId={`employee-card-${emp.id}`}
        swipeRightAction={{
          label: 'تعديل',
          icon: <Pencil className="w-5 h-5" strokeWidth={2} />,
          tone: 'primary',
          onAction: () => openEditSheet(emp),
        }}
        swipeLeftAction={
          !isSelf
            ? {
                label: emp.active ? 'إيقاف' : 'استعادة',
                icon: emp.active ? (
                  <Archive className="w-5 h-5" strokeWidth={2} />
                ) : (
                  <RotateCcw className="w-5 h-5" strokeWidth={2} />
                ),
                tone: emp.active ? 'danger' : 'success',
                onAction: () => requestToggleStatus(emp),
              }
            : undefined
        }
      >
        <CompactEntityCard
          icon={roleMeta.icon}
          iconTone={emp.active ? roleMeta.tone : 'neutral'}
          title={emp.name}
          subtitle={
            <span>
              {AR_STRINGS.roles[emp.role]}
              <span className="mx-1.5" aria-hidden="true">
                ·
              </span>
              <span className="num-tabular">{emp.phone}</span>
            </span>
          }
          statusBadge={renderStatusBadge(emp)}
          expanded={isExpanded}
          onToggleExpand={() => setExpandedId(isExpanded ? null : emp.id)}
          details={details}
          muted={!emp.active}
          footerNote={
            isSelf
              ? 'حسابك الحالي (اسحب يميناً للتعديل السريع)'
              : 'اسحب يميناً للتعديل أو يساراً للإيقاف / الاستعادة'
          }
          actions={
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => openEditSheet(emp)}
                leftIcon={<Pencil className="w-4 h-4" strokeWidth={1.8} />}
              >
                تعديل سريع
              </Button>
              {!isSelf && (
                <Button
                  variant={emp.active ? 'danger' : 'secondary'}
                  size="sm"
                  onClick={() => requestToggleStatus(emp)}
                  leftIcon={
                    emp.active ? (
                      <Archive className="w-4 h-4" strokeWidth={1.8} />
                    ) : (
                      <RotateCcw className="w-4 h-4" strokeWidth={1.8} />
                    )
                  }
                >
                  {emp.active ? AR_STRINGS.employees.disable : AR_STRINGS.employees.enable}
                </Button>
              )}
            </>
          }
        />
      </SwipeableActionCard>
    );
  };

  return (
    <div className="space-y-6" dir="rtl">
      <PageHeader
        title={AR_STRINGS.employees.title}
        summary={AR_STRINGS.employees.subtitle}
      />

      <QuickActionChipsBar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="ابحث باسم الموظف، رقم الهاتف، البريد، أو الدور..."
        addLabel={AR_STRINGS.employees.addEmployee}
        onAdd={openCreateSheet}
        filterOptions={filterOptions}
        activeFilterKey={activeFilter}
        onFilterChange={(key) => setActiveFilter(key as FilterKey)}
        showFilters={showFilters}
        onToggleFilters={() => setShowFilters((v) => !v)}
        activeFilterCount={activeFilter === 'all' ? 0 : 1}
        resultCount={filteredEmployees.length}
      />

      {loadError && (
        <InlineErrorCard
          title="تعذر تحميل كادر المكتب"
          message={loadError}
          onRetry={loadEmployees}
        />
      )}

      {loading ? (
        <TableSkeleton rows={5} />
      ) : filteredEmployees.length === 0 ? (
        <EmptyState
          title={
            searchQuery || activeFilter !== 'all'
              ? 'لا توجد نتائج مطابقة للبحث أو التصفية'
              : AR_STRINGS.employees.emptyTitle
          }
          description={
            searchQuery || activeFilter !== 'all'
              ? 'جرّب مسح نص البحث أو اختيار «الكل» لعرض جميع أفراد الكادر.'
              : AR_STRINGS.employees.emptyDesc
          }
          actionLabel={
            searchQuery || activeFilter !== 'all'
              ? 'إظهار الكل'
              : AR_STRINGS.employees.addEmployee
          }
          onAction={
            searchQuery || activeFilter !== 'all'
              ? () => {
                  setSearchQuery('');
                  setActiveFilter('all');
                }
              : openCreateSheet
          }
        />
      ) : (
        <div className="space-y-6">
          {/* Active Staff Section */}
          {activeStaff.length > 0 && (
            <section className="space-y-3" aria-labelledby="active-staff-heading">
              <div className="flex items-center justify-between px-1">
                <h2 id="active-staff-heading" className="text-[17px] font-bold text-ink">
                  الكادر النشط{' '}
                  <span className="text-muted font-medium text-[14px] num-tabular">
                    ({activeStaff.length})
                  </span>
                </h2>
                <span className="hidden sm:inline text-[12.5px] text-muted">
                  اضغط على البطاقة لعرض المزيد · اسحب يميناً للتعديل
                </span>
              </div>

              <div className="space-y-2.5">{activeStaff.map(renderEmployeeCard)}</div>
            </section>
          )}

          {/* Archived / Disabled Section */}
          {archivedStaff.length > 0 && (
            <section className="space-y-3" aria-labelledby="archived-staff-heading">
              <div className="flex items-center justify-between px-1">
                <h2 id="archived-staff-heading" className="text-[17px] font-bold text-ink">
                  الحسابات الموقوفة{' '}
                  <span className="text-muted font-medium text-[14px] num-tabular">
                    ({archivedStaff.length})
                  </span>
                </h2>
              </div>

              <div className="space-y-2.5">{archivedStaff.map(renderEmployeeCard)}</div>
            </section>
          )}
        </div>
      )}

      {/* Add Employee Bottom Sheet */}
      <BottomSheet
        isOpen={showCreateSheet}
        onClose={() => setShowCreateSheet(false)}
        title={AR_STRINGS.employees.addEmployee}
        subtitle="أضف عضواً جديداً إلى كادر مكتبك وحدد صلاحيته"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowCreateSheet(false)}
              disabled={isCreating}
            >
              {AR_STRINGS.common.back}
            </Button>
            <Button
              type="submit"
              form="create-employee-form"
              variant="primary"
              isLoading={isCreating}
            >
              {AR_STRINGS.employees.saveEmployee}
            </Button>
          </>
        }
      >
        <form id="create-employee-form" onSubmit={handleCreateEmployee} className="space-y-4">
          {createFormError && (
            <div
              role="alert"
              className="p-3 bg-danger-bg border border-danger-border rounded-[var(--radius-control)] text-[14px] text-danger-ink"
            >
              {createFormError}
            </div>
          )}

          <Input
            label={AR_STRINGS.employees.name}
            placeholder="مثال: أحمد كريم"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (createErrors.name) setCreateErrors((p) => ({ ...p, name: validateName(e.target.value) }));
            }}
            onBlur={() => setCreateErrors((p) => ({ ...p, name: validateName(name) }))}
            error={createErrors.name}
            required
          />

          <Input
            label={AR_STRINGS.employees.phone}
            placeholder="مثال: 07701234567"
            type="tel"
            inputMode="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              if (createErrors.phone) setCreateErrors((p) => ({ ...p, phone: validatePhone(e.target.value) }));
            }}
            onBlur={() => setCreateErrors((p) => ({ ...p, phone: validatePhone(phone) }))}
            error={createErrors.phone}
            required
          />

          <Input
            label={AR_STRINGS.employees.email}
            placeholder="مثال: ahmed@office.iq (اختياري)"
            type="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />

          <Select
            label={AR_STRINGS.employees.role}
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
            options={STAFF_ROLE_OPTIONS}
            required
          />

          {role === 'external_accountant' && (
            <Input
              label="تاريخ انتهاء صلاحية الحساب (اختياري)"
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              helperText="اتركه فارغاً لحساب دائم، أو حدد آخر يوم يُسمح للمحاسب الخارجي بالدخول فيه."
            />
          )}

          <Input
            label={AR_STRINGS.employees.password}
            type="text"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (createErrors.password)
                setCreateErrors((p) => ({ ...p, password: validatePassword(e.target.value) }));
            }}
            onBlur={() => setCreateErrors((p) => ({ ...p, password: validatePassword(password) }))}
            error={createErrors.password}
            helperText="يجب أن تستوفي سياسة الأمان المعتمدة"
            required
          />
        </form>
      </BottomSheet>

      {/* Quick Edit Bottom Sheet (no screen reload / no leaving list) */}
      <BottomSheet
        isOpen={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={`تعديل سريع: ${editTarget?.name || ''}`}
        subtitle={editTarget ? AR_STRINGS.roles[editTarget.role] : undefined}
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEditTarget(null)}
              disabled={isSavingEdit}
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              form="quick-edit-employee-form"
              variant="primary"
              isLoading={isSavingEdit}
            >
              حفظ التعديلات
            </Button>
          </>
        }
      >
        <form id="quick-edit-employee-form" onSubmit={handleSaveEdit} className="space-y-4">
          {editFormError && (
            <div
              role="alert"
              className="p-3 bg-danger-bg border border-danger-border rounded-[var(--radius-control)] text-[14px] text-danger-ink"
            >
              {editFormError}
            </div>
          )}

          <Input
            label={AR_STRINGS.employees.name}
            value={editName}
            onChange={(e) => {
              setEditName(e.target.value);
              if (editErrors.name) setEditErrors((p) => ({ ...p, name: validateName(e.target.value) }));
            }}
            onBlur={() => setEditErrors((p) => ({ ...p, name: validateName(editName) }))}
            error={editErrors.name}
            required
          />

          <Input
            label={AR_STRINGS.employees.phone}
            type="tel"
            inputMode="tel"
            value={editPhone}
            onChange={(e) => {
              setEditPhone(e.target.value);
              if (editErrors.phone) setEditErrors((p) => ({ ...p, phone: validatePhone(e.target.value) }));
            }}
            onBlur={() => setEditErrors((p) => ({ ...p, phone: validatePhone(editPhone) }))}
            error={editErrors.phone}
            required
          />

          <Input
            label={AR_STRINGS.employees.email}
            type="email"
            inputMode="email"
            placeholder="اختياري"
            value={editEmail}
            onChange={(e) => setEditEmail(e.target.value)}
          />

          {editTarget?.role !== 'owner' && (
            <Select
              label={AR_STRINGS.employees.role}
              value={editRole}
              onChange={(e) => setEditRole(e.target.value as UserRole)}
              options={STAFF_ROLE_OPTIONS}
              required
            />
          )}

          {editRole === 'external_accountant' && (
            <Input
              label="تاريخ انتهاء الصلاحية (اختياري)"
              type="date"
              value={editExpiresAt}
              onChange={(e) => setEditExpiresAt(e.target.value)}
              helperText="امسح التاريخ لجعل الصلاحية مفتوحة بدون انتهاء."
            />
          )}
        </form>
      </BottomSheet>

      {/* Archive / Restore Confirmation Dialog */}
      <ConfirmDialog
        isOpen={showConfirmToggle}
        onClose={() => setShowConfirmToggle(false)}
        onConfirm={handleToggleStatus}
        title={targetEmployee?.active ? AR_STRINGS.employees.disable : AR_STRINGS.employees.enable}
        message={`هل تريد ${targetEmployee?.active ? 'تعطيل ونقل إلى الموقوفين' : 'إعادة تفعيل'} حساب الموظف (${targetEmployee?.name})؟`}
        isDestructive={targetEmployee?.active}
        confirmLabel={targetEmployee?.active ? 'تعطيل الحساب' : 'تفعيل الحساب'}
        cancelLabel={AR_STRINGS.common.back}
      />
    </div>
  );
};
