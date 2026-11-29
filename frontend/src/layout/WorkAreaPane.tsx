// 2026-11-30(월) [단계가 깊어질수록 블루홀 색이 진해지게 해 달라는 요청]으로 작업 영역 제목 옆에 수심(단계 번호) 표시 추가
// 2026-11-29(일) [프로파일링이 시작돼도 브론즈에 지금 할 일 점이 남던 문제]로 화면을 옮길 때와 주기적으로 진행 현황을 다시 읽도록 수정
// 2026-11-27(금) [우리 브랜드 색이 화면 곳곳에 자연스럽게 녹아들게 하려고] 작업 영역 단계 목록의 완료 체크 · 진행 점 · 선택 막대 색을 --mark로 수정
// 2026-11-26(목) [실버 테이블 적재와 타겟 모델 설계 전에는 AI 매핑을 잠그려고] AI 매핑 항목에 잠금 표시 추가
// 2026-11-25(수) [작업 영역 요청]으로 단계 목록을 왼쪽에 두고 누르면 오른쪽에 그 화면이 뜨는 작업 영역 추가
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useBatchPicker } from '../components/BatchPicker';
import type { StageState } from '../data/types';
import { useSelectedBatch } from '../session/selectedBatch';
import { useSelectedLinked } from '../session/selectedLinked';
import { useSession } from '../session/SessionContext';
import { ROUTES } from '../routes';
import { CHROME_H } from './chrome';
import { MAPPING_LOCK_HINT, useMappingGate } from './useMappingGate';
import { useLiveStages } from './useLiveStages';
import { isItemActive, itemState, WORK_ITEMS, workDepth } from './workArea';

// 실행 중인 단계가 없으면 진행 현황을 다시 읽지 않아서, 다른 곳에서 시작한 작업의 상태가 늦게 보이지 않도록 주기를 둔다
const IDLE_REFRESH_MS = 10_000;

const STATE_TEXT: Record<StageState, string> = { done: '완료', run: '진행 중', err: '오류', now: '지금 할 일', next: '대기 중' };

function LockMark() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--f6E6E73)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

function Marker({ state }: { state: StageState | undefined }) {
  if (!state || state === 'next') return null;
  if (state === 'done') return <span style={{ color: 'var(--mark)', fontSize: 15, fontWeight: 700, lineHeight: 1 }}>✓</span>;
  const color = state === 'err' ? 'var(--danger)' : 'var(--mark)';
  return <span className={state === 'run' ? 'wa-pulse' : undefined} style={{ width: 8, height: 8, borderRadius: '50%', background: state === 'run' ? 'var(--f6E6E73)' : color }} />;
}

/** 단계 목록 (관리자 · 조회자). 항목을 누르면 오른쪽에 그 단계 화면이 열린다 */
export function WorkAreaPane() {
  const { session } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const picker = useBatchPicker();
  const selectedBatch = useSelectedBatch();
  const selectedLinked = useSelectedLinked();
  const selected = selectedBatch ?? selectedLinked;
  const live = useLiveStages(true, false, { refreshKey: pathname, idleMs: IDLE_REFRESH_MS });
  const [collapsed, setCollapsed] = useState(false);
  const lockRegistration = !!session && session.role !== 'requester';
  const gate = useMappingGate();
  const depth = workDepth(pathname);

  return (
    <aside
      aria-label="작업 영역"
      style={{
        flex: 'none',
        width: collapsed ? 60 : 240,
        boxSizing: 'border-box',
        padding: '20px 8px 24px 12px',
        position: 'sticky',
        top: CHROME_H,
        alignSelf: 'flex-start',
        maxHeight: `calc(100vh - ${CHROME_H}px)`,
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
          aria-label={collapsed ? '작업 영역 펼치기' : '작업 영역 접기'}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((v) => !v)}
          style={{ width: 36, height: 36, justifyContent: 'center', borderRadius: 2, flex: 'none' }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 5h18v14H3z M9 5v14" />
          </svg>
        </button>
        {!collapsed && <span style={{ fontSize: 13, fontWeight: 600 }}>작업 영역</span>}
        {!collapsed && depth > 0 && <span className="wa-depth">수심 {depth} / {WORK_ITEMS.length}</span>}
      </div>

      <button
        type="button"
        className="wa-btn"
        title="회원사 변경"
        aria-haspopup="dialog"
        onClick={picker.open}
        style={{ height: 40, gap: 10, padding: '0 8px', border: '1px solid var(--fE5E5EA)', borderRadius: 2, background: 'var(--bFFFFFF)', marginBottom: 8, width: '100%', boxSizing: 'border-box', overflow: 'hidden' }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
          <path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        </svg>
        {!collapsed && (
          <>
            <span style={{ flex: 1, minWidth: 0, textAlign: 'left', fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selected ? selected.company : '회원사 선택'}</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </>
        )}
      </button>

      <div role="list" aria-label="단계" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {WORK_ITEMS.map((it) => {
          const active = isItemActive(it, pathname);
          // 2026-11-27(금) [AI 매핑이 열린 건은 타겟 모델 설계도 끝난 것이라 체크 표시가 필요하다는 요청]으로 타겟 모델 설계의 완료 표시를 서버 타겟 확정 여부에서 가져오도록 수정
          const state = it.route === ROUTES.aiTargetPreview ? (gate.applies && gate.targetDone ? 'done' as const : undefined) : itemState(it, live);
          const mappingLocked = it.route === ROUTES.aiMapping && gate.locked;
          const locked = (lockRegistration && it.route === '/data-registration') || mappingLocked;
          const label = mappingLocked ? `${it.title}, 잠김` : state ? `${it.title}, ${STATE_TEXT[state]}` : it.title;
          return (
            <button
              key={it.title}
              type="button"
              role="listitem"
              className="wa-btn"
              disabled={locked}
              title={mappingLocked ? MAPPING_LOCK_HINT : locked ? '데이터 등록은 회원사가 하는 단계예요' : label}
              aria-label={label}
              aria-current={active ? 'page' : undefined}
              onClick={() => navigate(it.route)}
              style={{ height: 40, gap: 10, padding: '0 8px', width: '100%', boxSizing: 'border-box', borderRadius: 2, textAlign: 'left', fontSize: 14, fontWeight: active ? 600 : 400, background: active ? 'rgba(var(--ink-rgb),.07)' : undefined, overflow: 'hidden' }}
            >
              <span aria-hidden="true" style={{ position: 'absolute', left: 0, top: 10, width: 3, height: 20, background: active ? 'var(--mark)' : 'transparent' }} />
              <span aria-hidden="true" style={{ width: 28, height: 28, flex: 'none', border: '1px solid var(--fE5E5EA)', borderRadius: 2, background: 'var(--bFFFFFF)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
                  <path d={it.icon[0]} />
                  <path d={it.icon[1]} />
                </svg>
              </span>
              {!collapsed && (
                <>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.title}</span>
                  <span aria-hidden="true" style={{ width: 14, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {mappingLocked ? <LockMark /> : <Marker state={state} />}
                  </span>
                </>
              )}
            </button>
          );
        })}
      </div>
    </aside>
  );
}
