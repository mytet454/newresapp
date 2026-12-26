/**
 * src/ui/components/Modal.tsx
 * Clinical Ledger W1 Modal Dialog & Mobile Bottom Sheet (Depth Level 4):
 * - Desktop: 28px dialog radius, grows from origin (scale .96 -> 1) while backdrop blur increases
 * - Phone (< md): bottom sheet with drag-to-dismiss handle (transform-only gesture)
 * - Accessible role="dialog", aria-modal="true", Escape key handling, 44px "رجوع" close button
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useFocusTrap } from '../hooks/useFocusTrap';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl';
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  description,
  children,
  maxWidth = 'md',
}) => {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const dragStartYRef = useRef<number | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  useFocusTrap(isOpen, dialogRef, onClose);

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      setDragOffsetY(0);
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  const handleDragStart = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    dragStartYRef.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  }, []);

  const handleDragMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const dy = Math.max(0, e.clientY - dragStartYRef.current);
    setDragOffsetY(dy);
  }, []);

  const handleDragEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragStartYRef.current === null) return;
      const dy = Math.max(0, e.clientY - dragStartYRef.current);
      dragStartYRef.current = null;
      if (dy > 90) {
        setDragOffsetY(0);
        onClose();
      } else {
        setDragOffsetY(0);
      }
    },
    [onClose]
  );

  if (!isOpen) return null;

  const maxWidthClasses = {
    sm: 'md:max-w-md',
    md: 'md:max-w-lg',
    lg: 'md:max-w-2xl',
    xl: 'md:max-w-4xl',
  };

  return (
    <div
      className="fixed inset-0 z-[var(--z-sheet)] flex items-end md:items-center justify-center md:p-4 bg-overlay w1-backdrop-in"
      dir="rtl"
      lang="ar"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />

      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        style={
          dragOffsetY > 0
            ? { transform: `translate3d(0, ${dragOffsetY}px, 0)`, transition: 'none' }
            : undefined
        }
        className={`relative w-full ${maxWidthClasses[maxWidth]} clinical-dialog rounded-b-none md:rounded-[var(--radius-dialog)] border border-line/70 overflow-hidden z-10 outline-none w1-sheet-in md:w1-dialog-in`}
      >
        {/* Mobile drag-to-dismiss handle */}
        <div
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          aria-hidden="true"
          className="md:hidden flex justify-center pt-2.5 pb-1 touch-none cursor-grab active:cursor-grabbing bg-surface"
        >
          <span className="w-10 h-1 rounded-full bg-control-border/50" />
        </div>

        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-line bg-surface-subtle/65">
          <div className="min-w-0">
            <h2 id={titleId} className="clinical-heading-3 truncate">
              {title}
            </h2>
            {description && (
              <p id={descId} className="text-[14px] text-muted mt-0.5 clinical-prose">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] px-2.5 rounded-[var(--radius-control)] text-muted hover:text-ink hover:bg-surface inline-flex items-center justify-center gap-1 text-[14px] font-semibold clinical-press clinical-focus cursor-pointer shrink-0"
            aria-label="رجوع"
          >
            <X className="w-5 h-5" strokeWidth={1.75} />
            <span className="hidden sm:inline">رجوع</span>
          </button>
        </div>

        <div className="p-6 max-h-[80vh] md:max-h-[85vh] overflow-y-auto bg-surface pb-safe">
          {children}
        </div>
      </div>
    </div>
  );
};
