/**
 * src/ui/components/OfflineConflictsModal.tsx
 * Conflict review screen for Step 12 Offline Mode.
 * Shows conflicts clearly without silently overwriting stock or accounting data.
 */
import React from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, RefreshCw, ShoppingBag, Trash2 } from 'lucide-react';
import { OfflineQueuedOperation } from '../../domain/types';
import { useOffline } from '../context/OfflineContext';
import { AR_STRINGS } from '../strings/ar';
import { Button } from './Button';
import { Modal } from './Modal';
import { StatusBadge } from './StatusBadge';

export interface OfflineConflictsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const OfflineConflictsModal: React.FC<OfflineConflictsModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { conflictOps, pendingOps, isOnline, isSyncing, retryConflictOp, dismissOp, syncNow } =
    useOffline();

  const formatDt = (iso: string) => {
    try {
      return new Date(iso).toLocaleString('en-GB', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso.slice(0, 16);
    }
  };

  const renderOpKindBadge = (op: OfflineQueuedOperation) => {
    if (op.kind === 'sale') {
      return (
        <StatusBadge
          variant="teal"
          size="sm"
          icon={<ShoppingBag className="w-3.5 h-3.5" strokeWidth={1.75} />}
        >
          {AR_STRINGS.offline.kindSale}
        </StatusBadge>
      );
    }
    return (
      <StatusBadge
        variant="neutral"
        size="sm"
        icon={<ClipboardCheck className="w-3.5 h-3.5" strokeWidth={1.75} />}
      >
        {AR_STRINGS.offline.kindStockCount}
      </StatusBadge>
    );
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={AR_STRINGS.offline.conflictsModalTitle}
      maxWidth="xl"
    >
      <div className="space-y-4" dir="rtl">
        <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] text-[14px] text-[var(--color-warning-ink)] flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
          <p className="clinical-prose">{AR_STRINGS.offline.conflictsModalSubtitle}</p>
        </div>

        {conflictOps.length === 0 ? (
          <div className="p-6 text-center rounded-[var(--radius-control)] border border-[var(--color-line)] bg-[var(--color-canvas)] space-y-2">
            <CheckCircle2
              className="w-8 h-8 text-[var(--color-success-ink)] mx-auto"
              strokeWidth={1.75}
            />
            <div className="text-[16px] font-semibold text-[var(--color-ink)]">
              {AR_STRINGS.offline.noConflictsTitle}
            </div>
            <p className="text-[14px] text-[var(--color-muted)]">
              {pendingOps.length > 0
                ? `توجد ${pendingOps.length} عملية معلقة بانتظار المزامنة عند توفر الاتصال.`
                : 'جميع العمليات المحلية متزامنة مع النظام.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--color-line)] border border-[var(--color-line)] rounded-[var(--radius-control)] overflow-hidden bg-[var(--color-surface)]">
            {conflictOps.map((op) => (
              <div key={op.id} className="p-4 space-y-3" data-testid={`offline-conflict-${op.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {renderOpKindBadge(op)}
                    <span className="font-bold text-[15px] text-[var(--color-ink)] truncate">
                      {op.summaryLabel}
                    </span>
                  </div>
                  <span className="text-[13px] text-[var(--color-muted)] num-tabular" dir="ltr">
                    {formatDt(op.createdAt)}
                  </span>
                </div>

                <div className="p-3 rounded-[var(--radius-control)] bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] text-[14px] text-[var(--color-danger-ink)] space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                    <span>{op.conflictReason || 'تعارض أثناء المزامنة'}</span>
                  </div>
                  {op.conflictDetails && (
                    <p className="text-[13px] text-[var(--color-ink)]">{op.conflictDetails}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[12px] text-[var(--color-muted)] num-tabular">
                    معرّف العملية: {op.clientOpId}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!isOnline || isSyncing}
                      onClick={() => retryConflictOp(op.id)}
                      leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
                    >
                      {AR_STRINGS.offline.retryOperation}
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => dismissOp(op.id)}
                      leftIcon={<Trash2 className="w-4 h-4" strokeWidth={1.75} />}
                    >
                      {AR_STRINGS.offline.dismissOperation}
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {pendingOps.length > 0 && (
          <div className="pt-2 border-t border-[var(--color-line)] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-semibold text-[var(--color-ink)]">
                عمليات بانتظار المزامنة ({pendingOps.length})
              </span>
              {isOnline && (
                <Button
                  variant="primary"
                  size="sm"
                  isLoading={isSyncing}
                  onClick={() => syncNow(false)}
                  leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
                >
                  {AR_STRINGS.offline.syncNowButton}
                </Button>
              )}
            </div>
            <div className="divide-y divide-[var(--color-line)] border border-[var(--color-line)] rounded-[var(--radius-control)] bg-[var(--color-canvas)]">
              {pendingOps.map((op) => (
                <div key={op.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-[14px]">
                  <div className="flex items-center gap-2 min-w-0">
                    {renderOpKindBadge(op)}
                    <span className="truncate text-[var(--color-ink)]">{op.summaryLabel}</span>
                  </div>
                  <span className="text-[12px] text-[var(--color-muted)] num-tabular shrink-0" dir="ltr">
                    {formatDt(op.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex justify-end pt-2 border-t border-[var(--color-line)]">
          <Button variant="ghost" onClick={onClose}>
            {AR_STRINGS.common.back}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
