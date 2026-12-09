/**
 * src/ui/components/ErrorBoundary.tsx
 * Clinical Ledger Friendly Arabic Error Screen + Unexpected Error Logger.
 */
import React from 'react';
import { Home, RefreshCw, ShieldAlert } from 'lucide-react';
import { unexpectedErrorLog } from '../../data/unexpectedErrorLog';
import { toSafeArabicErrorMessage } from '../../domain/security';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  onRecoverHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  safeMessage: string;
  errorId: string | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      safeMessage: '',
      errorId: null,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      safeMessage: toSafeArabicErrorMessage(
        error,
        'حدث خطأ غير متوقع أثناء عرض هذه الشاشة. تم تسجيل الواقعة لحماية بيانات المكتب.'
      ),
      errorId: null,
    };
  }

  componentDidCatch(error: Error): void {
    const entry = unexpectedErrorLog.record({
      source: 'ui_boundary',
      error,
      code: 'UI_RENDER_ERROR',
      screen: typeof window !== 'undefined' ? window.location.pathname : undefined,
    });
    this.setState({ errorId: entry.id });
  }

  private handleResetAndReload = () => {
    this.setState({ hasError: false, safeMessage: '', errorId: null });
    if (this.props.onRecoverHome) {
      this.props.onRecoverHome();
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleRetryRender = () => {
    this.setState({ hasError: false, safeMessage: '', errorId: null });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        className="min-h-screen bg-[var(--color-canvas)] flex items-center justify-center p-4"
        dir="rtl"
        lang="ar"
      >
        <div
          role="alert"
          className="w-full max-w-lg clinical-card p-6 sm:p-8 space-y-5 text-center"
        >
          <div className="w-14 h-14 mx-auto rounded-[var(--radius-card)] bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] text-[var(--color-danger-ink)] flex items-center justify-center">
            <ShieldAlert className="w-7 h-7" strokeWidth={1.75} />
          </div>

          <div className="space-y-2">
            <h1 className="clinical-heading-2">تعذر إتمام عرض الشاشة</h1>
            <p className="text-[16px] text-[var(--color-ink)] clinical-prose">
              {this.state.safeMessage}
            </p>
            <p className="text-[14px] text-[var(--color-muted)] clinical-prose">
              سجلاتك المالية والمخزنية محفوظة ولم تتأثر. يمكنك إعادة المحاولة أو العودة للرئيسية.
            </p>
            {this.state.errorId && (
              <p className="text-[13px] text-[var(--color-muted)] num-tabular">
                مرجع السجل: {this.state.errorId}
              </p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={this.handleRetryRender}
              className="w-full sm:w-auto min-h-[44px] px-5 rounded-[var(--radius-control)] bg-[var(--color-primary)] hover:bg-[var(--color-primary-strong)] text-white text-[15px] font-semibold inline-flex items-center justify-center gap-2 clinical-press clinical-focus cursor-pointer"
            >
              <RefreshCw className="w-5 h-5" strokeWidth={1.75} />
              <span>إعادة المحاولة</span>
            </button>
            <button
              type="button"
              onClick={this.handleResetAndReload}
              className="w-full sm:w-auto min-h-[44px] px-5 rounded-[var(--radius-control)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-subtle)] border border-[var(--color-control-border)] text-[var(--color-ink)] text-[15px] font-semibold inline-flex items-center justify-center gap-2 clinical-press clinical-focus cursor-pointer"
            >
              <Home className="w-5 h-5" strokeWidth={1.75} />
              <span>العودة للرئيسية</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
