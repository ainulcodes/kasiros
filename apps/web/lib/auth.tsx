'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiCall, ApiCallError } from './api';

// Auth state lives in localStorage. Tokens are MINTED BY THE SERVER via
// POST /v1/auth/login — the browser only stores what came back.

const TOKEN_KEY = 'kasir.token';
const META_KEY = 'kasir.user';

export type AuthTenantOption = { tenantId: string; name: string; roles: string[] };
export type AuthMeta = {
  sub: string;                   // auth_user.id
  tid: string;                   // active tenant id ("" when pure platform admin)
  active_tenant_name: string;    // for sidebar display
  role: string;                  // first role for display purposes
  display_name: string;
  email: string;
  email_verified: boolean;
  tenants: AuthTenantOption[];
  platform_roles: string[];      // [] for regular tenant users
  needs_bootstrap: boolean;
};

export type AuthContextValue = {
  token: string | null;
  meta: AuthMeta | null;
  loading: boolean;
  login(email: string, password: string, tenantId?: string): Promise<void>;
  signup(email: string, password: string, displayName: string): Promise<void>;
  requestPasswordReset(email: string): Promise<void>;
  confirmPasswordReset(token: string, password: string): Promise<void>;
  verifyEmail(token: string): Promise<void>;
  resendVerification(email: string): Promise<void>;
  /**
   * Switch the active tenant without re-entering password. Calls
   * `POST /v1/auth/switch-tenant` with the current JWT; server validates
   * membership and mints a fresh JWT for the target tenant.
   */
  switchTenant(tenantId: string): Promise<void>;
  logout(): void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

type LoginResponse = {
  data: {
    token: string;
    expires_in: number;
    user: { id: string; email: string; display_name: string | null; email_verified: boolean };
    tenants: AuthTenantOption[];
    active_tenant_id: string;
    platform_roles: string[];
    needs_bootstrap: boolean;
  };
};

type SwitchResponse = {
  data: {
    token: string;
    expires_in: number;
    active_tenant_id: string;
    active_tenant_name: string;
    roles: string[];
  };
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [meta, setMeta] = useState<AuthMeta | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const t = localStorage.getItem(TOKEN_KEY);
    const m = localStorage.getItem(META_KEY);
    if (t && m) {
      try {
        setToken(t);
        setMeta(JSON.parse(m));
      } catch {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(META_KEY);
      }
    }
    setLoading(false);
  }, []);

  const login = useCallback<AuthContextValue['login']>(
    async (email, password, tenantId) => {
      const res = await apiCall<LoginResponse>('/v1/auth/login', {
        method: 'POST',
        body: { email, password, tenant_id: tenantId }
      });
      const d = res.data;
      const activeOption = d.tenants.find((t) => t.tenantId === d.active_tenant_id);
      const newMeta: AuthMeta = {
        sub: d.user.id,
        tid: d.active_tenant_id,
        active_tenant_name: activeOption?.name ?? '',
        role: activeOption?.roles[0] ?? 'OWNER',
        display_name: d.user.display_name ?? d.user.email,
        email: d.user.email,
        email_verified: d.user.email_verified,
        tenants: d.tenants,
        platform_roles: d.platform_roles ?? [],
        needs_bootstrap: d.needs_bootstrap
      };
      localStorage.setItem(TOKEN_KEY, d.token);
      localStorage.setItem(META_KEY, JSON.stringify(newMeta));
      setToken(d.token);
      setMeta(newMeta);
    },
    []
  );

  const switchTenant = useCallback(
    async (targetTenantId: string) => {
      if (!token) throw new Error('not signed in');
      const res = await apiCall<SwitchResponse>('/v1/auth/switch-tenant', {
        method: 'POST',
        token,
        body: { tenant_id: targetTenantId }
      });
      const d = res.data;
      setMeta((prev) => {
        if (!prev) return prev;
        const updated: AuthMeta = {
          ...prev,
          tid: d.active_tenant_id,
          active_tenant_name: d.active_tenant_name,
          role: d.roles[0] ?? prev.role
        };
        localStorage.setItem(META_KEY, JSON.stringify(updated));
        return updated;
      });
      localStorage.setItem(TOKEN_KEY, d.token);
      setToken(d.token);
    },
    [token]
  );

  const signup = useCallback<AuthContextValue['signup']>(
    async (email, password, displayName) => {
      await apiCall('/v1/auth/signup', {
        method: 'POST',
        body: { email, password, display_name: displayName }
      });
    },
    []
  );

  const requestPasswordReset = useCallback(async (email: string) => {
    await apiCall('/v1/auth/password-reset/request', { method: 'POST', body: { email } });
  }, []);

  const confirmPasswordReset = useCallback(async (token: string, password: string) => {
    await apiCall('/v1/auth/password-reset/confirm', { method: 'POST', body: { token, password } });
  }, []);

  const verifyEmail = useCallback(async (token: string) => {
    await apiCall('/v1/auth/email/verify', { method: 'POST', body: { token } });
  }, []);

  const resendVerification = useCallback(async (email: string) => {
    await apiCall('/v1/auth/email/resend', { method: 'POST', body: { email } });
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(META_KEY);
    setToken(null);
    setMeta(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      token, meta, loading,
      login, signup, requestPasswordReset, confirmPasswordReset,
      verifyEmail, resendVerification, switchTenant, logout
    }),
    [token, meta, loading, login, signup, requestPasswordReset, confirmPasswordReset, verifyEmail, resendVerification, switchTenant, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

// Re-export ApiCallError for consumers that want to discriminate on it.
export { ApiCallError };
