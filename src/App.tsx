/**
 * src/App.tsx
 * Master Application Root for "سوق المستلزمات الطبية" (Iraq) - Step 1 to Step 10.
 * Handles unauthenticated public /verify/:token QR route BEFORE AuthProvider.
 */
import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { APP_CONFIG } from './config/appConfig';
import { CorruptBackupInfo, repository } from './data/repository';
import { unexpectedErrorLog } from './data/unexpectedErrorLog';
import { getAllowedNavItems, NavItemKey } from './domain/types';
import { AuthProvider, useAuth } from './ui/context/AuthContext';
import { MotionProvider, useMotionPrefs } from './ui/context/MotionContext';
import { OfflineProvider } from './ui/context/OfflineContext';
import { ThemeProvider } from './ui/context/ThemeContext';
import { ToastProvider } from './ui/context/ToastContext';
import { UiModeProvider } from './ui/context/UiModeContext';
import { PrintProvider } from './ui/print/PrintContext';
import { runWithViewTransition } from './ui/utils/motionConfig';
import { ErrorBoundary } from './ui/components/ErrorBoundary';
import { Logo } from './ui/components/Logo';
import { AppShell } from './ui/layouts/AppShell';
import { Login } from './ui/pages/Login';
import { Employees } from './ui/pages/Employees';
import { Inventory } from './ui/pages/Inventory';
import { Parties } from './ui/pages/Parties';
import { Invoices } from './ui/pages/Invoices';
import { Accounting } from './ui/pages/Accounting';
import { Expenses } from './ui/pages/Expenses';
import { Settings } from './ui/pages/Settings';
import { Alerts } from './ui/pages/Alerts';
import { AdminMerchants } from './ui/pages/AdminMerchants';
import { StorageCorruptRecovery } from './ui/components/StorageCorruptRecovery';
import { Dashboard } from './ui/pages/Dashboard';

const LazySelfTest = React.lazy(() =>
  import('./ui/pages/SelfTest').then((mod) => ({ default: mod.SelfTest }))
);
import { AuditLogPage } from './ui/pages/AuditLog';
import { CustomerPortal } from './ui/pages/CustomerPortal';
import { Market } from './ui/pages/Market';
import { PosCashier } from './ui/pages/PosCashier';
import { Quotations } from './ui/pages/Quotations';
import { Returns } from './ui/pages/Returns';
import { Payroll } from './ui/pages/Payroll';
import { Reports } from './ui/pages/Reports';
import { VerifyInvoice } from './ui/pages/VerifyInvoice';
import { EmptyState } from './ui/components/EmptyState';
import { Construction } from 'lucide-react';
import { AR_STRINGS } from './ui/strings/ar';

import { useNavigationIntent } from './ui/context/NavigationIntentContext';

const LEGACY_ROUTE_MAP: Record<string, { target: NavItemKey; subTab?: string }> = {
  '/': { target: 'dashboard' },
  '/dashboard': { target: 'dashboard' },
  '/today': { target: 'dashboard' },
  '/sales': { target: 'invoices', subTab: 'sales' },
  '/invoices': { target: 'invoices', subTab: 'sales' },
  '/purchases': { target: 'invoices', subTab: 'purchases' },
  '/installments': { target: 'invoices', subTab: 'installments' },
  '/customers': { target: 'parties', subTab: 'customers' },
  '/parties': { target: 'parties', subTab: 'customers' },
  '/suppliers': { target: 'parties', subTab: 'suppliers' },
  '/quotations': { target: 'quotations' },
  '/pos': { target: 'pos' },
  '/cashier': { target: 'pos' },
  '/returns': { target: 'returns' },
  '/inventory': { target: 'inventory', subTab: 'products' },
  '/products': { target: 'inventory', subTab: 'products' },
  '/batches': { target: 'inventory', subTab: 'products' },
  '/movements': { target: 'inventory', subTab: 'movements' },
  '/counts': { target: 'inventory', subTab: 'stock_counts' },
  '/stock-counts': { target: 'inventory', subTab: 'stock_counts' },
  '/transfers': { target: 'inventory', subTab: 'transfers' },
  '/stock-alerts': { target: 'inventory', subTab: 'alerts' },
  '/vouchers': { target: 'expenses', subTab: 'payments' },
  '/payments': { target: 'expenses', subTab: 'payments' },
  '/expenses': { target: 'expenses', subTab: 'expenses' },
  '/recurring': { target: 'expenses', subTab: 'recurring' },
  '/payroll': { target: 'payroll' },
  '/accounting': { target: 'accounting', subTab: 'journal' },
  '/journal': { target: 'accounting', subTab: 'journal' },
  '/trial-balance': { target: 'accounting', subTab: 'trial_balance' },
  '/closing': { target: 'accounting', subTab: 'closing' },
  '/reports': { target: 'reports' },
  '/market': { target: 'market' },
  '/orders': { target: 'market', subTab: 'orders' },
  '/complaints': { target: 'market', subTab: 'complaints' },
  '/alerts': { target: 'alerts' },
  '/notifications': { target: 'alerts' },
  '/employees': { target: 'employees' },
  '/settings': { target: 'settings' },
  '/backup': { target: 'settings', subTab: 'backup' },
  '/error-log': { target: 'settings', subTab: 'errors' },
  '/errors': { target: 'settings', subTab: 'errors' },
  '/audit-log': { target: 'audit_log' },
  '/self-test': { target: 'self_test' },
  '/admin': { target: 'merchants_admin' },
  '/merchants': { target: 'merchants_admin' },
  '/customer': { target: 'customer_portal' },
  '/portal': { target: 'customer_portal' },
};

