// 2026-11-04(수) [화면설계서 CMN-007 구현]으로 처리 중 화면(전체 진행 · 항목별 진행 · 닫고 계속 진행) 추가
import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useDataProvider } from '../../data/DataProviderContext';
import type { TaskProgress } from '../../data/types';
import { ROUTES } from '../../routes';

/** CMN-007 처리 중 화면 (3초 넘는 작업: 내보내기 · 내려받기 · 회원사 데이터 삭제 등) */
export function ProcessingPage() {
  const provider = useDataProvider();
  const navigate = useNavigate();
  const [t, setT] = useState<TaskProgress | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    const poll = () => provider.getTaskProgress?.().then((r) => alive && setT(r));
    poll();
    const id = window.setInterval(poll, 1000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [provider]);

  useEffect(() => {
    if (t === null) navigate(ROUTES.finished, { replace: true });
  }, [t, navigate]);

  if (!provider.getTaskProgress) return <Navigate to={ROUTES.progress} replace />;
  if (!t) return null;

  return (
    <main style={{ maxWidth: 640, margin: '0 auto', padding: '72px 24px' }}>
      <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>{t.subject}</div>
      <h1 style={{ margin: '4px 0 16px', fontSize: 24, fontWeight: 700, letterSpacing: -0.4 }}>{t.title}</h1>
      <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '24px 26px' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <span style={{ fontSize: 40, fontWeight: 700, letterSpacing: -1 }}>{t.percent}%</span>
          <span style={{ fontSize: 14, color: 'var(--f6E6E73)' }}>{t.etaText}</span>
        </div>
        <div aria-hidden="true" style={{ height: 10, borderRadius: 5, background: 'var(--bE8E8ED)', overflow: 'hidden', margin: '14px 0 16px' }}>
          <span className="e-wbar" style={{ display: 'block', height: '100%', width: `${t.percent}%`, background: 'var(--b1D1D1F)', transition: 'width .4s ease' }} />
        </div>
        {t.items.map((i) => (
          <div key={i.title} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.2fr) 60px', gap: 14, alignItems: 'center', minHeight: 52, borderTop: '1px solid var(--fF0F0F2)' }}>
            <span><b style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{i.title}</b><span style={{ display: 'block', fontSize: 11.5, color: 'var(--f6E6E73)' }}>{i.detail}</span></span>
            <span style={{ height: 6, borderRadius: 3, background: 'var(--bE8E8ED)', overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${i.percent}%`, background: 'var(--b1D1D1F)' }} /></span>
            <span style={{ fontSize: 12, textAlign: 'right', color: 'var(--f6E6E73)' }}>{i.status}</span>
          </div>
        ))}
      </section>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 18 }}>
        <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>다른 화면으로 가도 계속 진행돼요</span>
        <button type="button" onClick={() => navigate(t.doneRoute ?? ROUTES.progress)} style={{ font: 'inherit', marginLeft: 'auto', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>닫고 계속 진행</button>
      </div>
    </main>
  );
}
