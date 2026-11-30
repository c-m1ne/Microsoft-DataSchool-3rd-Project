// 2026-11-30(월) [에이전트 이미지를 빙하 스케치 이미지로 바꿔 달라는 요청]으로 에이전트 로고 · 아바타를 이미지 마크로 수정
// 2026-11-30(월) [AI 매핑 에이전트를 타겟 모델 설계 에이전트와 같은 모양으로 바꿔 달라는 요청]으로 어두운 헤더 · 참조 줄 · 대화 말풍선 틀 추가 (모양만 바꾸고 동작은 그대로)
import type { ReactNode } from 'react';
import { AgentIcon, AgentMark } from '../aiLocal/AgentIcons';
import '../aiLocal/aiAgent.css';

export function MappingAgentFrame({ running = false, onClose, reference, composer, children }: {
  running?: boolean; onClose?: () => void; reference?: ReactNode; composer?: ReactNode; children: ReactNode;
}) {
  return <aside className="maps-agent-panel maps-agent-hero maps-agent-mapping" aria-label="MAPSgent 매핑 근거">
    <header className="maps-agent-header">
      <span className="maps-agent-logo"><AgentMark size={40} /></span>
      <div className="maps-agent-header-title">
        <div className="maps-agent-title-row">
          <strong><span className="maps-agent-wordmark" aria-label="MAPS"><i>M</i><i>A</i><i>P</i><i>S</i></span>에이전트</strong>
          <span className="maps-agent-ai">AI</span>
        </div>
        <span className="maps-agent-live"><i className={running ? 'pulse' : ''} />{running ? '답변을 준비하고 있어요' : '질문을 기다리고 있어요'}</span>
      </div>
      {onClose && <div className="maps-agent-header-actions">
        <button type="button" className="maps-agent-tool icon-only" aria-label="MAPSgent 닫기" title="접기" onClick={onClose}><AgentIcon name="fold" /></button>
      </div>}
    </header>
    {reference && <div className="maps-agent-context"><span>참조</span>{reference}</div>}
    <div className="maps-agent-body">{children}</div>
    {composer}
  </aside>;
}

export function AgentAssistantTurn({ children }: { children: ReactNode }) {
  return <div className="maps-agent-turn assistant">
    <span className="maps-agent-avatar" aria-hidden="true"><AgentMark size={30} /></span>
    <div className="maps-agent-turn-body">
      <span className="maps-agent-name">MAPS 에이전트</span>
      {children}
    </div>
  </div>;
}
