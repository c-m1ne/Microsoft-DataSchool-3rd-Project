// 2026-12-01(화) [MAPS 버튼을 누르면 전체 회원사 진행 현황으로 가게 해 달라는 요청]으로 상단바 MAPS 홈 버튼이 관리자 · 조회자의 회원사 선택을 풀도록 수정
// 2026-11-30(월) [MAPS 왼쪽에 빙하 마크를 넣어 달라는 요청]으로 상단바 MAPS 홈 버튼에 마크 이미지 추가
// 2026-11-30(월) [업로드 중 표시를 데이터 업로드 제목 오른쪽으로 옮겨 달라는 요청]으로 상단바의 회원사 업로드 중 칩 제거(StageFrame 제목 줄로 이동)
// 2026-11-30(월) [계정 창에서 이메일이 중간에 줄 바꿈되는 문제]로 계정 창 너비를 글자 길이에 맞추고 이메일은 줄을 바꾸지 않도록 수정
// 2026-11-30(월) [블루홀(서큘러) 모드 이름이 길어서]로 설정 창 너비를 넓히고 화면 모드 버튼이 글자 길이에 맞게 늘어나도록 수정
// 2026-11-28(토) [회원사 선택과 서버 연결됨을 상단바로 올리고 검색을 가운데로 요청]으로 처리할 회원사 선택(좌) · 검색(가운데) · 서버 연결됨(검색 오른쪽) 배치로 수정
// 2026-11-27(금) [처리 중인 회원사를 하단 상태 줄로 옮겨 달라는 요청]으로 상단 막대의 회원사 선택 버튼 제거
// 2026-11-27(금) [우리 브랜드 색이 화면 곳곳에 자연스럽게 녹아들게 하려고] MAPS 로고를 마이크로소프트 로고 색으로(관리자 화면도 Logo 사용), 브랜드 모드 상단 바를 오렌지로 하려고 className 추가
// 2026-11-25(수) [목업과 같게 해 달라는 요청]으로 상단 막대를 바로가기(점 9개) · 처리 중인 회원사 · 검색 · 보안 · 알림 · 설정 · 계정 순서로 다시 만듦
// 2026-11-04(수) [화면설계서 CMN-001~005 구현]로 상단 헤더(주 메뉴 · 알림 · 모드 · 계정) 추가
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AiPrivacyPolicyModal } from '../components/AiPrivacyPolicyModal';
import { SecurityEvidenceModal } from '../components/SecurityEvidenceModal';
import { useBatchPicker } from '../components/BatchPicker';
import { env } from '../config/env';
import { useDataProvider } from '../data/DataProviderContext';
import type { SecurityStatusRow } from '../data/types';
import { useMasking } from '../masking/MaskingContext';
import { railFor, ROUTES } from '../routes';
import { setSelectedBatch, useSelectedBatch } from '../session/selectedBatch';
import { setSelectedLinked, useSelectedLinked } from '../session/selectedLinked';
import { useSession } from '../session/SessionContext';
import { ROLE_LABEL } from '../session/types';
import { Logo } from '../pages/landing/LandingLayout';
import { isThemeLocked, THEME_OPTIONS, useTheme } from '../theme/ThemeContext';
import { HEADER_H } from './chrome';
import { RAIL_ICON } from './AppRail';
import { LockIcon } from './icons';
import { NET_COLOR, type Connection } from './useConnection';
import { useLiveStages } from './useLiveStages';
import { workAreaEntry } from './workArea';
import './appBars.css';

export { HEADER_H };

/** 알림 한 건. 연동 전에는 비어 있다. */
export interface NotificationItem {
  id: string;
  title: string;
  detail: string;
  path: string;
}

interface Props {
  notifications: NotificationItem[];
  conn: Connection;
}

type Open = '' | 'apps' | 'bell' | 'sec' | 'gear' | 'acc';

