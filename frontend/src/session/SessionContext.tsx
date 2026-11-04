import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Role, Session } from './types';

interface SessionValue {
  session: Session | null;
  /** 2026-11-04(수) Entra ID 로그인이 개발 마지막이라 개발용 역할 선택으로 로그인 */
  signInAs: (role: Role) => void;
  signOut: () => void;
}

const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const value = useMemo<SessionValue>(
    () => ({
      session,
      signInAs: (role) => setSession({ role, displayName: '개발용 계정' }),
      signOut: () => setSession(null),
    }),
    [session],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('SessionProvider 안에서만 사용할 수 있어요');
  return v;
}
