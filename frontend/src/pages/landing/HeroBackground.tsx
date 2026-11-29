// 2026-11-30(월) [랜딩 페이지에도 블루홀 모드를 만들어 달라는 요청]으로 흐르는 선 색을 CSS 변수(--lp-trail)에서 읽고 흰 하이라이트에 lp-glow 클래스 추가
// 2026-11-24(화) [로그인 화면에도 같은 배경을 쓰려고] 가운데 하이라이트를 끄는 glow 옵션 추가
// 2026-11-24(화) [움직임이 툭툭 끊겨서] 흐름선 움직임을 SVG 애니메이션에서 캔버스 시간 기준 그리기로 수정
// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 회색 흐름선 배경 추가
import { useEffect, useId, useMemo, useRef } from 'react';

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
  p: readonly [number, number, number, number, number, number, number, number];
  dur: number;
  begin: number;
}

const TAIL = 420;
const STEPS = 48;

/** 곡선 위의 점과 누적 길이를 미리 계산해, 길이 기준으로 위치를 찾는다 */
function sample(l: Lane) {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = l.p;
  const n = 240;
  const xs = new Float32Array(n + 1);
  const ys = new Float32Array(n + 1);
  const cum = new Float32Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    xs[i] = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
    ys[i] = u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3;
    if (i) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
  }
  return { xs, ys, cum, len: cum[n] };
}

function at(sm: ReturnType<typeof sample>, s: number): [number, number] {
  const { xs, ys, cum, len } = sm;
  const c = Math.max(0, Math.min(len, s));
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= c) lo = mid;
    else hi = mid;
  }
  const f = cum[hi] === cum[lo] ? 0 : (c - cum[lo]) / (cum[hi] - cum[lo]);
  return [xs[lo] + (xs[hi] - xs[lo]) * f, ys[lo] + (ys[hi] - ys[lo]) * f];
}

const ease = (t: number) => 0.5 - Math.cos(Math.PI * t) / 2;

function usePrefersReducedMotion() {
  return useMemo(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true,
    [],
  );
}

/** 여러 갈래의 선이 하나로 모이는 그림. 움직임을 줄이는 설정이면 선만 보인다. */
export function HeroBackground({ w, h, seed, glow = true }: { w: number; h: number; seed: number; glow?: boolean }) {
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
        p: [0, sy, w * 0.42, sy, w * 0.58, ey, w, ey] as const,
        d: `M0 ${sy.toFixed(0)} C${(w * 0.42).toFixed(0)} ${sy.toFixed(0)} ${(w * 0.58).toFixed(0)} ${ey.toFixed(0)} ${w} ${ey.toFixed(0)}`,
        dur,
        begin: -rand() * dur,
      };
    });
  }, [w, h, seed]);

  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = cv.current;
    const host = box.current;
    if (!canvas || !host || reduce) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const samples = lanes.map(sample);
    let cw = 0;
    let ch = 0;
    let dpr = 1;
    const resize = () => {
      const r = host.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      cw = r.width;
      ch = r.height;
      canvas.width = Math.max(1, Math.round(cw * dpr));
      canvas.height = Math.max(1, Math.round(ch * dpr));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    let visible = true;
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
    });
    io.observe(host);

    let raf = 0;
    let last = performance.now();
    let clock = 0;
    let frames = 0;
    let trail = '#636366';
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(now - last, 50);
      last = now;
      if (!visible || document.hidden) return;
      clock += dt / 1000;
      const k = Math.max(cw / w, ch / h);
      ctx.setTransform(dpr * k, 0, 0, dpr * k, (dpr * (cw - w * k)) / 2, (dpr * (ch - h * k)) / 2);
      ctx.clearRect(-w, -h, w * 3, h * 3);
      ctx.lineCap = 'butt';
      if (frames++ % 30 === 0) trail = getComputedStyle(box.current ?? document.body).getPropertyValue('--lp-trail').trim() || '#636366';
      ctx.strokeStyle = trail;
      lanes.forEach((l, i) => {
        const sm = samples[i];
        const ph = (((clock + l.begin) % l.dur) + l.dur) % l.dur / l.dur;
        const move = Math.min(1, ph / 0.85);
        const head = -40 + ease(move) * (sm.len + TAIL + 80);
        for (let j = 0; j < STEPS; j++) {
          const a0 = head - (j / STEPS) * TAIL;
          const a1 = head - ((j + 1) / STEPS) * TAIL;
          if (a0 < 0 || a1 > sm.len) continue;
          const [xa, ya] = at(sm, a0);
          const [xb, yb] = at(sm, a1);
          const f = 1 - j / STEPS;
          ctx.globalAlpha = 0.8 * f * f;
          ctx.lineWidth = 1.1 + 2.2 * f;
          ctx.beginPath();
          ctx.moveTo(xa, ya);
          ctx.lineTo(xb, yb);
          ctx.stroke();
        }
      });
      ctx.globalAlpha = 1;
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
  }, [lanes, w, h, reduce]);

  return (
    <div ref={box} aria-hidden="true" style={{ position: 'absolute', inset: 0 }}>
      <svg className="lp-bg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice">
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
        </defs>
        <rect width={w} height={h} fill={`url(#g${uid})`} />
        <rect width={w} height={h} fill={`url(#p${uid})`} />
        {lanes.map((l, i) => (
          <path key={i} d={l.d} fill="none" stroke={`url(#l${uid})`} strokeWidth="1.1" />
        ))}
      </svg>
      <canvas ref={cv} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      {glow && (
      <div
        className="lp-glow"
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(ellipse 42% 42% at 50% 42%, rgba(255,255,255,.92) 0%, rgba(255,255,255,.55) 65%, rgba(255,255,255,0) 100%)',
        }}
      />
      )}
    </div>
  );
}
