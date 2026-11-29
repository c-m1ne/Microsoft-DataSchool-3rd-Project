// 2026-11-04(수) [화면설계서 SCR-011 구현]으로 결정 이력 화면(표 · 타임라인 · 단계 필터) 추가
import { useEffect, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import type { HistoryEntry } from '../../data/types';
import { PaneFrame, SidePane, type PaneItem } from '../../layout/SidePane';

// 2026-11-25(수) [결정 이력 메뉴의 DQ 리뷰를 프로파일링으로 바꿔 달라는 요청]으로 이름만 수정 (저장된 단계 값은 DQ 리뷰 그대로)
const STAGES = ['전체', '데이터 등록', '프로파일링', 'AI 매핑', 'Gold'] as const;
const STAGE_ICON: Record<(typeof STAGES)[number], [string, string]> = {
  전체: ['M12 7v5l3 2', 'M3 12a9 9 0 1 0 3-6.7'],
  '데이터 등록': ['M5 3h9l5 5v13H5z', 'M12 17v-6 M9.5 13.5L12 11l2.5 2.5'],
  프로파일링: ['M4 20V4 M4 20h16', 'M8 16v-5 M12 16V8 M16 16v-3'],
  'AI 매핑': ['M4 5h5v5H4z M15 14h5v5h-5z', 'M9 7.5h3a3 3 0 0 1 3 3v3.5'],
  Gold: ['M12 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10z', 'M9 13.5L7.5 21l4.5-2.5 4.5 2.5L15 13.5'],
};
const matches = (r: HistoryEntry, g: (typeof STAGES)[number]) => g === '전체' || r.stage === g || (g === '데이터 등록' && r.stage === 'Bronze 적재') || (g === '프로파일링' && r.stage === 'DQ 리뷰');
const stageName = (s: string) => (s === 'DQ 리뷰' ? '프로파일링' : s);
const VIEWS = ['표', '타임라인'] as const;

const seg = (on: boolean) => ({ font: 'inherit', fontSize: 14, border: 0, borderRadius: 7, minHeight: 32, padding: '0 16px', cursor: 'pointer', background: on ? 'var(--bFFFFFF)' : 'transparent', boxShadow: on ? '0 1px 2px rgba(0,0,0,.12)' : 'none', color: 'var(--f1D1D1F)', fontWeight: on ? 600 : 400 }) as const;
const chipStyle = (reverted?: boolean) => ({ fontSize: 12, fontWeight: 500, padding: '3px 8px', borderRadius: 6, background: reverted ? 'var(--bFFFFFF)' : 'var(--b1D1D1F)', color: reverted ? 'var(--f6E6E73)' : 'var(--fFFFFFF)', border: reverted ? '1px dashed var(--fAEAEB2)' : '0' }) as const;

/** SCR-011 결정 이력 (관리자 · 조회자) */
export function HistoryPage() {
  const provider = useDataProvider();
  const [rows, setRows] = useState<HistoryEntry[] | undefined>(undefined);
  const [stage, setStage] = useState<(typeof STAGES)[number]>('전체');
  const [view, setView] = useState<(typeof VIEWS)[number]>('표');

  useEffect(() => {
    let alive = true;
    provider.getHistory().then((r) => alive && setRows(r));
    return () => {
      alive = false;
    };
  }, [provider]);

  const list = (rows ?? []).filter((r) => matches(r, stage));
  const paneItems: PaneItem[] = STAGES.map((g) => ({ key: g, label: g, icon: STAGE_ICON[g], active: stage === g, count: rows ? rows.filter((r) => matches(r, g)).length : undefined, onClick: () => setStage(g) }));
  const empty = (
    <div style={{ padding: '48px 0', textAlign: 'center' }}>
      <svg style={{ stroke: 'var(--fAEAEB2)' }} width="28" height="28" viewBox="0 0 24 24" fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8 M3 3v5h5 M12 7v5l4 2" /></svg>
      <div style={{ fontSize: 15, fontWeight: 500, marginTop: 10 }}>{stage === '전체' ? '아직 결정 기록이 없어요' : `${stage} 기록이 없어요`}</div>
      <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 4 }}>파일을 등록하거나 승인·반려를 하면 여기에 기록돼요.</div>
    </div>
  );

  // 2026-11-29(일) [시각이 날짜 + 시간으로 내려와 줄바꿈되며 깨지던 문제]로 시각 칸 너비를 넓히고 줄바꿈 방지 수정
  return (
    <PaneFrame pane={<SidePane title="결정 이력" items={paneItems} />} title="결정 이력" sub="누가 언제 무엇을 결정했는지 남아요. 되돌린 결정도 지워지지 않고 기록돼요.">
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 14 }}>
        <div role="tablist" aria-label="보기 방식" style={{ marginLeft: 'auto', display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 9, padding: 2 }}>
          {VIEWS.map((g) => <button key={g} type="button" role="tab" aria-selected={view === g} onClick={() => setView(g)} style={seg(view === g)}>{g}</button>)}
        </div>
      </div>

      {rows === undefined ? null : view === '표' ? (
        <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '4px 24px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '136px 100px 110px minmax(0, 1.2fr) 150px minmax(0, 1fr)', gap: 16, alignItems: 'center', minHeight: 44, borderBottom: '1px solid var(--fE5E5EA)', fontSize: 13, color: 'var(--f6E6E73)' }}>
            <span>시각</span><span>단계</span><span>결정</span><span>대상</span><span>결정자</span><span>메모</span>
          </div>
          {list.length === 0 && empty}
          {list.map((h, i) => (
            <div key={`${h.time}-${i}`} className="e-it" style={{ display: 'grid', gridTemplateColumns: '136px 100px 110px minmax(0, 1.2fr) 150px minmax(0, 1fr)', gap: 16, alignItems: 'center', minHeight: 54, borderBottom: '1px solid var(--fF0F0F2)', fontSize: 14 }}>
              <span style={{ color: 'var(--f6E6E73)', whiteSpace: 'nowrap' }}>{h.time}</span>
              <span>{stageName(h.stage)}</span>
              <span><span style={chipStyle(h.reverted)}>{h.action}</span></span>
              <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.target}</span>
              <span style={{ color: 'var(--f3A3A3C)' }}>{h.who}</span>
              <span style={{ color: 'var(--f6E6E73)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.note}</span>
            </div>
          ))}
        </section>
      ) : (
        <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '24px 28px 6px' }}>
          {list.length === 0 && empty}
          {list.map((h, i) => (
            <div key={`${h.time}-${i}`} className="e-it" style={{ display: 'grid', gridTemplateColumns: '124px 20px minmax(0, 1fr)', gap: 14 }}>
              <span style={{ fontSize: 13, color: 'var(--f6E6E73)', paddingTop: 1, whiteSpace: 'nowrap' }}>{h.time}</span>
              <span style={{ position: 'relative', display: 'flex', justifyContent: 'center' }}>
                <span style={{ position: 'absolute', top: 0, bottom: 0, width: 2, background: 'var(--bE5E5EA)' }} />
                <span style={{ position: 'relative', marginTop: 4, width: 12, height: 12, borderRadius: '50%', boxSizing: 'border-box', background: h.reverted ? 'var(--bFFFFFF)' : 'var(--b1D1D1F)', border: h.reverted ? '1.5px dashed var(--fAEAEB2)' : '0' }} />
              </span>
              <div style={{ paddingBottom: 22, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={chipStyle(h.reverted)}>{h.action}</span>
                  <span style={{ fontSize: 15, fontWeight: 600 }}>{h.target}</span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginTop: 4 }}>{stageName(h.stage)} · {h.who}</div>
                {h.note && <div style={{ fontSize: 14, color: 'var(--f3A3A3C)', marginTop: 4 }}>{h.note}</div>}
              </div>
            </div>
          ))}
        </section>
      )}
    </PaneFrame>
  );
}
