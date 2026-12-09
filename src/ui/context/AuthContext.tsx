/**
 * src/ui/context/AuthContext.tsx
 * Authentication context providing active user, role, office details, and session expiry handling.
 * Never uses window.alert(); uses ToastContext and explicit sessionExpiredNotice state.
 */
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { SESSION_INACTIVITY_MS } from '../../domain/security';
import { Office, User } from '../../domain/types';
import { services } from '../../services';
import { useToast } from './ToastContext';

interface AuthContextValue {
  user: User | null;
  office: Office | null;
  isLoading: boolean;
  sessionExpiredNotice: string | null;
  clearSessionExpiredNotice: () => void;
  login: (
    identifier: string,
    passwordPlain: string,
    twoFactorCode?: string
  ) => Promise<{ requiresTwoFactor?: boolean; user?: User }>;
  logout: () => Promise<void>;
  switchDemoUser: (targetUserId: string) => Promise<User>;
  refreshAuth: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { showToast } = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [office, setOffice] = useState<Office | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(null);

  const logout = useCallback(async () => {
    await services.logout();
    setUser(null);
    setOffice(null);
  }, []);

  const refreshAuth = useCallback(async () => {
    try {
      const current = await services.getCurrentUser();
      setUser(current);
      if (current?.officeId) {
        try {
          const off = await services.getOffice(current, current.officeId);
          setOffice(off);
        } catch {
          setOffice(null);
        }
      } else {
        setOffice(null);
      }
    } catch {
      setUser(null);
      setOffice(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAuth();
  }, [refreshAuth]);

  // Session expiry after inactivity (30 minutes) without blocking window.alert()
  useEffect(() => {
    if (!user) return;

    let timer: ReturnType<typeof setTimeout> | null = null;

    const resetTimer = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const msg =
          'انتهت الجلسة تلقائياً لعدم وجود نشاط تفاعلي لمدة 30 دقيقة حفاظاً على سرية وأمان البيانات المالية للمكتب.';
        setSessionExpiredNotice(msg);
        showToast(msg, 'error');
        void logout();
      }, SESSION_INACTIVITY_MS);
    };

    const activityEvents = ['mousemove', 'keydown', 'mousedown', 'touchstart', 'scroll'];
    activityEvents.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      if (timer) clearTimeout(timer);
      activityEvents.forEach((evt) => window.removeEventListener(evt, resetTimer));
    };
  }, [user, logout, showToast]);

  const login = async (identifier: string, passwordPlain: string, twoFactorCode?: string) => {
    const res = await services.login(identifier, passwordPlain, twoFactorCode);
    if (!res.requiresTwoFactor && res.user) {
      setSessionExpiredNotice(null);
      setUser(res.user);
      if (res.user.officeId) {
        try {
          const off = await services.getOffice(res.user, res.user.officeId);
          setOffice(off);
        } catch {
          setOffice(null);
        }
      }
    }
    return res;
  };

  const switchDemoUser = async (targetUserId: string) => {
    setSessionExpiredNotice(null);
    const switched = await services.switchDemoUser(targetUserId);
    setUser(switched);
    if (switched.officeId) {
      try {
        const off = await services.getOffice(switched, switched.officeId);
        setOffice(off);
      } catch {
        setOffice(null);
      }
    } else {
      setOffice(null);
    }
    return switched;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        office,
        isLoading,
        sessionExpiredNotice,
        clearSessionExpiredNotice: () => setSessionExpiredNotice(null),
        login,
        logout,
        switchDemoUser,
        refreshAuth,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
