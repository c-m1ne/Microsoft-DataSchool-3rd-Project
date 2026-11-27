// 2026-11-26(목) [타겟 설계를 설계 · 검토 · 확정 3탭으로 나누려고] 폴더 탭 틀, 다음 단계 바 추가
// 2026-11-26(목) [에이전트를 떠 있는 창 대신 작업 영역 오른쪽에 붙이려고] 떠 있는 에이전트를 빼고 TargetFrame에 agent 추가
import type { ReactNode } from 'react';
import { ROUTES } from '../../routes';
import { AgentSplitLayout } from '../../components/AgentSplitLayout';
import { AgentIcon } from './AgentIcons';
import './targetTabs.css';

export type TargetStep = 'design' | 'review' | 'confirm';

export const TARGET_TAB_ROUTE: Record<TargetStep, string> = {
  design: ROUTES.aiTargetPreview,
  review: ROUTES.aiTargetReview,
  confirm: ROUTES.aiTargetFinal,
};

const TAB_LABEL: Record<TargetStep, string> = { design: '타겟 설계', review: '타겟 검토', confirm: '타겟 확정' };
const STEPS: TargetStep[] = ['design', 'review', 'confirm'];

export function TargetFrame({ title, active, meta, done = [], locked = [], lockHint, onGo, children, footer, agent }: {
  title: string; active: TargetStep; meta: ReactNode;
  done?: TargetStep[]; locked?: TargetStep[]; lockHint?: string;
  onGo: (step: TargetStep) => void;
  children: ReactNode; footer?: ReactNode; agent?: ReactNode;
}) {
  const folder = <div className="mt-folder">
    <div className="mt-tabbar">
      <div className="mt-tablist" role="tablist" aria-label="타겟 모델 설계 단계">
        {STEPS.map(step => {
          const on = step === active;
          const lock = locked.includes(step);
          return <button key={step} type="button" role="tab" aria-selected={on} disabled={lock} title={lock ? lockHint : undefined}
            className={`mt-tab${on ? ' active' : ''}`} onClick={() => { if (!on) onGo(step); }}>
            {done.includes(step) && <span className="mt-tab-done" aria-label="완료">✓</span>}
            {lock && <AgentIcon name="lock" size={13} />}
            {TAB_LABEL[step]}
          </button>;
        })}
      </div>
      <span className="mt-tab-meta">{meta}</span>
    </div>
    <div className="mt-card">
      {children}
      {footer}
    </div>
  </div>;
  return <main className="maps-local-page mt-page">
    {/* 2026-11-27(금) [제목 위 · 아래 설명을 없애 달라는 요청]으로 경로와 설명 문구 제거 */}
    <div className="mt-head"><h1>{title}</h1></div>
    {/* 2026-11-28(토) [에이전트 창이 좁아지면 깨지고 접기 버튼이 필요하다는 요청]으로 최소 너비와 접기 사용, [기본 채팅창이 너무 크다는 요청]으로 이전에 저장된 폭을 버리고 기본 폭 400부터 다시 시작 */}
    {agent ? <AgentSplitLayout storageKey="target" defaultAgentWidth={400} minAgentWidth={360} storageVersion="-v2" collapsible reopenLabel="MAPS 에이전트 열기" agent={agent}>{folder}</AgentSplitLayout> : folder}
  </main>;
}

export function StepFooter({ left, right, hint }: { left?: ReactNode; right?: ReactNode; hint?: ReactNode }) {
  return <div className="mt-foot">
    <div className="mt-foot-side">{left}</div>
    <span className="mt-foot-hint">{hint}</span>
    <div className="mt-foot-side">{right}</div>
  </div>;
}
