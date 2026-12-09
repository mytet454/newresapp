/**
 * src/ui/components/OfflineScreen.tsx
 * Clinical Ledger Friendly Arabic Offline Screen shown for online-only modules while disconnected.
 * POS (Cashier) and Stock Count remain accessible offline via the IndexedDB queue.
 */
import React from 'react';
import { Calculator, Package, RefreshCw, WifiOff } from 'lucide-react';
import { NavItemKey, UserRole } from '../../domain/types';
import { Button } from './Button';

interface OfflineScreenProps {
  role: UserRole;
  pendingCount?: number;
  onNavigate: (tab: NavItemKey) => void;
  onRetryConnection?: () => void;
}

export const OfflineScreen: React.FC<OfflineScreenProps> = ({
  role,
  pendingCount = 0,
  onNavigate,
  onRetryConnection,
}) => {
  const canUsePos = role === 'owner' || role === 'accountant' || role === 'cashier';
  const canUseInventory = role === 'owner' || role === 'accountant' || role === 'warehouse_keeper';

  return (
    <div
      data-testid="offline-screen"
      className="max-w-2xl mx-auto my-8 clinical-card p-6 sm:p-8 text-center space-y-5"
      dir="rtl"
      lang="ar"
    >
      <div className="w-14 h-14 mx-auto rounded-[var(--radius-card)] bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] text-[var(--color-warning-ink)] flex items-center justify-center">
        <WifiOff className="w-7 h-7" strokeWidth={1.75} />
      </div>

      <div className="space-y-2">
        <h1 className="clinical-heading-2">الاتصال بالإنترنت غير متوفر حالياً</h1>
        <p className="text-[16px] text-[var(--color-ink)] clinical-prose">
          هذه الشاشة تتطلب اتصالاً بالإنترنت لضمان دقة القيود والمزامنة اللحظية.
        </p>
        <p className="text-[14px] text-[var(--color-muted)] clinical-prose">
          يمكنك مواصلة العمل دون اتصال في <strong>مبيعات نقطة البيع (الكاشير)</strong> و<strong>الجرد الفعلي</strong> فقط، وستتم المزامنة تلقائياً فور عودة الشبكة.
        </p>
        {pendingCount > 0 && (
          <p className="text-[14px] font-semibold text-[var(--color-warning-ink)] num-tabular">
            توجد {pendingCount} عمليات محفوظة محلياً بانتظار المزامنة.
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        {canUsePos && (
          <Button
            variant="primary"
            onClick={() => onNavigate('pos')}
            leftIcon={<Calculator className="w-5 h-5" strokeWidth={1.75} />}
          >
            الانتقال إلى نقطة البيع
          </Button>
        )}
        {canUseInventory && (
          <Button
            variant={canUsePos ? 'secondary' : 'primary'}
            onClick={() => onNavigate('inventory')}
            leftIcon={<Package className="w-5 h-5" strokeWidth={1.75} />}
          >
            الانتقال إلى جرد المخزون
          </Button>
        )}
        {onRetryConnection && (
          <Button
            variant="secondary"
            onClick={onRetryConnection}
            leftIcon={<RefreshCw className="w-5 h-5" strokeWidth={1.75} />}
          >
            إعادة فحص الاتصال
          </Button>
        )}
      </div>
    </div>
  );
};
