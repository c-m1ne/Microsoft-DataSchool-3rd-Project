// 2026-11-25(수) [남은 화면도 작업 영역과 같은 틀 요청]으로 접을 수 있는 왼쪽 메뉴 패널과 제목 · 흰 카드 틀 추가
import { useState, type ReactNode } from 'react';
// 2026-11-28(토) [요청사는 하단바가 없어서] 고정 위치를 역할별 높이로 수정
import { useSession } from '../session/SessionContext';
import { chromeHeight } from './chrome';

export interface PaneItem {
  key: string;
  label: string;
  /** 아이콘 path 두 개 */
  icon: [string, string];
  active?: boolean;
  count?: number;
  onClick?: () => void;
}

/** 패널 맨 위의 버튼 (예: 회원사 등록) */
export function PaneAction({ label, collapsed, onClick }: { label: string; collapsed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="wa-btn"
      title={label}
      onClick={onClick}
      style={{ height: 40, gap: 10, padding: '0 8px', border: '1px solid var(--fE5E5EA)', borderRadius: 2, background: 'var(--bFFFFFF)', marginBottom: 8, width: '100%', boxSizing: 'border-box', overflow: 'hidden' }}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
        <path d="M12 5v14 M5 12h14" />
      </svg>
      {!collapsed && <span style={{ flex: 1, minWidth: 0, textAlign: 'left', fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>}
    </button>
  );
}

/** 왼쪽 메뉴 패널: 제목 줄(접기) + 위쪽 버튼 + 항목 목록 */
export function SidePane({ title, items, top }: { title: string; items: PaneItem[]; top?: (collapsed: boolean) => ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const { session } = useSession();
  const chromeTop = chromeHeight(session?.role === 'requester');
  return (
    <aside
      aria-label={title}
      style={{
        flex: 'none',
        width: collapsed ? 60 : 240,
        boxSizing: 'border-box',
        padding: '20px 8px 24px 12px',
        position: 'sticky',
        top: chromeTop,
        alignSelf: 'flex-start',
        maxHeight: `calc(100vh - ${chromeTop}px)`,
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 8 }}>
        <button
          type="button"
          className="wa-btn"
          aria-label={collapsed ? `${title} 펼치기` : `${title} 접기`}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((v) => !v)}
          style={{ width: 36, height: 36, justifyContent: 'center', borderRadius: 2, flex: 'none' }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 5h18v14H3z M9 5v14" />
          </svg>
        </button>
        {!collapsed && <span style={{ fontSize: 13, fontWeight: 600 }}>{title}</span>}
      </div>
      {top?.(collapsed)}
      <div role="list" aria-label={title} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {items.map((it) => (
          <button
            key={it.key}
            type="button"
            role="listitem"
            className="wa-btn"
            title={it.label}
            aria-label={it.label}
            aria-current={it.active ? 'page' : undefined}
            onClick={it.onClick}
            style={{ height: 40, gap: 10, padding: '0 8px', width: '100%', boxSizing: 'border-box', borderRadius: 2, textAlign: 'left', fontSize: 14, fontWeight: it.active ? 600 : 400, background: it.active ? 'rgba(var(--ink-rgb),.07)' : undefined, overflow: 'hidden' }}
          >
            <span aria-hidden="true" style={{ position: 'absolute', left: 0, top: 10, width: 3, height: 20, background: it.active ? 'var(--f1D1D1F)' : 'transparent' }} />
            <span aria-hidden="true" style={{ width: 28, height: 28, flex: 'none', border: '1px solid var(--fE5E5EA)', borderRadius: 2, background: 'var(--bFFFFFF)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
                <path d={it.icon[0]} />
                <path d={it.icon[1]} />
              </svg>
            </span>
            {!collapsed && (
              <>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.label}</span>
                {it.count !== undefined && <span aria-hidden="true" style={{ flex: 'none', fontSize: 12, fontWeight: 400, color: 'var(--f6E6E73)' }}>{it.count}</span>}
              </>
            )}
          </button>
        ))}
      </div>
    </aside>
  );
}

/** 왼쪽 패널 + 오른쪽 제목 · 흰 카드 틀 */
export function PaneFrame({ pane, title, sub, actions, children }: { pane: ReactNode; title: string; sub?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start' }}>
      {pane}
      <main className="e-in e-pg" style={{ flex: 1, minWidth: 0, padding: '20px 24px 48px 8px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 24, flexWrap: 'wrap', margin: '0 0 16px' }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 28, fontWeight: 600, letterSpacing: -0.3 }}>{title}</h1>
            {sub && <p style={{ margin: '4px 0 0', fontSize: 14, color: 'var(--f6E6E73)' }}>{sub}</p>}
          </div>
          {actions && <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>{actions}</div>}
        </div>
        <div className="wa-card" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 4, padding: 24, minWidth: 0 }}>{children}</div>
      </main>
    </div>
  );
}
