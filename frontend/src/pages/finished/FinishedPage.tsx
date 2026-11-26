// 2026-11-04(수) [화면설계서 SCR-013 구현]으로 마이그레이션 종료 화면 추가
import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useToast } from '../../components/Toast';
import { useDataProvider } from '../../data/DataProviderContext';
import type { FinishedSummary } from '../../data/types';
import { ROUTES } from '../../routes';

type Target = 'admin' | 'requester';

/** SCR-013 마이그레이션 종료 (관리자) */
export function FinishedPage() {
  const provider = useDataProvider();
  const navigate = useNavigate();
  const toast = useToast();
  const [s, setS] = useState<FinishedSummary | null | undefined>(undefined);
  const [sent, setSent] = useState<Partial<Record<Target, string>>>({});

  useEffect(() => {
    let alive = true;
    provider.getFinishedSummary().then((r) => alive && setS(r));
    return () => {
      alive = false;
    };
  }, [provider]);

  if (s === undefined) return null;
  if (s === null) return <Navigate to={ROUTES.progress} replace />;

  const send = async (t: Target) => {
    if (!provider.sendTeamsNotice || sent[t]) return;
    const r = await provider.sendTeamsNotice(t);
    setSent((p) => ({ ...p, [t]: r.sentAt }));
    // 2026-11-18(수) [용어를 회원사로 통일]하려고 알림 문구 수정
    toast.show(`${t === 'admin' ? '관리자' : '회원사'}에게 Teams 알림을 보냈어요 · ${r.sentAt}`);
  };
  const rows = [
    ['회원사', s.company],
    ['Gold 반영', `${s.goldCount.toLocaleString('ko-KR')}건 · 격리 ${s.quarantinedCount.toLocaleString('ko-KR')}건 보관`],
    ['내보낸 곳', s.exportedTo],
    ['완료 시각', s.finishedAt],
  ];
  const notice = (t: Target, title: string, sub: string) => (
    <button key={t} type="button" disabled={!provider.sendTeamsNotice || !!sent[t]} onClick={() => void send(t)} title={provider.sendTeamsNotice ? undefined : 'Teams 알림 방식이 정해진 뒤 사용할 수 있어요'} style={{ font: 'inherit', flex: 1, textAlign: 'left', minHeight: 52, padding: '8px 14px', borderRadius: 12, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: provider.sendTeamsNotice && !sent[t] ? 'pointer' : 'not-allowed', opacity: provider.sendTeamsNotice ? 1 : 0.5 }}>
      <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{sent[t] ? `${title.replace('에게 알림', '')}에게 보냄 · ${sent[t]}` : title}</span>
      <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)' }}>{sub}</span>
    </button>
  );
  return (
    <main className="e-in" style={{ maxWidth: 460, margin: '0 auto', padding: '80px 24px 64px', textAlign: 'center' }}>
      {/* 2026-11-26(목) [체크 배경을 동그라미로 해 달라는 요청]으로 모서리 수정 */}
      <span style={{ width: 56, height: 56, borderRadius: '50%', background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
        <svg className="e-draw" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
      </span>
      <h1 style={{ margin: '20px 0 6px', fontSize: 28, fontWeight: 700, letterSpacing: -0.4 }}>마이그레이션을 마쳤어요</h1>
      <p style={{ margin: 0, fontSize: 15, color: 'var(--f6E6E73)', lineHeight: 1.6 }}>Gold 데이터를 대상 DB로 내보냈어요.<br />회원사와 관리자에게 결과를 알려 주세요.</p>
      <div style={{ marginTop: 24, background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '4px 18px', textAlign: 'left' }}>
        {rows.map(([k, v], i) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, minHeight: 44, alignItems: 'center', borderTop: i ? '1px solid var(--fF0F0F2)' : 0, fontSize: 14 }}>
            <span style={{ color: 'var(--f6E6E73)' }}>{k}</span><span style={{ fontWeight: 600 }}>{v}</span>
          </div>
        ))}
      </div>
      <div style={{ marginTop: 18, textAlign: 'left' }}>
        <div style={{ fontSize: 12, color: 'var(--f6E6E73)', marginBottom: 6 }}>Teams로 알리기</div>
        <div style={{ display: 'flex', gap: 8 }}>
          {notice('admin', '관리자에게 알림', '마이그레이션 관리자')}
          {notice('requester', '회원사에게 알림', `${s.company} 담당자`)}
        </div>
      </div>
      <button type="button" onClick={() => navigate(ROUTES.progress)} style={{ font: 'inherit', width: '100%', marginTop: 14, minHeight: 48, borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', fontSize: 15, fontWeight: 500, cursor: 'pointer' }}>진행 현황으로</button>
      <button type="button" onClick={() => navigate(ROUTES.history)} style={{ font: 'inherit', width: '100%', marginTop: 8, minHeight: 48, borderRadius: 12, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', fontSize: 15, fontWeight: 500, cursor: 'pointer' }}>결정 이력 보기</button>
    </main>
  );
}
