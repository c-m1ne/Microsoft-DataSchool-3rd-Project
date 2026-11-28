// 2026-11-28(토) [처리할 일 바를 하단바로 옮기고 실행 중에는 빛이 지나가게 해 달라는 요청]으로 하단바를 검정 처리할 일 바로 교체, 회원사 선택과 서버 연결은 상단바로 이동
// 2026-11-27(금) [분야별 에이전트 표시를 없애고 처리 중인 회원사 선택을 상태 줄로 옮기라는 요청]으로 에이전트 버튼 제거, 회원사 버튼 추가
// 2026-11-25(수) [목업의 상태 줄과 같게] 회원사 선택은 상단 막대로, 보안 상태는 상단 보안 아이콘으로 옮기고 에이전트 · 연결 상태만 남김
// 2026-11-24(화) [시스템 연동 회원사도 위쪽 처리할 회원사 표시에 보이게] 제출 없이 고른 연동 회원사 이름도 표시하도록 수정
// 2026-11-04(수) [화면설계서 CMN-006 구현]로 보안 · 에이전트 · 연결 상태 줄 추가
import type { CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { STAGE_ROUTES } from '../routes';
import { useSelectedBatch } from '../session/selectedBatch';
import { useSelectedLinked } from '../session/selectedLinked';
import { useSession } from '../session/SessionContext';
import { barStatus } from './barStatus';
import { BAR_H, HEADER_H } from './chrome';
import { AlertIcon } from './icons';
import { MaskRelease } from './MaskRelease';
import { STAGE_TITLES } from './stageSteps';
import { useLiveStages } from './useLiveStages';
import './statusBar.css';

export interface SecurityRow {
  key: string;
  value: string;
  confirmed: boolean;
}

/** 보안 · 에이전트 · 연결 상태. 값은 연동 후 DataProvider가 채운다 (연동 전에는 비어 있음). */
export interface StatusInfo {
  security?: { grade: string; summary: string; rows: SecurityRow[] };
  agent?: { label: string; activity: string; running: boolean };
  /** 응답 지연(ms). SignalR 연결 후 채운다. */
  latencyMs?: number;
}

const iconBox: CSSProperties = { width: 34, height: 34, flex: 'none', boxSizing: 'border-box', borderRadius: 6, border: '1px solid rgba(255,255,255,.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#FFFFFF' };

/** 모든 화면 아래쪽에 붙는 처리할 일 바. 실행 중이면 빛이 좌에서 우로 천천히 지나간다 (관리자 · 조회자) */
export function StatusBar() {
  const { session } = useSession();
  const navigate = useNavigate();
  const selectedBatch = useSelectedBatch();
  const selectedLinked = useSelectedLinked();
  const live = useLiveStages(true);

  if (!session || session.role === 'requester') return null;
  const company = selectedBatch?.company ?? selectedLinked?.company ?? null;
  const s = barStatus({ company, linkedOnly: !selectedBatch && !!selectedLinked, snapshot: live, stageTitles: STAGE_TITLES });

  return (
    <div role="region" aria-label="처리할 일" style={{ position: 'sticky', top: HEADER_H + 1, zIndex: 4, height: BAR_H, boxSizing: 'border-box', overflow: 'hidden', background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', display: 'flex', alignItems: 'center', gap: 14, padding: '0 20px', boxShadow: s.kind === 'err' ? 'inset 0 -3px 0 var(--danger)' : undefined }}>
      {s.kind === 'run' && <div className="maps-bar-shimmer" aria-hidden="true" />}
      <span aria-hidden="true" style={iconBox}>
        {s.kind === 'run' ? (
          <svg className="maps-bar-spin" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
            <circle cx="12" cy="12" r="9" opacity=".25" />
            <path d="M12 3a9 9 0 0 1 9 9" />
          </svg>
        ) : s.kind === 'err' ? (
          <AlertIcon size={16} />
        ) : (
          <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12h14 M13 6l6 6-6 6" />
          </svg>
        )}
      </span>
      <div role="status" style={{ position: 'relative', flex: '1 1 0', minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.title}</div>
        {s.sub && <div style={{ marginTop: 2, fontSize: 12, opacity: 0.72, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.sub}</div>}
      </div>
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 12, flex: 'none' }}>
        <MaskRelease onDark />
        {s.cta && (
          <button type="button" onClick={() => navigate(STAGE_ROUTES[s.cta!.stage])} style={{ font: 'inherit', height: 32, padding: '0 16px', border: 0, borderRadius: 4, fontSize: 13, fontWeight: 500, cursor: 'pointer', background: 'rgba(255,255,255,.2)', color: '#FFFFFF', whiteSpace: 'nowrap' }}>
            {s.cta.label}
          </button>
        )}
      </div>
    </div>
  );
}