function resolveRouteFromLocation(): { target: NavItemKey; subTab?: string } | null {
  if (typeof window === 'undefined') return null;
  const rawHash = window.location.hash.replace(/^#/, '');
  const candidate = (rawHash.startsWith('/') ? rawHash : window.location.pathname)
    .toLowerCase()
    .replace(/\/+$/, '') || '/';
  const resolved = LEGACY_ROUTE_MAP[candidate] || null;
  if (!resolved) return null;
  if (resolved.target === 'self_test' && !APP_CONFIG.demoMode) {
    return null;
  }
  return resolved;
}

const HOME_DASHBOARD_ROLES = new Set([
  'owner',
  'accountant',
  'external_accountant',
  'cashier',
  'warehouse_keeper',
]);

function parseVerifyTokenFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/verify\/([^/]+)\/?$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

const MainRouter: React.FC = () => {
  const { user, isLoading } = useAuth();
  const { allowDepthEffects } = useMotionPrefs();
  const { navigateWithIntent } = useNavigationIntent();
  const [activeTab, setActiveTabState] = useState<NavItemKey>(() => {
    const resolved = resolveRouteFromLocation();
    if (resolved && (resolved.target !== 'self_test' || APP_CONFIG.demoMode)) {
      return resolved.target;
    }
    return 'dashboard';
  });
  const initialRouteHandledRef = React.useRef(false);

  const setActiveTab = useCallback(
    (next: NavItemKey) => {
      if (next === activeTab) return;
      runWithViewTransition(() => {
        setActiveTabState(next);
      }, allowDepthEffects);
    },
    [activeTab, allowDepthEffects]
  );

  // Sync legacy pathname/hash routes on initial load and browser back/forward
  useEffect(() => {
    if (!user) return;
    const allowed = getAllowedNavItems(user.role);
    const canSee = (key: NavItemKey) =>
      allowed.some((item) => item.key === key) ||
      (key === 'dashboard' && HOME_DASHBOARD_ROLES.has(user.role));

    if (!initialRouteHandledRef.current) {
      initialRouteHandledRef.current = true;
      const resolved = resolveRouteFromLocation();
      if (resolved && canSee(resolved.target)) {
        if (resolved.subTab) {
          navigateWithIntent(resolved.target, { subTab: resolved.subTab });
        } else {
          setActiveTabState(resolved.target);
        }
        return;
      }
    }

    if (!canSee(activeTab)) {
      if (HOME_DASHBOARD_ROLES.has(user.role)) {
        setActiveTabState('dashboard');
      } else if (allowed.length > 0) {
        setActiveTabState(allowed[0].key);
      }
    }
  }, [user, activeTab, navigateWithIntent]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopOrHash = () => {
      const resolved = resolveRouteFromLocation();
      if (!resolved || !user) return;
      const allowed = getAllowedNavItems(user.role);
      const canSee =
        allowed.some((item) => item.key === resolved.target) ||
        (resolved.target === 'dashboard' && HOME_DASHBOARD_ROLES.has(user.role));
      if (!canSee) return;
      if (resolved.subTab) {
        navigateWithIntent(resolved.target, { subTab: resolved.subTab });
      } else {
        setActiveTabState(resolved.target);
      }
    };
    window.addEventListener('popstate', onPopOrHash);
    window.addEventListener('hashchange', onPopOrHash);
    return () => {
      window.removeEventListener('popstate', onPopOrHash);
      window.removeEventListener('hashchange', onPopOrHash);
    };
  }, [user, navigateWithIntent]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo(0, 0);
    }
  }, [activeTab]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-canvas flex flex-col items-center justify-center p-4 gap-4" dir="rtl">
        <Logo size="lg" showWordmark={false} />
        <p className="text-[15px] font-semibold text-muted">{AR_STRINGS.common.loading}</p>
      </div>
    );
  }

  if (!user) {
    return <Login />;
  }

  // Render view corresponding to activeTab
  const renderContent = () => {
    switch (activeTab) {
      case 'dashboard':
        return <Dashboard />;
      case 'market':
        return <Market />;
      case 'pos':
        return <PosCashier />;
      case 'invoices':
        return <Invoices />;
      case 'quotations':
        return <Quotations />;
      case 'returns':
        return <Returns />;
      case 'inventory':
        return <Inventory />;
      case 'parties':
        return <Parties />;
      case 'accounting':
        return <Accounting />;
      case 'reports':
        return <Reports />;
      case 'expenses':
        return <Expenses />;
      case 'payroll':
        return <Payroll />;
      case 'employees':
        return <Employees />;
      case 'settings':
        return <Settings />;
      case 'alerts':
        return <Alerts />;
      case 'audit_log':
        return <AuditLogPage />;
      case 'customer_portal':
        return <CustomerPortal />;
      case 'merchants_admin':
        return <AdminMerchants />;
      case 'self_test':
        if (!APP_CONFIG.demoMode) {
          return <Dashboard />;
        }
        return (
          <Suspense
            fallback={
              <div className="p-8 text-center text-[14px] text-muted" dir="rtl">
                {AR_STRINGS.common.loading}
              </div>
            }
          >
            <LazySelfTest />
          </Suspense>
        );
      default:
        return (
          <div className="p-6 max-w-4xl mx-auto" dir="rtl">
            <EmptyState
              icon={<Construction className="w-6 h-6 text-warning-ink" strokeWidth={1.75} />}
              title={`شاشة: ${AR_STRINGS.nav[activeTab] || activeTab}`}
              description="هذه الشاشة غير متوفرة حالياً."
              actionLabel="العودة للرئيسية"
              onAction={() => setActiveTab('dashboard')}
            />
          </div>
        );
    }
  };

  return (
    <AppShell currentTab={activeTab} onNavigate={setActiveTab}>
      <div key={activeTab} className="w1-page-enter">
        {renderContent()}
      </div>
    </AppShell>
  );
};

