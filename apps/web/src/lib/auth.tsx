import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, onAuthChange, refreshSession, setAccessToken } from './api';
import type { Me, Role } from './types';

interface AuthState {
  status: 'loading' | 'anonymous' | 'authenticated';
  me: Me | undefined;
  role: Role | null;
  login: (email: string, password: string) => Promise<void>;
  register: (input: { organizationName: string; name: string; email: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  switchOrganization: (organizationId: string) => Promise<void>;
  impersonate: (input: { userId: string; organizationId: string }) => Promise<void>;
  stopImpersonation: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [booted, setBooted] = useState(false);
  const [authed, setAuthed] = useState(false);

  useEffect(() => onAuthChange(setAuthed), []);
  useEffect(() => {
    void refreshSession().finally(() => setBooted(true));
  }, []);

  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/auth/me'), enabled: authed, staleTime: 60_000 });

  const start = async (token: string) => {
    qc.clear();
    setAccessToken(token);
  };

  const value: AuthState = {
    status: !booted || (authed && me.isPending) ? 'loading' : authed ? 'authenticated' : 'anonymous',
    me: me.data,
    role: me.data?.role ?? null,
    login: async (email, password) => start((await api<{ accessToken: string }>('/auth/login', { method: 'POST', body: { email, password } })).accessToken),
    register: async (input) => start((await api<{ accessToken: string }>('/auth/register', { method: 'POST', body: input })).accessToken),
    logout: async () => {
      await api('/auth/logout', { method: 'POST' }).catch(() => {});
      setAccessToken(null);
      qc.clear();
    },
    switchOrganization: async (organizationId) =>
      start((await api<{ accessToken: string }>('/auth/switch-organization', { method: 'POST', body: { organizationId } })).accessToken),
    // A full reload, so nothing of one account stays on the screen of the other.
    impersonate: async (input) => {
      await api('/auth/impersonate', { method: 'POST', body: input });
      window.location.assign('/');
    },
    stopImpersonation: async () => {
      await api('/auth/stop-impersonation', { method: 'POST' });
      window.location.assign('/admin');
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
