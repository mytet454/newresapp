/**
 * src/ui/pages/Login.tsx
 * Clinical Ledger V1 Split-Screen Authentication Screen:
 * - Desktop: dark brand panel (bg-sidebar) with Logo, one-line promise, and 3 concise value points
 *   paired with a clean form panel (bg-canvas + clinical-card)
 * - Mobile (< lg): collapses cleanly into a compact top brand header + full-width form
 * - Large 48px+ inputs, show/hide password toggle, clear Arabic errors & lockout notice
 * - Quick theme toggle (light / dark) accessible right on login
 * - Preserves all demo account chips, Reset Demo Data, and 2FA Modal
 */
import '../styles/tokens.css';
import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Eye,
  EyeOff,
  FileCheck2,
  KeyRound,
  Lock,
  Moon,
  PackageCheck,
  Phone,
  RotateCcw,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { Button } from '../components/Button';
import { Input } from '../components/Input';
import { LoginHero3D } from '../components/LoginHero3D';
import { Logo } from '../components/Logo';
import { Modal } from '../components/Modal';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { AR_STRINGS } from '../strings/ar';
import { APP_CONFIG } from '../../config/appConfig';
import { services } from '../../services';

interface DemoAccountChip {
  id: string;
  name: string;
  roleLabel: string;
  identifier: string;
  group: 'baghdad' | 'basra' | 'other';
  tone?: 'default' | 'warning';
}

const DEMO_ACCOUNTS: DemoAccountChip[] = [
  {
    id: 'user_bg_owner',
    name: 'د. علي الجبوري',
    roleLabel: 'مالك المكتب',
    identifier: '07701111111',
    group: 'baghdad',
  },
  {
    id: 'user_bg_accountant',
    name: 'سامر المحاسب',
    roleLabel: 'المحاسب المالي',
    identifier: '07702222222',
    group: 'baghdad',
  },
  {
    id: 'user_bg_warehouse',
    name: 'كرار أمين المستودع',
    roleLabel: 'أمين المستودع',
    identifier: '07703333333',
    group: 'baghdad',
    tone: 'warning',
  },
  {
    id: 'user_bg_cashier',
    name: 'حسين الكاشير',
    roleLabel: 'كاشير / مبيعات',
    identifier: '07704444444',
    group: 'baghdad',
  },
  {
    id: 'user_bg_ext_auditor',
    name: 'أ. ندى العكيلي',
    roleLabel: 'محاسب خارجي (قراءة فقط)',
    identifier: '07705555555',
    group: 'baghdad',
  },
  {
    id: 'user_bs_owner',
    name: 'حاج مصطفى السعدون',
    roleLabel: 'مالك فرع البصرة',
    identifier: '07801111111',
    group: 'basra',
  },
  {
    id: 'user_cust_hospital',
    name: 'مستشفى الأمل الجراحي',
    roleLabel: 'مشتري / مستشفى',
    identifier: '07901112233',
    group: 'other',
  },
  {
    id: 'user_babil_owner',
    name: 'مكتب بابل الطبي الحديث',
    roleLabel: 'تاجر قيد الاعتماد',
    identifier: '07712399999',
    group: 'other',
    tone: 'warning',
  },
  {
    id: 'user_platform_admin',
    name: 'مشرف المنصة العام',
    roleLabel: 'إدارة التراخيص',
    identifier: '07700000000',
    group: 'other',
  },
];

const VALUE_POINTS = [
  {
    icon: <FileCheck2 className="w-5 h-5" strokeWidth={1.75} />,
    title: 'فواتير وقيود متوازنة تلقائياً',
    desc: 'وضع بسيط لأصحاب المكاتب والكاشير، ووضع محاسب كامل للقيود والميزانيات.',
  },
  {
    icon: <PackageCheck className="w-5 h-5" strokeWidth={1.75} />,
    title: 'تتبع الوجبات وتواريخ الصلاحية',
    desc: 'تنبيهات مبكرة قبل نفاد المخزون أو انتهاء صلاحية المواد الطبية.',
  },
  {
    icon: <ShieldCheck className="w-5 h-5" strokeWidth={1.75} />,
    title: 'صلاحيات دقيقة وعزل كامل بين المكاتب',
    desc: 'سجل تدقيق شامل وتوثيق كل فاتورة برمز QR قابل للتحقق الفوري.',
  },
];

