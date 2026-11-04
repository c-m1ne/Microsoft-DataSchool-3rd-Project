import { useNavigate } from 'react-router-dom';
import { ROUTES } from '../routes';
import { useSession } from '../session/SessionContext';
import type { Role } from '../session/types';

/**
 * 2026-11-04(수) 공통 셸 확인용 임시 진입 화면. 랜딩(SCR-001) · 로그인(SCR-002) 구현 시 삭제한다.
 */
export function DevEntry() {
  const { signInAs } = useSession();
  const navigate = useNavigate();
  const enter = (role: Role) => {
    signInAs(role);
    navigate(ROUTES.progress);
  };
  return (
    <main style={{ padding: 40, fontFamily: 'inherit' }}>
      <h1 style={{ fontSize: 28, fontWeight: 600 }}>개발용 진입 (임시)</h1>
      <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
        {(['requester', 'admin', 'viewer'] as const).map((r) => (
          <button key={r} type="button" onClick={() => enter(r)} style={{ minHeight: 44, padding: '0 18px' }}>
            {r}
          </button>
        ))}
      </div>
    </main>
  );
}
