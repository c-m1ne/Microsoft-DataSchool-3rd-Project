// 2026-12-02(수) [서비스 소개 목업 확정]으로 핵심 가치를 사진 배경 띠 3개와 매트릭스 연결부로 수정
import { Fragment, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { Banner } from './LandingLayout';
import standardImg from '../../assets/intro-standard.jpg';
import aiImg from '../../assets/intro-ai.jpg';
import migrationImg from '../../assets/intro-migration.jpg';
import './landing-migration-story.css';

const PILLARS = [
  {
    title: '다음 이관으로 이어지는 표준',
    description: '공공표준과 프로젝트 표준을 맵스사전에서 관리하고, 검토된 표준을 이후 이관에 활용합니다.',
    image: standardImg,
    alt: '마이그레이션 표준 사전을 중심으로 데이터 표준, 이관 절차, 스키마 매핑, 표준화 패널이 둘러싼 이미지',
  },
  {
    title: '표준을 바탕으로 하는 AI',
    description: '원본 스키마와 표준 사전을 활용해 타겟 구조와 매핑을 추천합니다. 담당자가 결과를 검토하고 확정합니다.',
    image: aiImg,
    alt: '원본 데이터가 AI 칩을 거쳐 분석과 검증을 마치고 데이터베이스로 적재되는 이미지',
  },
  {
    title: '하나로 연결되는 이관 과정',
    description: '데이터 등록과 품질 검사부터 변환, 최종 적재까지 분리된 이관 작업을 하나의 흐름으로 관리합니다.',
    image: migrationImg,
    alt: '원본 데이터베이스에서 타겟 데이터베이스로 데이터가 이관되는 이미지',
  },
] as const;

const MATRIX_COLUMNS = 60;
const MATRIX_CHARS = '0101010101AF37';

// 2026-12-02(수) [띠 사이 연결부를 매트릭스 느낌으로 꾸며 달라는 요청]으로 글자 열을 고정 시드로 만들어 새로고침해도 같은 모양이 나오게 함
function makeMatrix(seed: number) {
  let s = seed;
  const next = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  return Array.from({ length: MATRIX_COLUMNS }, (_, i) => ({
    left: ((i + 0.5) * 100) / MATRIX_COLUMNS,
    delay: -next() * 6,
    duration: 4.5 + next() * 3.5,
    chars: Array.from({ length: 8 }, () => MATRIX_CHARS[Math.floor(next() * MATRIX_CHARS.length)]),
  }));
}

function MatrixDivider({ seed }: { seed: number }) {
  const columns = useMemo(() => makeMatrix(seed), [seed]);
  return (
    <div className="mie-matrix" aria-hidden="true">
      <div className="mie-matrix-fade">
        {columns.map((col, i) => (
          <div
            className="mie-matrix-col"
            key={i}
            style={{ left: `${col.left}%`, animationDelay: `${col.delay}s`, animationDuration: `${col.duration}s` }}
          >
            {col.chars.slice(0, -1).map((c, j) => <span key={j}>{c}</span>)}
            <b>{col.chars[col.chars.length - 1]}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

export function LandingIntro() {
  return (
    <>
      <Banner title="서비스 소개" seed={21} />
      <main className="mi-editorial" aria-labelledby="mie-intro-title">
        <div className="mie-container">
          <p className="mie-kicker">MAPS · AI 기반 데이터 이관·통합</p>
          <header className="mie-heading">
            <h2 id="mie-intro-title">MAPS는 단순히 데이터를 옮기는 일을 넘어, 마이그레이션의 기준을 만듭니다</h2>
            <p>시스템마다 다른 데이터 구조와 품질. MAPS는 이관 과정에서 필요한 검사, 설계, 검토와 실행을 하나로 연결합니다.</p>
          </header>
        </div>

        <section className="mie-bands" aria-label="MAPS의 핵심 가치">
          {PILLARS.map((pillar, index) => (
            <Fragment key={pillar.title}>
              <article className="mie-band lp-rv">
                <img className="mie-band-img" src={pillar.image} alt={pillar.alt} loading="lazy" decoding="async" />
                <div className="mie-band-scrim" aria-hidden="true" />
                <div className="mie-band-body">
                  <div className="mie-band-text">
                    <h3>{pillar.title}</h3>
                    <p>{pillar.description}</p>
                  </div>
                </div>
              </article>
              <MatrixDivider seed={101 + index * 37} />
            </Fragment>
          ))}
        </section>

        <div className="mie-container">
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
