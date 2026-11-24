// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 회색 흐름선 배경 추가
import { useId, useMemo } from 'react';

const LAYERS: ReadonlyArray<readonly [number, number, number]> = [
  [320, 0.9, 0.05],
  [240, 1.1, 0.06],
  [170, 1.3, 0.08],
  [115, 1.5, 0.1],
  [72, 1.8, 0.14],
  [40, 2.1, 0.2],
  [18, 2.4, 0.28],
];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Lane {
  d: string;
  dur: number;
  begin: number;
}

function usePrefersReducedMotion() {
  return useMemo(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true,
    [],
  );
}

/** 여러 갈래의 선이 하나로 모이는 그림. 움직임을 줄이는 설정이면 선만 보인다. */
export function HeroBackground({ w, h, seed }: { w: number; h: number; seed: number }) {
  const uid = useId().replace(/:/g, '');
  const reduce = usePrefersReducedMotion();
  const lanes = useMemo<Lane[]>(() => {
    const rand = rng(seed);
    const n = h > 600 ? 8 : 5;
    const y0 = h * 0.18;
    const pitch = (h * 0.78 - y0) / (n - 1);
    const slots = Array.from({ length: n }, (_, i) => h * 0.14 + i * ((h * 0.74) / (n - 1)));
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    return slots.map((sy, i) => {
      const ey = y0 + i * pitch;
      const dur = 7 + rand() * 4;
      return {
        d: `M0 ${sy.toFixed(0)} C${(w * 0.42).toFixed(0)} ${sy.toFixed(0)} ${(w * 0.58).toFixed(0)} ${ey.toFixed(0)} ${w} ${ey.toFixed(0)}`,
        dur,
        begin: -rand() * dur,
      };
    });
  }, [w, h, seed]);

  const anim = (ln: number, l: Lane) => {
    const a0 = ln + 6;
    return (
      <animate
        attributeName="stroke-dashoffset"
        values={`${a0};${a0 - 1400};${a0 - 1400}`}
        keyTimes="0;0.7;1"
        calcMode="spline"
        keySplines="0.4 0 0.25 1;0 0 1 1"
        dur={`${l.dur.toFixed(1)}s`}
        begin={`${l.begin.toFixed(1)}s`}
        repeatCount="indefinite"
      />
    );
  };

  return (
    <svg className="lp-bg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id={`g${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e3e3e7" />
          <stop offset="0.7" stopColor="#f1f1f4" />
          <stop offset="1" stopColor="#ffffff" />
        </linearGradient>
        <pattern id={`p${uid}`} width="64" height="64" patternUnits="userSpaceOnUse">
          <path d="M64 0H0V64" fill="none" stroke="#8e8e93" strokeOpacity="0.1" strokeWidth="1" />
        </pattern>
        <linearGradient id={`l${uid}`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={w} y2="0">
          <stop offset="0" stopColor="#8e8e93" stopOpacity="0.15" />
          <stop offset="0.5" stopColor="#8e8e93" stopOpacity="0.55" />
          <stop offset="1" stopColor="#8e8e93" stopOpacity="0.3" />
        </linearGradient>
        <radialGradient id={`c${uid}`} cx="50%" cy="42%" r="42%">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.92" />
          <stop offset="0.65" stopColor="#ffffff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <filter id={`b${uid}`} x="-20%" y="-300%" width="140%" height="700%">
          <feGaussianBlur stdDeviation="3.2" />
        </filter>
      </defs>
      <rect width={w} height={h} fill={`url(#g${uid})`} />
      <rect width={w} height={h} fill={`url(#p${uid})`} />
      {lanes.map((l, i) => (
        <path key={`ln${i}`} d={l.d} fill="none" stroke={`url(#l${uid})`} strokeWidth="1.1" />
      ))}
      {!reduce &&
        lanes.map((l, i) => (
          <g key={`st${i}`}>
            {LAYERS.map(([ln, sw, op]) => (
              <path
                key={ln}
                pathLength="1000"
                d={l.d}
                fill="none"
                stroke="#636366"
                strokeOpacity={op}
                strokeWidth={sw}
                strokeLinecap="round"
                strokeDasharray={`${ln} 3000`}
                strokeDashoffset={ln + 6}
              >
                {anim(ln, l)}
              </path>
            ))}
            <path
              pathLength="1000"
              d={l.d}
              fill="none"
              stroke="#8e8e93"
              strokeOpacity="0.2"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray="34 3000"
              strokeDashoffset="40"
              filter={`url(#b${uid})`}
            >
              {anim(34, l)}
            </path>
          </g>
        ))}
      <rect width={w} height={h} fill={`url(#c${uid})`} />
    </svg>
  );
}
