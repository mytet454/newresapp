/**
 * src/ui/context/MotionContext.tsx
 * Lightweight motion & lite-mode preference manager (zero dependency on `motion`).
 * - Respects OS prefers-reduced-motion
 * - Adds per-user in-app "تقليل الحركة" toggle remembered in localStorage
 * - Auto-enables Lite Mode on low-spec devices (hardwareConcurrency <= 4 || deviceMemory <= 2)
 * - Tracks once-per-session entrance animations (e.g. dashboard tile stagger)
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { detectLiteDevice, prefersSystemReducedMotion } from '../utils/motionConfig';

interface MotionContextValue {
  /** User's explicit in-app toggle ("تقليل الحركة") */
  userReducedMotion: boolean;
  /** OS prefers-reduced-motion value */
  systemReducedMotion: boolean;
  /** True when EITHER user toggle OR OS preference requests reduced motion */
  reducedMotion: boolean;
  /** True when device specs trigger automatic lite mode */
  isLiteMode: boolean;
  /** True when pointer tilt / specular highlights are allowed */
  allowDepthEffects: boolean;
  setUserReducedMotion: (next: boolean) => void;
  toggleReducedMotion: () => void;
  hasAnimatedOnce: (key: string) => boolean;
  markAnimatedOnce: (key: string) => void;
}

const MotionContext = createContext<MotionContextValue | null>(null);

function getStorageKey(userId?: string | null): string {
  return userId ? `iraq_med_reduced_motion_${userId}` : 'iraq_med_reduced_motion_anon';
}

function readStoredReducedMotion(userId?: string | null): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(getStorageKey(userId)) === '1';
  } catch {
    return false;
  }
}

export const MotionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const [systemReducedMotion, setSystemReducedMotion] = useState<boolean>(() =>
    prefersSystemReducedMotion()
  );
  const [userReducedMotion, setUserReducedMotionState] = useState<boolean>(() =>
    readStoredReducedMotion(userId)
  );
  const [isLiteMode] = useState<boolean>(() => detectLiteDevice());
  const animatedKeysRef = useRef<Set<string>>(new Set());

  // Re-sync per-user preference when signed-in user changes
  useEffect(() => {
    setUserReducedMotionState(readStoredReducedMotion(userId));
  }, [userId]);

  // Listen for OS prefers-reduced-motion changes
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setSystemReducedMotion(e.matches);
    setSystemReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const reducedMotion = systemReducedMotion || userReducedMotion;
  const allowDepthEffects = !reducedMotion && !isLiteMode;

  // Apply root data attributes for pure CSS rules
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.dataset.reducedMotion = reducedMotion ? 'true' : 'false';
    root.dataset.lite = isLiteMode ? 'true' : 'false';
  }, [reducedMotion, isLiteMode]);

  const setUserReducedMotion = useCallback(
    (next: boolean) => {
      setUserReducedMotionState(next);
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(getStorageKey(userId), next ? '1' : '0');
        }
      } catch {
        // ignore storage errors
      }
    },
    [userId]
  );

  const toggleReducedMotion = useCallback(() => {
    setUserReducedMotion(!userReducedMotion);
  }, [userReducedMotion, setUserReducedMotion]);

  const hasAnimatedOnce = useCallback((key: string) => animatedKeysRef.current.has(key), []);
  const markAnimatedOnce = useCallback((key: string) => {
    animatedKeysRef.current.add(key);
  }, []);

  const value = useMemo<MotionContextValue>(
    () => ({
      userReducedMotion,
      systemReducedMotion,
      reducedMotion,
      isLiteMode,
      allowDepthEffects,
      setUserReducedMotion,
      toggleReducedMotion,
      hasAnimatedOnce,
      markAnimatedOnce,
    }),
    [
      userReducedMotion,
      systemReducedMotion,
      reducedMotion,
      isLiteMode,
      allowDepthEffects,
      setUserReducedMotion,
      toggleReducedMotion,
      hasAnimatedOnce,
      markAnimatedOnce,
    ]
  );

  return <MotionContext.Provider value={value}>{children}</MotionContext.Provider>;
};

export function useMotionPrefs(): MotionContextValue {
  const ctx = useContext(MotionContext);
  if (!ctx) {
    return {
      userReducedMotion: false,
      systemReducedMotion: false,
      reducedMotion: false,
      isLiteMode: false,
      allowDepthEffects: true,
      setUserReducedMotion: () => {},
      toggleReducedMotion: () => {},
      hasAnimatedOnce: () => true,
      markAnimatedOnce: () => {},
    };
  }
  return ctx;
}
