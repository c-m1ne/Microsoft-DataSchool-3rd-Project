// 2026-11-16(월) [적재 · 결과 대기가 길어 지루하지 않도록] 고양이 점프 미니게임 추가
// 2026-11-16(월) [게임을 좌우로 넓게 보이게 해달라는 요청으로] 화면 폭에 맞춰 게임판 가로 길이를 늘리도록 수정
import { useEffect, useRef, useState } from 'react';
import { CAT_SPRITES } from './catSprites';

export type GameStatus = 'idle' | 'run' | 'over';

const DEFAULT_W = 576;
/** 화면에 보이는 크기가 일정하도록 게임 좌표 1칸이 화면 몇 픽셀인지 */
const PX = 1.25;
const H = 208;
const G = 176;
const CS = 2;
const S = 3;
const CAT_X = 56;

const RECTS: number[][][] = [
  [[2, 2, 3, 10], [0, 5, 2, 4], [0, 8, 4, 1], [5, 3, 2, 4], [4, 6, 3, 1]],
  [[1, 0, 3, 8], [0, 3, 1, 3], [0, 5, 2, 1], [4, 2, 2, 3], [3, 4, 3, 1]],
  [[2, 0, 3, 15], [0, 6, 2, 6], [0, 10, 4, 1], [5, 4, 2, 6], [4, 8, 3, 1]],
];
const COLORS = ['', '#A8A8AD', '#D1D1D6', '#3A3A3C'];

// 무채색 선인장: 사각형을 모아 칠하고 바깥 테두리를 자동으로 두른다
function makeCactus(rects: number[][]): HTMLCanvasElement {
  let w = 0;
  let h = 0;
  rects.forEach(([x, y, rw, rh]) => {
    w = Math.max(w, x + rw);
    h = Math.max(h, y + rh);
  });
  const gw = w + 2;
  const gh = h + 2;
  const g: number[][] = Array.from({ length: gh }, () => new Array<number>(gw).fill(0));
  rects.forEach(([x, y, rw, rh]) => {
    for (let j = y; j < y + rh; j++) for (let i = x; i < x + rw; i++) g[j + 1][i + 1] = 1;
  });
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++)
      if (g[y][x] === 0 && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => g[y + dy]?.[x + dx] === 1)) g[y][x] = 3;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) if (g[y][x] === 1 && (g[y][x - 1] === 3 || g[y][x - 1] === 0)) g[y][x] = 2;
  const c = document.createElement('canvas');
  c.width = gw;
  c.height = gh;
  const q = c.getContext('2d')!;
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++)
      if (g[y][x]) {
        q.fillStyle = COLORS[g[y][x]];
        q.fillRect(x, y, 1, 1);
      }
  return c;
}

function loadImage(src: string) {
  const im = new Image();
  im.src = src;
  return im;
}

interface Obstacle {
  x: number;
  k: number;
  w: number;
  h: number;
}

interface Props {
  onClose: () => void;
  onStatus?: (s: GameStatus) => void;
  /** 게임 오버 화면에 함께 보여줄 버튼 (적재 · 결과 준비가 끝났을 때) */
  nextLabel?: string;
  onNext?: () => void;
}

const btnSolid = { font: 'inherit', fontSize: 14, fontWeight: 600, minHeight: 40, padding: '0 18px', borderRadius: 12, border: 0, background: '#1D1D1F', color: '#FFFFFF', cursor: 'pointer', whiteSpace: 'nowrap', pointerEvents: 'auto' } as const;
const btnGhost = { ...btnSolid, background: 'transparent', color: '#1D1D1F', border: '1px solid #B9B2A6' } as const;

