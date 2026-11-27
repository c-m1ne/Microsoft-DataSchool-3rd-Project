// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 랜딩 공통 메뉴 · 푸터 · 맨 위로 버튼 추가
import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ROUTES } from '../../routes';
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
          <button type="button" className="lp-navbtn" onClick={() => navigate(ROUTES.login)}>
            로그인
          </button>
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
