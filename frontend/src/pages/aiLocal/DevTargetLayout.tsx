import type { ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { useDirectCsvSession } from '../ai/DirectCsvSession';

export function TargetBranchNav() {
  const { drafts } = useDirectCsvSession();
  return <div className="maps-local-nav-outer maps-local-branch-nav">
    <span className="maps-local-branch-label">타겟 설계 분기</span>
    <nav className="maps-local-nav" aria-label="타겟 설계 단계">
      <NavLink end to={ROUTES.aiTargetPreview} className={({ isActive }) => `maps-local-nav-link${isActive ? ' active' : ''}`}>① Target 설계</NavLink>
      <NavLink to={ROUTES.aiTargetFinal} className={({ isActive }) => `maps-local-nav-link${isActive ? ' active' : ''}`}>② 최종 검토</NavLink>
    </nav>
    <span className="maps-local-nav-note">직접 CSV · 세션 검토 Target {drafts.length}개</span>
  </div>;
}

export function PageHeading({ number, title, subtitle, right }: { number: string; title: string; subtitle: string; right?: ReactNode }) {
  return <div className="maps-local-heading">
    <div><div className="maps-local-kicker">{number}</div><h1>{title}</h1><p>{subtitle}</p></div>
    {right && <div className="maps-local-heading-actions">{right}</div>}
  </div>;
}

export function NextBar({ title, summary, action, path, onAction, disabled }: { title: string; summary: string; action: string; path?: string; onAction?: () => void; disabled?: boolean }) {
  const navigate = useNavigate();
  return <div className="maps-local-next" aria-label="다음 작업 안내">
    <div><strong>다음 작업 · {title}</strong><span>{summary}</span></div>
    <button type="button" className="maps-local-button dark" disabled={disabled || (!path && !onAction)}
      onClick={() => { if (onAction) onAction(); else if (path) navigate(path); }}>{action}</button>
  </div>;
}

export function StatusChip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'green' | 'orange' | 'blue' }) {
  return <span className={`maps-local-chip ${tone}`}>{children}</span>;
}

export function DeleteConfirmation({ row, onCancel, onConfirm }: {
  row: { logicalName: string; physicalName: string }; onCancel: () => void; onConfirm: () => void;
}) {
  return <div className="maps-local-modal-overlay" role="presentation" onMouseDown={onCancel}>
    <section className="maps-local-modal" role="dialog" aria-modal="true" aria-labelledby="maps-preview-delete-title"
      onMouseDown={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape') onCancel(); }}>
      <h2 id="maps-preview-delete-title">Target 컬럼 삭제</h2>
      <p><strong>{row.logicalName}</strong> (<code>{row.physicalName}</code>) 컬럼을 Target 설계에서 빼시겠습니까?</p>
      <p>선택에서 제외하면 현재 미확정 초안과 매핑을 다시 생성해야 합니다.</p>
      <div className="maps-local-actions end">
        <button type="button" className="maps-local-button" autoFocus onClick={onCancel}>취소</button>
        <button type="button" className="maps-local-button dark" onClick={onConfirm}>컬럼 삭제</button>
      </div>
    </section>
  </div>;
}