/** 고양이 점프 미니게임. 스페이스 · 위쪽 화살표 · 화면 터치로 점프한다 */
export function MiniGame({ onClose, onStatus, nextLabel, onNext }: Props) {
  const cvRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null);
  const [status, setStatus] = useState<GameStatus>('idle');
  const [paused, setPaused] = useState(false);
  const [score, setScore] = useState(0);
  const [hi, setHi] = useState(0);
  const [cry, setCry] = useState(0);
  const api = useRef<{ jump: () => void; start: () => void }>({ jump: () => {}, start: () => {} });
  const statusRef = useRef<GameStatus>('idle');
  const overAt = useRef(0);

  useEffect(() => {
    onStatus?.(status);
  }, [status, onStatus]);

  useEffect(() => {
    if (status !== 'over') return;
    const t = window.setInterval(() => setCry((c) => c ^ 1), 450);
    return () => window.clearInterval(t);
  }, [status]);

  useEffect(() => {
    const cv = cvRef.current!;
    const cx = cv.getContext('2d')!;
    const imgs = { run1: loadImage(CAT_SPRITES.run1), run2: loadImage(CAT_SPRITES.run2), jump: loadImage(CAT_SPRITES.jump) };
    const cacti = RECTS.map(makeCactus);
    let W = DEFAULT_W;
    let raf = 0;
    let last = 0;
    let cat = { y: 0, vy: 0 };
    let obs: Obstacle[] = [];
    let speed = 280;
    let dist = 0;
    let next = 420;
    let curScore = 0;

    const set = (s: GameStatus) => {
      statusRef.current = s;
      setStatus(s);
    };

    const draw = () => {
      cx.clearRect(0, 0, W, H);
      cx.imageSmoothingEnabled = false;
      cx.fillStyle = '#C7C7CC';
      cx.fillRect(0, G, W, 2);
      const off = Math.floor(dist) % 40;
      cx.fillStyle = '#D1D1D6';
      for (let x = -off; x < W; x += 40) cx.fillRect(x, G + 8, 14, 2);
      obs.forEach((o) => cx.drawImage(cacti[o.k], Math.round(o.x), G - o.h + S, o.w, o.h));
      const f = cat.y < 0 ? imgs.jump : Math.floor(dist / 30) % 2 ? imgs.run2 : imgs.run1;
      if (cat.y < 0) {
        cx.fillStyle = 'rgba(60,50,40,.12)';
        const sw = 48 - Math.min(-cat.y / 6, 14);
        cx.fillRect(CAT_X + 28 - sw / 2, G + 3, sw, 3);
      }
      if (f.complete) cx.drawImage(f, CAT_X, Math.round(G + cat.y - 22 * CS + CS), 28 * CS, 23 * CS);
    };

    const reset = () => {
      cat = { y: 0, vy: 0 };
      obs = [];
      speed = 280;
      dist = 0;
      next = 420;
      curScore = 0;
      if (scoreRef.current) scoreRef.current.textContent = '0';
    };

    const finish = () => {
      overAt.current = performance.now();
      setScore(curScore);
      setHi((h) => Math.max(h, curScore));
      set('over');
    };

    const loop = (t: number) => {
      if (statusRef.current !== 'run') return;
      const dt = Math.min((t - last) / 1000, 0.05);
      last = t;
      speed = Math.min(580, 280 + curScore * 0.4);
      cat.vy += 1800 * dt;
      cat.y += cat.vy * dt;
      if (cat.y > 0) {
        cat.y = 0;
        cat.vy = 0;
      }
      dist += speed * dt;
      const sc = Math.floor(dist / 10);
      if (sc !== curScore) {
        curScore = sc;
        if (scoreRef.current) scoreRef.current.textContent = String(sc);
      }
      next -= speed * dt;
      if (next <= 0) {
        const k = Math.random() < 0.25 ? 2 : Math.floor(Math.random() * 2);
        const c = cacti[k];
        obs.push({ x: W + 10, k, w: c.width * S, h: c.height * S });
        if (Math.random() < 0.3) obs.push({ x: W + 10 + c.width * S + 6, k: 0, w: cacti[0].width * S, h: cacti[0].height * S });
        next = 320 + Math.random() * 260 + speed * 0.25;
      }
      obs.forEach((o) => (o.x -= speed * dt));
      obs = obs.filter((o) => o.x + o.w > -10);
      const cx0 = 66;
      const cw = 34;
      const cy1 = G + cat.y - 22 * CS + 7 * CS;
      const cy2 = G + cat.y - 2;
      const hit = obs.some((o) => {
        const ox = o.x + 3;
        const ow = o.w - 6;
        const oy = G - o.h + 4;
        return cx0 < ox + ow && cx0 + cw > ox && cy2 > oy && cy1 < G;
      });
      draw();
      if (hit) return finish();
      raf = requestAnimationFrame(loop);
    };

    const start = () => {
      setPaused(false);
      reset();
      set('run');
      last = performance.now();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(loop);
    };
    const jump = () => {
      if (statusRef.current === 'over') return;
      if (statusRef.current === 'idle') start();
      if (cat.y === 0) cat.vy = -640;
    };
    api.current = { jump, start };

    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.code !== 'ArrowUp') return;
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName)) return;
      e.preventDefault();
      if (statusRef.current === 'over') {
        // 점프 연타 중 죽으면 게임 오버 화면이 바로 사라지지 않도록 잠깐 입력을 막는다
        if (performance.now() - overAt.current > 700) start();
      } else jump();
    };
    const onVis = () => {
      if (document.hidden && statusRef.current === 'run') {
        cancelAnimationFrame(raf);
        setPaused(true);
        set('idle');
      }
    };
    const fit = () => {
      const w = Math.min(1200, Math.max(480, Math.round((boxRef.current?.clientWidth ?? DEFAULT_W * PX) / PX)));
      if (w === W) return;
      W = w;
      cv.width = W;
      draw();
    };
    const ro = new ResizeObserver(fit);
    if (boxRef.current) ro.observe(boxRef.current);
    fit();
    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onVis);
    reset();
    const ready = Promise.all(Object.values(imgs).map((im) => (im.complete ? Promise.resolve() : new Promise<void>((r) => (im.onload = () => r()))))).then(draw);
    void ready;
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const overlay =
    status === 'over' ? (
      <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <img src={cry ? CAT_SPRITES.cry2 : CAT_SPRITES.cry1} width={60} height={57} alt="" style={{ imageRendering: 'pixelated' }} />
          <div style={{ textAlign: 'left' }}>
            <div style={{ fontSize: 16, fontWeight: 700 }}>앗, 부딪혔어요</div>
            <div style={{ fontSize: 14 }}>점수 {score}</div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" style={btnSolid} onClick={() => api.current.start()}>
            다시 해볼까요?
          </button>
          {onNext && (
            <button type="button" style={btnGhost} onClick={onNext}>
              {nextLabel ?? '다음으로'}
            </button>
          )}
        </div>
      </>
    ) : status === 'idle' ? (
      <>
        <div style={{ fontSize: 16, fontWeight: 700 }}>{paused ? '잠깐 멈췄어요' : '스페이스 · 위쪽 화살표 · 화면 터치로 점프해요'}</div>
        <div style={{ fontSize: 14 }}>눌러서 {paused ? '다시 ' : ''}시작해요</div>
      </>
    ) : null;

  return (
    <div
      ref={boxRef}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        if (statusRef.current !== 'over') api.current.jump();
      }}
      style={{ position: 'relative', background: '#F7F3EA', borderRadius: 14, overflow: 'hidden', border: '1px solid var(--fE5E5EA)', touchAction: 'manipulation', userSelect: 'none', WebkitUserSelect: 'none', color: '#1D1D1F' }}
    >
      <canvas ref={cvRef} width={DEFAULT_W} height={H} style={{ display: 'block', width: '100%', height: 'auto', imageRendering: 'pixelated' }} aria-label="고양이 점프 게임" />
      <div style={{ position: 'absolute', top: 12, left: 16, right: 12, display: 'flex', alignItems: 'center', gap: 14, fontSize: 13, color: '#6E6E73', pointerEvents: 'none' }}>
        <span>
          점수 <b ref={scoreRef} style={{ color: '#1D1D1F', fontVariantNumeric: 'tabular-nums' }}>0</b>
        </span>
        <span style={{ marginLeft: 'auto' }}>
          최고 <b style={{ color: '#1D1D1F', fontVariantNumeric: 'tabular-nums' }}>{hi}</b>
        </span>
        <button type="button" onClick={onClose} style={{ pointerEvents: 'auto', font: 'inherit', fontSize: 12, color: '#1D1D1F', background: 'rgba(255,255,255,.7)', border: '1px solid #D9D2C6', borderRadius: 10, padding: '5px 11px', cursor: 'pointer' }}>
          닫기
        </button>
      </div>
      {overlay && <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, textAlign: 'center', pointerEvents: 'none' }}>{overlay}</div>}
    </div>
  );
}
