import { Link } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { Banner } from './LandingLayout';
import './landing-migration-story.css';

const PILLARS = [
  {
    label: '데이터 통합',
    title: '하나로 연결되는 이관 과정',
    description: '데이터 등록과 품질 검사부터 변환, 최종 적재까지 분리된 이관 작업을 하나의 흐름으로 관리합니다.',
  },
  {
    label: 'AI 표준화',
    title: '표준을 바탕으로 하는 AI',
    description: '원본 스키마와 표준 사전을 활용해 타겟 구조와 매핑을 추천합니다. 담당자가 결과를 검토하고 확정합니다.',
  },
  {
    label: '표준 재사용',
    title: '다음 이관으로 이어지는 표준',
    description: '공공표준과 프로젝트 표준을 맵스사전에서 관리하고, 검토된 표준을 이후 이관에 활용합니다.',
  },
] as const;

export function LandingIntro() {
  return (
    <>
      <Banner title="서비스 소개" seed={21} />
      <main className="mi-editorial" aria-labelledby="mie-intro-title">
        <div className="mie-container">
          <p className="mie-kicker">MAPS · AI 기반 데이터 이관·통합</p>
          <header className="mie-heading">
            <h2 id="mie-intro-title">데이터를 옮기는 일을 넘어,<br />이관의 기준을 만듭니다</h2>
            <p>시스템마다 다른 데이터 구조와 품질. MAPS는 이관 과정에서 필요한 검사, 설계, 검토와 실행을 하나로 연결합니다.</p>
          </header>

          <section className="mie-rows" aria-label="MAPS의 핵심 가치">
            {PILLARS.map((pillar, index) => (
              <article className="mie-row" key={pillar.label}>
                <div className="mie-index"><span>{String(index + 1).padStart(2, '0')}</span> {pillar.label}</div>
                <h3>{pillar.title}</h3>
                <p>{pillar.description}</p>
              </article>
            ))}
          </section>

          <footer className="mie-end">
            <p>MAPS · Mapping Alignment Pathfinding Standardization</p>
            <div className="mie-links">
              <Link className="mie-link mie-primary" to={ROUTES.landingFeatures}>주요 기능 알아보기</Link>
              <Link className="mie-link" to={ROUTES.landingAsk}>서비스 문의</Link>
            </div>
          </footer>
        </div>
      </main>
    </>
  );
}
