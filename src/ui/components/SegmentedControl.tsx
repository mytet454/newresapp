/**
 * src/ui/components/SegmentedControl.tsx
 * Clinical Ledger W1 Segmented Control with a compositor-only sliding thumb (transform + opacity).
 * Respects RTL, reduced-motion, and 44px touch targets.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMotionPrefs } from '../context/MotionContext';

export interface SegmentedOption {
  value: string;
  label: string;
  count?: number;
}

export interface SegmentedControlProps {
  options: SegmentedOption[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
  className?: string;
}

export const SegmentedControl: React.FC<SegmentedControlProps> = ({
  options,
  value,
  onChange,
  ariaLabel = 'خيارات التصفية',
  className = '',
}) => {
  const { reducedMotion } = useMotionPrefs();
  const groupRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [thumb, setThumb] = useState<{ x: number; y: number; w: number; h: number; ready: boolean }>({
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const activeEl = btnRefs.current[value];
    const container = groupRef.current;
    if (!activeEl || !container) {
      setThumb((prev) => ({ ...prev, ready: false }));
      return;
    }
    const cRect = container.getBoundingClientRect();
    const aRect = activeEl.getBoundingClientRect();
    setThumb({
      x: aRect.left - cRect.left - container.clientLeft,
      y: aRect.top - cRect.top - container.clientTop,
      w: aRect.width,
      h: aRect.height,
      ready: aRect.width > 0 && aRect.height > 0,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options.length]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  return (
    <div
      ref={groupRef}
      role="group"
      aria-label={ariaLabel}
      className={`relative inline-flex flex-wrap items-center gap-1 p-1 rounded-[var(--radius-control)] bg-surface-subtle ${className}`}
      dir="rtl"
    >
      {/* Sliding active thumb — compositor-only transform */}
      {thumb.ready && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 rounded-[9px] bg-surface shadow-[var(--shadow-level-1)]"
          style={{
            width: `${thumb.w}px`,
            height: `${thumb.h}px`,
            transform: `translate3d(${thumb.x}px, ${thumb.y}px, 0)`,
            transition: reducedMotion
              ? 'none'
              : 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 120ms ease',
          }}
        />
      )}

      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[opt.value] = el;
            }}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={isActive}
            className={`relative z-10 inline-flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-[9px] text-[14px] font-semibold transition-colors duration-150 cursor-pointer clinical-focus whitespace-nowrap
              ${
                isActive
                  ? 'text-primary-strong'
                  : 'text-muted hover:text-ink'
              }
            `}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span
                className={`num-tabular text-[13px] px-1.5 py-0.5 rounded-[6px] ${
                  isActive
                    ? 'bg-primary-soft text-primary-strong'
                    : 'bg-surface/80 text-muted'
                }`}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
