/**
 * src/ui/utils/motionConfig.ts
 * Pure motion & depth token constants for the Clinical Ledger W1 upgrade.
 * No heavy imports — safe to import anywhere without pulling `motion` into the initial bundle.
 */

export const MOTION_SPRINGS = {
  snappy: { type: 'spring' as const, stiffness: 420, damping: 32 },
  soft: { type: 'spring' as const, stiffness: 260, damping: 28 },
};

export const MOTION_EASING = [0.2, 0.8, 0.2, 1] as const;

export const MOTION_DURATIONS_MS = {
  instant: 120,
  fast: 200,
  normal: 320,
  cap: 400,
} as const;

/** Detect lower-spec devices for automatic Lite Mode (fewer effects, no blur, no tilt). */
export function detectLiteDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 8;
  const mem =
    typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory!
      : 8;
  return cores <= 4 || mem <= 2;
}

/** Check if the viewport supports a fine desktop pointer (tilt/parallax allowed). */
export function supportsFineHoverPointer(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

/** Check system prefers-reduced-motion preference. */
export function prefersSystemReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Trigger a state transition using the View Transitions API when supported and motion is enabled. */
export function runWithViewTransition(update: () => void, allowMotion: boolean): void {
  if (
    allowMotion &&
    typeof document !== 'undefined' &&
    typeof (document as Document & { startViewTransition?: (cb: () => void) => unknown })
      .startViewTransition === 'function'
  ) {
    try {
      (document as Document & { startViewTransition: (cb: () => void) => unknown }).startViewTransition(
        update
      );
      return;
    } catch {
      // Fallback seamlessly to immediate update
    }
  }
  update();
}
