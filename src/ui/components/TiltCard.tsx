/**
 * src/ui/components/TiltCard.tsx
 * Subtle desktop-only 3D depth card wrapper:
 * - Perspective 1000px, max 4deg tilt toward pointer, soft specular highlight
 * - Throttled with requestAnimationFrame; `will-change: transform` applied ONLY while hovered
 * - On touch, lite mode, or reduced motion: static (only subtle press scale on tap)
 * - NEVER use on tables, forms, inputs, or rolling money values
 */
import React, { useCallback, useEffect, useRef } from 'react';
import { useMotionPrefs } from '../context/MotionContext';
import { supportsFineHoverPointer } from '../utils/motionConfig';

export interface TiltCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  maxTiltDeg?: number;
  disabled?: boolean;
  className?: string;
}

export const TiltCard: React.FC<TiltCardProps> = ({
  children,
  maxTiltDeg = 4,
  disabled = false,
  className = '',
  style,
  onPointerEnter,
  onPointerMove,
  onPointerLeave,
  ...rest
}) => {
  const { allowDepthEffects } = useMotionPrefs();
  const cardRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const canTiltRef = useRef<boolean>(false);

  useEffect(() => {
    canTiltRef.current = allowDepthEffects && !disabled && supportsFineHoverPointer();
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [allowDepthEffects, disabled]);

  const handleEnter = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (canTiltRef.current && cardRef.current && e.pointerType === 'mouse') {
        cardRef.current.style.willChange = 'transform';
        cardRef.current.dataset.tilting = 'true';
      }
      onPointerEnter?.(e);
    },
    [onPointerEnter]
  );

  const handleMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (canTiltRef.current && cardRef.current && e.pointerType === 'mouse') {
        const el = cardRef.current;
        const clientX = e.clientX;
        const clientY = e.clientY;
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return;
          const px = (clientX - rect.left) / rect.width;
          const py = (clientY - rect.top) / rect.height;
          const rx = (0.5 - py) * 2 * maxTiltDeg;
          const ry = (px - 0.5) * 2 * maxTiltDeg;
          el.style.setProperty('--tilt-rx', `${rx.toFixed(2)}deg`);
          el.style.setProperty('--tilt-ry', `${ry.toFixed(2)}deg`);
          el.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
          el.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
        });
      }
      onPointerMove?.(e);
    },
    [maxTiltDeg, onPointerMove]
  );

  const handleLeave = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (cardRef.current) {
        cardRef.current.style.setProperty('--tilt-rx', '0deg');
        cardRef.current.style.setProperty('--tilt-ry', '0deg');
        cardRef.current.dataset.tilting = 'false';
        cardRef.current.style.willChange = 'auto';
      }
      onPointerLeave?.(e);
    },
    [onPointerLeave]
  );

  return (
    <div
      ref={cardRef}
      data-tilting="false"
      className={`w1-tilt-card ${className}`}
      style={style}
      onPointerEnter={handleEnter}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      {...rest}
    >
      {children}
      <span className="w1-tilt-specular" aria-hidden="true" />
    </div>
  );
};
