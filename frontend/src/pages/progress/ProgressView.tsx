// 2026-11-04(수) [화면설계서 SCR-003 구현]로 7단계 타일 · 요약 · 최근 활동 · 지금 할 일 화면 추가
import type { CSSProperties } from 'react';
import type { ProgressSnapshot, StageInfo, StageState } from '../../data/types';
// 2026-11-18(수) [관리자가 처리할 회원사를 고르게] 제목 옆 회원사 선택 · 변경 버튼 아이콘 추가
// 2026-11-19(목) [관리자는 회원사가 하는 데이터 등록 단계로 갈 수 없어야 해서] 누를 수 없는 단계(lockedStages) 추가
import { UsersIcon } from '../../layout/icons';
import { I_ALERT, I_ARROW, I_CHECK, I_CLOCK, I_SPIN, STAGE_DEFS, STAGE_ICON, STAGE_IDLE_CAPTION } from './stages';

export interface TargetBranchInfo {
  columns: number;
  confirmed: boolean;
  completedCount?: number;
  bronzeNext?: 'profiling' | 'target';
  onSetBronzeNext?: (next: 'profiling' | 'target') => void;
  onOpen: () => void;
}

interface Props {
  branch?: TargetBranchInfo;
  snapshot: ProgressSnapshot | null;
  onOpenStage: (index: number) => void;
  onResume?: () => void;
  onNotifyRequester?: () => void;
  onOpenHistory?: () => void;
  /** 관리자 · 조회자가 처리할 회원사를 고르는 팝업을 연다. 회원사 계정에는 없다 */
  onPickMember?: () => void;
  /** 지금 선택한 회원사 이름. 없으면 아직 고르지 않은 것이다 */
  selectedCompany?: string | null;
  /** 선택한 회원사 건을 종료한다. 종료할 수 있는 상태일 때만 넘긴다 */
  onFinish?: () => void;
  /** 누를 수 없는 단계 번호 (관리자 · 조회자는 0번 데이터 등록) */
  lockedStages?: number[];
}

const IDLE_STAGE: StageInfo = { state: 'next', big: '—', unit: '', caption: '' };

const card: CSSProperties = {
  background: 'var(--bFFFFFF)',
  border: '1px solid var(--fE5E5EA)',
  borderRadius: 16,
  padding: '22px 24px',
};

