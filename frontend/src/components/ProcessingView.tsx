// 2026-11-04(수) [화면설계서 SCR-006 처리 중 화면 구현]로 프로파일링 · DQ 검사 처리 중 화면 추가
// 2026-11-19(목) [파일이 하나일 때 끝나기 전까지 게이지가 0%라 진행을 알 수 없어서] 실행 경과 시간 · 지금 하는 일 · 움직이는 막대 추가
import { useEffect, useState } from 'react';
import type { ProcessingInfo } from '../data/types';

/** Fabric 실행이 시작된 뒤 지난 시간 문구. 시작 시각이 없으면 null */
function useElapsedText(startedAt?: string | null): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [startedAt]);
  const start = startedAt ? Date.parse(startedAt) : NaN;
  if (Number.isNaN(start)) return null;
  const sec = Math.max(0, Math.floor((now - start) / 1000));
  const m = Math.floor(sec / 60);
  return m > 0 ? `${m}분 ${sec % 60}초째 실행 중이에요` : `${sec}초째 실행 중이에요`;
}

/** 프로파일링 · DQ 검사 처리 중 화면 (화면설계서 SCR-006 · 처리 중) */
// 2026-11-19(목) [파이프라인이 실패했을 때 처리 중 화면에 갇히지 않도록] 실패 문구와 다시 시작 버튼 추가
export function ProcessingView({ info, onResult, onStartReview, onRetry }: { info: ProcessingInfo; onResult?: (id: string) => void; onStartReview?: (id: string) => void; onRetry?: () => void }) {
  // 끝난 파일이 아직 없으면 진행률을 알 수 없어서 퍼센트 대신 움직이는 막대로 보여준다
  const indeterminate = !!info.startedAt && !info.failedText && (info.percent ?? 0) === 0;
  const elapsed = useElapsedText(info.startedAt);
  const pct = info.percent === null ? '계산 중' : indeterminate ? '처리 중' : `${info.percent}%`;
  return (
    <section aria-label="처리 중" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '26px 28px 10px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
        <span style={{ fontSize: 44, fontWeight: 700, letterSpacing: -1.2, lineHeight: 1 }}>{pct}</span>
        <span style={{ fontSize: 15, color: 'var(--f6E6E73)' }}>{info.etaText || elapsed}</span>
      </div>
      <div aria-hidden="true" className={indeterminate ? 'e-indet' : undefined} style={{ height: 10, borderRadius: 5, background: 'var(--bE8E8ED)', overflow: 'hidden', margin: '16px 0 10px' }}>
        {!indeterminate && <span className="e-wbar" style={{ display: 'block', height: '100%', width: info.percent === null ? '0%' : `${info.percent}%`, background: 'var(--b1D1D1F)', transition: 'width .4s ease' }} />}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13.5, color: 'var(--f6E6E73)', minHeight: 34 }}>
        <span>{info.summaryText}</span>
        <span aria-hidden="true">·</span>
        <span>{info.aiText}</span>
        {info.stepText && (
          <>
            <span aria-hidden="true">·</span>
            <span>{info.stepText}</span>
          </>
        )}
      </div>
      {info.failedText && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--bF5F5F7)', borderRadius: 12, padding: '12px 16px', marginTop: 10, fontSize: 14, color: 'var(--f3A3A3C)' }}>
          <span style={{ flex: 1 }}>{info.failedText}</span>
          {onRetry && (
            <button type="button" onClick={onRetry} style={{ font: 'inherit', fontSize: 13, fontWeight: 500, minHeight: 34, padding: '0 14px', borderRadius: 9, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer', whiteSpace: 'nowrap' }}>다시 시작</button>
          )}
        </div>
      )}
      <div style={{ marginTop: 14 }}>
        {info.files.map((f) => (
          <div key={f.id} style={{ borderTop: '1px solid var(--fF0F0F2)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 1.4fr) 110px 170px', gap: 18, alignItems: 'center', minHeight: 70 }}>
              <div style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>{f.name}</span>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.kindText}</span>
              </div>
              <div>
                <div style={{ display: 'flex', gap: 3, height: 6 }}>
                  {[f.profilingPercent, f.dqPercent].map((w, i) => (
                    <span key={i} style={{ flex: 1, borderRadius: i ? '0 3px 3px 0' : '3px 0 0 3px', background: 'var(--bE8E8ED)', overflow: 'hidden' }}>
                      <span className="e-wbar" style={{ display: 'block', height: '100%', width: `${w}%`, background: 'var(--b1D1D1F)', transition: 'width .4s ease' }} />
                    </span>
                  ))}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--fAEAEB2)', marginTop: 5 }}>
                  <span>프로파일링</span>
                  <span>DQ 검사</span>
                </div>
              </div>
              <span style={{ fontSize: 13, fontWeight: 600, color: f.status === '끝' ? 'var(--f1D1D1F)' : 'var(--f6E6E73)' }}>{f.status === '끝' ? '완료' : f.status}</span>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                {f.status === '끝' && (
                  <>
                    <button type="button" onClick={() => onResult?.(f.id)} style={{ font: 'inherit', minHeight: 34, padding: '0 13px', borderRadius: 9, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', fontSize: 13, fontWeight: 500, cursor: 'pointer', whiteSpace: 'nowrap' }}>결과</button>
                    <button type="button" onClick={() => onStartReview?.(f.id)} style={{ font: 'inherit', minHeight: 34, padding: '0 13px', borderRadius: 9, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', fontSize: 13, fontWeight: 500, cursor: 'pointer', whiteSpace: 'nowrap' }}>리뷰 시작</button>
                  </>
                )}
              </div>
            </div>
            {f.quarantineSummary && (
              <div style={{ margin: '0 0 14px', padding: '12px 16px', borderRadius: 12, background: 'var(--bF5F5F7)', fontSize: 14 }}>
                <b style={{ fontWeight: 600 }}>격리 {f.quarantineSummary}</b>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
