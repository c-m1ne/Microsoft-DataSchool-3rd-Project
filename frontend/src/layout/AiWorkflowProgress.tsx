import { Link, useLocation } from 'react-router-dom';
import { ROUTES, STAGE_ROUTES } from '../routes';
import { STAGE_TITLES } from './stageSteps';
import './aiWorkflowProgress.css';

/**
 * 2026-11-17 [수평선은 Source–Target 매핑 화면에서만] Target 설계·최종 검토는 다른 분기라 이 줄에 넣지 않는다.
 * AI 매핑 단계는 Source–Target 매핑 하나만 가리킨다.
 */
export function AiWorkflowProgress() {
  const { pathname } = useLocation();
  const onMapping = pathname.startsWith(ROUTES.aiMapping);

  return (
    <div className="maps-ai-workflow-outer">
      <nav className="maps-ai-workflow" aria-label="데이터 마이그레이션 작업 단계">
        <div className="maps-ai-workflow-track">
          {STAGE_TITLES.map((title, index) => (
            <div className="maps-ai-workflow-node" key={title}>
              {index > 0 && <span className="maps-ai-workflow-connector" aria-hidden="true" />}
              {index === 5 ? (
                <Link to={ROUTES.aiMapping} aria-label="AI 매핑 · Source–Target 매핑" className={`maps-ai-workflow-substep${onMapping ? ' active' : ''}`} aria-current={onMapping ? 'step' : undefined}>
                  <span className="maps-ai-workflow-dot" aria-hidden="true" />
                  AI 매핑
                </Link>
              ) : (
                <Link to={STAGE_ROUTES[index]} className="maps-ai-workflow-step">
                  <span className="maps-ai-workflow-dot" aria-hidden="true" />
                  {title}
                </Link>
              )}
            </div>
          ))}
        </div>
      </nav>
    </div>
  );
}
