/**
 * src/ui/components/Tabs.tsx
 * Clinical Ledger W1 Tabs with accessible role="tablist", >=44px touch targets,
 * and a compositor-only sliding active indicator (transform: translate3d + scaleX).
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMotionPrefs } from '../context/MotionContext';

export interface TabItem {
  key: string;
  label: string;
  icon?: React.ReactNode;
  count?: number;
}

export interface TabsProps {
  tabs: TabItem[];
  activeKey: string;
  onChange: (key: string) => void;
  className?: string;
}

export const Tabs: React.FC<TabsProps> = ({ tabs, activeKey, onChange, className = '' }) => {
  const { reducedMotion } = useMotionPrefs();
  const listRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ x: number; w: number; ready: boolean }>({
    x: 0,
    w: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const el = tabRefs.current[activeKey];
    const container = listRef.current;
    if (!el || !container) {
      setIndicator((prev) => ({ ...prev, ready: false }));
      return;
    }
    const cRect = container.getBoundingClientRect();
    const aRect = el.getBoundingClientRect();
    // Anchor from right edge in RTL; Chromium RTL scrollLeft is <= 0 when scrolled left
    const distFromRight = cRect.right - aRect.right - container.scrollLeft;
    setIndicator({
      x: -distFromRight,
      w: aRect.width,
      ready: aRect.width > 0,
    });
  }, [activeKey]);

  useLayoutEffect(() => {
    measure();
  }, [measure, tabs.length]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.addEventListener('resize', measure);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro && listRef.current) ro.observe(listRef.current);
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    fonts?.ready?.then(measure).catch(() => {});
    return () => {
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [measure]);

  return (
    <div
      ref={listRef}
      role="tablist"
      className={`relative flex border-b border-line overflow-x-auto no-scrollbar gap-1 ${className}`}
      dir="rtl"
    >
      {tabs.map((tab) => {
        const isActive = tab.key === activeKey;
        return (
          <button
            key={tab.key}
            ref={(el) => {
              tabRefs.current[tab.key] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.key)}
            className={`relative inline-flex items-center gap-2 px-4 py-2.5 font-semibold text-[15px] transition-colors duration-150 select-none whitespace-nowrap min-h-[44px] cursor-pointer clinical-focus rounded-t-[var(--radius-control)]
              ${
                isActive
                  ? 'text-primary-strong bg-primary-soft/45'
                  : 'text-muted hover:text-ink hover:bg-surface-subtle'
              }
            `}
          >
            {tab.icon && <span className="shrink-0 inline-flex items-center">{tab.icon}</span>}
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span
                className={`num-tabular text-[13px] px-2 py-0.5 rounded-[8px] font-semibold ${
                  isActive
                    ? 'bg-primary text-on-primary'
                    : 'bg-surface-subtle text-ink'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}

      {/* Sliding underline indicator — transform only, RTL right-anchored */}
      {indicator.ready && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 right-0 h-[2.5px] w-px origin-right bg-primary rounded-full"
          style={{
            transform: `translate3d(${indicator.x}px, 0, 0) scaleX(${indicator.w})`,
            transition: reducedMotion
              ? 'none'
              : 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)',
          }}
        />
      )}
    </div>
  );
};
