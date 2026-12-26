/**
 * src/ui/components/LoginHero3D.tsx
 * Stacked 3D CSS + inline SVG cards for the Login brand panel:
 * 1) Medical Invoice card
 * 2) Medicine Box / Batch card
 * 3) Mini Revenue Chart card
 * Pure CSS transforms + inline SVG (zero WebGL, zero canvas, zero heavy deps).
 * Floats gently and reacts to desktop pointer parallax; completely static on mobile,
 * in Lite Mode, and when prefers-reduced-motion / in-app reduced motion is enabled.
 */
import React, { useCallback, useEffect, useRef } from 'react';
import { useMotionPrefs } from '../context/MotionContext';
import { supportsFineHoverPointer } from '../utils/motionConfig';

export const LoginHero3D: React.FC = () => {
  const { allowDepthEffects } = useMotionPrefs();
  const stageRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const handleMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!allowDepthEffects || !supportsFineHoverPointer() || !stageRef.current) return;
      const el = stageRef.current;
      const clientX = e.clientX;
      const clientY = e.clientY;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const nx = (clientX - rect.left) / rect.width - 0.5;
        const ny = (clientY - rect.top) / rect.height - 0.5;
        el.style.setProperty('--hero-px', `${(nx * 14).toFixed(1)}px`);
        el.style.setProperty('--hero-py', `${(ny * 10).toFixed(1)}px`);
        el.style.setProperty('--hero-ry', `${(nx * 6).toFixed(2)}deg`);
        el.style.setProperty('--hero-rx', `${(-ny * 5).toFixed(2)}deg`);
      });
    },
    [allowDepthEffects]
  );

  const handleLeave = useCallback(() => {
    if (!stageRef.current) return;
    stageRef.current.style.setProperty('--hero-px', '0px');
    stageRef.current.style.setProperty('--hero-py', '0px');
    stageRef.current.style.setProperty('--hero-ry', '0deg');
    stageRef.current.style.setProperty('--hero-rx', '0deg');
  }, []);

  return (
    <div
      ref={stageRef}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      aria-hidden="true"
      className="hidden lg:block relative w-full max-w-[470px] mx-auto h-[338px] select-none w1-hero-stage"
      data-testid="login-hero-3d"
    >
      {/* Subtle ambient grid dots */}
      <svg
        className="absolute inset-0 w-full h-full opacity-[0.14] pointer-events-none"
        viewBox="0 0 470 338"
        fill="none"
      >
        <defs>
          <pattern id="hero-grid-dots" x="0" y="0" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.2" fill="#A9BEC5" />
          </pattern>
        </defs>
        <rect width="470" height="338" fill="url(#hero-grid-dots)" />
      </svg>

      {/* Card 1 (Top-left back): Mini Chart Card */}
      <div className="w1-hero-card w1-hero-float-3 absolute left-0 top-0 z-10 w-[192px] rounded-[18px] p-4 bg-[#173B47] border border-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_18px_36px_-10px_rgba(0,0,0,0.45)]">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[11px] font-semibold text-[#A9BEC5]">مبيعات الأسبوع</span>
          <span className="text-[11px] font-bold text-[#7EE0AC] num-tabular">+18%</span>
        </div>
        <svg viewBox="0 0 160 54" className="w-full h-[54px]" fill="none">
          <rect x="6" y="30" width="14" height="20" rx="4" fill="#214957" />
          <rect x="28" y="22" width="14" height="28" rx="4" fill="#214957" />
          <rect x="50" y="26" width="14" height="24" rx="4" fill="#2C6578" />
          <rect x="72" y="14" width="14" height="36" rx="4" fill="#0D7B8F" />
          <rect x="94" y="19" width="14" height="31" rx="4" fill="#0D7B8F" />
          <rect x="116" y="8" width="14" height="42" rx="4" fill="#48BCD1" />
          <rect x="138" y="12" width="14" height="38" rx="4" fill="#F2B134" />
        </svg>
      </div>

      {/* Card 2 (Center-right front): Medical Invoice Card (100% unobstructed) */}
      <div className="w1-hero-card w1-hero-float-1 absolute right-0 top-[26px] z-20 w-[252px] rounded-[20px] p-4 bg-[#FFFFFF] text-[#14323B] border border-white/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_26px_48px_-12px_rgba(0,0,0,0.52)]">
        <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-[#D5DEE1]">
          <div>
            <div className="text-[11px] font-semibold text-[#4F6670]">فاتورة بيع معتمدة</div>
            <div className="text-[13px] font-bold num-tabular text-[#14323B] mt-0.5">
              INV-2026-00412
            </div>
          </div>
          {/* Mini QR vector */}
          <svg viewBox="0 0 28 28" className="w-7 h-7 shrink-0 text-[#14323B]" fill="currentColor">
            <rect x="1" y="1" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" strokeWidth="2" />
            <rect x="4" y="4" width="3" height="3" />
            <rect x="18" y="1" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" strokeWidth="2" />
            <rect x="21" y="4" width="3" height="3" />
            <rect x="1" y="18" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" strokeWidth="2" />
            <rect x="4" y="21" width="3" height="3" />
            <rect x="13" y="13" width="3" height="3" />
            <rect x="18" y="15" width="3" height="3" />
            <rect x="23" y="18" width="3" height="3" />
            <rect x="15" y="22" width="6" height="3" />
          </svg>
        </div>
        <div className="py-2.5 space-y-2 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#4F6670]">قفازات لاتكس معقمة × 10</span>
            <span className="font-semibold num-tabular shrink-0">65,000</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#4F6670]">سرنجات 5 مل × 20</span>
            <span className="font-semibold num-tabular shrink-0">180,000</span>
          </div>
        </div>
        <div className="pt-2 border-t border-[#D5DEE1] flex items-baseline justify-between">
          <span className="text-[11px] font-semibold text-[#095C6B]">الإجمالي</span>
          <span className="text-[16px] font-bold num-tabular text-[#0B7285]">
            245,000 <span className="text-[10px] font-medium text-[#4F6670]">د.ع</span>
          </span>
        </div>
      </div>

      {/* Card 3 (Bottom-left clear): Medicine Box / Batch Card */}
      <div className="w1-hero-card w1-hero-float-2 absolute left-0 bottom-0 z-30 w-[212px] rounded-[18px] p-3.5 bg-[#E3F2F5] text-[#14323B] border border-white/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_20px_38px_-12px_rgba(0,0,0,0.42)]">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-[12px] bg-[#0B7285] text-white flex items-center justify-center shrink-0">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-bold truncate">وجبة LOT-GLV-26A</div>
            <div className="text-[11px] text-[#4F6670] num-tabular">صلاحية: 07-2027</div>
          </div>
        </div>
        <div className="mt-2.5 h-1.5 rounded-full bg-[#D5DEE1] overflow-hidden">
          <div className="h-full w-4/5 rounded-full bg-[#1E6B45]" />
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[10.5px] font-semibold">
          <span className="text-[#1E6B45]">صالح · متوفر</span>
          <span className="text-[#4F6670] num-tabular">140 علبة</span>
        </div>
      </div>
    </div>
  );
};
