// 2026-11-25(수) [완료 표시를 글자 뒤 체크로 바꿔 달라는 요청]으로 완료 카드의 앞쪽 아이콘을 빼고 뒤에 ✓ 추가
// 2026-11-23(월) [프로파일링, 프로파일링 리뷰, 실버 테이블 적재를 한 화면에서 보려고] 데이터 준비 단계 카드 줄 추가
import { useLocation, useNavigate } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { useLiveStages } from '../../layout/useLiveStages';
import type { StageState } from '../../data/types';

// 2026-11-23(월) [승인과 반영을 실버 테이블 적재로 옮겨서] 프로파일링 리뷰는 확인, 실버 테이블 적재는 수동으로 수정
const CARDS = [
  { route: ROUTES.profiling, title: '프로파일링', who: '자동', index: 2, icon: 'M5 20V10M10 20V4M15 20v-7M20 20V8' },
  { route: ROUTES.dqReview, title: '프로파일링 리뷰', who: '확인', index: 3, icon: 'M15 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM16 11l2 2 4-4' },
  { route: ROUTES.silverLoad, title: '실버 테이블 적재', who: '수동', index: 4, icon: 'M12 3 3 8l9 5 9-5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5' },
] as const;

// 화면 제목줄의 상태 문구로 지금 보고 있는 단계의 상태를 안다 (진행 현황을 읽지 못해도 맞게 보이도록)
const CHIP_STATE: Record<string, StageState> = { '실행 중': 'run', 완료: 'done', '지금 할 일': 'now', '대기 중': 'next', 오류: 'err' };

const STATE_TEXT: Record<StageState, string> = { done: '완료', run: '실행 중', err: '오류', now: '지금 할 일', next: '대기 중' };

function StateIcon({ state }: { state: StageState }) {
  if (state === 'run')
    return (
      <svg className="e-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" opacity=".25" />
        <path d="M12 2a10 10 0 0 1 10 10" />
      </svg>
    );
  if (state === 'err')
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="11" fill="currentColor" />
        <path d="M12 7v6M12 16.5h.01" stroke="var(--bFFFFFF)" strokeWidth={2.6} strokeLinecap="round" />
      </svg>
    );
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" />
    </svg>
  );
}

/** 데이터 준비 단계(프로파일링 → 프로파일링 리뷰 → 실버 테이블 적재) 카드 줄. 카드를 누르면 같은 화면 틀 안에서 그 단계 내용으로 바뀐다 */
export function DataPrepStrip({ activeChip }: { activeChip?: string }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const live = useLiveStages(true);
  const active = CARDS.find((c) => c.route === pathname)?.route ?? ROUTES.profiling;

  // 2026-11-23(월) [리뷰를 마치고 실버 테이블 적재로 넘어왔는데 리뷰가 지금 할 일로 남아서] 지금 보는 단계보다 앞 단계는 완료로 보이게 하고, 앞 단계가 끝났고 다음 단계가 남았으면 연결선이 이어지는 효과를 보이도록 수정
  const activeIdx = CARDS.findIndex((c) => c.route === active);
  const hasData = !!activeChip && activeChip !== '대기 중';
  const states: StageState[] = CARDS.map((c, i) => {
    if (i === activeIdx && activeChip && CHIP_STATE[activeChip]) return CHIP_STATE[activeChip];
    if (i < activeIdx && hasData) return 'done';
    return live?.stages[c.index]?.state ?? 'next';
  });

  return (
    <section aria-label="데이터 준비 단계" style={{ display: 'flex', alignItems: 'center', padding: '40px 44px', marginBottom: 32, border: '1px solid var(--fE5E5EA)', borderRadius: 8, background: 'var(--bF2F2F4)' }}>
      {CARDS.map((c, i) => {
        const info = live?.stages[c.index];
        const on = c.route === active;
        const state = states[i];
        const next = CARDS[i + 1];
        const after = states[i + 1];
        const lineState = state === 'run' || (state === 'done' && after !== 'done' && after !== 'err') ? 'run' : state === 'done' ? 'done' : 'idle';
        return (
          <span key={c.route} style={{ display: 'contents' }}>
            <button
              type="button"
              onClick={() => navigate(c.route)}
              aria-current={on ? 'page' : undefined}
              style={{
                font: 'inherit',
                color: 'var(--f1D1D1F)',
                textAlign: 'left',
                cursor: 'pointer',
                flex: '1 1 0',
                minWidth: 0,
                padding: 0,
                overflow: 'hidden',
                borderRadius: 6,
                background: 'var(--bFFFFFF)',
                border: '1px solid var(--fE5E5EA)',
                borderColor: on ? 'var(--f1D1D1F)' : 'var(--fE5E5EA)',
                boxShadow: on ? '0 0 0 1px var(--f1D1D1F), 0 2px 8px rgba(0,0,0,.12)' : '0 1px 3px rgba(0,0,0,.10)',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', minHeight: 28, padding: '0 14px', fontSize: 12.5, color: 'var(--f6E6E73)', background: 'var(--bF5F5F7)', borderBottom: '1px solid var(--fF0F0F2)' }}>{c.who}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px 14px' }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
                  <path d={c.icon} />
                </svg>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span style={{ display: 'block', fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap' }}>{c.title}</span>
                  {/* 2026-11-23(월) [리뷰에서 승인하지 않게 바뀌어 진행 현황의 승인 대기 문구가 맞지 않아서] 프로파일링 리뷰 카드는 고정 문구로 수정 */}
                  {(c.index === 3 ? '결과를 확인해요' : info?.caption) ? (
                    <span style={{ display: 'block', marginTop: 2, fontSize: 12.5, color: 'var(--f6E6E73)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.index === 3 ? '결과를 확인해요' : info?.caption}</span>
                  ) : null}
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {state !== 'done' && <StateIcon state={state} />}
                  {STATE_TEXT[state]}
                  {state === 'done' && <span aria-hidden="true" style={{ color: 'var(--success)', fontSize: 15, fontWeight: 700 }}>✓</span>}
                </span>
              </span>
            </button>
            {next && <span aria-hidden="true" className={lineState === 'run' ? 'e-flow' : undefined} style={{ flex: '0 0 64px', height: 2, background: lineState === 'done' ? 'var(--f1D1D1F)' : lineState === 'idle' ? 'var(--bAEAEB2)' : undefined }} />}
          </span>
        );
      })}
    </section>
  );
}