export const Login: React.FC = () => {
  const { login, sessionExpiredNotice, clearSessionExpiredNotice } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const loginButtonRef = useRef<HTMLButtonElement>(null);

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [identifierError, setIdentifierError] = useState<string | undefined>(undefined);
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined);
  const [selectedChipId, setSelectedChipId] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [showTwoFactorModal, setShowTwoFactorModal] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState(APP_CONFIG.demoMode ? '123456' : '');
  const [twoFactorError, setTwoFactorError] = useState<string | undefined>(undefined);
  const [isResetting, setIsResetting] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetConfirmError, setResetConfirmError] = useState<string | undefined>(undefined);

  const validateIdentifier = (val: string): string | undefined => {
    if (!val.trim()) {
      return 'رقم الهاتف أو البريد الإلكتروني مطلوب؛ لأن النظام يحدد حسابك عبره. أدخل رقم الهاتف (مثال: 07701111111).';
    }
    return undefined;
  };

  const validatePassword = (val: string): string | undefined => {
    if (!val) {
      return 'كلمة المرور مطلوبة؛ لأن التحقق من الهوية يمنع الدخول غير المصرح. أدخل كلمة المرور للمتابعة.';
    }
    return undefined;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const idErr = validateIdentifier(identifier);
    const pwErr = validatePassword(password);
    setIdentifierError(idErr);
    setPasswordError(pwErr);

    if (idErr || pwErr) {
      setErrorMessage('تعذر تسجيل الدخول لعدم إكمال الحقول المطلوبة. راجع التنبيهات أسفل الحقول.');
      return;
    }

    setErrorMessage(null);
    setIsLoading(true);
    try {
      const res = await login(
        identifier.trim(),
        password,
        showTwoFactorModal ? twoFactorCode.trim() : undefined
      );
      if (res.requiresTwoFactor) {
        setShowTwoFactorModal(true);
        showToast(
          APP_CONFIG.demoMode
            ? 'تم إرسال رمز التحقق (الرمز التجريبي: 123456)'
            : 'تم إرسال رمز التحقق المكون من 6 أرقام.',
          'info'
        );
      } else {
        showToast('تم تسجيل الدخول بنجاح', 'success');
      }
    } catch (err: any) {
      setErrorMessage(err.message || AR_STRINGS.auth.invalidCredentials);
      showToast(err.message || AR_STRINGS.auth.invalidCredentials, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const handleDemoChipSelect = (chip: DemoAccountChip) => {
    setSelectedChipId(chip.id);
    setIdentifier(chip.identifier);
    setPassword('123456');
    setIdentifierError(undefined);
    setPasswordError(undefined);
    setErrorMessage(null);
    showToast(`تمت تعبئة بيانات ${chip.name}؛ اضغط "تسجيل الدخول" للمتابعة.`, 'info');
    requestAnimationFrame(() => {
      loginButtonRef.current?.focus();
    });
  };

  const handleResetData = async () => {
    const word = resetConfirmText.trim();
    if (word !== 'إعادة الضبط' && word.toUpperCase() !== 'RESET') {
      setResetConfirmError('اكتب عبارة "إعادة الضبط" أو RESET لتأكيد المسح وإعادة التهيئة.');
      return;
    }
    setResetConfirmError(undefined);
    setIsResetting(true);
    try {
      await services.resetAllData(word);
      showToast(AR_STRINGS.auth.resetDemoSuccess, 'success');
      setShowResetModal(false);
      setResetConfirmText('');
      setErrorMessage(null);
      setIdentifier('');
      setPassword('');
      setIdentifierError(undefined);
      setPasswordError(undefined);
      setSelectedChipId(null);
    } catch (err: any) {
      setResetConfirmError(err.message || 'تعذر إعادة ضبط البيانات التجريبية');
      showToast(err.message || 'تعذر إعادة ضبط البيانات التجريبية', 'error');
    } finally {
      setIsResetting(false);
    }
  };

  const renderChipGroup = (group: DemoAccountChip['group']) => {
    const items = DEMO_ACCOUNTS.filter((c) => c.group === group);
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {items.map((chip) => {
          const isSelected =
            selectedChipId === chip.id &&
            identifier.trim() === chip.identifier &&
            password === '123456';
          return (
            <button
              key={chip.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => handleDemoChipSelect(chip)}
              className={`w-full min-h-[48px] px-3.5 py-2 rounded-[var(--radius-control)] border text-right clinical-press clinical-focus cursor-pointer transition-colors duration-150 flex flex-col justify-center ${
                isSelected
                  ? 'bg-primary-soft border-primary text-primary-strong'
                  : 'bg-canvas hover:bg-surface-subtle border-line hover:border-control-border text-ink'
              }`}
            >
              <span className="text-[14px] font-semibold leading-tight block truncate">
                {chip.name}
              </span>
              <span
                className={`text-[13px] leading-tight mt-0.5 block truncate ${
                  chip.tone === 'warning' && !isSelected
                    ? 'text-warning-ink'
                    : isSelected
                    ? 'text-primary-strong'
                    : 'text-muted'
                }`}
              >
                {chip.roleLabel} · <span className="num-tabular">{chip.identifier}</span>
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div
      className="min-h-screen bg-canvas text-ink grid grid-cols-1 lg:grid-cols-12"
      lang="ar"
      dir="rtl"
    >
      {/* Brand Panel — collapses to a compact dark header on phones (< lg) */}
      <aside className="lg:col-span-5 bg-sidebar text-sidebar-ink border-b lg:border-b-0 lg:border-l border-sidebar-line px-6 py-6 sm:px-8 lg:px-12 lg:py-12 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-4">
          <Logo size="lg" tone="inverted" subtitle={AR_STRINGS.app.country} />
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن'}
            title={isDark ? 'الوضع الفاتح' : 'الوضع الداكن'}
            className="min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] bg-sidebar-surface hover:bg-sidebar-line/70 text-sidebar-ink flex items-center justify-center clinical-press clinical-focus cursor-pointer shrink-0"
          >
            {isDark ? (
              <Sun className="w-5 h-5" strokeWidth={1.75} />
            ) : (
              <Moon className="w-5 h-5" strokeWidth={1.75} />
            )}
          </button>
        </div>

        <div className="hidden lg:flex flex-col gap-6 my-auto py-6 max-w-md w-full mx-auto">
          <div className="space-y-2.5">
            <div className="w-12 h-1 rounded-full bg-accent" aria-hidden="true" />
            <h1 className="text-[28px] leading-[1.35] font-bold text-sidebar-ink">
              دفتر المكتب الطبي الدقيق للمبيعات والمستودع والحسابات
            </h1>
            <p className="text-[15px] text-sidebar-muted leading-relaxed">
              {AR_STRINGS.app.tagline}
            </p>
          </div>

          <LoginHero3D />

          <ul className="space-y-3.5">
            {VALUE_POINTS.map((item) => (
              <li key={item.title} className="flex items-start gap-3.5">
                <span className="w-10 h-10 rounded-[var(--radius-control)] bg-sidebar-surface border border-sidebar-line text-accent flex items-center justify-center shrink-0 mt-0.5">
                  {item.icon}
                </span>
                <div className="space-y-0.5">
                  <div className="text-[15px] font-semibold text-sidebar-ink leading-snug">
                    {item.title}
                  </div>
                  <p className="text-[14px] text-sidebar-muted leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="hidden lg:block text-[13px] text-sidebar-muted">
          جميع المبالغ بالدينار العراقي (د.ع) · واجهة عربية بالكامل
        </p>
      </aside>

      {/* Form Panel */}
      <main className="lg:col-span-7 flex flex-col justify-center px-4 py-6 sm:px-8 lg:px-14 lg:py-10">
        <div className="w-full max-w-xl mx-auto space-y-6">
          <div className="space-y-1">
            <h2 className="clinical-heading-1">تسجيل الدخول</h2>
            <p className="text-[15px] text-muted clinical-prose">
              أدخل رقم الهاتف أو البريد الإلكتروني وكلمة المرور للوصول إلى مساحة عمل مكتبك.
            </p>
          </div>

          <div className="clinical-card p-5 sm:p-8 space-y-6">
            <form onSubmit={handleSubmit} noValidate className="space-y-5">
              {sessionExpiredNotice && !errorMessage && (
                <div
                  role="status"
                  className="p-3.5 rounded-[var(--radius-control)] bg-warning-bg border border-warning-border flex items-start justify-between gap-2.5 text-warning-ink text-[14px] font-semibold"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
                    <div className="leading-snug">{sessionExpiredNotice}</div>
                  </div>
                  <button
                    type="button"
                    onClick={clearSessionExpiredNotice}
                    className="text-[13px] underline shrink-0 cursor-pointer"
                  >
                    إخفاء
                  </button>
                </div>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="p-3.5 rounded-[var(--radius-control)] bg-danger-bg border border-danger-border flex items-start gap-2.5 text-danger-ink text-[14px] font-semibold"
                >
                  <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
                  <div className="leading-snug">{errorMessage}</div>
                </div>
              )}

              <Input
                label={AR_STRINGS.auth.identifierLabel}
                placeholder="مثال: 07701111111 أو البريد الإلكتروني"
                value={identifier}
                onChange={(e) => {
                  setIdentifier(e.target.value);
                  if (identifierError) setIdentifierError(validateIdentifier(e.target.value));
                }}
                onBlur={() => setIdentifierError(validateIdentifier(identifier))}
                error={identifierError}
                rightIcon={<Phone className="w-5 h-5" strokeWidth={1.75} />}
                inputMode="tel"
                autoComplete="username"
                className="min-h-[50px] text-[16px]"
                required
              />

              <div className="relative">
                <Input
                  label={AR_STRINGS.auth.passwordLabel}
                  placeholder={AR_STRINGS.auth.passwordPlaceholder}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (passwordError) setPasswordError(validatePassword(e.target.value));
                  }}
                  onBlur={() => setPasswordError(validatePassword(password))}
                  error={passwordError}
                  rightIcon={<Lock className="w-5 h-5" strokeWidth={1.75} />}
                  autoComplete="current-password"
                  className="min-h-[50px] pl-12 text-[16px]"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  aria-pressed={showPassword}
                  className="absolute left-1 top-[32px] min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] flex items-center justify-center text-muted hover:text-ink clinical-focus cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-5 h-5" strokeWidth={1.75} />
                  ) : (
                    <Eye className="w-5 h-5" strokeWidth={1.75} />
                  )}
                </button>
              </div>

              <Button
                ref={loginButtonRef}
                type="submit"
                variant="primary"
                size="lg"
                className="w-full min-h-[52px] text-[16px]"
                isLoading={isLoading}
              >
                {AR_STRINGS.auth.loginButton}
              </Button>
            </form>

            {APP_CONFIG.demoMode && (
              /* Quick Demo Access (Tappable Chips filling the form) */
              <div className="pt-5 border-t border-line space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[15px] font-semibold text-ink flex items-center gap-2">
                    <KeyRound className="w-5 h-5 text-primary" strokeWidth={1.75} />
                    <span>{AR_STRINGS.auth.demoLoginsTitle}</span>
                  </h3>
                  <span className="text-[13px] font-semibold text-primary-strong bg-primary-soft px-2.5 py-0.5 rounded-[8px]">
                    {AR_STRINGS.auth.demoPasswordHint}
                  </span>
                </div>

                <p className="text-[14px] text-muted">
                  اضغط على أي حساب لتعبئة رقم الهاتف وكلمة المرور تلقائياً، ثم اضغط &quot;تسجيل الدخول&quot;.
                </p>

                <div className="space-y-2">
                  <p className="text-[13px] font-semibold text-muted flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-primary" strokeWidth={1.75} />
                    <span>{AR_STRINGS.auth.baghdadOffice}</span>
                  </p>
                  {renderChipGroup('baghdad')}
                </div>

                <div className="space-y-2">
                  <p className="text-[13px] font-semibold text-muted flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-primary" strokeWidth={1.75} />
                    <span>{AR_STRINGS.auth.basraOffice}</span>
                  </p>
                  {renderChipGroup('basra')}
                </div>

                <div className="space-y-2">
                  <p className="text-[13px] font-semibold text-muted flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-primary" strokeWidth={1.75} />
                    <span>{AR_STRINGS.auth.customersAndAdmin}</span>
                  </p>
                  {renderChipGroup('other')}
                </div>

                <div className="pt-3 border-t border-line flex justify-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setResetConfirmText('');
                      setResetConfirmError(undefined);
                      setShowResetModal(true);
                    }}
                    isLoading={isResetting}
                    leftIcon={<RotateCcw className="w-4 h-4" strokeWidth={1.75} />}
                  >
                    {AR_STRINGS.auth.resetDemoData}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      <Modal
        isOpen={showTwoFactorModal}
        onClose={() => setShowTwoFactorModal(false)}
        title={AR_STRINGS.auth.twoFactorTitle}
        description={AR_STRINGS.auth.twoFactorSubtitle}
        maxWidth="sm"
      >
        <div className="space-y-4">
          <Input
            label={AR_STRINGS.auth.twoFactorCodeLabel}
            value={twoFactorCode}
            onChange={(e) => {
              setTwoFactorCode(e.target.value);
              if (twoFactorError) {
                setTwoFactorError(
                  e.target.value.trim().length === 6
                    ? undefined
                    : 'رمز التحقق غير مكتمل؛ يتكون الرمز من 6 أرقام. أدخل 123456 للمتابعة.'
                );
              }
            }}
            onBlur={() => {
              if (twoFactorCode.trim().length !== 6) {
                setTwoFactorError('رمز التحقق غير مكتمل؛ يتكون الرمز من 6 أرقام.');
              } else {
                setTwoFactorError(undefined);
              }
            }}
            error={twoFactorError}
            inputMode="numeric"
            placeholder="000000"
            autoFocus
          />
          {APP_CONFIG.demoMode && (
            <div className="p-3 rounded-[var(--radius-control)] bg-warning-bg border border-warning-border text-[14px] font-semibold text-warning-ink">
              رمز التحقق التجريبي هو: <span className="num-tabular">123456</span>
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2 border-t border-line">
            <Button
              variant="secondary"
              onClick={() => setShowTwoFactorModal(false)}
              disabled={isLoading}
            >
              {AR_STRINGS.common.back}
            </Button>
            <Button onClick={handleSubmit} variant="primary" isLoading={isLoading}>
              {AR_STRINGS.auth.twoFactorVerifyButton}
            </Button>
          </div>
        </div>
      </Modal>

      {APP_CONFIG.demoMode && (
        <Modal
          isOpen={showResetModal}
          onClose={() => setShowResetModal(false)}
          title="تأكيد إعادة ضبط البيانات التجريبية"
          description="سيتم حذف التعديلات المحلية الحالية واستعادة البيانات التجريبية الافتراضية."
          maxWidth="sm"
        >
          <div className="space-y-4">
            <div className="p-3 rounded-[var(--radius-control)] bg-warning-bg border border-warning-border text-[13px] font-semibold text-warning-ink">
              اكتب <span className="underline">إعادة الضبط</span> أو{' '}
              <span className="num-tabular">RESET</span> للمتابعة.
            </div>
            <Input
              label="عبارة التأكيد"
              value={resetConfirmText}
              onChange={(e) => {
                setResetConfirmText(e.target.value);
                if (resetConfirmError) setResetConfirmError(undefined);
              }}
              error={resetConfirmError}
              placeholder="إعادة الضبط"
              autoFocus
            />
            <div className="flex justify-end gap-2.5 pt-2 border-t border-line">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setShowResetModal(false)}
                disabled={isResetting}
              >
                إلغاء
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={handleResetData}
                isLoading={isResetting}
              >
                تأكيد إعادة الضبط
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
