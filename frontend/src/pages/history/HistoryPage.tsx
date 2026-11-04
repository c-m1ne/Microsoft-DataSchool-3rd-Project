// 2026-11-04(수) [화면설계서 SCR-011 구현]으로 결정 이력 화면(표 · 타임라인 · 단계 필터) 추가
import { useEffect, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import type { HistoryEntry } from '../../data/types';

const STAGES = ['전체', '데이터 등록', 'DQ 리뷰', 'AI 매핑', 'Gold'] as const;
const VIEWS = ['표', '타임라인'] as const;

const seg = (on: boolean) => ({ font: 'inherit', fontSize: 14, border: 0, borderRadius: 7, minHeight: 32, padding: '0 16px', cursor: 'pointer', background: on ? 'var(--bFFFFFF)' : 'transparent', boxShadow: on ? '0 1px 2px rgba(0,0,0,.12)' : 'none', color: 'var(--f1D1D1F)', fontWeight: on ? 600 : 400 }) as const;
const chipStyle = (reverted?: boolean) => ({ fontSize: 12, fontWeight: 500, padding: '3px 8px', borderRadius: 6, background: reverted ? 'var(--bFFFFFF)' : 'var(--b1D1D1F)', color: reverted ? 'var(--f6E6E73)' : 'var(--fFFFFFF)', border: reverted ? '1px dashed var(--fAEAEB2)' : '0' }) as const;

/** SCR-011 결정 이력 (관리자 · 조회자) */
export function HistoryPage() {
  const provider = useDataProvider();
  const [rows, setRows] = useState<HistoryEntry[] | undefined>(undefined);
  const [stage, setStage] = useState<(typeof STAGES)[number]>('전체');
  const [view, setView] = useState<(typeof VIEWS)[number]>('표');

  useEffect(() => {
    let alive = true;
    provider.getHistory().then((r) => alive && setRows(r));
    return () => {
      alive = false;
    };
  }, [provider]);

  const list = (rows ?? []).filter((r) => stage === '전체' || r.stage === stage || (stage === '데이터 등록' && r.stage === 'Bronze 적재'));
  const empty = (
    <div style={{ padding: '48px 0', textAlign: 'center' }}>
      <svg style={{ stroke: 'var(--fAEAEB2)' }} width="28" height="28" viewBox="0 0 24 24" fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8 M3 3v5h5 M12 7v5l4 2" /></svg>
      <div style={{ fontSize: 15, fontWeight: 500, marginTop: 10 }}>{stage === '전체' ? '아직 결정 기록이 없어요' : `${stage} 기록이 없어요`}</div>
      <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 4 }}>파일을 등록하거나 승인·반려를 하면 여기에 기록돼요.</div>
    </div>
  );

  return (
    <main className="e-in e-pg" style={{ maxWidth: 1360, margin: '0 auto', padding: '40px 40px 64px' }}>
      <h1 style={{ margin: '0 0 4px', fontSize: 28, fontWeight: 600, letterSpacing: -0.3 }}>결정 이력</h1>
      <p style={{ margin: '0 0 24px', fontSize: 15, color: 'var(--f6E6E73)' }}>누가 언제 무엇을 결정했는지 남아요. 되돌린 결정도 지워지지 않고 기록돼요.</p>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 14 }}>
        <div role="tablist" style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 9, padding: 2 }}>
          {STAGES.map((g) => <button key={g} type="button" role="tab" aria-selected={stage === g} onClick={() => setStage(g)} style={seg(stage === g)}>{g}</button>)}
        </div>
        <div role="tablist" aria-label="보기 방식" style={{ marginLeft: 'auto', display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 9, padding: 2 }}>
          {VIEWS.map((g) => <button key={g} type="button" role="tab" aria-selected={view === g} onClick={() => setView(g)} style={seg(view === g)}>{g}</button>)}
        </div>
      </div>

      {rows === undefined ? null : view === '표' ? (
        <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '4px 24px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '64px 100px 110px minmax(0, 1.2fr) 150px minmax(0, 1fr)', gap: 16, alignItems: 'center', minHeight: 44, borderBottom: '1px solid var(--fE5E5EA)', fontSize: 13, color: 'var(--f6E6E73)' }}>
            <span>시각</span><span>단계</span><span>결정</span><span>대상</span><span>결정자</span><span>메모</span>
          </div>
          {list.length === 0 && empty}
          {list.map((h, i) => (
            <div key={`${h.time}-${i}`} className="e-it" style={{ display: 'grid', gridTemplateColumns: '64px 100px 110px minmax(0, 1.2fr) 150px minmax(0, 1fr)', gap: 16, alignItems: 'center', minHeight: 54, borderBottom: '1px solid var(--fF0F0F2)', fontSize: 14 }}>
              <span style={{ color: 'var(--f6E6E73)' }}>{h.time}</span>
              <span>{h.stage}</span>
              <span><span style={chipStyle(h.reverted)}>{h.action}</span></span>
              <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.target}</span>
              <span style={{ color: 'var(--f3A3A3C)' }}>{h.who}</span>
              <span style={{ color: 'var(--f6E6E73)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.note}</span>
            </div>
          ))}
        </section>
      ) : (
        <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '24px 28px 6px' }}>
          {list.length === 0 && empty}
          {list.map((h, i) => (
            <div key={`${h.time}-${i}`} className="e-it" style={{ display: 'grid', gridTemplateColumns: '52px 20px minmax(0, 1fr)', gap: 14 }}>
              <span style={{ fontSize: 13, color: 'var(--f6E6E73)', paddingTop: 1 }}>{h.time}</span>
              <span style={{ position: 'relative', display: 'flex', justifyContent: 'center' }}>
                <span style={{ position: 'absolute', top: 0, bottom: 0, width: 2, background: 'var(--bE5E5EA)' }} />
                <span style={{ position: 'relative', marginTop: 4, width: 12, height: 12, borderRadius: '50%', boxSizing: 'border-box', background: h.reverted ? 'var(--bFFFFFF)' : 'var(--b1D1D1F)', border: h.reverted ? '1.5px dashed var(--fAEAEB2)' : '0' }} />
              </span>
              <div style={{ paddingBottom: 22, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={chipStyle(h.reverted)}>{h.action}</span>
                  <span style={{ fontSize: 15, fontWeight: 600 }}>{h.target}</span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginTop: 4 }}>{h.stage} · {h.who}</div>
                {h.note && <div style={{ fontSize: 14, color: 'var(--f3A3A3C)', marginTop: 4 }}>{h.note}</div>}
              </div>
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
