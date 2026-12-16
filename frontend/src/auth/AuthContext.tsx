import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setUnauthorizedHandler, tokenStore } from '../lib/api';
import type { Role, User } from '../lib/types';

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (identifier: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  hasRole: (...roles: Role[]) => boolean;
}
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(!!tokenStore.get());

  const clear = useCallback(() => {
    tokenStore.clear();
    setUser(null);
    qc.clear();
  }, [qc]);

  useEffect(() => {
    setUnauthorizedHandler(clear);
    if (!tokenStore.get()) return;
    api
      .get<{ data: User }>('/auth/me')
      .then((r) => setUser(r.data))
      .catch(() => tokenStore.clear())
      .finally(() => setLoading(false));
  }, [clear]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      async login(identifier, password) {
        const r = await api.post<{ data: { token: string; user: User } }>('/auth/login', { identifier, password });
        tokenStore.set(r.data.token);
        qc.clear();
        setUser(r.data.user);
        return r.data.user;
      },
      async logout() {
        try {
          await api.post('/auth/logout');
        } catch {
          /* token may already be invalid; clearing locally is what matters */
        }
        clear();
      },
      hasRole: (...roles) => !!user && roles.includes(user.role),
    }),
    [user, loading, qc, clear],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
