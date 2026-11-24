// 2026-11-24(화) [오늘의 흐름을 진행 현황 타일처럼 박스로 보이게] 로그인 왼쪽 예시 흐름 카드 추가
import { useEffect, useState } from 'react';
import { ICON, STEPS, TILES } from '../landing/landingContent';

const HOLD = 2;

function useTick(total: number) {
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const [tick, setTick] = useState(reduce ? 3 : 0);
  useEffect(() => {
    if (reduce) return;
    const id = window.setInterval(() => {
      if (!document.hidden) setTick((t) => (t + 1) % (total + HOLD));
    }, 1700);
    return () => window.clearInterval(id);
  }, [reduce, total]);
  return tick;
}

/** 로그인 왼쪽 "오늘의 흐름" 예시. 단계가 하나씩 검정으로 채워지며 넘어간다 (실제 데이터가 아니다) */
export function LoginFlow() {
  const tick = useTick(STEPS.length);
  return (
    <ol className="l6-flow" aria-label="마이그레이션 진행 흐름 예시">
      {STEPS.map((s, i) => {
        const state = i < tick ? 'done' : i === tick ? 'now' : 'next';
        const tile = TILES[i];
        return (
          <li key={s.title} className={`l6-ft ${state}`}>
            <span className="top">
              <span className="ic">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={ICON[s.key]} />
                </svg>
              </span>
              <span className="who">{s.kind}</span>
            </span>
            <span className="ttl">{s.title}</span>
            <span className="big">
              {state === 'done' ? (
                <>
                  {tile.n}
                  <small>{tile.unit}</small>
                </>
              ) : (
                '—'
              )}
            </span>
            <span className="bar" aria-hidden="true">
              {state === 'now' && <i />}
            </span>
            <span className="st">{state === 'done' ? '완료' : state === 'now' ? '진행 중' : '대기 중'}</span>
          </li>
        );
      })}
    </ol>
  );
}
