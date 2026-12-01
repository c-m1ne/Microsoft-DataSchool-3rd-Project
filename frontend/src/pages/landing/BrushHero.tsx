// 2026-11-30(월) [서큘러 랜딩에 붓으로 그리는 이펙트(2안: 붓질 여러 번 겹쳐 그리기) 요청]으로 곡선 다발을 붓질 모양으로 드러내는 배경 추가
// 2026-12-01(화) [붓 이펙트가 한 번만 재생되고 다시 시작하지 않아서] 10초마다 서서히 지우고 다시 그리도록 수정
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import brUrl from '../../theme/circular/brush-br.webp';
import trUrl from '../../theme/circular/brush-tr.webp';
import { BR_STROKES, TR_STROKES } from './brushStrokes';
import type { Stroke } from './brushStrokes';

const strokeStyle = (s: Stroke) =>
  ({ '--dur': `${s.dur}s`, '--ease': s.ease, '--delay': `${s.delay}s` }) as CSSProperties;

const paths = (list: Stroke[]) =>
  list.map((s) => <path key={s.d} d={s.d} pathLength={1} fill="none" stroke="#fff" strokeWidth={s.w} strokeLinecap="round" style={strokeStyle(s)} />);

const LOOP_MS = 10000;
const FADE_MS = 500;

/** 다발 없는 바탕 위에서, 굵은 붓질 곡선이 지나간 자리만 곡선 다발 그림이 드러난다. 그림이 다 불러와진 뒤에 시작한다 */
export function BrushHero() {
  const [go, setGo] = useState(false);
  const [out, setOut] = useState(false);

  useEffect(() => {
    let alive = true;
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(() => alive && fn(), ms));
    };
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // 지운 뒤 한 프레임 쉬어야 붓질이 처음부터 다시 그려진다
    const cycle = () => {
      later(() => setOut(true), LOOP_MS - FADE_MS);
      later(() => {
        setGo(false);
        setOut(false);
      }, LOOP_MS);
      later(() => {
        setGo(true);
        cycle();
      }, LOOP_MS + 60);
    };
    Promise.all(
      [trUrl, brUrl].map(
        (u) =>
          new Promise<void>((res) => {
            const im = new Image();
            im.onload = im.onerror = () => res();
            im.src = u;
          }),
      ),
    ).then(() => {
      if (!alive) return;
      setGo(true);
      if (!reduced) cycle();
    });
    return () => {
      alive = false;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  return (
    <svg className={`maps-brush${go ? ' go' : ''}${out ? ' out' : ''}`} viewBox="0 0 2400 1350" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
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
