// 2026-11-30(월) [서버 연결됨을 개인정보 가림 옆으로 옮겨 달라는 요청]으로 관리자 상태 바 오른쪽에 연결 상태 칩 추가
// 2026-11-29(일) [타겟 모델 설계 안내를 눌러 그 화면으로 가게 하려고] 7단계에 없는 경로로 이동 추가
// 2026-11-28(토) [하단바 위아래 크기를 줄여 달라는 요청]으로 아이콘 박스를 34px에서 30px로 수정
// 2026-11-28(토) [어느 화면에서든 지금 실행 중인 작업을 확인하게 해 달라는 요청]으로 하단바를 검정 처리 상태 바로 교체하고, 회원사 선택과 서버 연결 상태는 상단바로 이동
// 2026-11-27(금) [분야별 에이전트 표시를 없애고 처리 중인 회원사 선택을 상태 줄로 옮기라는 요청]으로 에이전트 버튼 제거, 회원사 버튼 추가
// 2026-11-25(수) [목업의 상태 줄과 같게] 회원사 선택은 상단 막대로, 보안 상태는 상단 보안 아이콘으로 옮기고 에이전트 · 연결 상태만 남김
// 2026-11-24(화) [시스템 연동 회원사도 위쪽 처리할 회원사 표시에 보이게] 제출 없이 고른 연동 회원사 이름도 표시하도록 수정
// 2026-11-04(수) [화면설계서 CMN-006 구현]로 보안 · 에이전트 · 연결 상태 줄 추가
import { useLocation, useNavigate } from 'react-router-dom';
// 2026-11-04(수) [개인정보 가림 해제 버튼을 모든 화면에 둘 필요]로 가림 설정 연결 추가
import { useMasking } from '../masking/MaskingContext';
import { useBatchPicker } from '../components/BatchPicker';
import { STAGE_ROUTES } from '../routes';
import { useSelectedBatch } from '../session/selectedBatch';
import { useSelectedLinked } from '../session/selectedLinked';
import { useSession } from '../session/SessionContext';
import { HEADER_H, STATUS_H } from './chrome';
import { LockIcon, WifiOffIcon } from './icons';
import { processBarState } from './processBarState.mjs';
import { STAGE_TITLES } from './stageSteps';
import type { Connection } from './useConnection';
import { useLiveStages } from './useLiveStages';
import './appBars.css';

/** 보안 · 에이전트 · 연결 상태. 값은 연동 후 DataProvider가 채운다 (연동 전에는 비어 있음). */
export interface StatusInfo {
  agent?: { label: string; activity: string; running: boolean };
  /** 응답 지연(ms). SignalR 연결 후 채운다. */
  latencyMs?: number;
}

const HEADER_TOP = HEADER_H + 1;
const ICON_BORDER = '1px solid rgba(255,255,255,.7)';

// 어두운 상태 바 위에서 읽히도록 점 색을 밝게 한 연결 상태 색
const BAR_NET_COLOR = { ok: '#5BD98B', off: '#FF8A80', checking: 'rgba(255,255,255,.5)' } as const;
const ARROW = 'M5 12h14 M13 6l6 6-6 6';
/** 하단바가 실행이 없는 동안에도 다시 읽는 주기 */
const IDLE_REFRESH_MS = 15_000;

