import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { agentWidthLimits, clampAgentWidth } from './agentSplitLayoutMath.mjs';
import './agentSplitLayout.css';

type AgentSplitLayoutProps = {
  children: ReactNode;
  agent: ReactNode;
  agentOpen?: boolean;
  storageKey: 'target' | 'mapping' | 'dictionary';
  defaultAgentWidth: number;
};

type DragSnapshot = { pointerId: number; startX: number; startWidth: number };

/** Resizable presentation only; does not affect data, approvals, or agent execution. */
export function AgentSplitLayout({ children, agent, agentOpen = true, storageKey, defaultAgentWidth }: AgentSplitLayoutProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragSnapshot | null>(null);
  const widthRef = useRef(defaultAgentWidth);
  const [containerWidth, setContainerWidth] = useState(1280);
  const [isDragging, setIsDragging] = useState(false);
  const storeKey = `maps-agent-panel-width-${storageKey}`;
  const [agentWidth, setAgentWidth] = useState(() => {
    try {
      const stored = Number(window.localStorage.getItem(storeKey));
      return Number.isFinite(stored) && stored >= 290 && stored <= 680 ? stored : defaultAgentWidth;
    } catch {
      return defaultAgentWidth;
    }
  });

  const updateWidth = useCallback((requestedWidth: number) => {
    const nextWidth = clampAgentWidth(requestedWidth, containerRef.current?.getBoundingClientRect().width ?? containerWidth);
    widthRef.current = nextWidth;
    setAgentWidth(nextWidth);
  }, [containerWidth]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const update = () => {
      const width = element.getBoundingClientRect().width;
      setContainerWidth(width);
      setAgentWidth(current => {
        const clamped = clampAgentWidth(current, width);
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
  }, []);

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
    const limits = agentWidthLimits(containerWidth);
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = agentWidth + (event.shiftKey ? 60 : 24);
    if (event.key === 'ArrowRight') next = agentWidth - (event.shiftKey ? 60 : 24);
    if (event.key === 'Home') next = limits.min;
    if (event.key === 'End') next = limits.max;
    if (next === null) return;
    event.preventDefault();
    updateWidth(next);
    const resolved = clampAgentWidth(next, containerWidth);
    try { window.localStorage.setItem(storeKey, String(resolved)); } catch { /* Storage is optional. */ }
  };

  const limits = agentWidthLimits(containerWidth);
  const style = { '--maps-agent-panel-width': `${agentWidth}px` } as CSSProperties;
  return <div ref={containerRef} className={`maps-agent-split${agentOpen ? '' : ' agent-hidden'}${isDragging ? ' is-resizing' : ''}`} style={style}>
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
      <div className="maps-agent-split-panel">{agent}</div>
    </>}
  </div>;
}
