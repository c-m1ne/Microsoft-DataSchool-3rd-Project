// 2026-11-23(월) [동그라미 하나와 프로파일링 중 문구만 있으면 충분해서] 처리 중 화면의 진행 막대 · 파일별 단계 · 요약 줄을 지우고 동그라미 진행 표시로 수정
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
export function ProcessingView({ info, onRetry }: { info: ProcessingInfo; onRetry?: () => void }) {
  // 끝난 파일이 아직 없으면 진행률을 알 수 없어서 퍼센트 대신 도는 동그라미로 보여준다
  const indeterminate = !!info.startedAt && !info.failedText && (info.percent ?? 0) === 0;
  const elapsed = useElapsedText(info.startedAt);
  const label = info.percent === null ? '계산 중' : indeterminate ? '프로파일링 중' : `${info.percent}%`;
  return (
    <section aria-label="처리 중" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '40px 28px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
        <svg width="88" height="88" viewBox="0 0 76 76" fill="none" aria-hidden="true">
          <circle cx="38" cy="38" r="31" stroke="var(--bE8E8ED)" strokeWidth="7" />
          {indeterminate || info.percent === null ? (
            <circle className="e-spin" cx="38" cy="38" r="31" stroke="var(--b1D1D1F)" strokeWidth="7" strokeLinecap="round" strokeDasharray="52 143" />
          ) : (
            // 2026-11-23(월) [50%에서 원이 멈춘 것처럼 보여서] 진행률 호를 계속 돌게 수정
            <g className={info.failedText ? undefined : 'e-spin'}>
              <circle cx="38" cy="38" r="31" stroke="var(--b1D1D1F)" strokeWidth="7" strokeLinecap="round" strokeDasharray="194.8" strokeDashoffset={194.8 * (1 - info.percent / 100)} transform="rotate(-90 38 38)" style={{ transition: 'stroke-dashoffset .4s ease' }} />
            </g>
          )}
        </svg>
        <span style={{ fontSize: 28, fontWeight: 700, letterSpacing: -0.6 }}>{label}</span>
        <span style={{ fontSize: 15, color: 'var(--f6E6E73)' }}>{info.etaText || elapsed}</span>
        {/* 2026-11-28(토) [실행 중인 활동을 협의한 문구로 보여주려고] 지금 하는 일 문구 표시 추가 */}
        {info.stepText && !info.failedText && <span style={{ fontSize: 15, color: 'var(--f3A3A3C)', textAlign: 'center' }}>{info.stepText}</span>}
      </div>
      {info.failedText && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--bF5F5F7)', borderRadius: 12, padding: '12px 16px', marginTop: 20, fontSize: 14, color: 'var(--f3A3A3C)' }}>
          <span style={{ flex: 1 }}>{info.failedText}</span>
          {onRetry && (
            <button type="button" onClick={onRetry} style={{ font: 'inherit', fontSize: 13, fontWeight: 500, minHeight: 34, padding: '0 14px', borderRadius: 9, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer', whiteSpace: 'nowrap' }}>다시 시작</button>
          )}
        </div>
      )}
    </section>
  );
}