export function StatusBar({ conn }: { conn: Connection }) {
  const { session } = useSession();
  const { maskPii, setMaskPii } = useMasking();
  const picker = useBatchPicker();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const selectedBatch = useSelectedBatch();
  const selectedLinked = useSelectedLinked();
  const selected = selectedBatch ?? selectedLinked;
  const isRequester = session?.role === 'requester';
  const live = useLiveStages(!isRequester, false, { refreshKey: pathname, idleMs: IDLE_REFRESH_MS });

  if (!session) return null;

  const offBanner =
    conn.net === 'off' ? (
      <div role="alert" className="e-pop" style={{ background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', borderTop: '1px solid rgba(255,255,255,.16)' }}>
        <div style={{ padding: '10px 24px', display: 'flex', alignItems: 'center', gap: 10, fontSize: 14 }}>
          <WifiOffIcon size={16} />
          {conn.browserOnline
            ? '서버에 연결하지 못했어요. 잠시 뒤 다시 확인할게요. 서버에서 진행 중인 작업은 계속돼요.'
            : '인터넷 연결이 끊겼어요. 마이그레이션은 서버에서 계속 진행되고, 연결되면 최신 상태로 바뀌어요.'}
        </div>
      </div>
    ) : null;
  // 2026-11-28(토) [요청사는 하단바가 없어서] 요청사에게는 연결이 끊겼다는 안내만 보여줌
  if (isRequester) return offBanner;

  const state = processBarState({ company: selected?.company, snapshot: live, linked: !selectedBatch && !!selectedLinked }, STAGE_TITLES);
  // 2026-11-29(일) [타겟 모델 설계 안내를 눌러 그 화면으로 가게 하려고] 7단계에 없는 경로로 이동 추가
  const action = state.pick ? picker.open : state.route ? () => navigate(state.route as string) : state.target !== null ? () => navigate(STAGE_ROUTES[state.target as number]) : undefined;
  const iconLabel = state.pick ? '처리할 회원사 선택' : state.kind === 'err' ? '문제가 생긴 단계로 이동' : '해당 단계로 이동';
  const iconBody =
    state.kind === 'run' ? (
      <svg className="maps-bar-spin" viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" opacity=".25" />
        <path d="M12 3a9 9 0 0 1 9 9" />
      </svg>
    ) : state.kind === 'err' ? (
      <span aria-hidden="true" style={{ fontSize: 16, fontWeight: 800, lineHeight: 1 }}>!</span>
    ) : (
      <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={ARROW} />
      </svg>
    );
  const iconStyle = { width: 30, height: 30, flex: 'none', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', border: state.kind === 'err' ? '1px solid #FF8A80' : ICON_BORDER, borderRadius: 6, background: 'transparent', color: state.kind === 'err' ? '#FF8A80' : '#FFFFFF', padding: 0, font: 'inherit' } as const;

  return (
    <>
      <div role="region" aria-label="처리 상태" style={{ position: 'sticky', top: HEADER_TOP, zIndex: 4, height: STATUS_H, boxSizing: 'border-box', background: 'var(--b1D1D1F)', color: '#FFFFFF', display: 'flex', alignItems: 'center', gap: 14, padding: '0 20px', overflow: 'hidden' }}>
        {action ? (
          <button type="button" className="maps-bar-icon" aria-label={iconLabel} onClick={action} style={{ ...iconStyle, cursor: 'pointer' }}>
            {iconBody}
          </button>
        ) : (
          <span style={iconStyle}>{iconBody}</span>
        )}
        <div role="status" style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{state.title}</div>
          {state.sub && <div style={{ fontSize: 12, opacity: 0.72, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{state.sub}</div>}
        </div>
        {/* 2026-11-30(월) [서버 연결됨을 개인정보 가림 옆으로 옮겨 어울리게 해 달라는 요청]으로 관리자 연결 상태 칩 추가(어두운 바 위라 가림 칩과 같은 반투명 알약, 점 색은 밝은 값) */}
        <span role="status" aria-label="연결 상태" className="app-hdr-status" style={{ flex: 'none', height: 26, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0 10px', borderRadius: 999, background: 'rgba(255,255,255,.14)', color: '#FFFFFF', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
          <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, background: BAR_NET_COLOR[conn.net] }} />
          {conn.title}
          {conn.detail && <span className="maps-hdr-wide" style={{ opacity: 0.72, fontWeight: 400 }}>{conn.detail}</span>}
        </span>
        {/* 2026-11-04(수) [가림을 켠 동안 모든 화면에서 해제할 수 있어야 해서] 개인정보 가림 해제 버튼 추가 */}
        {maskPii && (
          <button type="button" className="maps-bar-mask" onClick={() => setMaskPii(false)} aria-label="개인정보 가림 해제" style={{ flex: 'none', height: 26, display: 'flex', alignItems: 'center', gap: 6, padding: '0 10px', border: 0, borderRadius: 999, background: 'rgba(255,255,255,.14)', color: '#FFFFFF', font: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            <LockIcon size={13} />
            개인정보 가림 중
            <span style={{ opacity: 0.72, fontWeight: 400 }}>해제</span>
          </button>
        )}
        {state.kind === 'run' && <div className="maps-bar-shimmer" aria-hidden="true" />}
      </div>

      {offBanner}
    </>
  );
}
