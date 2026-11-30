// 2026-11-30(월) [에이전트 이미지를 빙하 스케치 이미지로 바꿔 달라는 요청]으로 에이전트 로고 · 아바타를 이미지 마크로 수정
// 2026-11-29(일) [에이전트 아이콘을 반짝임으로 바꿔 달라는 요청]으로 다시 열기 버튼의 Claude 이미지를 반짝임 마크로 수정
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { agentWidthLimits, clampAgentWidth } from './agentSplitLayoutMath.mjs';
import './agentSplitLayout.css';
import { AgentMark } from '../pages/aiLocal/AgentIcons';

type AgentSplitLayoutProps = {
  children: ReactNode;
  agent: ReactNode;
  agentOpen?: boolean;
  storageKey: 'target' | 'mapping' | 'dictionary';
  defaultAgentWidth: number;
  /** 에이전트 패널이 이보다 좁아지지 않게 한다 (기본 290) */
  minAgentWidth?: number;
  /** 패널 안의 접기 버튼으로 패널을 접고, 오른쪽 아래 버튼으로 다시 펼친다 */
  collapsible?: boolean;
  /** 기본 폭을 바꿨을 때 이전에 저장된 폭을 버리려고 올린다 */
  storageVersion?: string;
  /** 접었을 때 다시 펼치는 버튼 이름 */
  reopenLabel?: string;
};

// 2026-11-28(토) [에이전트 창 접기 버튼을 만들어 달라는 요청]으로 패널 안에서 접기 · 펼치기를 부르는 컨텍스트 추가
const SplitCtx = createContext<{ fold: () => void; unfold: () => void } | null>(null);
export function useAgentSplit() { return useContext(SplitCtx); }

type DragSnapshot = { pointerId: number; startX: number; startWidth: number };

/** Resizable presentation only; does not affect data, approvals, or agent execution. */
export function AgentSplitLayout({ children, agent, agentOpen = true, storageKey, defaultAgentWidth, minAgentWidth = 290, collapsible = false, storageVersion = '', reopenLabel = '에이전트 열기' }: AgentSplitLayoutProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragSnapshot | null>(null);
  const widthRef = useRef(defaultAgentWidth);
  const [containerWidth, setContainerWidth] = useState(1280);
  const [isDragging, setIsDragging] = useState(false);
  const [folded, setFolded] = useState(false);
  const split = useMemo(() => collapsible ? { fold: () => setFolded(true), unfold: () => setFolded(false) } : null, [collapsible]);
  const storeKey = `maps-agent-panel-width-${storageKey}${storageVersion}`;
  const [agentWidth, setAgentWidth] = useState(() => {
    try {
      const stored = Number(window.localStorage.getItem(storeKey));
      return Number.isFinite(stored) && stored >= minAgentWidth && stored <= 680 ? stored : defaultAgentWidth;
    } catch {
      return defaultAgentWidth;
    }
  });

  const updateWidth = useCallback((requestedWidth: number) => {
    const nextWidth = clampAgentWidth(requestedWidth, containerRef.current?.getBoundingClientRect().width ?? containerWidth, minAgentWidth);
    widthRef.current = nextWidth;
    setAgentWidth(nextWidth);
  }, [containerWidth, minAgentWidth]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const update = () => {
      const width = element.getBoundingClientRect().width;
      setContainerWidth(width);
      setAgentWidth(current => {
        const clamped = clampAgentWidth(current, width, minAgentWidth);
        widthRef.current = clamped;
        return clamped;
      });
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(update);
      observer.observe(element);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [minAgentWidth]);


  // Keep the inline workspace agent within the visible desktop viewport.
  useEffect(() => {
    const element = containerRef.current;
    if (!element || storageKey === 'dictionary' || !agentOpen || folded) return;
    const desktop = window.matchMedia('(min-width: 1101px) and (min-height: 560px)');
    let frame = 0;
    const update = () => {
      frame = 0;
      if (!desktop.matches) {
        element.style.removeProperty('--maps-agent-available-height');
        return;
      }
      const top = Math.max(109, element.getBoundingClientRect().top);
      const height = Math.max(320, Math.floor(window.innerHeight - top - 40));
      const value = `${height}px`;
      if (element.style.getPropertyValue('--maps-agent-available-height') !== value) {
        element.style.setProperty('--maps-agent-available-height', value);
      }
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : undefined;
    observer?.observe(element);
    if (element.parentElement) observer?.observe(element.parentElement);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, { passive: true, capture: true });
    update();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      element.style.removeProperty('--maps-agent-available-height');
    };
  }, [storageKey, agentOpen, folded]);

  const persistWidth = () => {
    try { window.localStorage.setItem(storeKey, String(widthRef.current)); } catch { /* Storage is optional. */ }
  };

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !agentOpen) return;
    event.preventDefault();
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: agentWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDragging(true);
  };
  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    updateWidth(drag.startWidth - (event.clientX - drag.startX));
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    persistWidth();
  };
  const handleKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    const limits = agentWidthLimits(containerWidth, minAgentWidth);
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = agentWidth + (event.shiftKey ? 60 : 24);
    if (event.key === 'ArrowRight') next = agentWidth - (event.shiftKey ? 60 : 24);
    if (event.key === 'Home') next = limits.min;
    if (event.key === 'End') next = limits.max;
    if (next === null) return;
    event.preventDefault();
    updateWidth(next);
    const resolved = clampAgentWidth(next, containerWidth, minAgentWidth);
    try { window.localStorage.setItem(storeKey, String(resolved)); } catch { /* Storage is optional. */ }
  };

  const limits = agentWidthLimits(containerWidth, minAgentWidth);
  const style = { '--maps-agent-panel-width': `${agentWidth}px` } as CSSProperties;
  return <div ref={containerRef} data-agent-layout={storageKey} className={`maps-agent-split${agentOpen ? '' : ' agent-hidden'}${agentOpen && folded ? ' agent-folded' : ''}${isDragging ? ' is-resizing' : ''}`} style={style}>
    <div className="maps-agent-split-editor">{children}</div>
    {agentOpen && <>
      <div className="maps-agent-split-divider" role="separator" aria-orientation="vertical"
        aria-label="AI Agent 패널 너비 조절" aria-valuemin={limits.min} aria-valuemax={limits.max} aria-valuenow={agentWidth}
        aria-valuetext={`AI Agent 너비 ${agentWidth}픽셀`} tabIndex={0}
        onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
        onLostPointerCapture={() => { dragRef.current = null; setIsDragging(false); }}
        onKeyDown={handleKeyboard} onDoubleClick={() => { updateWidth(defaultAgentWidth); try { window.localStorage.removeItem(storeKey); } catch { /* Storage is optional. */ } }}
        title="드래그로 너비 조절 · 방향키로 미세 조정 · 더블클릭으로 초기화">
        <span className="maps-agent-split-grip" aria-hidden="true">⋮</span>
      </div>
      <div className="maps-agent-split-panel"><SplitCtx.Provider value={split}>{agent}</SplitCtx.Provider></div>
      {folded && <button type="button" className="maps-agent-reopen" onClick={() => setFolded(false)}>
        <AgentMark size={20} />{reopenLabel}
      </button>}
    </>}
  </div>;
}