export default function App() {
  const [verifyToken, setVerifyToken] = useState<string | null>(() =>
    typeof window !== 'undefined' ? parseVerifyTokenFromPath(window.location.pathname) : null
  );
  const [corruptInfo, setCorruptInfo] = useState<CorruptBackupInfo | null>(() => {
    try {
      return repository.getCorruptBackupInfo();
    } catch {
      return null;
    }
  });

  useEffect(() => {
    const existing = repository.getCorruptBackupInfo();
    if (existing) {
      setCorruptInfo(existing);
    }
    return repository.subscribeStorageError((err) => {
      if (err.code === 'STORAGE_CORRUPT') {
        setCorruptInfo(repository.getCorruptBackupInfo());
      }
    });
  }, []);

  useEffect(() => {
    const syncFromLocation = () => {
      setVerifyToken(parseVerifyTokenFromPath(window.location.pathname));
    };
    const onCustomVerify = (ev: Event) => {
      const customEv = ev as CustomEvent<{ token?: string }>;
      const tok = customEv.detail?.token;
      if (tok) {
        window.history.pushState({}, '', `/verify/${encodeURIComponent(tok)}`);
        setVerifyToken(tok);
      }
    };
    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('app:open-verify', onCustomVerify);
    return () => {
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('app:open-verify', onCustomVerify);
    };
  }, []);

  const handleBackHome = useCallback(() => {
    if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
    setVerifyToken(null);
  }, []);

  useEffect(() => {
    const onWindowError = (event: ErrorEvent) => {
      unexpectedErrorLog.record({
        source: 'window_error',
        error: event.error || event.message,
        code: 'WINDOW_UNCAUGHT_ERROR',
        screen: window.location.pathname,
      });
    };
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      unexpectedErrorLog.record({
        source: 'unhandled_rejection',
        error: event.reason,
        code: 'UNHANDLED_REJECTION',
        screen: window.location.pathname,
      });
    };
    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    return () => {
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    };
  }, []);

  if (corruptInfo) {
    return (
      <ThemeProvider>
        <StorageCorruptRecovery
          info={corruptInfo}
          onRecovered={() => {
            setCorruptInfo(null);
            window.location.reload();
          }}
        />
      </ThemeProvider>
    );
  }

  if (verifyToken !== null) {
    return (
      <ThemeProvider>
        <ErrorBoundary onRecoverHome={handleBackHome}>
          <PrintProvider>
            <VerifyInvoice token={verifyToken} onBackHome={handleBackHome} />
          </PrintProvider>
        </ErrorBoundary>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider>
      <ErrorBoundary onRecoverHome={handleBackHome}>
        <ToastProvider>
          <AuthProvider>
            <MotionProvider>
              <UiModeProvider>
                <OfflineProvider>
                  <PrintProvider>
                    <MainRouter />
                  </PrintProvider>
                </OfflineProvider>
              </UiModeProvider>
            </MotionProvider>
          </AuthProvider>
        </ToastProvider>
      </ErrorBoundary>
    </ThemeProvider>
  );
}
