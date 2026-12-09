/**
 * src/ui/context/UiModeContext.tsx
 * Holds the presentation mode ("بسيط" vs "محاسب") remembered per user in localStorage.
 * Defaults:
 * - بسيط (simple): owner, cashier, warehouse_keeper (and customer/platform_admin)
 * - محاسب (accountant): accountant, external_accountant
 */
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  formatTerm,
  getDefaultUiModeForRole,
  PlainTermKey,
  UiMode,
} from '../../domain/simpleMode';
import { useAuth } from './AuthContext';

interface UiModeContextValue {
  mode: UiMode;
  isSimple: boolean;
  isAccountant: boolean;
  setMode: (next: UiMode) => void;
  toggleMode: () => void;
  term: (key: PlainTermKey) => string;
}

const UiModeContext = createContext<UiModeContextValue | null>(null);

const STORAGE_PREFIX = 'iraq_med_ui_mode_';

function readStoredMode(userId: string): UiMode | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (raw === 'simple' || raw === 'accountant') return raw;
    return null;
  } catch {
    return null;
  }
}

function writeStoredMode(userId: string, mode: UiMode): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(`${STORAGE_PREFIX}${userId}`, mode);
  } catch {
    // ignore storage errors
  }
}

export const UiModeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [mode, setModeState] = useState<UiMode>('simple');

  useEffect(() => {
    if (!user) {
      setModeState('simple');
      return;
    }
    const saved = readStoredMode(user.id);
    if (saved) {
      setModeState(saved);
    } else {
      setModeState(getDefaultUiModeForRole(user.role));
    }
  }, [user]);

  const setMode = useCallback(
    (next: UiMode) => {
      setModeState(next);
      if (user) {
        writeStoredMode(user.id, next);
      }
    },
    [user]
  );

  const toggleMode = useCallback(() => {
    setMode(mode === 'simple' ? 'accountant' : 'simple');
  }, [mode, setMode]);

  const term = useCallback((key: PlainTermKey) => formatTerm(key, mode), [mode]);

  return (
    <UiModeContext.Provider
      value={{
        mode,
        isSimple: mode === 'simple',
        isAccountant: mode === 'accountant',
        setMode,
        toggleMode,
        term,
      }}
    >
      {children}
    </UiModeContext.Provider>
  );
};

export function useUiMode(): UiModeContextValue {
  const ctx = useContext(UiModeContext);
  if (!ctx) {
    return {
      mode: 'simple',
      isSimple: true,
      isAccountant: false,
      setMode: () => {},
      toggleMode: () => {},
      term: (k: PlainTermKey) => formatTerm(k, 'simple'),
    };
  }
  return ctx;
}
