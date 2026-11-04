// 2026-11-04(수) [Entra ID 연결 전 개발용 역할 로그인 필요]로 세션 컨텍스트 추가
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Role, Session } from './types';

interface SessionValue {
  session: Session | null;
  /** 2026-11-04(수) Entra ID 로그인이 개발 마지막이라 개발용 역할 선택으로 로그인 */
  signInAs: (role: Role) => void;
  signOut: () => void;
}

const Ctx = createContext<SessionValue | null>(null);

/** initial은 테스트 하네스에서 로그인된 상태로 시작할 때만 쓴다 */
export function SessionProvider({ children, initial = null }: { children: ReactNode; initial?: Session | null }) {
  const [session, setSession] = useState<Session | null>(initial);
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