function Icon({ d, size, sw = 1.75, className }: { d: string; size: number; sw?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

function footIcon(state: StageState) {
  if (state === 'now') return I_ARROW;
  if (state === 'run') return I_SPIN;
  if (state === 'err') return I_ALERT;
  return state === 'done' ? I_CHECK : I_CLOCK;
}

export function ProgressView({ snapshot, branch, onOpenStage, onResume, onNotifyRequester, onOpenHistory, onPickMember, selectedCompany, onFinish, lockedStages }: Props) {
  const stages = STAGE_DEFS.map((_, i) => snapshot?.stages[i] ?? IDLE_STAGE);
  const allDone = !!snapshot?.allDone;
  const halted = snapshot?.halted;
  // 2026-11-18(수) [용어를 회원사로 통일하고 선택한 회원사를 안내]하려고 기본 "지금 할 일" 문구를 선택 여부에 따라 나누도록 수정
  const picking = !!onPickMember;
  const todo =
    snapshot?.todo ??
    (picking && !selectedCompany
      ? { title: '처리할 회원사를 선택해 주세요', description: '적재를 마치고 제출한 회원사를 위 버튼으로 골라요.' }
      : picking && selectedCompany
        ? { title: `${selectedCompany} 건을 처리하고 있어요`, description: '단계 카드를 눌러 이어서 진행해요' }
        : { title: '제출을 기다리고 있어요', description: '회원사가 파일을 업로드하고 제출하면 여기서 이어서 진행해요' });

  return (
    <div className="e-in" style={{ maxWidth: 1360, margin: '0 auto', padding: '40px 40px 48px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, margin: '0 0 24px' }}>
        <h1 style={{ margin: 0, fontSize: 28, fontWeight: 600, letterSpacing: -0.3 }}>마이그레이션 진행 현황</h1>
        {onPickMember && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {onFinish && (
            <button type="button" onClick={onFinish} style={{ font: 'inherit', minHeight: 44, padding: '0 20px', borderRadius: 22, fontSize: 14, fontWeight: 600, cursor: 'pointer', border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)' }}>
              종료하기
            </button>
          )}
          <button
            type="button"
            onClick={onPickMember}
            style={{ font: 'inherit', display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, padding: selectedCompany ? '0 20px' : '0 22px', borderRadius: 22, fontSize: 14, fontWeight: 600, cursor: 'pointer', border: selectedCompany ? '1px solid var(--fE5E5EA)' : 0, background: selectedCompany ? 'var(--bFFFFFF)' : 'var(--b1D1D1F)', color: selectedCompany ? 'var(--f1D1D1F)' : 'var(--fFFFFFF)' }}
          >
            <UsersIcon size={18} />
            {selectedCompany ? '회원사 변경' : '회원사 선택'}
          </button>
          </div>
        )}
      </div>

      {allDone && snapshot?.allDone && (
        <section
          className="e-pop"
          aria-live="polite"
          style={{ position: 'relative', overflow: 'hidden', background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', borderRadius: 20, padding: '24px 28px', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 20, animationDelay: '.9s' }}
        >
          <span className="e-shine" aria-hidden="true" />
          <svg style={{ stroke: 'var(--fFFFFFF)' }} width="44" height="44" viewBox="0 0 24 24" fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={I_CHECK} />
          </svg>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 22, fontWeight: 600 }}>마이그레이션을 모두 마쳤어요</div>
            <div style={{ fontSize: 15, color: 'var(--fA1A1A6)', marginTop: 2 }}>{snapshot.allDone.summary}</div>
          </div>
          <button type="button" onClick={onOpenHistory} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'rgba(var(--paper-rgb),.14)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
            결정 이력 보기
          </button>
          <button
            type="button"
            onClick={onNotifyRequester}
            disabled={!!snapshot.allDone.requesterNotifiedAt}
            style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer', opacity: snapshot.allDone.requesterNotifiedAt ? 0.5 : 1, display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <Icon d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9 M10.3 21a1.94 1.94 0 0 0 3.4 0" size={16} sw={2} />
            {snapshot.allDone.requesterNotifiedAt ? `회원사에게 Teams 알림 보냄 · ${snapshot.allDone.requesterNotifiedAt}` : '회원사에게 Teams 알림'}
          </button>
        </section>
      )}

      {halted && (
        <section className="e-pop" role="alert" style={{ background: 'var(--bFFFFFF)', border: '1.5px solid var(--f1D1D1F)', borderRadius: 20, padding: '20px 24px', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 16 }}>
          <span style={{ color: 'var(--f1D1D1F)' }}>
            <Icon d="M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M12 8v4 M12 16h.01" size={22} sw={1.9} />
          </span>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 17, fontWeight: 600 }}>{halted.title}</div>
            <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 2 }}>{halted.description}</div>
          </div>
          <button type="button" onClick={onResume} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
            이어서 하기
          </button>
        </section>
      )}

      <nav aria-label="파이프라인" style={{ display: 'flex', alignItems: 'stretch' }}>
        {STAGE_DEFS.map((def, i) => {
          const s = stages[i];
          const now = s.state === 'now';
          const run = s.state === 'run';
          const er = s.state === 'err';
          const done = s.state === 'done';
          const next = s.state === 'next';
          const locked = !!lockedStages?.includes(i);
          const delay = allDone ? `${(i * 0.12).toFixed(2)}s` : `${(i * 0.08).toFixed(2)}s`;
          const black = now || allDone;
          const nextState = stages[i + 1]?.state;
          const flowing = done && nextState !== 'next' && nextState !== 'err' && i < 6;
          const mute = black ? 'var(--fA1A1A6)' : 'var(--f6E6E73)';
          const foot = now
            ? s.nowCta ?? ''
            : run
              ? '실행 중'
              : er
                ? '오류 · 다시 실행 필요'
                : done
                  ? `완료${s.completedAt ? ` · ${s.completedAt}` : ''}`
                  : '대기 중';
          return (
            <span key={def.title} style={{ display: 'contents' }}>
              <button
                type="button"
                onClick={() => !locked && onOpenStage(i)}
                disabled={locked}
                title={locked ? '데이터 등록은 회원사가 하는 단계예요' : undefined}
                className={allDone ? 'e-tile e-fin' : now ? 'e-tile e-now' : 'e-tile'}
                style={{
                  opacity: locked ? 0.5 : 1,
                  animationDelay: delay,
                  font: 'inherit',
                  flex: '1 1 0',
                  minWidth: 0,
                  border: allDone ? '0' : next ? '1.5px dashed var(--fC7C7CC)' : now ? '0' : run || er ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)',
                  borderRadius: 20,
                  background: black ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)',
                  color: black ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)',
                  cursor: locked ? 'not-allowed' : 'pointer',
                  textAlign: 'left',
                  padding: '24px 20px 20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  minHeight: 330,
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ width: 52, height: 52, borderRadius: 14, background: black ? 'rgba(255,255,255,.12)' : er ? 'var(--f1D1D1F)' : 'var(--fF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <svg style={{ stroke: black || er ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)' }} width="26" height="26" viewBox="0 0 24 24" fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d={STAGE_ICON[def.key]} />
                    </svg>
                  </span>
                  <span style={{ fontSize: 13, color: mute }}>{def.who}</span>
                </span>
                <span style={{ fontSize: 17, fontWeight: 600, marginTop: 20 }}>{def.title}</span>
                <span style={{ display: 'flex', alignItems: 'baseline', gap: 5, marginTop: 4, whiteSpace: 'nowrap' }}>
                  <span style={{ fontSize: 40, fontWeight: 500, letterSpacing: -0.5, lineHeight: 1.1 }}>{s.big}</span>
                  <span style={{ fontSize: 17, color: mute }}>{s.unit}</span>
                </span>
                <span style={{ fontSize: 14, color: mute, marginTop: 2 }}>{s.caption || STAGE_IDLE_CAPTION[i]}</span>
                {s.agentLabel && (now || run) && (
                  <span style={{ marginTop: 10, alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 500, padding: '3px 9px', borderRadius: 999, background: now ? 'rgba(255,255,255,.14)' : 'var(--fF2F2F4)', color: now ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)' }}>
                    <span className="e-agdot" aria-hidden="true" />
                    {s.agentLabel} 에이전트
                  </span>
                )}
                <span
                  style={{
                    marginTop: 'auto',
                    paddingTop: 14,
                    borderTop: `1px solid ${black ? 'rgba(255,255,255,.16)' : 'var(--fF0F0F2)'}`,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 14,
                    fontWeight: now || er ? 600 : 500,
                    color: black ? 'var(--fFFFFFF)' : next ? 'var(--f6E6E73)' : 'var(--f1D1D1F)',
                  }}
                >
                  <Icon d={footIcon(s.state)} size={16} sw={2} className={run ? 'e-spin' : undefined} />
                  {foot}
                </span>
              </button>
              {i < 6 && (
                <span className="e-ln" aria-hidden="true" style={{ animationDelay: `${(0.3 + i * 0.08).toFixed(2)}s`, flex: 'none', width: 24, alignSelf: 'center', position: 'relative', height: 2, background: done || allDone ? 'var(--f1D1D1F)' : 'var(--fC7C7CC)' }}>
                  {(flowing || allDone) && <span className="e-dot" />}
                </span>
              )}
            </span>
          );
        })}
      </nav>
      {branch && <TargetBranch branch={branch} />}

      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr', gap: 20, marginTop: 32 }}>
        <section style={card}>
          <h2 style={{ margin: '0 0 16px', fontSize: 17, fontWeight: 600 }}>요약</h2>
          {snapshot && snapshot.kpi.length > 0 ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '18px 20px' }}>
              {snapshot.kpi.map((k) => (
                <div key={k.title} className="e-it">
                  <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{k.title}</div>
                  <div style={{ fontSize: 22, fontWeight: 500, marginTop: 2 }}>{k.value}</div>
                  <div style={{ height: 3, background: 'var(--fE5E5EA)', borderRadius: 2, overflow: 'hidden', marginTop: 8 }}>
                    <div className="e-bar" style={{ height: '100%', width: k.percent, background: 'var(--b1D1D1F)' }} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: 15, color: 'var(--f6E6E73)', padding: '12px 0' }}>자동 검사가 끝나면 적재·품질 수치가 여기에 표시돼요.</div>
          )}
        </section>

        <section style={card}>
          <h2 style={{ margin: '0 0 8px', fontSize: 17, fontWeight: 600 }}>최근 활동</h2>
          {snapshot && snapshot.activity.length > 0 ? (
            snapshot.activity.map((l) => (
              <div key={`${l.time}-${l.message}`} className="e-it" style={{ display: 'flex', gap: 12, padding: '9px 0', borderBottom: '1px solid var(--fF0F0F2)', fontSize: 14 }}>
                <span style={{ color: 'var(--f6E6E73)', width: 42, flex: 'none' }}>{l.time}</span>
                <span>{l.message}</span>
              </div>
            ))
          ) : (
            <div style={{ fontSize: 15, color: 'var(--f6E6E73)', padding: '12px 0' }}>아직 활동이 없어요.</div>
          )}
        </section>

        <section style={{ background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', borderRadius: 16, padding: '22px 24px', display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: 13, color: 'var(--fA1A1A6)' }}>지금 할 일</div>
          <div style={{ fontSize: 22, fontWeight: 600, marginTop: 6 }}>{todo.title}</div>
          <div style={{ fontSize: 15, color: 'var(--fA1A1A6)', margin: '4px 0 20px' }}>{todo.description}</div>
          {todo.ctaLabel && todo.targetStage !== undefined && (
            <button
              type="button"
              onClick={() => onOpenStage(todo.targetStage as number)}
              style={{ font: 'inherit', marginTop: 'auto', alignSelf: 'flex-start', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}
            >
              {todo.ctaLabel}
              <Icon d="M5 12h14 M12 5l7 7-7 7" size={16} sw={2} />
            </button>
          )}
        </section>
      </div>
    </div>
  );
}


const TABLE_ICON = 'M3 5h18v14H3z M3 10h18 M9 10v9';

/**
 * Bronze 적재 다음에서 갈라지는 분기. 7단계 타일과 같은 폭 체계(타일 7개 + 연결선 24px)를 써서
 * Bronze와 프로파일링 사이 연결선 아래로 선을 내리고, 프로파일링 칸 아래에 카드를 둔다.
 */
function TargetBranch({ branch }: { branch: TargetBranchInfo }) {
  const status = branch.confirmed ? '설계 완료' : branch.completedCount ? `완료된 Target ${branch.completedCount}개` : branch.columns ? `설계 중 · 컬럼 ${branch.columns}개` : '대기 중';
  const chosen = branch.bronzeNext === 'target';
  return (
    <div aria-label="Bronze 적재 다음 분기" className="maps-progress-target-branch" style={{ display: 'flex', alignItems: 'stretch', marginTop: 0 }}>
      {[0, 1].map(i => <span key={i} style={{ display: 'contents' }}><span style={{ flex: '1 1 0', minWidth: 0 }} />{i < 1 && <span style={{ width: 24, flex: 'none' }} />}</span>)}
      <span style={{ width: 24, flex: 'none', position: 'relative' }} aria-hidden="true">
        <span style={{ position: 'absolute', left: 11, top: -165, height: 165 + 112, width: 2, background: chosen ? 'var(--f1D1D1F)' : 'var(--fC7C7CC)' }} />
        <span style={{ position: 'absolute', left: 11, top: 110, width: 14, height: 2, background: chosen ? 'var(--f1D1D1F)' : 'var(--fC7C7CC)' }} />
      </span>
      <div style={{ flex: '5 1 96px', minWidth: 0, marginTop: 24, display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', columnGap: 20, alignItems: 'stretch' }}>
        <button type="button" onClick={branch.onOpen} className="e-tile" style={{ font: 'inherit', gridColumn: 'span 1', minWidth: 0, minHeight: 330, textAlign: 'left', cursor: 'pointer', borderRadius: 20, padding: '24px 20px 20px', background: branch.confirmed ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)', color: branch.confirmed ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', border: branch.confirmed ? '0' : branch.columns ? '1.5px solid var(--f1D1D1F)' : '1.5px dashed var(--fC7C7CC)', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ width: 52, height: 52, borderRadius: 14, background: branch.confirmed ? 'rgba(255,255,255,.12)' : 'var(--fF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg style={{ stroke: branch.confirmed ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)' }} width="22" height="22" viewBox="0 0 24 24" fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={TABLE_ICON} /></svg>
            </span>
            <span style={{ fontSize: 13, color: branch.confirmed ? 'var(--fA1A1A6)' : 'var(--f6E6E73)' }}>분기 · 수동</span>
          </span>
          <span style={{ fontSize: 13, color: branch.confirmed ? 'var(--fA1A1A6)' : 'var(--f6E6E73)', marginTop: 20 }}>표준화</span>
          <span style={{ fontSize: 17, fontWeight: 600 }}>Target 테이블 설계</span>
          <span style={{ marginTop: 'auto', paddingTop: 12, borderTop: `1px solid ${branch.confirmed ? 'rgba(255,255,255,.16)' : 'var(--fF0F0F2)'}`, display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 500 }}>
            <Icon d={branch.confirmed ? I_CHECK : branch.columns ? I_ARROW : I_CLOCK} size={16} sw={2} />{status}
          </span>
        </button>
        <div style={{ gridColumn: 'span 2', minWidth: 0, ...card, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 10, alignSelf: 'center' }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 600 }}>Bronze 적재 다음 단계</div>
            <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginTop: 2 }}>적재를 확인하면 어디로 갈지 정해요. 두 분기는 모두 끝나야 AI 매핑이 열려요.</div>
          </div>
          <div role="radiogroup" aria-label="Bronze 적재 다음 단계" style={{ display: 'flex', gap: 6, background: 'var(--bF2F2F4)', borderRadius: 12, padding: 4 }}>
            {([['profiling', '프로파일링 → DQ'], ['target', 'Target 테이블 설계']] as const).map(([key, label]) => {
              const on = branch.bronzeNext === key;
              return <button key={key} type="button" role="radio" aria-checked={on} disabled={!branch.onSetBronzeNext} onClick={() => branch.onSetBronzeNext?.(key)}
                style={{ font: 'inherit', flex: 1, minHeight: 40, borderRadius: 9, border: 0, fontSize: 13.5, fontWeight: on ? 600 : 500, background: on ? 'var(--b1D1D1F)' : 'transparent', color: on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', cursor: branch.onSetBronzeNext ? 'pointer' : 'not-allowed' }}>{label}</button>;
            })}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--f6E6E73)' }}>DQ가 끝나면 Source–Target 매핑 검토로 넘어가요.</div>
        </div>
      </div>
    </div>
  );
}
