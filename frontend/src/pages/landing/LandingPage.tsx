// 2026-11-04(수) [화면설계서 SCR-001 구현]로 랜딩 화면 추가
import { useEffect, useRef, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { FEATURE_ROWS, ICON, SHOT_NAV, STEPS, TILES, type FeatureRow } from './landingContent';

const FONT =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif";

function Svg({ d, size, sw = 1.75, style }: { d: string; size: number; sw?: number; style?: CSSProperties }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      <path d={d} />
    </svg>
  );
}

function Brand({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ stroke: 'var(--f1D1D1F)' }}
    >
      <rect width="8" height="8" x="3" y="3" rx="2" />
      <path d="M7 11v4a2 2 0 0 0 2 2h4" />
      <rect width="8" height="8" x="13" y="13" rx="2" />
    </svg>
  );
}
/** 스크롤 등장 · 히어로 흐림 · 제품 화면 기울기 (목업 L6 효과와 같은 규칙) */
function useLandingScroll(root: React.RefObject<HTMLDivElement>) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onScroll = () => {
      const vh = window.innerHeight || 900;
      const y = window.scrollY || 0;
      el.querySelectorAll<HTMLElement>('.l6-rv, .l6-rv-l, .l6-rv-r, .l6-rv-s').forEach((n) => {
        if (n.classList.contains('in')) return;
        const r = n.getBoundingClientRect();
        if (r.top < vh * 0.85 && r.bottom > 0) n.classList.add('in');
      });
      const hero = el.querySelector<HTMLElement>('.l6-hero');
      if (hero) {
        const k = Math.min(1, y / 700);
        hero.style.transform = `translateY(${-k * 80}px) scale(${1 - k * 0.04})`;
        hero.style.opacity = String(1 - k * 0.7);
      }
      const shot = el.querySelector<HTMLElement>('.l6-shot');
      if (shot) {
        const r = shot.getBoundingClientRect();
        const p = Math.max(0, Math.min(1, (vh - r.top) / (vh * 0.75)));
        shot.style.transform = `rotateX(${((1 - p) * 18).toFixed(2)}deg) scale(${(0.88 + p * 0.12).toFixed(3)})`;
      }
    };
    // 2026-11-04(수) 스크립트가 켜졌을 때만 숨김 상태로 시작하도록 l6-armed를 붙임 (효과가 실패해도 내용은 보임)
    const t = window.setTimeout(() => {
      el.classList.add('l6-armed');
      onScroll();
    }, 80);
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [root]);
}

