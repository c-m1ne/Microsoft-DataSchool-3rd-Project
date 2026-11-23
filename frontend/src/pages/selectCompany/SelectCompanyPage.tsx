// 2026-11-23(월) [한 계정이 여러 회원사에 속할 때 업로드 전에 회원사를 고르게 하려고] 회원사 선택 화면 추가 (화면설계서에 없는 화면이라 화면 ID는 정해지면 반영)
import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useDataProvider } from '../../data/DataProviderContext';
import { MemberAccessError, type MemberAccessCode } from '../../data/memberErrors';
import type { SelectableMember } from '../../data/types';
import { ROUTES } from '../../routes';
import { setSelectedCompanyId } from '../../session/selectedCompany';
import { useSession } from '../../session/SessionContext';

export function SelectCompanyPage() {
  const provider = useDataProvider();
  const { session } = useSession();
  const navigate = useNavigate();
  const [companies, setCompanies] = useState<SelectableMember[] | null>(null);
  const [blocked, setBlocked] = useState<MemberAccessCode | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    provider
      .getMyCompany?.()
      .then((me) => {
        if (!alive) return;
        if (me.mode === 'choose') setCompanies(me.companies);
        else {
          if (me.mode === 'fixed') setSelectedCompanyId(me.company.id);
          navigate(ROUTES.dataRegistration, { replace: true });
        }
      })
      .catch((err) => {
        if (!alive) return;
        if (err instanceof MemberAccessError) setBlocked(err.code);
        else setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [provider, navigate]);

  if (session?.role !== 'requester') return <Navigate to={ROUTES.progress} replace />;

  const pick = (m: SelectableMember) => {
    setSelectedCompanyId(m.id);
    navigate(ROUTES.dataRegistration);
  };

  const note = (text: string) => <div style={{ fontSize: 15, color: 'var(--f6E6E73)', padding: '24px 0' }}>{text}</div>;

  return (
    <main style={{ maxWidth: 640, margin: '0 auto', padding: '56px 24px 80px' }}>
      <h1 style={{ margin: 0, fontSize: 32, fontWeight: 700, letterSpacing: '-0.02em' }}>회원사를 선택해 주세요</h1>
      <p style={{ margin: '10px 0 28px', fontSize: 16, color: 'var(--f6E6E73)', lineHeight: 1.5 }}>여러 회원사에 속해 있어요. 파일을 올릴 회원사를 골라 주세요.</p>
      {blocked && note(new MemberAccessError(blocked).message + ' 관리자에게 문의해 주세요.')}
      {failed && note('회원사를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.')}
      {!blocked && !failed && !companies && note('불러오는 중이에요')}
      {companies && (
        <ul aria-label="내 회원사" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
          {companies.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => pick(m)}
                style={{ font: 'inherit', width: '100%', minHeight: 72, textAlign: 'left', padding: '12px 20px', borderRadius: 16, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}
              >
                <span style={{ display: 'block', fontSize: 12.5, color: 'var(--f6E6E73)' }}>{m.industry}</span>
                <span style={{ display: 'block', fontSize: 18, fontWeight: 600 }}>{m.company}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