const popStyle: CSSProperties = {
  position: 'absolute',
  top: HEADER_H + 2,
  background: 'var(--bFFFFFF)',
  border: '1px solid var(--fE5E5EA)',
  borderRadius: 4,
  boxShadow: '0 8px 24px rgba(0,0,0,.18)',
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  zIndex: 6,
};

const I = {
  shield: 'M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z M9 12l2 2 4-4',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4z M10 21h4',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14 M20 20l-4-4',
  logout: 'M15 4h4v16h-4 M10 8l-4 4 4 4 M6 12h10',
  ext: 'M7 17L17 7 M9 7h8v8',
  monitor: 'M4 20V4 M4 20h16 M8 16v-5 M12 16V8 M16 16v-3',
};

function Ico({ d, size = 18, sw = 1.6 }: { d: string; size?: number; sw?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

function IconBtn({ label, on, onClick, children }: { label: string; on?: boolean; onClick?: () => void; children: ReactNode }) {
  return (
    <button type="button" className="wa-btn wa-icon" aria-label={label} title={label} aria-expanded={on === undefined ? undefined : on} onClick={onClick} style={{ width: 36, height: 36, borderRadius: 2, justifyContent: 'center', position: 'relative', background: on ? 'var(--bE8E8ED)' : undefined }}>
      {children}
    </button>
  );
}

// 2026-11-30(월) [설명을 확인 왼쪽 근거 버튼의 팝업으로 옮겨 달라는 요청]으로 보안 상태 행(제목 · 근거 버튼 · 확인) 추가
function SecurityRowView({ title, actionLabel, onAction }: { title: string; actionLabel: string; onAction: () => void }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto auto', gap: 8, alignItems: 'center', minHeight: 40, borderTop: '1px solid var(--fF0F0F2)', fontSize: 14 }}>
      <span>{title}</span>
      <button type="button" onClick={onAction} style={{ font: 'inherit', fontSize: 12, fontWeight: 500, padding: '2px 8px', borderRadius: 2, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>
        {actionLabel}
      </button>
      <span style={{ fontSize: 12, fontWeight: 500, padding: '2px 8px', borderRadius: 2, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>확인</span>
    </div>
  );
}

// 2026-11-30(월) [블루홀 테마의 상단바 색을 입히려고] 회원사 칩 · 연결 상태 · 알림 배지에 app-hdr-* 클래스 추가
export function AppHeader({ notifications, conn }: Props) {
  const { session, signOut } = useSession();
  const { theme, setTheme } = useTheme();
  const { maskPii, setMaskPii } = useMasking();
  const picker = useBatchPicker();
  const selectedBatch = useSelectedBatch();
  const selectedLinked = useSelectedLinked();
  const selected = selectedBatch ?? selectedLinked;
  const live = useLiveStages(true);
  const navigate = useNavigate();
  const [open, setOpen] = useState<Open>('');
  // 2026-11-30(월) [AI 개인정보 처리 정책 옆 정책 보기 요청]으로 처리 방침 팝업 상태 추가
  const [policyOpen, setPolicyOpen] = useState(false);
  // 2026-11-30(월) [보안 상태를 서버가 읽은 값으로 보이게]로 팝업을 열 때마다 서버에서 읽고, 행의 근거 팝업 상태 추가
  const provider = useDataProvider();
  const [security, setSecurity] = useState<{ state: 'loading' | 'error' | 'none' } | { state: 'ok'; rows: SecurityStatusRow[] }>({ state: 'loading' });
  const [evidence, setEvidence] = useState<SecurityStatusRow | null>(null);
  useEffect(() => {
    if (open !== 'sec') return;
    let current = true;
    setSecurity({ state: 'loading' });
    (provider.getSecurityStatus?.() ?? Promise.resolve(null))
      .then((r) => current && setSecurity(r ? { state: 'ok', rows: r.rows } : { state: 'none' }))
      .catch(() => current && setSecurity({ state: 'error' }));
    return () => { current = false; };
  }, [open, provider]);

  if (!session) return null;
  const role = session.role;
  const isRequester = role === 'requester';
  const toggle = (k: Open) => setOpen((v) => (v === k ? '' : k));
  const items = railFor(role);
  const go = (path: string, kind: string) => {
    setOpen('');
    navigate(kind === 'work' ? workAreaEntry(live) : path);
  };

  return (
    <header className="app-header" style={{ position: 'sticky', top: 0, zIndex: 5, background: 'var(--bF2F2F4)', borderBottom: '1px solid var(--fE5E5EA)' }}>
      {open && <button type="button" aria-label="메뉴 닫기" onClick={() => setOpen('')} style={{ position: 'fixed', inset: 0, zIndex: 4, border: 0, background: 'transparent', cursor: 'default' }} />}
      <div style={{ position: 'relative', zIndex: 5, height: HEADER_H, padding: '0 12px', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)', alignItems: 'center', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          {!isRequester && (
            <IconBtn label="바로가기" on={open === 'apps'} onClick={() => toggle('apps')}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                {[5, 12, 19].flatMap((y) => [5, 12, 19].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" />))}
              </svg>
            </IconBtn>
          )}
          <button type="button" aria-label="MAPS 홈" onClick={() => {
            // 2026-12-01(화) [MAPS 버튼을 누르면 전체 회원사 진행 현황(칩이 있는 화면)으로 가게 해 달라는 요청]으로 관리자 · 조회자는 고른 회원사를 풀고 이동하도록 수정
            if (!isRequester) {
              setSelectedBatch(null);
              setSelectedLinked(null);
            }
            navigate(isRequester ? ROUTES.landing : ROUTES.progress);
          }} style={{ font: 'inherit', border: 0, background: 'transparent', padding: '0 4px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15, color: 'var(--f1D1D1F)' }}>
            {/* 2026-11-30(월) [상단바 MAPS 왼쪽 이모티콘(빙하 마크)을 지워 달라는 요청]으로 로고 앞 이미지 제거 */}
            {/* 2026-11-26(목) [회원사 화면 로고를 소개 문구로 바꿔 달라는 요청]으로 회원사에게는 문구를 표시 */}
            {/* 2026-11-26(목) [문구 앞에 A가 회색인 MAPS 로고가 있어야 한다는 요청]으로 로고 추가 */}
            {isRequester ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
                <Logo size={20} />
                <span>흩어진 데이터를, 하나의 표준으로</span>
              </span>
            ) : (
              <Logo size={20} />
            )}
          </button>
          {/* 2026-11-28(토) [처리할 회원사 선택을 상단바 좌측으로 이동 요청]으로 하단바에서 옮김 */}
          {!isRequester && (
            <button type="button" aria-label={selected ? `처리 중인 회원사 ${selected.company}, 눌러서 변경` : '처리할 회원사 선택'} onClick={picker.open} className="wa-btn app-hdr-chip" style={{ height: 32, padding: '0 12px', borderRadius: 4, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', gap: 8, fontSize: 13, whiteSpace: 'nowrap', minWidth: 0, flex: '0 1 auto' }}>
              <span aria-hidden="true" style={{ flex: 'none', width: 8, height: 8, borderRadius: 4, background: selected ? 'var(--success)' : 'var(--danger)' }} />
              {selected ? (
                <>
                  <span className="maps-hdr-wide" style={{ color: 'var(--f6E6E73)' }}>처리 중인 회원사</span>
                  <b style={{ fontWeight: 600, minWidth: 0, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis' }}>{selected.company}</b>
                </>
              ) : (
                <span style={{ color: 'var(--f6E6E73)' }}>처리할 회원사를 선택해 주세요</span>
              )}
              <svg viewBox="0 0 24 24" width={12} height={12} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}><path d="M6 9l6 6 6-6" /></svg>
            </button>
          )}
        </div>
        {isRequester ? (
          <div />
        ) : (
          <label style={{ position: 'relative', display: 'block', width: 'clamp(160px, 28vw, 360px)' }}>
            <span style={{ position: 'absolute', left: 10, top: 8, color: 'var(--f6E6E73)', display: 'flex' }}>
              <Ico d={I.search} size={16} sw={1.8} />
            </span>
            <input type="search" aria-label="검색" placeholder="검색" style={{ width: '100%', height: 32, boxSizing: 'border-box', borderRadius: 4, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', padding: '0 12px 0 32px', font: 'inherit', fontSize: 14 }} />
          </label>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          {/* 2026-11-28(토) [서버 연결됨을 다시 우측으로 빼 달라는 요청]으로 관리자도 연결 상태를 아이콘 옆 오른쪽 끝에 두도록 수정 */}
          <div style={{ flex: '1 1 0' }} />
          {/* 2026-11-28(토) [요청사는 하단바가 없어서] 개인정보 가림 해제 버튼을 요청사 상단바에 둠 */}
          {isRequester && maskPii && (
            <button type="button" onClick={() => setMaskPii(false)} aria-label="개인정보 가림 해제" className="wa-btn" style={{ flex: 'none', height: 32, padding: '0 10px', borderRadius: 2, background: 'var(--bE8E8ED)', gap: 7, fontSize: 13, whiteSpace: 'nowrap' }}>
              <LockIcon size={14} />
              <b style={{ fontWeight: 600 }}>개인정보 가림 중</b>
              <span style={{ color: 'var(--f6E6E73)' }}>해제</span>
            </button>
          )}
          {/* 2026-11-30(월) [서버 연결됨을 개인정보 가림 옆으로 옮겨 달라는 요청]으로 관리자는 하단 상태 바로 옮기고 요청사만 상단바에 둠(요청사는 상태 바가 없음) */}
          {/* 2026-11-28(토) [서버 연결됨을 검색창 오른쪽으로 이동 요청]으로 하단바에서 옮김 */}
          {isRequester && (
            <span role="status" aria-label="연결 상태" className="app-hdr-status" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, whiteSpace: 'nowrap', flex: 'none', padding: '0 4px' }}>
              <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, background: NET_COLOR[conn.net] }} />
              <b style={{ fontWeight: 600, color: conn.net === 'checking' ? 'var(--f6E6E73)' : NET_COLOR[conn.net] }}>{conn.title}</b>
              {conn.detail && <span className="maps-hdr-wide" style={{ color: 'var(--f6E6E73)' }}>{conn.detail}</span>}
            </span>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 2, flex: 'none' }}>
            <IconBtn label="보안 상태" on={open === 'sec'} onClick={() => toggle('sec')}>
              <Ico d={I.shield} />
            </IconBtn>
            {!isRequester && (
              <IconBtn label="알림" on={open === 'bell'} onClick={() => toggle('bell')}>
                <Ico d={I.bell} />
                {notifications.length > 0 && (
                  <span className="app-hdr-badge" style={{ position: 'absolute', top: 3, right: 3, minWidth: 16, height: 16, borderRadius: '50%', background: 'var(--accent)', color: '#fff', fontSize: 10, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{notifications.length}</span>
                )}
              </IconBtn>
            )}
            <IconBtn label="설정" on={open === 'gear'} onClick={() => toggle('gear')}>
              <Ico d={I.gear} />
            </IconBtn>
            <button type="button" aria-label="계정과 권한" aria-expanded={open === 'acc'} onClick={() => toggle('acc')} className="wa-btn" style={{ marginLeft: 6, width: 32, height: 32, borderRadius: '50%', justifyContent: 'center', background: 'var(--b8E8E93)', color: '#FFFFFF' }}>
              <Ico d="M12 5.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M5 20a7 7 0 0 1 14 0" sw={1.8} />
            </button>
          </div>
        </div>

        {open === 'apps' && (
          <div role="dialog" aria-label="바로가기" style={{ ...popStyle, left: 12, width: 340 }}>
            <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>화면 바로가기</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 4 }}>
              {items.map((it) => (
                <button key={it.kind} type="button" className="wa-btn" onClick={() => go(it.path, it.kind)} style={{ borderRadius: 2, padding: '10px 4px 8px', flexDirection: 'column', gap: 6, fontSize: 12, lineHeight: 1.3, textAlign: 'center', wordBreak: 'keep-all' }}>
                  <Ico d={RAIL_ICON[it.kind]} size={24} sw={1.5} />
                  {it.label}
                </button>
              ))}
            </div>
            <div style={{ height: 1, background: 'var(--fE5E5EA)' }} />
            <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>연동 시스템</div>
            {env.fabricMonitorUrl ? (
              <a href={env.fabricMonitorUrl} target="_blank" rel="noreferrer" className="wa-btn" style={{ height: 40, padding: '0 8px', borderRadius: 2, gap: 10, color: 'inherit', textDecoration: 'none', fontSize: 14 }}>
                <Ico d={I.monitor} />
                <span style={{ flex: 1 }}>Fabric 모니터링</span>
                <Ico d={I.ext} size={14} sw={1.8} />
              </a>
            ) : (
              <button type="button" className="wa-btn" disabled title="Fabric 모니터링 주소가 아직 설정되지 않았어요" style={{ height: 40, padding: '0 8px', borderRadius: 2, gap: 10, fontSize: 14 }}>
                <Ico d={I.monitor} />
                <span style={{ flex: 1, textAlign: 'left' }}>Fabric 모니터링</span>
                <span style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>주소 미설정</span>
              </button>
            )}
          </div>
        )}

        {open === 'bell' && (
          <section className="e-pop" aria-label="알림 목록" style={{ ...popStyle, right: 92, width: 340, padding: 6, gap: 0 }}>
            <div style={{ padding: '10px 10px 4px', fontSize: 13, fontWeight: 600, color: 'var(--f6E6E73)' }}>알림</div>
            {notifications.length > 0 ? (
              notifications.map((a) => (
                <button key={a.id} type="button" className="wa-btn" onClick={() => { setOpen(''); navigate(a.path); }} style={{ width: '100%', textAlign: 'left', borderRadius: 2, padding: 10, display: 'block' }}>
                  <span style={{ display: 'block', fontSize: 15, fontWeight: 500 }}>{a.title}</span>
                  <span style={{ display: 'block', fontSize: 13, color: 'var(--f6E6E73)', marginTop: 2 }}>{a.detail}</span>
                </button>
              ))
            ) : (
              <div style={{ padding: '18px 10px 20px', fontSize: 14, color: 'var(--f6E6E73)' }}>새 알림이 없어요.</div>
            )}
          </section>
        )}

        {open === 'sec' && (
          <section className="e-pop" aria-label="보안 상태" style={{ ...popStyle, right: isRequester ? 92 : 128, width: 460 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>보안 상태</span>
              <span style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>서버가 실제 값을 읽어 확인한 항목만 보여줘요</span>
            </div>
            <div>
              {security.state === 'loading' && <div style={{ padding: '12px 0', fontSize: 13, color: 'var(--f6E6E73)' }}>서버에서 읽는 중이에요.</div>}
              {security.state === 'error' && <div role="alert" style={{ padding: '12px 0', fontSize: 13, color: 'var(--f6E6E73)' }}>보안 상태를 읽지 못했어요. 잠시 뒤 다시 열어 주세요.</div>}
              {security.state === 'ok' && security.rows.map((x) => (
                <SecurityRowView key={x.id} title={x.title} actionLabel="근거" onAction={() => { setOpen(''); setEvidence(x); }} />
              ))}
              {/* 2026-11-30(월) [AI 개인정보 처리 정책이 미정이라 정책을 정하고 정책 보기를 두라는 요청]으로 AI 개인정보 처리 정책 행 추가. 확인은 정책 문서가 정해졌다는 뜻이고 서버가 설정을 읽은 것은 아니다 */}
              <SecurityRowView title="AI 개인정보 처리 정책" actionLabel="정책 보기" onAction={() => { setOpen(''); setPolicyOpen(true); }} />
            </div>
          </section>
        )}
        {evidence && <SecurityEvidenceModal row={evidence} onClose={() => setEvidence(null)} />}
        {policyOpen && <AiPrivacyPolicyModal onClose={() => setPolicyOpen(false)} />}

        {open === 'gear' && (
          <div role="dialog" aria-label="설정" style={{ ...popStyle, right: 52, width: 360 }}>
            <div style={{ fontWeight: 600, fontSize: 15 }}>설정</div>
            <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>화면 모드</div>
            <div role="radiogroup" aria-label="화면 모드" style={{ display: 'flex', border: '1px solid var(--fE5E5EA)', borderRadius: 2, overflow: 'hidden' }}>
              {/* 2026-12-01(화) [기본 · 블루홀 모드를 지우지 말고 잠가 달라는 요청]으로 잠긴 모드는 자물쇠를 붙여 누를 수 없게 수정 */}
              {THEME_OPTIONS.map(([key, label]) => {
                const on = theme === key;
                const locked = isThemeLocked(key);
                return (
                  <button key={key} type="button" role="radio" aria-checked={on} disabled={locked} title={locked ? '잠겨 있어요' : undefined} onClick={() => setTheme(key)} style={{ flex: '1 1 auto', padding: '0 10px', whiteSpace: 'nowrap', height: 36, border: 0, font: 'inherit', fontSize: 14, cursor: locked ? 'not-allowed' : 'pointer', background: on ? 'var(--b1D1D1F)' : 'transparent', color: on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', opacity: locked ? 0.4 : 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                    {locked && <Ico d="M7 11V8a5 5 0 0 1 10 0v3 M6 11h12v9H6z" size={13} sw={2} />}
                    {label}
                  </button>
                );
              })}
            </div>
            <div style={{ height: 1, background: 'var(--fE5E5EA)' }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 500 }}>개인정보 가림</div>
                <div style={{ marginTop: 2, fontSize: 12, color: 'var(--f6E6E73)', lineHeight: 1.5 }}>켜면 모든 화면에서 개인정보를 가려요. 끝까지 유지돼요.</div>
              </div>
              <button type="button" role="switch" aria-checked={maskPii} aria-label="개인정보 가림" onClick={() => setMaskPii(!maskPii)} style={{ flex: 'none', width: 44, height: 26, borderRadius: 13, border: 0, padding: 3, background: maskPii ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)', cursor: 'pointer', display: 'flex', justifyContent: maskPii ? 'flex-end' : 'flex-start' }}>
                <span style={{ width: 20, height: 20, borderRadius: 10, background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,.3)' }} />
              </button>
            </div>
          </div>
        )}

        {open === 'acc' && (
          <section className="e-pop" aria-label="계정과 권한" style={{ ...popStyle, right: 12, width: 'max-content', minWidth: 264, maxWidth: 'min(420px, calc(100vw - 24px))', boxSizing: 'border-box' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ width: 44, height: 44, borderRadius: '50%', background: 'var(--b8E8E93)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
                <Ico d="M12 5.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M5 20a7 7 0 0 1 14 0" size={24} sw={1.8} />
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 15, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={session.email ?? session.displayName}>{session.email ?? session.displayName}</div>
                <div style={{ marginTop: 2, fontSize: 12, color: 'var(--f6E6E73)' }}>{ROLE_LABEL[role]} · {session.email ? 'Microsoft Entra ID' : '개발용 로그인'}</div>
              </div>
            </div>
            <div style={{ height: 1, background: 'var(--fE5E5EA)' }} />
            <button type="button" className="wa-btn" onClick={() => { setOpen(''); signOut(); navigate(ROUTES.landing); }} style={{ height: 40, border: '1px solid var(--fE5E5EA)', borderRadius: 2, background: 'var(--bFFFFFF)', fontSize: 14, justifyContent: 'center', gap: 8 }}>
              <Ico d={I.logout} size={16} sw={1.8} />
              로그아웃
            </button>
          </section>
        )}
      </div>
    </header>
  );
}