export function LandingPage() {
  const navigate = useNavigate();
  const root = useRef<HTMLDivElement>(null);
  useLandingScroll(root);
  const toLogin = () => {
    window.scrollTo(0, 0);
    navigate(ROUTES.login);
  };

  return (
    <div
      ref={root}
      className="l6-root"
      style={{
        fontFamily: FONT,
        fontVariantNumeric: 'tabular-nums',
        WebkitFontSmoothing: 'antialiased',
        color: 'var(--f1D1D1F)',
        background: 'var(--bFFFFFF)',
        minHeight: '100vh',
      }}
    >
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 5,
          background: 'rgba(var(--paper-rgb),.78)',
          backdropFilter: 'saturate(180%) blur(20px)',
          borderBottom: '1px solid rgba(0,0,0,.06)',
        }}
      >
        <div
          style={{
            maxWidth: 1120,
            margin: '0 auto',
            height: 52,
            padding: '0 24px',
            display: 'flex',
            alignItems: 'center',
            gap: 28,
            fontSize: 13,
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 600 }}>
            <Brand size={18} />
            Data Migration Workflow
          </span>
          <nav aria-label="랜딩 메뉴" style={{ display: 'flex', gap: 26, marginLeft: 'auto', color: 'var(--f424245)' }}>
            <a href="#l6-how" style={{ textDecoration: 'none' }}>작동 방식</a>
            <a href="#l6-shot" style={{ textDecoration: 'none' }}>화면</a>
            <a href="#l6-feat" style={{ textDecoration: 'none' }}>기능</a>
          </nav>
          <button
            type="button"
            className="l6-btn"
            onClick={toLogin}
            style={{
              font: 'inherit',
              fontSize: 13,
              fontWeight: 500,
              minHeight: 32,
              padding: '0 14px',
              borderRadius: 999,
              border: 0,
              background: 'var(--b1D1D1F)',
              color: 'var(--fFFFFFF)',
              cursor: 'pointer',
            }}
          >
            로그인
          </button>
        </div>
      </header>

      <section aria-label="소개" style={{ textAlign: 'center', padding: '136px 24px 32px' }}>
        <div className="l6-hero">
          <div className="l6-in" style={{ fontSize: 19, fontWeight: 600, color: 'var(--f6E6E73)' }}>MAPS</div>
          <h1
            className="l6-in l6-d1"
            style={{ margin: '14px 0 0', fontSize: 84, fontWeight: 600, letterSpacing: -2.4, lineHeight: 1.04 }}
          >
            흩어진 데이터를,<br />하나의 표준으로
          </h1>
          <p
            className="l6-in l6-d2"
            style={{ margin: '28px auto 0', maxWidth: 600, fontSize: 21, lineHeight: 1.5, color: 'var(--f6E6E73)' }}
          >
            표, 텍스트, JSON 등 어떤 형식이든 업로드하면<br />품질을 검사하고 표준화된 데이터 형식으로 옮깁니다
          </p>
          <div
            className="l6-in l6-d3"
            style={{ display: 'flex', gap: 24, justifyContent: 'center', alignItems: 'center', marginTop: 40 }}
          >
            <button
              type="button"
              className="l6-btn"
              onClick={toLogin}
              style={{
                font: 'inherit',
                fontSize: 17,
                minHeight: 50,
                padding: '0 28px',
                borderRadius: 999,
                border: 0,
                background: 'var(--b1D1D1F)',
                color: 'var(--fFFFFFF)',
                cursor: 'pointer',
              }}
            >
              시작하기
            </button>
            <a href="#l6-how" style={{ fontSize: 17, textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 2 }}>
              작동 방식 보기
              <Svg d="m9 18 6-6-6-6" size={16} sw={2} />
            </a>
          </div>
        </div>
      </section>

      <section id="l6-how" aria-label="작동 방식" style={{ maxWidth: 1120, margin: '72px auto 0', padding: '0 24px' }}>
        <div style={{ position: 'relative', height: 150 }}>
          <svg
            width="100%"
            height="150"
            viewBox="0 0 1072 150"
            preserveAspectRatio="none"
            aria-hidden="true"
            style={{ position: 'absolute', inset: 0 }}
          >
            <path style={{ stroke: 'var(--f1D1D1F)' }} className="l6-draw" d="M76 44 H996" fill="none" strokeWidth={2} />
          </svg>
          <span className="l6-pkt" aria-hidden="true" />
          <ol
            style={{
              listStyle: 'none',
              margin: 0,
              padding: 0,
              position: 'absolute',
              inset: 0,
              display: 'grid',
              gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
            }}
          >
            {STEPS.map((s, i) => {
              const auto = s.kind === '자동';
              const delay = `${(0.9 + i * 0.16).toFixed(2)}s`;
              return (
                <li key={s.title} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
                  <span
                    className="l6-node"
                    style={{
                      animationDelay: delay,
                      zIndex: 2,
                      width: 88,
                      height: 88,
                      borderRadius: '50%',
                      boxSizing: 'border-box',
                      background: auto ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)',
                      border: '2px solid var(--f1D1D1F)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Svg
                      d={ICON[s.key]}
                      size={32}
                      sw={1.6}
                      style={{ stroke: auto ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)' }}
                    />
                    <span className="l6-ring" aria-hidden="true" style={{ animationDelay: `${(2.6 + (i / 6) * 4.2).toFixed(2)}s` }} />
                  </span>
                  <span className="l6-lbl" style={{ animationDelay: delay, textAlign: 'center' }}>
                    <span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>{s.title}</span>
                    <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)', marginTop: 2 }}>{s.kind}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            gap: 24,
            marginTop: 36,
            fontSize: 14,
            color: 'var(--f6E6E73)',
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 12, height: 12, borderRadius: '50%', border: '2px solid var(--f1D1D1F)', boxSizing: 'border-box' }} />
            수동 · 직접 하는 단계
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 12, height: 12, borderRadius: '50%', background: 'var(--b1D1D1F)' }} />
            자동 · 시스템이 처리
          </span>
        </div>
      </section>

      <section
        id="l6-shot"
        aria-label="제품 화면"
        style={{ background: 'var(--bF5F5F7)', marginTop: 160, padding: '120px 24px 140px', overflow: 'hidden' }}
      >
        <div className="l6-rv" style={{ textAlign: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 56, fontWeight: 600, letterSpacing: -1.4 }}>파이프라인을 한눈에</h2>
          <p style={{ margin: '16px auto 0', maxWidth: 560, fontSize: 21, lineHeight: 1.5, color: 'var(--f6E6E73)' }}>
            지금 어디까지 왔는지, 무엇을 해야 하는지<br />한 화면에서 바로 확인하세요
          </p>
        </div>
        <div style={{ maxWidth: 1160, margin: '72px auto 0', perspective: 1800 }}>
          <div
            className="l6-shot l6-rv-s"
            style={{
              background: 'var(--bFFFFFF)',
              borderRadius: 26,
              boxShadow: '0 50px 100px rgba(0,0,0,.14), 0 0 0 1px rgba(0,0,0,.05)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 22,
                height: 52,
                padding: '0 28px',
                borderBottom: '1px solid var(--fF0F0F2)',
                fontSize: 13,
              }}
            >
              <span style={{ fontWeight: 600 }}>Data Migration Workflow</span>
              {SHOT_NAV.map((t, i) => (
                <span key={t} style={{ color: i === 0 ? 'var(--f1D1D1F)' : 'var(--f8E8E93)', fontWeight: i === 0 ? 600 : 400 }}>
                  {t}
                </span>
              ))}
            </div>
            <div style={{ padding: '28px 28px 32px' }}>
              <div style={{ fontSize: 22, fontWeight: 600, marginBottom: 18 }}>마이그레이션 진행 현황</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 12 }}>
                {TILES.map((t, i) => (
                  <div
                    key={STEPS[t.step].title}
                    className="l6-step"
                    style={{
                      animationDelay: `${(i * 0.9).toFixed(1)}s`,
                      border: '1px solid var(--fE5E5EA)',
                      borderRadius: 16,
                      background: 'var(--bFFFFFF)',
                      color: 'var(--f1D1D1F)',
                      padding: '16px 14px',
                      minHeight: 196,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Svg d={ICON[STEPS[t.step].key]} size={22} />
                      <span style={{ fontSize: 11, opacity: 0.55 }}>{STEPS[t.step].kind}</span>
                    </span>
                    <span style={{ fontSize: 14, fontWeight: 600, marginTop: 14 }}>{STEPS[t.step].title}</span>
                    <span style={{ fontSize: 26, fontWeight: 500, letterSpacing: -0.3, whiteSpace: 'nowrap' }}>
                      {t.n} <span style={{ fontSize: 13, opacity: 0.55 }}>{t.unit}</span>
                    </span>
                    <span
                      aria-hidden="true"
                      style={{ marginTop: 'auto', height: 3, borderRadius: 2, background: 'rgba(142,142,147,.25)', overflow: 'hidden' }}
                    >
                      <span
                        className="l6-sbar"
                        style={{ animationDelay: `${(i * 0.9).toFixed(1)}s`, display: 'block', height: '100%', background: 'currentColor' }}
                      />
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <div id="l6-feat">
        {FEATURE_ROWS.map((r, i) => (
          <FeatureSection key={r.kind} row={r} flip={i % 2 === 1} />
        ))}
      </div>

      <section
        aria-label="시작하기"
        style={{
          background: 'var(--b1D1D1F)',
          color: 'var(--fF5F5F7)',
          textAlign: 'center',
          padding: '180px 24px 170px',
          marginTop: 180,
        }}
      >
        <div className="l6-rv-s">
          <h2 style={{ fontSize: 64, fontWeight: 600, letterSpacing: -1.8, margin: 0 }}>지금 바로 시작하세요</h2>
          <p style={{ fontSize: 21, color: 'var(--fA1A1A6)', margin: '18px 0 36px' }}>회사 Microsoft 계정으로 로그인할 수 있어요</p>
          <button
            type="button"
            className="l6-btn"
            onClick={toLogin}
            style={{
              font: 'inherit',
              fontSize: 17,
              fontWeight: 500,
              minHeight: 50,
              padding: '0 30px',
              borderRadius: 999,
              border: 0,
              background: 'var(--bFFFFFF)',
              color: 'var(--f1D1D1F)',
              cursor: 'pointer',
            }}
          >
            로그인
          </button>
        </div>
      </section>
      <footer
        style={{
          background: 'var(--b1D1D1F)',
          borderTop: '1px solid var(--f333336)',
          padding: '22px 24px',
          textAlign: 'center',
          fontSize: 12,
          color: 'var(--f86868B)',
        }}
      >
        MAPS · Mapping Alignment Pathfinding Standardization
      </footer>
    </div>
  );
}

function FeatureSection({ row, flip }: { row: FeatureRow; flip: boolean }) {
  const mono = "ui-monospace, 'SF Mono', Menlo, monospace";
  return (
    <section
      aria-label={row.kind}
      style={{
        maxWidth: 1120,
        margin: '0 auto',
        padding: '140px 24px 0',
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
        gap: 72,
        alignItems: 'center',
      }}
    >
      <div className={flip ? 'l6-rv-r' : 'l6-rv-l'} style={{ order: flip ? 2 : 1 }}>
        <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--f6E6E73)' }}>{row.kind}</div>
        <h2 style={{ margin: '10px 0 18px', fontSize: 48, fontWeight: 600, letterSpacing: -1.2, lineHeight: 1.12, whiteSpace: 'pre-line' }}>
          {row.title}
        </h2>
        <p style={{ margin: 0, maxWidth: 460, fontSize: 19, lineHeight: 1.6, color: 'var(--f6E6E73)', whiteSpace: 'pre-line' }}>
          {row.desc}
        </p>
      </div>
      <div
        className={flip ? 'l6-rv-l' : 'l6-rv-r'}
        style={{ order: flip ? 1 : 2, background: 'var(--bF5F5F7)', borderRadius: 28, padding: '36px 36px 40px' }}
      >
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--f6E6E73)', marginBottom: 20 }}>{row.caption}</div>

        {row.files?.map((f, i) => (
          <div
            key={f.name}
            style={{
              position: 'relative',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              background: 'var(--bFFFFFF)',
              borderRadius: 14,
              padding: '14px 16px',
              marginBottom: 8,
            }}
          >
            <span
              className="l6-upl"
              aria-hidden="true"
              style={{ animationDelay: `${(i * 0.6).toFixed(1)}s`, position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, background: 'var(--f1D1D1F)' }}
            />
            <span
              style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}
            >
              <Svg d={ICON[f.icon]} size={18} style={{ stroke: 'var(--f1D1D1F)' }} />
            </span>
            <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {f.name}
            </span>
            <svg
              className="l6-chk"
              style={{ stroke: 'var(--f1D1D1F)', animationDelay: `${(i * 0.6).toFixed(1)}s`, flex: 'none' }}
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-label="등록 완료"
            >
              <path d="M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M9 12l2 2 4-4" />
            </svg>
            <span style={{ fontSize: 12, fontWeight: 500, padding: '3px 8px', borderRadius: 6, background: 'var(--bF2F2F4)', color: 'var(--f3A3A3C)' }}>
              {f.kind}
            </span>
          </div>
        ))}

        {row.bars?.map((b, i) => (
          <div
            key={b.key}
            style={{ display: 'grid', gridTemplateColumns: '110px minmax(0, 1fr) 64px', gap: 16, alignItems: 'center', minHeight: 44 }}
          >
            <span style={{ fontSize: 15, color: 'var(--f3A3A3C)' }}>{b.key}</span>
            <span style={{ height: 12, background: 'var(--bE5E5EA)', borderRadius: 6, overflow: 'hidden' }}>
              <span
                className="l6-lg"
                style={{
                  animationDelay: `${(i * 0.15).toFixed(2)}s`,
                  display: 'block',
                  height: '100%',
                  width: b.value,
                  background: b.strong ? 'var(--f1D1D1F)' : 'var(--f8E8E93)',
                  borderRadius: 6,
                }}
              />
            </span>
            <span style={{ textAlign: 'right', fontSize: 17, fontWeight: 500 }}>{b.value}</span>
          </div>
        ))}

        {row.maps?.map((m, i) => (
          <div
            key={m.from}
            className="l6-st"
            style={{ animationDelay: `${(i * 0.15).toFixed(2)}s`, background: 'var(--bFFFFFF)', borderRadius: 14, padding: '14px 16px', marginBottom: 8 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontFamily: mono, fontSize: 14 }}>
              <span style={{ fontWeight: 500 }}>{m.from}</span>
              <Svg d="M5 12h14 M12 5l7 7-7 7" size={16} sw={2} style={{ stroke: 'var(--fAEAEB2)' }} />
              <span>{m.to}</span>
              <span style={{ marginLeft: 'auto', fontFamily: 'inherit', fontWeight: 500 }}>{m.score.toFixed(2)}</span>
            </div>
            <div style={{ height: 4, background: 'var(--fEDEDF0)', borderRadius: 2, overflow: 'hidden', marginTop: 10 }}>
              <span
                className="l6-lg"
                style={{
                  animationDelay: `${(i * 0.15).toFixed(2)}s`,
                  display: 'block',
                  height: '100%',
                  width: `${m.score * 100}%`,
                  background: m.score >= 0.85 ? 'var(--f1D1D1F)' : 'var(--f8E8E93)',
                }}
              />
            </div>
          </div>
        ))}

        {row.gold && (
          <>
            <div style={{ display: 'flex', gap: 48 }}>
              <div>
                <div style={{ fontSize: 56, fontWeight: 600, letterSpacing: -1.6 }}>6,880</div>
                <div style={{ fontSize: 15, color: 'var(--f6E6E73)' }}>Gold 반영</div>
              </div>
              <div>
                <div style={{ fontSize: 56, fontWeight: 600, letterSpacing: -1.6, color: 'var(--f8E8E93)' }}>76</div>
                <div style={{ fontSize: 15, color: 'var(--f6E6E73)' }}>격리 · 사유와 함께 보관</div>
              </div>
            </div>
            <div className="l6-lg" style={{ display: 'flex', gap: 3, height: 14, marginTop: 28, borderRadius: 7, overflow: 'hidden' }}>
              <span style={{ flex: '6880 1 0', background: 'var(--b1D1D1F)' }} />
              <span style={{ flex: '76 1 0', minWidth: 6, background: 'var(--bAEAEB2)' }} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}
