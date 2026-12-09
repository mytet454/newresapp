/**
 * src/ui/pages/Alerts.tsx
 * Clinical Ledger Owner Suspicious-Activity Alerts Screen (Step 13):
 * - Displays alerts detected across the 7 suspicious-activity rules
 * - Filter chips: الكل · بانتظار المراجعة · تمت المراجعة
 * - Drawer inspection + "تأكيد المراجعة" modal workflow with audit trail
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { SUSPICIOUS_RULE_LABELS } from '../../domain/suspiciousActivity';
import { SuspiciousAlert } from '../../domain/types';
import { services } from '../../services';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { AR_STRINGS } from '../strings/ar';
import { Button } from '../components/Button';
import { Column, DataTable, RowAction } from '../components/DataTable';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import { TableSkeleton } from '../components/Skeletons';
import { StatusBadge } from '../components/StatusBadge';

export const Alerts: React.FC = () => {
  const { user, office } = useAuth();
  const { showToast } = useToast();

  const [alerts, setAlerts] = useState<SuspiciousAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [selectedAlert, setSelectedAlert] = useState<SuspiciousAlert | null>(null);
  const [reviewTarget, setReviewTarget] = useState<SuspiciousAlert | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [isReviewing, setIsReviewing] = useState(false);

  const loadAlerts = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      setLoadError(null);
      const data = await services.getSuspiciousAlerts(user, { status: 'all' });
      setAlerts(data);
    } catch (err: any) {
      setLoadError(
        err?.message || 'تعذر تحميل تنبيهات الرقابة والأنشطة المشبوهة. اضغط إعادة المحاولة.'
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  const filteredAlerts = useMemo(() => {
    if (statusFilter === 'unreviewed') return alerts.filter((a) => !a.reviewed);
    if (statusFilter === 'reviewed') return alerts.filter((a) => a.reviewed);
    return alerts;
  }, [alerts, statusFilter]);

  const unreviewedCount = useMemo(() => alerts.filter((a) => !a.reviewed).length, [alerts]);
  const highSeverityCount = useMemo(
    () => alerts.filter((a) => !a.reviewed && a.severity === 'high').length,
    [alerts]
  );

  const handleConfirmReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !reviewTarget) return;
    setIsReviewing(true);
    try {
      await services.reviewSuspiciousAlert(user, reviewTarget.id, reviewNote);
      showToast(AR_STRINGS.alerts.reviewedSuccess, 'success');
      setReviewTarget(null);
      setReviewNote('');
      setSelectedAlert(null);
      await loadAlerts();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('app:alerts-updated'));
      }
    } catch (err: any) {
      showToast(err?.message || 'تعذر توثيق مراجعة التنبيه.', 'error');
    } finally {
      setIsReviewing(false);
    }
  };

  const columns: Column<SuspiciousAlert>[] = [
    {
      key: 'title',
      header: 'التنبيه والقاعدة',
      mobilePriority: 1,
      searchValue: (item) =>
        `${item.title} ${item.details} ${SUSPICIOUS_RULE_LABELS[item.ruleKey] || ''} ${item.actorName} ${item.entityNumber || ''}`,
      render: (item) => (
        <div className="space-y-0.5 max-w-md">
          <div className="font-semibold text-[var(--color-ink)]">{item.title}</div>
          <div className="text-[13px] text-[var(--color-muted)]">{item.details}</div>
        </div>
      ),
    },
    {
      key: 'actorName',
      header: 'الموظف المنفّذ',
      mobilePriority: 2,
      render: (item) => (
        <div className="text-[14px]">
          <div className="font-semibold text-[var(--color-ink)]">{item.actorName}</div>
          <div className="text-[13px] text-[var(--color-muted)]">
            {AR_STRINGS.roles[item.actorRole] || item.actorRole}
          </div>
        </div>
      ),
    },
    {
      key: 'severity',
      header: 'الخطورة',
      mobilePriority: 'hide',
      render: (item) =>
        item.severity === 'high' ? (
          <StatusBadge variant="danger" size="sm">
            عالية الخطورة
          </StatusBadge>
        ) : (
          <StatusBadge variant="warning" size="sm">
            متوسطة
          </StatusBadge>
        ),
    },
    {
      key: 'reviewed',
      header: 'الحالة',
      mobilePriority: 'status',
      render: (item) =>
        item.reviewed ? (
          <StatusBadge variant="success" size="sm">
            تمت المراجعة
          </StatusBadge>
        ) : (
          <StatusBadge variant="warning" size="sm">
            بانتظار المراجعة
          </StatusBadge>
        ),
    },
    {
      key: 'detectedAt',
      header: 'وقت الرصد',
      sortable: true,
      mobilePriority: 'hide',
      render: (item) => (
        <div className="num-tabular text-[13px]">
          <div className="font-semibold text-[var(--color-ink)]">
            {new Date(item.detectedAt).toLocaleDateString('ar-IQ')}
          </div>
          <div className="text-[var(--color-muted)]">
            {new Date(item.detectedAt).toLocaleTimeString('ar-IQ')}
          </div>
        </div>
      ),
    },
  ];

  const getRowActions = (item: SuspiciousAlert): RowAction<SuspiciousAlert>[] => {
    const actions: RowAction<SuspiciousAlert>[] = [
      {
        key: 'inspect',
        label: 'عرض التفاصيل',
        icon: <Eye className="w-4 h-4" strokeWidth={1.75} />,
        onClick: () => setSelectedAlert(item),
      },
    ];
    if (!item.reviewed) {
      actions.push({
        key: 'review',
        label: AR_STRINGS.alerts.markReviewed,
        icon: <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />,
        onClick: () => {
          setReviewNote('');
          setReviewTarget(item);
        },
      });
    }
    return actions;
  };

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--color-line)]">
        <div>
          <h1 className="clinical-heading-1 flex items-center gap-2.5">
            <ShieldAlert className="w-7 h-7 text-[var(--color-danger-ink)] shrink-0" strokeWidth={1.75} />
            <span>{AR_STRINGS.alerts.title}</span>
          </h1>
          <p className="text-[14px] text-[var(--color-muted)] mt-1 clinical-prose">
            {AR_STRINGS.alerts.subtitle} — {office?.name || 'المكتب الطبي'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {highSeverityCount > 0 && (
            <StatusBadge variant="danger">
              <span className="num-tabular">{highSeverityCount}</span> تنبيهات عالية الخطورة
            </StatusBadge>
          )}
          <StatusBadge variant={unreviewedCount > 0 ? 'warning' : 'success'}>
            بانتظار المراجعة: <span className="num-tabular">{unreviewedCount}</span>
          </StatusBadge>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadAlerts()}
            leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
          >
            تحديث
          </Button>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="p-4 rounded-[var(--radius-control)] bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] flex items-center justify-between gap-3"
        >
          <span className="text-[14px] font-semibold text-[var(--color-danger-ink)]">
            {loadError}
          </span>
          <Button variant="secondary" size="sm" onClick={() => void loadAlerts()}>
            إعادة المحاولة
          </Button>
        </div>
      )}

      {loading ? (
        <TableSkeleton rows={5} />
      ) : (
        <DataTable<SuspiciousAlert>
          title="سجل التنبيهات الرقابية"
          columns={columns}
          data={filteredAlerts}
          keyExtractor={(item) => item.id}
          exportFileName="suspicious_alerts"
          dateAccessor={(item) => item.detectedAt}
          filterOptions={[
            { label: AR_STRINGS.alerts.filterUnreviewed, value: 'unreviewed' },
            { label: AR_STRINGS.alerts.filterReviewed, value: 'reviewed' },
          ]}
          filterValue={statusFilter}
          onFilterChange={setStatusFilter}
          rowActions={getRowActions}
          previewTitle={(item) => item.title}
          previewSubtitle={(item) =>
            `${SUSPICIOUS_RULE_LABELS[item.ruleKey] || item.ruleKey} • ${item.actorName}`
          }
          renderPreview={(item, closeDrawer) => (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {item.severity === 'high' ? (
                  <StatusBadge variant="danger">عالية الخطورة</StatusBadge>
                ) : (
                  <StatusBadge variant="warning">متوسطة الخطورة</StatusBadge>
                )}
                {item.reviewed ? (
                  <StatusBadge variant="success">تمت المراجعة</StatusBadge>
                ) : (
                  <StatusBadge variant="warning">بانتظار المراجعة</StatusBadge>
                )}
              </div>

              <div className="p-4 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] space-y-2 text-[14px]">
                <p className="font-semibold text-[var(--color-ink)]">{item.details}</p>
                <div className="space-y-1.5 pt-2 border-t border-[var(--color-line)]">
                  <div>
                    <span className="text-[var(--color-muted)]">القاعدة المفعّلة: </span>
                    <span className="font-semibold">
                      {SUSPICIOUS_RULE_LABELS[item.ruleKey] || item.ruleKey}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--color-muted)]">الموظف المنفّذ: </span>
                    <span className="font-semibold">
                      {item.actorName} ({AR_STRINGS.roles[item.actorRole]})
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--color-muted)]">السجل المرتبط: </span>
                    <span className="num-tabular font-semibold">
                      {item.entityNumber || item.entityId}
                    </span>
                  </div>
                </div>
              </div>

              {!item.reviewed && (
                <Button
                  variant="primary"
                  onClick={() => {
                    closeDrawer();
                    setReviewNote('');
                    setReviewTarget(item);
                  }}
                  leftIcon={<CheckCircle2 className="w-5 h-5" strokeWidth={1.75} />}
                >
                  {AR_STRINGS.alerts.markReviewed}
                </Button>
              )}
            </div>
          )}
          previewFullPageLabel="تفاصيل التنبيه"
          onOpenFullPage={(item) => setSelectedAlert(item)}
          emptyTitle={AR_STRINGS.alerts.emptyTitle}
          emptyDescription={AR_STRINGS.alerts.emptyDesc}
        />
      )}

      {/* Detail Modal */}
      <Modal
        isOpen={!!selectedAlert}
        onClose={() => setSelectedAlert(null)}
        title={selectedAlert?.title || 'تفاصيل التنبيه الرقابي'}
        maxWidth="lg"
      >
        {selectedAlert && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {selectedAlert.severity === 'high' ? (
                <StatusBadge variant="danger">عالية الخطورة</StatusBadge>
              ) : (
                <StatusBadge variant="warning">متوسطة الخطورة</StatusBadge>
              )}
              {selectedAlert.reviewed ? (
                <StatusBadge variant="success">تمت المراجعة</StatusBadge>
              ) : (
                <StatusBadge variant="warning">بانتظار المراجعة</StatusBadge>
              )}
            </div>

            <div className="p-4 rounded-[var(--radius-control)] bg-[var(--color-surface-subtle)] border border-[var(--color-line)] space-y-2 text-[14px]">
              <p className="font-semibold text-[var(--color-ink)]">{selectedAlert.details}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--color-line)]">
                <div>
                  <span className="text-[var(--color-muted)]">القاعدة المفعّلة: </span>
                  <span className="font-semibold">
                    {SUSPICIOUS_RULE_LABELS[selectedAlert.ruleKey] || selectedAlert.ruleKey}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--color-muted)]">الموظف المنفّذ: </span>
                  <span className="font-semibold">
                    {selectedAlert.actorName} ({AR_STRINGS.roles[selectedAlert.actorRole]})
                  </span>
                </div>
                <div>
                  <span className="text-[var(--color-muted)]">السجل المرتبط: </span>
                  <span className="num-tabular font-semibold">
                    {selectedAlert.entityNumber || selectedAlert.entityId}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--color-muted)]">وقت الرصد: </span>
                  <span className="num-tabular font-semibold">
                    {new Date(selectedAlert.detectedAt).toLocaleString('ar-IQ')}
                  </span>
                </div>
              </div>
            </div>

            {selectedAlert.reviewed && (
              <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-success-bg)] border border-[var(--color-success-border)] text-[14px] text-[var(--color-success-ink)]">
                <p className="font-semibold">
                  تمت المراجعة بواسطة {selectedAlert.reviewedByName} في{' '}
                  <span className="num-tabular">
                    {selectedAlert.reviewedAt
                      ? new Date(selectedAlert.reviewedAt).toLocaleString('ar-IQ')
                      : ''}
                  </span>
                </p>
                {selectedAlert.reviewNote && <p className="mt-1">ملاحظة المالك: {selectedAlert.reviewNote}</p>}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[var(--color-line)]">
              <Button variant="secondary" onClick={() => setSelectedAlert(null)}>
                {AR_STRINGS.common.back}
              </Button>
              {!selectedAlert.reviewed && (
                <Button
                  variant="primary"
                  onClick={() => {
                    const target = selectedAlert;
                    setSelectedAlert(null);
                    setReviewNote('');
                    setReviewTarget(target);
                  }}
                  leftIcon={<CheckCircle2 className="w-5 h-5" strokeWidth={1.75} />}
                >
                  {AR_STRINGS.alerts.markReviewed}
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Review Confirmation Modal */}
      <Modal
        isOpen={!!reviewTarget}
        onClose={() => setReviewTarget(null)}
        title="تأكيد مراجعة التنبيه الرقابي"
        maxWidth="md"
      >
        {reviewTarget && (
          <form onSubmit={handleConfirmReview} className="space-y-4">
            <div className="p-3.5 rounded-[var(--radius-control)] bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] text-[14px] text-[var(--color-warning-ink)] flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} />
              <div>
                <div className="font-bold">{reviewTarget.title}</div>
                <div className="mt-0.5">{reviewTarget.details}</div>
              </div>
            </div>

            <Input
              label="ملاحظة المراجعة والقرار (اختياري)"
              placeholder="مثال: تم التحقق من الموافقة المسبقة للخصم مع العميل"
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
            />

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[var(--color-line)]">
              <Button type="button" variant="secondary" onClick={() => setReviewTarget(null)}>
                {AR_STRINGS.common.back}
              </Button>
              <Button
                type="submit"
                variant="primary"
                isLoading={isReviewing}
                leftIcon={<CheckCircle2 className="w-5 h-5" strokeWidth={1.75} />}
              >
                {AR_STRINGS.alerts.markReviewed}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
