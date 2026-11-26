// 2026-11-25(수) [계정 창에 로그인한 계정을 보이려고] 세션에 로그인 계정 이메일 추가
// 2026-11-04(수) [Entra ID 연결 전 개발용 역할 로그인 필요]로 세션 컨텍스트 추가
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { endEntraSession, entraEnabled, initEntra, rolesOf, startEntraLogin, storedRole } from './entra';
import { setMyBatchesOwner } from './myBatches';
import { setSelectedBatch } from './selectedBatch';
import { setSelectedCompanyId } from './selectedCompany';
import { setUploadCompany } from './uploadCompany';
import type { Role, Session } from './types';

interface SessionValue {
  session: Session | null;
  /** 2026-11-04(수) Entra ID 로그인이 개발 마지막이라 개발용 역할 선택으로 로그인 */
  signInAs: (role: Role) => void;
  signOut: () => void;
  // 2026-11-11(수) [개발계에서 Entra ID 로그인 사용]으로 Entra 로그인 상태와 시작 함수 추가
  entra: boolean;
  /** Entra 초기화(로그인 복귀 처리)가 끝났는지. Entra를 안 쓰면 항상 true */
  ready: boolean;
  /** Entra로 로그인한 계정의 역할. 로그인 전이면 null */
  accountRoles: Role[] | null;
  accountName: string | null;
  startLogin: (role: Role) => Promise<void>;
}

const Ctx = createContext<SessionValue | null>(null);

/** initial은 테스트 하네스에서 로그인된 상태로 시작할 때만 쓴다 */
export function SessionProvider({ children, initial = null }: { children: ReactNode; initial?: Session | null }) {
  const [session, setSession] = useState<Session | null>(initial);

  // 2026-11-26(목) [관리자마다 자기가 진행 중인 회원사만 왼쪽 막대에 보이게] 로그인한 관리자 계정을 진행 중 목록의 주인으로 지정
  const myOwner = session?.role === 'admin' ? `admin:${session.email ?? 'dev'}` : null;
  useLayoutEffect(() => {
    setMyBatchesOwner(myOwner);
  }, [myOwner]);
  const [ready, setReady] = useState(!entraEnabled);
  const [account, setAccount] = useState<{ name: string; email: string; roles: Role[] } | null>(null);

  useEffect(() => {
    if (!entraEnabled) return;
    let alive = true;
    initEntra().then((acc) => {
      if (!alive) return;
      const info = acc ? { name: acc.name ?? acc.username, email: acc.username, roles: rolesOf(acc) } : null;
      setAccount(info);
      // 새로고침해도 로그인 때 고른 역할로 이어가되, 계정에 그 역할이 있을 때만 복원한다
      const role = storedRole();
      if (info && role && info.roles.includes(role)) setSession({ role, displayName: info.name, email: info.email });
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const value = useMemo<SessionValue>(
    () => ({
      session,
      signInAs: (role) => setSession({ role, displayName: account?.name ?? '개발용 계정', email: account?.email }),
      signOut: () => {
        // 2026-11-18(수) [다음 로그인에서 이전에 고른 회원사가 남지 않게] 로그아웃할 때 선택한 제출을 지우도록 수정
        setSelectedBatch(null);
        // 2026-11-23(월) [다음 로그인에서 이전에 고른 회원사가 남지 않게] 고른 회원사도 지우도록 추가
        setSelectedCompanyId(null);
        // 2026-11-26(목) [다음 로그인에서 이전 회원사 이름이 상단에 남지 않게] 업로드 중인 회원사 이름도 지우도록 추가
        setUploadCompany(null);
        setSession(null);
        if (entraEnabled) void endEntraSession();
      },
      entra: entraEnabled,
      ready,
      accountRoles: account?.roles ?? null,
      accountName: account?.name ?? null,
      startLogin: startEntraLogin,
    }),
    [session, ready, account],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('SessionProvider 안에서만 사용할 수 있어요');
  return v;
}
