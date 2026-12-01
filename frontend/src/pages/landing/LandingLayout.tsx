// 2026-11-30(월) [랜딩 페이지에도 블루홀 모드를 만들어 달라는 요청]으로 로그인 옆에 화면 모드(기본 · 블루홀 · 블루홀(서큘러)) 설정 톱니 추가
// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 랜딩 공통 메뉴 · 푸터 · 맨 위로 버튼 추가
import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { isThemeLocked, LANDING_THEME_OPTIONS, useTheme } from '../../theme/ThemeContext';
import { HeroBackground } from './HeroBackground';
import './landing.css';

export const MENU: ReadonlyArray<{ label: string; to: string }> = [
  { label: '서비스 소개', to: ROUTES.landingIntro },
  { label: '서비스 유형', to: ROUTES.landingTypes },
  { label: '주요 기능', to: ROUTES.landingFeatures },
  { label: '서비스 문의', to: ROUTES.landingInquiry },
  { label: '찾아오는길', to: ROUTES.landingDirections },
];

// 2026-11-27(금) [MAPS 로고를 마이크로소프트 로고 색(빨강 · 초록 · 파랑 · 노랑)으로 바꿔 달라는 요청]으로 글자마다 색을 입히도록 수정
export function Logo({ size }: { size: number }) {
  return (
    <span className="lp-logo" style={{ fontSize: size }} aria-label="MAPS">
      <span className="lp-l1">M</span>
      <span className="lp-l2">A</span>
      <span className="lp-l3">P</span>
      <span className="lp-l4">S</span>
    </span>
  );
}

export function Banner({ title, seed }: { title: string; seed: number }) {
  return (
    <section className="lp-hero banner">
      <HeroBackground w={1440} h={400} seed={seed} />
      <div className="lp-hero-body">
        <h1 className="lp-ein">{title}</h1>
      </div>
    </section>
  );
}

export function Reveal({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`lp-rv ${className}`}>{children}</div>;
}

function ModeGear() {
  const { theme, setTheme } = useTheme();
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') setOn(false);
      } else if (!(e.target as Element | null)?.closest('.lp-gear')) setOn(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [on]);
  return (
    <div className="lp-gear">
      <button type="button" className="lp-gearbtn" aria-label="화면 모드 설정" aria-haspopup="dialog" aria-expanded={on} onClick={() => setOn((v) => !v)}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" />
        </svg>
      </button>
      {on && (
        <div className="lp-pop" role="dialog" aria-label="화면 모드">
          <div className="cap">화면 모드</div>
          <div role="radiogroup" aria-label="화면 모드" className="seg">
            {/* 2026-12-01(화) [기본 · 블루홀 모드를 지우지 말고 잠가 달라는 요청]으로 잠긴 모드는 자물쇠를 붙여 누를 수 없게 수정 */}
            {LANDING_THEME_OPTIONS.map(([key, label]) => (
              <button key={key} type="button" role="radio" aria-checked={theme === key} disabled={isThemeLocked(key)} title={isThemeLocked(key) ? '잠겨 있어요' : undefined} onClick={() => setTheme(key)}>
                {isThemeLocked(key) && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z" /></svg>}
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function LandingLayout() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [showTop, setShowTop] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 400);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const root = document.querySelector('.lp-root');
    root?.classList.add('lp-armed');
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('in');
            io.unobserve(e.target);
          }
        }),
      { threshold: 0.12 },
    );
    document.querySelectorAll('.lp-rv').forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [pathname]);

  return (
    <div className="lp-root">
      <div className="lp-navwrap">
        <header className="lp-nav">
          <Link to={ROUTES.landing} aria-label="MAPS 메인으로" style={{ justifySelf: 'start', display: 'flex' }}>
            <Logo size={26} />
          </Link>
          <nav className="lp-menu" aria-label="주 메뉴">
            {MENU.map((m) => (
              <NavLink key={m.to} to={m.to}>
                {m.label}
              </NavLink>
            ))}
          </nav>
          <button
            type="button"
            className="lp-burger"
            aria-label="메뉴 열기"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d={open ? 'M6 6l12 12M18 6L6 18' : 'M4 7h16M4 12h16M4 17h16'} />
            </svg>
          </button>
          <div className="lp-navright">
            <ModeGear />
            <button type="button" className="lp-navbtn" onClick={() => navigate(ROUTES.login)}>
              로그인
            </button>
          </div>
          <nav className={`lp-drawer${open ? ' on' : ''}`} aria-label="모바일 메뉴">
            {MENU.map((m) => (
              <NavLink key={m.to} to={m.to}>
                {m.label}
              </NavLink>
            ))}
          </nav>
        </header>
      </div>

      <Outlet />

      <footer className="lp-footer">
        <div className="lp-wrap">
          <div className="top">
            <Link to={ROUTES.landing} aria-label="MAPS 메인으로">
              <Logo size={24} />
            </Link>
            <nav aria-label="하단 메뉴">
              {MENU.map((m) => (
                <Link key={m.to} to={m.to}>
                  {m.label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="copy">
            <span>MAPS · Mapping Alignment Pathfinding Standardization</span>
            {/* 2026-11-24(화) [개인정보 처리방침 게시]로 푸터에 처리방침 링크 추가 */}
            <Link to={ROUTES.landingPrivacy}>개인정보 처리방침</Link>
          </div>
        </div>
      </footer>

      <button
        type="button"
        className={`lp-totop${showTop ? ' on' : ''}`}
        aria-label="맨 위로"
        onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 19V5M6 11l6-6 6 6" />
        </svg>
      </button>
    </div>
  );
}
