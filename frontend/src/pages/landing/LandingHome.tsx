// 2026-11-30(월) [서큘러 랜딩에 붓으로 그리는 이펙트 요청]으로 서큘러일 때 붓질 배경 추가
// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 메인 화면 추가
import { Link, useNavigate } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { useTheme } from '../../theme/ThemeContext';
import { BrushHero } from './BrushHero';
import { HeroBackground } from './HeroBackground';

export function LandingHome() {
  const navigate = useNavigate();
  const { theme } = useTheme();
  const brush = theme === 'circular';
  return (
    <>
      {/* 2026-11-30(월) [서큘러 랜딩에 붓으로 그리는 이펙트 요청]으로 서큘러일 때 다발 없는 바탕 위에 붓질로 다발을 드러내도록 수정 */}
      <section className={brush ? 'lp-hero main lp-brush' : 'lp-hero main'}>
        {brush && <BrushHero />}
        <HeroBackground w={1440} h={700} seed={11} />
        <div className="lp-hero-body">
          <h1 className="lp-ein">흩어진 데이터를, 하나의 표준으로</h1>
          <p className="lp-ein lp-d1">MAPS가 데이터 마이그레이션의 새로운 기준을 제시합니다</p>
        </div>
      </section>
      <section className="lp-cta">
        <h2>지금 바로 시작하세요</h2>
        <div className="row">
          <button type="button" className="lp-btn white" onClick={() => navigate(ROUTES.login)}>
            로그인
          </button>
          <Link className="lp-btn ghost" to={ROUTES.landingAsk}>
            서비스 문의
          </Link>
          <Link className="lp-btn ghost" to={ROUTES.landingJoin}>
            회원사 가입 신청
          </Link>
        </div>
      </section>
    </>
  );
}
