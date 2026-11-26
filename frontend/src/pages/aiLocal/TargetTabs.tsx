// 2026-11-26(목) [타겟 설계를 설계 · 검토 · 확정 3탭으로 나누려고] 폴더 탭 틀, 다음 단계 바, 떠 있는 에이전트 추가
import { useRef, useState, useEffect, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { ROUTES } from '../../routes';
import { useDevAiFlow } from './DevAiFlow';
import { AiAgentPanel } from './AiAgentPanel';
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

export function TargetFrame({ title, subtitle, active, meta, done = [], locked = [], lockHint, onGo, children, footer }: {
  title: string; subtitle: string; active: TargetStep; meta: ReactNode;
  done?: TargetStep[]; locked?: TargetStep[]; lockHint?: string;
  onGo: (step: TargetStep) => void;
  children: ReactNode; footer?: ReactNode;
}) {
  const flow = useDevAiFlow();
  return <main className="maps-local-page mt-page">
    <div className="mt-crumb">작업 영역 / {flow.customerName} / 타겟 모델 설계</div>
    <div className="mt-head"><h1>{title}</h1><p>{subtitle}</p></div>
    <div className="mt-folder">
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
    </div>
  </main>;
}

export function StepFooter({ left, right, hint }: { left?: ReactNode; right?: ReactNode; hint?: ReactNode }) {
  return <div className="mt-foot">
    <div className="mt-foot-side">{left}</div>
    <span className="mt-foot-hint">{hint}</span>
    <div className="mt-foot-side">{right}</div>
  </div>;
}

type Point = { x: number; y: number };
type Drag = { pointerId: number; dx: number; dy: number; width: number; height: number };

/** 평소에는 "MAPS 에이전트" 버튼, 누르면 열리고 머리글을 끌어서 옮길 수 있다. 닫아도 대화는 그대로 둔다. */
export function FloatingAgent({ viewOnly, onNotice, externalPrompt }: {
  viewOnly: boolean;
  onNotice: (message: string) => void;
  externalPrompt?: { text: string; nonce: number } | null;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<Point | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  // 표의 빈 화면에서 고른 용어는 에이전트가 닫혀 있어도 바로 보내져야 한다
  useEffect(() => { if (externalPrompt) setOpen(true); }, [externalPrompt?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const onDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (!target.closest('.maps-agent-header') || target.closest('button') || !box.current) return;
    const rect = box.current.getBoundingClientRect();
    drag.current = { pointerId: event.pointerId, dx: event.clientX - rect.left, dy: event.clientY - rect.top, width: rect.width, height: rect.height };
    box.current.setPointerCapture(event.pointerId);
  };
  const onMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    const x = Math.max(0, Math.min(window.innerWidth - d.width, event.clientX - d.dx));
    const y = Math.max(0, Math.min(window.innerHeight - 80, event.clientY - d.dy));
    setPos({ x: Math.round(x), y: Math.round(y) });
  };
  const onUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId === event.pointerId) {
      drag.current = null;
      try { box.current?.releasePointerCapture(event.pointerId); } catch { /* 이미 놓았다 */ }
    }
  };
  const onDouble = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('.maps-agent-header') && !target.closest('button')) setPos(null);
  };

  return <>
    {!open && <button type="button" className="mt-agent-launch" onClick={() => setOpen(true)}><AgentIcon name="sparkle" size={16} />MAPS 에이전트</button>}
    <div ref={box} className="mt-agent-float" hidden={!open}
      style={pos ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' } : undefined}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onDoubleClick={onDouble}>
      <AiAgentPanel viewOnly={viewOnly} onNotice={onNotice} externalPrompt={externalPrompt} onClose={() => setOpen(false)} />
    </div>
  </>;
}
