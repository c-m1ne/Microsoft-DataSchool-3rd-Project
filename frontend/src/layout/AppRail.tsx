// 2026-11-28(토) [하단바 높이가 역할마다 달라서] 고정 영역 높이를 상수 대신 useChromeH로 수정
// 2026-11-27(금) [브랜드 모드에서 왼쪽 메뉴의 선택 표시를 오렌지로 보이게 하려고] 선택 막대 색을 --mark로 수정
// 2026-11-25(수) [작업 영역 요청]으로 상단 주 메뉴를 왼쪽 아이콘 메뉴로 옮김
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useDataProvider } from '../data/DataProviderContext';
import { railFor, ROUTES, type RailKind } from '../routes';
import { addMyBatch, removeMyBatches, useMyBatches } from '../session/myBatches';
import { setSelectedBatch, useSelectedBatch } from '../session/selectedBatch';
import { setSelectedLinked } from '../session/selectedLinked';
import { useSession } from '../session/SessionContext';
import { useChromeH } from './useChromeH';
import { useLiveStages } from './useLiveStages';
import { inWorkArea, workAreaEntry } from './workArea';

export const RAIL_ICON: Record<RailKind, string> = {
  home: 'M3 11l9-8 9 8 M5 10v10h14V10',
  work: 'M12 3l9 5-9 5-9-5z M3 12.5l9 5 9-5 M3 17l9 5 9-5',
  members: 'M16 20v-1a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v1 M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7 M20 20v-1a4 4 0 0 0-3-3.9 M16 4.2a3.5 3.5 0 0 1 0 6.6',
  dict: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z M5 17a3 3 0 0 1 3-3h11',
  history: 'M12 7v5l3 2 M3 12a9 9 0 1 0 3-6.7 M3 4v4h4',
};

const MEMBER_ONE_ICON = 'M16 20v-1a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v1 M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7';

/** 왼쪽 아이콘 메뉴 (관리자 · 조회자) */
export function AppRail() {
  const { session } = useSession();
  const chromeH = useChromeH();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const live = useLiveStages(true);
  const provider = useDataProvider();
  const mine = useMyBatches();
  const selected = useSelectedBatch();
  const isAdmin = session?.role === 'admin';

  // 2026-11-26(목) [이미 골라 둔 회원사도 그 관리자의 진행 중 목록에 들어가도록] 현재 선택한 건을 목록에 추가
  useEffect(() => {
    if (isAdmin && selected) addMyBatch(selected);
  }, [isAdmin, selected]);

  // 2026-11-26(목) [종료 · 반려된 회원사가 왼쪽 막대에 남지 않게] 처리 목록에 없는 건은 목록에서 빼도록 주기적으로 확인
  useEffect(() => {
    if (!isAdmin || !provider.getBatchQueue) return;
    let alive = true;
    const prune = async () => {
      try {
        const q = await provider.getBatchQueue!();
        if (!alive) return;
        const open = new Set([...q.submitted, ...q.notSubmitted].map((x) => x.id));
        removeMyBatches(mine.filter((x) => !open.has(x.id)).map((x) => x.id));
      } catch {
        /* 목록을 못 읽으면 그대로 두고 다음에 다시 확인한다 */
      }
    };
    void prune();
    const t = setInterval(() => void prune(), 30000);
    return () => {
      alive = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, provider, pathname, mine.length]);

  if (!session) return null;
  const items = railFor(session.role);
  if (items.length === 0) return null;

  return (
    <nav
      aria-label="주 메뉴"
      style={{
        flex: 'none',
        width: 60,
        padding: '10px 4px',
        boxSizing: 'border-box',
        position: 'sticky',
        top: chromeH,
        alignSelf: 'flex-start',
        height: `calc(100vh - ${chromeH}px)`,
        borderRight: '1px solid var(--fE5E5EA)',
        background: 'var(--bFFFFFF)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 2,
        overflowY: 'auto',
      }}
    >
      {items.map((it) => {
        const active = it.kind === 'work' ? inWorkArea(pathname) : pathname === it.path;
        return (
          <button
            key={it.kind}
            type="button"
            className="wa-btn"
            aria-current={active ? 'page' : undefined}
            onClick={() => navigate(it.kind === 'work' ? workAreaEntry(live) : it.path)}
            style={{ flexDirection: 'column', gap: 2, width: 52, padding: '8px 0 6px', borderRadius: 2, fontSize: 10, lineHeight: 1.2, textAlign: 'center', background: active ? 'rgba(var(--ink-rgb),.07)' : undefined }}
          >
            <span aria-hidden="true" style={{ position: 'absolute', left: -4, top: 10, width: 3, height: 24, background: active ? 'var(--mark)' : 'transparent' }} />
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={RAIL_ICON[it.kind]} />
            </svg>
            <span>{it.label}</span>
          </button>
        );
      })}
      {isAdmin && mine.length > 0 && (
        <>
          <div role="separator" style={{ width: 32, height: 1, background: 'var(--fE5E5EA)', margin: '8px 0 6px', flex: 'none' }} />
          <div role="group" aria-label="내가 진행 중인 회원사" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
            {mine.map((b) => {
              const active = selected?.id === b.id;
              return (
                <div key={b.id} className="rail-co">
                  <button
                    type="button"
                    className="wa-btn"
                    title={`${b.company} · ${b.runId}`}
                    aria-label={`${b.company} 진행 중인 건 열기`}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => {
                      setSelectedLinked(null);
                      setSelectedBatch(b);
                      navigate(ROUTES.progress);
                    }}
                    style={{ flexDirection: 'column', gap: 2, width: 52, padding: '8px 0 6px', borderRadius: 2, fontSize: 10, lineHeight: 1.2, textAlign: 'center', background: active ? 'rgba(var(--ink-rgb),.07)' : undefined }}
                  >
                    <span aria-hidden="true" style={{ position: 'absolute', left: -4, top: 10, width: 3, height: 24, background: active ? 'var(--mark)' : 'transparent' }} />
                    {/* 2026-11-26(목) [회원사 이름 첫 글자 대신 사람 한 명 아이콘을 쓰라는 요청]으로 타일 내용 수정 */}
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d={MEMBER_ONE_ICON} />
                    </svg>
                    <span style={{ width: 48, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', wordBreak: 'break-all' }}>{b.company}</span>
                  </button>
                  {/* 2026-11-26(목) [목록에서 회원사를 뺄 수 있게 해 달라는 요청]으로 우측 상단 X 버튼 추가 */}
                  <button
                    type="button"
                    className="rail-co-x"
                    title="목록에서 빼기"
                    aria-label={`${b.company} 목록에서 빼기`}
                    onClick={() => {
                      removeMyBatches([b.id]);
                      if (active) {
                        setSelectedBatch(null);
                        if (pathname !== ROUTES.progress) navigate(ROUTES.progress);
                      }
                    }}
                  >
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" aria-hidden="true">
                      <path d="M2 2l6 6M8 2l-6 6" />
                    </svg>
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </nav>
  );
}
