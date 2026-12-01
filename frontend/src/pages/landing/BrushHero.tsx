// 2026-12-01(화) [붓 이펙트가 한 번만 그려지고 다시 시작하지 않는다는 요청]으로 10초마다 흐려졌다가 처음부터 다시 그리도록 수정
// 2026-11-30(월) [서큘러 랜딩에 붓으로 그리는 이펙트(2안: 붓질 여러 번 겹쳐 그리기) 요청]으로 곡선 다발을 붓질 모양으로 드러내는 배경 추가
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import brUrl from '../../theme/circular/brush-br.webp';
import trUrl from '../../theme/circular/brush-tr.webp';
import { BR_STROKES, TR_STROKES } from './brushStrokes';
import type { Stroke } from './brushStrokes';

const LOOP_MS = 10000;
const FADE_MS = 700;

const strokeStyle = (s: Stroke) =>
  ({ '--dur': `${s.dur}s`, '--ease': s.ease, '--delay': `${s.delay}s` }) as CSSProperties;

const paths = (list: Stroke[]) =>
  list.map((s) => <path key={s.d} d={s.d} pathLength={1} fill="none" stroke="#fff" strokeWidth={s.w} strokeLinecap="round" style={strokeStyle(s)} />);

/** 다발 없는 바탕 위에서, 굵은 붓질 곡선이 지나간 자리만 곡선 다발 그림이 드러난다. 그림이 다 불러와진 뒤에 시작한다 */
export function BrushHero() {
  const [go, setGo] = useState(false);
  const [round, setRound] = useState(0);
  const [fade, setFade] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all(
      [trUrl, brUrl].map(
        (u) =>
          new Promise<void>((res) => {
            const im = new Image();
            im.onload = im.onerror = () => res();
            im.src = u;
          }),
      ),
    ).then(() => alive && setGo(true));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!go || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const a = setTimeout(() => setFade(true), LOOP_MS - FADE_MS);
    const b = setTimeout(() => {
      setFade(false);
      setRound((r) => r + 1);
    }, LOOP_MS);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [go, round]);

  return (
    <svg key={round} className={`maps-brush${go ? ' go' : ''}${fade ? ' fade' : ''}`} viewBox="0 0 2400 1350" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        {/* 붓질 가장자리를 거칠게 만드는 필터. 그림이 있는 범위만 계산해 부담을 줄인다 */}
        <filter id="maps-rag-tr" filterUnits="userSpaceOnUse" x="1490" y="0" width="910" height="583">
          <feTurbulence type="fractalNoise" baseFrequency="0.016 0.06" numOctaves="2" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="46" xChannelSelector="R" yChannelSelector="G" />
        </filter>
        <filter id="maps-rag-br" filterUnits="userSpaceOnUse" x="995" y="608" width="1405" height="742">
          <feTurbulence type="fractalNoise" baseFrequency="0.016 0.06" numOctaves="2" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="46" xChannelSelector="R" yChannelSelector="G" />
        </filter>
        <mask id="maps-brush-tr" maskUnits="userSpaceOnUse" x="1490" y="0" width="910" height="583">
          <g filter="url(#maps-rag-tr)">{paths(TR_STROKES)}</g>
        </mask>
        <mask id="maps-brush-br" maskUnits="userSpaceOnUse" x="995" y="608" width="1405" height="742">
          <g filter="url(#maps-rag-br)">{paths(BR_STROKES)}</g>
        </mask>
      </defs>
      <image href={trUrl} x="1490" y="0" width="910" height="583" mask="url(#maps-brush-tr)" />
      <image href={brUrl} x="995" y="608" width="1405" height="742" mask="url(#maps-brush-br)" />
    </svg>
  );
}
