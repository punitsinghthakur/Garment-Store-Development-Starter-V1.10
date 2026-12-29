import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import type { LoginResult, RecoveryCodeResult, SessionInfo } from '@garment/contracts';
import { platform, userSession } from './platform';

export const SessionContext = createContext<SessionInfo>({
  setupNeeded: false,
  user: null,
  permissions: [],
  profit: { dashboard: false, reports: false, product: false, notifications: false },
});
export const useSession = () => useContext(SessionContext);

/** Shows a new recovery code once, above whatever screen comes next. */
export const ShowRecoveryCode = createContext<(code: string) => void>(() => {});

/** Setup, login and recovery answer with a session; drop everything cached for the previous user. */
export function useSignIn(path: '/setup' | '/auth/login' | '/auth/recover') {
  const client = useQueryClient();
  const show = useContext(ShowRecoveryCode);
  return useMutation({
    mutationFn: (body: unknown) => platform.request('POST', path, body) as Promise<LoginResult & Partial<RecoveryCodeResult>>,
    onSuccess: ({ token, recoveryCode }) => {
      if (recoveryCode) show(recoveryCode);
      userSession.set(token);
      return client.resetQueries();
    },
  });
}
export function useSave<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: (v: T) => string, body: (v: T) => unknown = (v) => v) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (v: T) => platform.request(method, path(v), body(v)),
    onSettled: () => client.invalidateQueries(),
  });
}
