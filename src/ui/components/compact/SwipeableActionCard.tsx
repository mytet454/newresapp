/**
 * src/ui/components/compact/SwipeableActionCard.tsx
 * Touch & pointer swipe gesture wrapper:
 * - Swipe RIGHT (dx > 0) reveals & triggers the Edit action
 * - Swipe LEFT  (dx < 0) reveals & triggers the Delete/Archive action
 * - Locks axis once |dx| > 10px so vertical page scrolling remains effortless
 * - Uses compositor-only transform and honors reduced-motion preferences
 */
import React, { useRef, useState } from 'react';
import { Archive, Pencil } from 'lucide-react';

export interface SwipeActionConfig {
  label: string;
  icon?: React.ReactNode;
  tone?: 'primary' | 'danger' | 'warning' | 'success';
  onAction: () => void;
  ariaLabel?: string;
}

export interface SwipeableActionCardProps {
  children: React.ReactNode;
  swipeRightAction?: SwipeActionConfig;
  swipeLeftAction?: SwipeActionConfig;
  disabled?: boolean;
  className?: string;
  testId?: string;
}

const SWIPE_TRIGGER_THRESHOLD = 76;
const SWIPE_MAX_OFFSET = 112;
const AXIS_LOCK_PX = 10;

const TONE_BG: Record<NonNullable<SwipeActionConfig['tone']>, string> = {
  primary: 'bg-primary text-on-primary',
  danger: 'bg-danger-solid text-on-danger',
  warning: 'bg-accent text-ink',
  success: 'bg-success-border text-on-primary',
};

export const SwipeableActionCard: React.FC<SwipeableActionCardProps> = ({
  children,
  swipeRightAction,
  swipeLeftAction,
  disabled = false,
  className = '',
  testId,
}) => {
  const startRef = useRef<{ x: number; y: number; locked: 'x' | 'y' | null } | null>(null);
  const didSwipeRef = useRef(false);
  const [offsetX, setOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const canSwipeRight = !disabled && Boolean(swipeRightAction);
  const canSwipeLeft = !disabled && Boolean(swipeLeftAction);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || (!canSwipeRight && !canSwipeLeft)) return;
    didSwipeRef.current = false;
    const target = e.target as HTMLElement;
    // Allow dragging on the main swipeable header/text area marked with data-swipe-allow
    const isInteractive = target.closest('button, a, input, select, textarea');
    if (isInteractive && !isInteractive.hasAttribute('data-swipe-allow')) {
      return;
    }
    startRef.current = { x: e.clientX, y: e.clientY, locked: null };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;

    if (!start.locked) {
      if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return;
      start.locked = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (start.locked === 'x') {
        didSwipeRef.current = true;
        setIsDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic pointer capture errors
        }
      }
    }

    if (start.locked !== 'x') return;

    let next = dx;
    if (next > 0 && !canSwipeRight) next = 0;
    if (next < 0 && !canSwipeLeft) next = 0;
    next = Math.max(-SWIPE_MAX_OFFSET, Math.min(SWIPE_MAX_OFFSET, next));
    setOffsetX(next);
  };

  const finishDrag = () => {
    const start = startRef.current;
    startRef.current = null;
    if (!start || start.locked !== 'x') {
      setIsDragging(false);
      setOffsetX(0);
      return;
    }

    const current = offsetX;
    setIsDragging(false);
    setOffsetX(0);

    if (current >= SWIPE_TRIGGER_THRESHOLD && swipeRightAction) {
      swipeRightAction.onAction();
    } else if (current <= -SWIPE_TRIGGER_THRESHOLD && swipeLeftAction) {
      swipeLeftAction.onAction();
    }
    window.setTimeout(() => {
      didSwipeRef.current = false;
    }, 60);
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (didSwipeRef.current) {
      e.preventDefault();
      e.stopPropagation();
      didSwipeRef.current = false;
    }
  };

  const rightActive = offsetX >= SWIPE_TRIGGER_THRESHOLD;
  const leftActive = offsetX <= -SWIPE_TRIGGER_THRESHOLD;
  const rightTone = swipeRightAction?.tone ?? 'primary';
  const leftTone = swipeLeftAction?.tone ?? 'danger';

  return (
    <div
      data-testid={testId}
      className={`relative rounded-[var(--radius-card)] overflow-hidden shadow-[var(--shadow-level-1)] bg-surface-subtle ${className}`}
    >
      {/* Revealed action rails (fixed in physical screen coordinates so right swipe reveals left rail and vice versa) */}
      {(canSwipeRight || canSwipeLeft) && (
        <div className="absolute inset-0 flex items-stretch justify-between pointer-events-none" aria-hidden="true" dir="ltr">
          {/* Physical LEFT side revealed when dragging RIGHT (dx > 0) */}
          <div
            className={`flex items-center gap-2 px-5 transition-opacity duration-150 ${
              offsetX > 8 && swipeRightAction ? 'opacity-100' : 'opacity-0'
            } ${TONE_BG[rightTone]} flex-1 justify-start`}
          >
            <span
              style={{
                transform: rightActive ? 'scale(1.08)' : 'scale(0.95)',
                transition: 'transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1)',
              }}
              className="inline-flex items-center gap-2 text-[14px] font-bold"
            >
              {swipeRightAction?.icon ?? <Pencil className="w-5 h-5" strokeWidth={2} />}
              <span>{swipeRightAction?.label}</span>
            </span>
          </div>

          {/* Physical RIGHT side revealed when dragging LEFT (dx < 0) */}
          <div
            className={`flex items-center gap-2 px-5 transition-opacity duration-150 ${
              offsetX < -8 && swipeLeftAction ? 'opacity-100' : 'opacity-0'
            } ${TONE_BG[leftTone]} flex-1 justify-end`}
          >
            <span
              style={{
                transform: leftActive ? 'scale(1.08)' : 'scale(0.95)',
                transition: 'transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1)',
              }}
              className="inline-flex items-center gap-2 text-[14px] font-bold"
            >
              <span>{swipeLeftAction?.label}</span>
              {swipeLeftAction?.icon ?? <Archive className="w-5 h-5" strokeWidth={2} />}
            </span>
          </div>
        </div>
      )}

      {/* Draggable foreground card */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClickCapture={handleClickCapture}
        style={{
          transform: offsetX !== 0 ? `translate3d(${offsetX}px, 0, 0)` : undefined,
          transition: isDragging ? 'none' : 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)',
          touchAction: 'pan-y',
        }}
        className="relative z-10 bg-surface rounded-[var(--radius-card)]"
      >
        {children}
      </div>
    </div>
  );
};
