/**
 * src/ui/components/compact/BottomSheet.tsx
 * Material Design 3 inspired Bottom Sheet:
 * - Rounded top corners (28px via --radius-sheet), soft elevation shadow, drag handle
 * - Supports swipe-down-to-close on the header/handle area
 * - Full RTL, Escape/backdrop dismiss, focus trap, and Light/Dark Mode support
 * - Scrollable content body with optional sticky footer action bar
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useFocusTrap } from '../../hooks/useFocusTrap';

export interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl';
}

const MAX_WIDTH_CLASS: Record<NonNullable<BottomSheetProps['maxWidth']>, string> = {
  sm: 'sm:max-w-md',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-xl',
  xl: 'sm:max-w-2xl',
};

const DISMISS_DRAG_THRESHOLD = 90;

export const BottomSheet: React.FC<BottomSheetProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidth = 'md',
}) => {
  const titleId = useId();
  const descId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragStartYRef = useRef<number | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  useFocusTrap(isOpen, sheetRef, onClose);

  useEffect(() => {
    if (!isOpen) {
      setDragOffsetY(0);
      setIsDragging(false);
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    dragStartYRef.current = e.clientY;
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const delta = e.clientY - dragStartYRef.current;
    if (delta > 0) {
      setDragOffsetY(delta);
    } else {
      setDragOffsetY(0);
    }
  };

  const handlePointerEnd = () => {
    if (dragStartYRef.current === null) return;
    const shouldClose = dragOffsetY >= DISMISS_DRAG_THRESHOLD;
    dragStartYRef.current = null;
    setIsDragging(false);
    setDragOffsetY(0);
    if (shouldClose) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[var(--z-sheet)] flex items-end sm:items-end justify-center bg-overlay backdrop-blur-[2px] w1-backdrop-in"
      dir="rtl"
      lang="ar"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />

      <div
        ref={sheetRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? descId : undefined}
        style={{
          transform: dragOffsetY > 0 ? `translate3d(0, ${dragOffsetY}px, 0)` : undefined,
          transition: isDragging ? 'none' : 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
        className={`relative z-10 w-full ${MAX_WIDTH_CLASS[maxWidth]} max-h-[85dvh] bg-surface text-ink rounded-t-[var(--radius-sheet)] shadow-[var(--shadow-level-4)] border-t border-line/70 flex flex-col outline-none w1-sheet-in overflow-hidden`}
      >
        {/* Drag handle & header */}
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          className="shrink-0 touch-none select-none cursor-grab active:cursor-grabbing border-b border-line/60 bg-surface"
        >
          <div className="flex justify-center pt-3 pb-1.5" aria-hidden="true">
            <span className="w-10 h-1.5 rounded-full bg-line" />
          </div>

          <div className="flex items-start justify-between gap-3 px-5 pb-4 pt-1">
            <div className="min-w-0">
              <h2 id={titleId} className="text-[19px] font-bold text-ink leading-snug truncate">
                {title}
              </h2>
              {subtitle && (
                <p id={descId} className="text-[13.5px] text-muted mt-0.5 truncate">
                  {subtitle}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="min-w-[44px] min-h-[44px] rounded-full text-muted hover:text-ink hover:bg-surface-subtle inline-flex items-center justify-center clinical-press clinical-focus cursor-pointer shrink-0 transition-colors"
            >
              <X className="w-5 h-5" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">{children}</div>

        {/* Sticky action footer */}
        {footer && (
          <div className="shrink-0 px-5 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-line/70 bg-surface-subtle/75 flex flex-wrap items-center justify-end gap-2.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
