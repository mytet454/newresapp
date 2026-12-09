/**
 * src/App.tsx
 * Master Application Root for "سوق المستلزمات الطبية" (Iraq) - Step 1 to Step 10.
 * Handles unauthenticated public /verify/:token QR route BEFORE AuthProvider.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { unexpectedErrorLog } from './data/unexpectedErrorLog';
import { getAllowedNavItems, NavItemKey } from './domain/types';
import { AuthProvider, useAuth } from './ui/context/AuthContext';
import { OfflineProvider } from './ui/context/OfflineContext';
import { ToastProvider } from './ui/context/ToastContext';
import { UiModeProvider } from './ui/context/UiModeContext';
import { ErrorBoundary } from './ui/components/ErrorBoundary';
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
import { SelfTest } from './ui/pages/SelfTest';
import { Dashboard } from './ui/pages/Dashboard';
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
  const [activeTab, setActiveTab] = useState<NavItemKey>('self_test');

  useEffect(() => {
    if (!user) return;
    const allowed = getAllowedNavItems(user.role);
    if (!allowed.some((item) => item.key === activeTab)) {
      if (allowed.length > 0) {
        setActiveTab(allowed[0].key);
      }
    }
  }, [user, activeTab]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo(0, 0);
    }
  }, [activeTab]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4" dir="rtl">
        <div className="w-16 h-16 rounded-3xl bg-teal-600 text-white flex items-center justify-center font-black text-2xl animate-bounce shadow-lg">
          س
        </div>
        <p className="mt-4 text-sm font-bold text-slate-600">{AR_STRINGS.common.loading}</p>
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
        return <SelfTest />;
      default:
        return (
          <div className="p-6 max-w-4xl mx-auto" dir="rtl">
            <EmptyState
              icon={<Construction className="w-8 h-8 text-amber-600" />}
              title={`شاشة: ${AR_STRINGS.nav[activeTab] || activeTab}`}
              description="هذه الشاشة مخصصة للخطوات اللاحقة من البريف."
              actionLabel="الانتقال إلى فحص الاعتمادية (/self-test)"
              onAction={() => setActiveTab('self_test')}
            />
          </div>
        );
    }
  };

  return (
    <AppShell currentTab={activeTab} onNavigate={setActiveTab}>
      {renderContent()}
    </AppShell>
  );
};

export default function App() {
  const [verifyToken, setVerifyToken] = useState<string | null>(() =>
    typeof window !== 'undefined' ? parseVerifyTokenFromPath(window.location.pathname) : null
  );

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

  if (verifyToken !== null) {
    return (
      <ErrorBoundary onRecoverHome={handleBackHome}>
        <VerifyInvoice token={verifyToken} onBackHome={handleBackHome} />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary onRecoverHome={handleBackHome}>
      <ToastProvider>
        <AuthProvider>
          <UiModeProvider>
            <OfflineProvider>
              <MainRouter />
            </OfflineProvider>
          </UiModeProvider>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
