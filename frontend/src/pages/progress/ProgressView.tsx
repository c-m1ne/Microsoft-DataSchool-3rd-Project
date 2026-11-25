// 2026-11-24(화) [시스템 연동 회원사는 업로드 대신 파이프라인으로 데이터를 가져와서] 데이터 등록 카드를 "연동 데이터 가져오기" 버튼으로 바꾸는 importStage 추가
// 2026-11-22(일) [양옆 카드가 위아래로 너무 길어 보여서] 단계 카드 · 타겟 설계 카드 최소 높이를 줄이고, 단계 이름 변경에 맞춰 안내 문구 수정
// 2026-11-22(일) [단계 상태가 아래 끝에 떨어져 있어 카드가 비어 보여서] 상태 줄을 카드 중간 아래로 올리고 진행 중 아이콘을 원 모양으로 수정
// 2026-11-22(일) [데이터 준비와 타겟 설계가 두 갈래로 합쳐지는 흐름이 한눈에 보이게] 7단계 타일 배치를 두 갈래 합류형(A안)으로 수정
// 2026-11-22(일) [용어를 한글 "타겟"으로 통일하려고] 화면 문구의 "Target 테이블"을 "타겟 테이블"로 수정
// 2026-11-04(수) [화면설계서 SCR-003 구현]로 7단계 타일 · 요약 · 최근 활동 · 지금 할 일 화면 추가
import type { CSSProperties } from 'react';
import type { ProgressSnapshot, StageInfo, StageState } from '../../data/types';
// 2026-11-18(수) [관리자가 처리할 회원사를 고르게] 제목 옆 회원사 선택 · 변경 버튼 아이콘 추가
// 2026-11-19(목) [관리자는 회원사가 하는 데이터 등록 단계로 갈 수 없어야 해서] 누를 수 없는 단계(lockedStages) 추가
import { UsersIcon } from '../../layout/icons';
import { I_ALERT, I_ARROW, I_CHECK, I_CLOCK, STAGE_DEFS, STAGE_ICON, STAGE_IDLE_CAPTION } from './stages';

export interface ImportStageInfo {
  state: 'now' | 'run' | 'err';
  caption: string;
  todo?: { title: string; description: string };
  onStart: () => void;
}

export interface TargetBranchInfo {
  columns: number;
  confirmed: boolean;
  completedCount?: number;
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
  // 2026-11-25(수) [적재 후 프로파일링 전에는 종료하면서 데이터도 지워야 해서] 종료 후 데이터 삭제 버튼 연결 추가
  onFinishDelete?: () => void;
  // 2026-11-23(월) [브론즈 적재를 관리자가 시작하게 바뀌어서] 선택한 회원사의 적재를 시작하는 버튼 연결 추가
  onStartBronze?: () => void;
  /** 누를 수 없는 단계 번호 (관리자 · 조회자는 0번 데이터 등록) */
  lockedStages?: number[];
  /** 시스템 연동 회원사를 골랐을 때 데이터 등록 카드를 가져오기 버튼으로 바꾼다 */
  importStage?: ImportStageInfo;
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

// 2026-11-22(일) [완료 · 대기처럼 진행 중도 원 모양으로 맞추려고] 원 테두리 위를 호가 도는 진행 중 아이콘 추가
function RunIcon({ size }: { size: number }) {
  return (
    <svg className="e-spin" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" opacity=".25" />
      <path d="M12 2a10 10 0 0 1 10 10" />
    </svg>
  );
}

function footIcon(state: StageState) {
  if (state === 'now') return I_ARROW;
  if (state === 'err') return I_ALERT;
  return state === 'done' ? I_CHECK : I_CLOCK;
}

export function ProgressView({ snapshot, branch, onOpenStage, onResume, onNotifyRequester, onOpenHistory, onPickMember, selectedCompany, onFinish, onFinishDelete, onStartBronze, lockedStages, importStage }: Props) {
  const stages = STAGE_DEFS.map((_, i) => snapshot?.stages[i] ?? IDLE_STAGE);
  if (importStage) stages[0] = { state: importStage.state, big: '—', unit: '', caption: importStage.caption, nowCta: '연동 데이터 가져오기' };
  const allDone = !!snapshot?.allDone;
  const halted = snapshot?.halted;
  // 2026-11-18(수) [용어를 회원사로 통일하고 선택한 회원사를 안내]하려고 기본 "지금 할 일" 문구를 선택 여부에 따라 나누도록 수정
  const picking = !!onPickMember;
  const todo: NonNullable<ProgressSnapshot['todo']> =
    snapshot?.todo ??
    importStage?.todo ??
    (picking && !selectedCompany
      ? { title: '처리할 회원사를 선택해 주세요', description: '파일을 업로드한 회원사를 위 버튼으로 골라요.' }
      : picking && selectedCompany
        ? { title: `${selectedCompany} 건을 처리하고 있어요`, description: '단계 카드를 눌러 이어서 진행해요' }
        : { title: '업로드를 기다리고 있어요', description: '회원사가 파일 업로드를 마치면 여기서 이어서 진행해요' });

  const tile = (i: number, style: CSSProperties, idleCaption?: string) => (
    <StageTile i={i} s={stages[i]} allDone={allDone} locked={!!lockedStages?.includes(i) && !(i === 0 && importStage)} caption={stages[i].caption || idleCaption || STAGE_IDLE_CAPTION[i]} onOpen={() => (i === 0 && importStage ? (importStage.state === 'run' ? undefined : importStage.onStart()) : onOpenStage(i))} style={style} />
  );

  return (
    <div className="e-in" style={{ maxWidth: 1360, margin: '0 auto', padding: '40px 40px 48px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, margin: '0 0 24px' }}>
        <h1 style={{ margin: 0, fontSize: 28, fontWeight: 600, letterSpacing: -0.3 }}>마이그레이션 진행 현황</h1>
        {onPickMember && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {onStartBronze && (
            <button type="button" onClick={onStartBronze} style={{ font: 'inherit', minHeight: 44, padding: '0 20px', borderRadius: 22, fontSize: 14, fontWeight: 600, cursor: 'pointer', border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>
              브론즈 적재 시작
            </button>
          )}
          {onFinishDelete && (
            <button type="button" onClick={onFinishDelete} style={{ font: 'inherit', minHeight: 44, padding: '0 20px', borderRadius: 22, fontSize: 14, fontWeight: 600, cursor: 'pointer', border: 0, background: 'var(--bE8E8ED)', color: 'var(--danger)' }}>
              종료 후 데이터 삭제
            </button>
          )}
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

      {branch && (
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderRadius: 999, background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', fontSize: 13.5, color: 'var(--f3A3A3C)', margin: '0 0 20px' }}>
          <Icon d={LOCK_ICON} size={15} sw={2} />
          AI 매핑은 데이터 준비(프로파일링 리뷰와 실버 테이블 적재)와 타겟 테이블 설계가 모두 끝나야 열려요
        </div>
      )}
      {branch ? (
        <nav aria-label="파이프라인" className="maps-progress-flow" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 24px minmax(0,1fr) 28px minmax(0,3.45fr) 28px minmax(0,1fr) 24px minmax(0,1fr)', rowGap: 14, alignItems: 'stretch' }}>
          {tile(0, { gridColumn: 1, gridRow: '1 / span 2' })}
          <Conn i={0} stages={stages} allDone={allDone} style={{ gridColumn: 2, gridRow: '1 / span 2', width: '100%' }} />
          {tile(1, { gridColumn: 3, gridRow: '1 / span 2' })}
          <span className="maps-progress-conn" aria-hidden="true" style={{ gridColumn: 4, gridRow: '1 / span 2', alignSelf: 'center', width: 14, height: 2, background: lineColor(stages[1].state === 'done' || allDone) }} />
          <span className="maps-progress-conn" style={{ gridColumn: 4, gridRow: 1, display: 'block', position: 'relative' }}><Bracket side="fork" row={1} on={stages[1].state === 'done' || allDone} /></span>
          <span className="maps-progress-conn" style={{ gridColumn: 4, gridRow: 2, display: 'block', position: 'relative' }}><Bracket side="fork" row={2} on={stages[1].state === 'done' || allDone} /></span>

          <section aria-label="데이터 준비" style={{ ...lane, gridColumn: 5, gridRow: 1 }}>
            <LaneTitle title="데이터 준비" note="자동 분석과 검사 후 결과를 확인하고, 실버 테이블 적재에서 승인 · 반영해요" />
            <div className="maps-progress-lane-row" style={{ display: 'flex', alignItems: 'stretch', flex: 1 }}>
              {tile(2, { flex: '1 1 0' })}
              <Conn i={2} stages={stages} allDone={allDone} />
              {tile(3, { flex: '1 1 0' })}
              <Conn i={3} stages={stages} allDone={allDone} />
              {tile(4, { flex: '1 1 0' })}
            </div>
          </section>
          <section aria-label="타겟 설계" style={{ ...lane, gridColumn: 5, gridRow: 2 }}>
            <LaneTitle title="타겟 설계" note="데이터 준비와 별개로 진행해요" />
            <TargetCard branch={branch} />
          </section>

          <span className="maps-progress-conn" style={{ gridColumn: 6, gridRow: 1, display: 'block', position: 'relative' }}><Bracket side="join" row={1} on={stages[4].state === 'done' || allDone} /></span>
          <span className="maps-progress-conn" style={{ gridColumn: 6, gridRow: 2, display: 'block', position: 'relative' }}><Bracket side="join" row={2} on={branch.confirmed} /></span>
          <span className="maps-progress-conn" aria-hidden="true" style={{ gridColumn: 6, gridRow: '1 / span 2', alignSelf: 'center', justifySelf: 'end', width: 14, height: 2, background: lineColor((stages[4].state === 'done' && branch.confirmed) || allDone) }} />
          {tile(5, { gridColumn: 7, gridRow: '1 / span 2' }, '데이터 준비와 타겟 테이블 설계가 모두 끝나야 열려요')}
          <Conn i={5} stages={stages} allDone={allDone} style={{ gridColumn: 8, gridRow: '1 / span 2', width: '100%' }} />
          {tile(6, { gridColumn: 9, gridRow: '1 / span 2' })}
        </nav>
      ) : (
        <nav aria-label="파이프라인" style={{ display: 'flex', alignItems: 'stretch' }}>
          {STAGE_DEFS.map((def, i) => (
            <span key={def.title} style={{ display: 'contents' }}>
              {tile(i, { flex: '1 1 0' })}
              {i < 6 && <Conn i={i} stages={stages} allDone={allDone} />}
            </span>
          ))}
        </nav>
      )}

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
const LOCK_ICON = 'M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4';

const lineColor = (on: boolean) => (on ? 'var(--f1D1D1F)' : 'var(--fC7C7CC)');

const lane: CSSProperties = {
  background: 'rgba(var(--paper-rgb),.55)',
  border: '1px solid var(--fE5E5EA)',
  borderRadius: 24,
  padding: 12,
  display: 'flex',
  flexDirection: 'column',
  minWidth: 0,
};

function LaneTitle({ title, note }: { title: string; note: string }) {
  return (
    <div style={{ height: 28, display: 'flex', alignItems: 'center', gap: 8, padding: '0 4px', fontSize: 13 }}>
      <span style={{ fontWeight: 600 }}>{title}</span>
      <span style={{ color: 'var(--f6E6E73)' }}>{note}</span>
    </div>
  );
}

// 2026-11-23(월) [연결선 시작에 점이 남아 보여서] 선 위를 지나가던 점을 지우고 선만 남기도록 수정
function Conn({ i, stages, allDone, style }: { i: number; stages: StageInfo[]; allDone: boolean; style?: CSSProperties }) {
  const done = stages[i].state === 'done';
  return (
    <span className="e-ln maps-progress-conn" aria-hidden="true" style={{ animationDelay: `${(0.3 + i * 0.08).toFixed(2)}s`, flex: 'none', width: 24, alignSelf: 'center', position: 'relative', height: 2, background: lineColor(done || allDone), ...style }} />
  );
}

/** 갈라지는(fork) · 합쳐지는(join) 줄기. 줄 높이는 칸 제목 28px의 절반(14px)만큼 아래, 곧 카드 중앙에 맞춘다 */
function Bracket({ side, row, on }: { side: 'fork' | 'join'; row: 1 | 2; on: boolean }) {
  const c = lineColor(on);
  const y = 'calc(50% + 13px)';
  const x: CSSProperties = side === 'fork' ? { left: 13 } : { right: 13 };
  const trunk: CSSProperties = row === 1 ? { top: y, bottom: -7 } : { top: -7, height: 'calc(50% + 22px)' };
  const stub: CSSProperties = side === 'fork' ? { left: 13, right: 0 } : { left: 0, right: 13 };
  return (
    <span aria-hidden="true" style={{ position: 'absolute', inset: 0 }}>
      <span style={{ position: 'absolute', width: 2, background: c, ...x, ...trunk }} />
      <span style={{ position: 'absolute', height: 2, top: y, background: c, ...stub }} />
    </span>
  );
}

interface TileProps {
  i: number;
  s: StageInfo;
  allDone: boolean;
  locked: boolean;
  caption: string;
  onOpen: () => void;
  style?: CSSProperties;
}

function StageTile({ i, s, allDone, locked, caption, onOpen, style }: TileProps) {
  const def = STAGE_DEFS[i];
  const now = s.state === 'now';
  const run = s.state === 'run';
  const er = s.state === 'err';
  const done = s.state === 'done';
  const next = s.state === 'next';
  const delay = allDone ? `${(i * 0.12).toFixed(2)}s` : `${(i * 0.08).toFixed(2)}s`;
  // 2026-11-22(일) [가운데 묶음 카드는 상태 줄이 같은 높이에 맞춰져야 해서] 위아래로 늘어나는 양옆 카드만 상태 줄을 올린다
  const lift = style?.gridRow !== undefined;
  // 2026-11-23(월) [적재 중인 단계가 흰 카드로 보여 눈에 띄지 않아서] 실행 중인 단계도 지금 할 일처럼 검정으로 채우도록 수정
  const black = now || run || allDone;
  const mute = black ? 'var(--fA1A1A6)' : 'var(--f6E6E73)';
  const foot = now ? s.nowCta ?? '' : run ? '실행 중' : er ? '오류 · 다시 실행 필요' : done ? `완료${s.completedAt ? ` · ${s.completedAt}` : ''}` : '대기 중';
  return (
    <button
      type="button"
      onClick={() => !locked && onOpen()}
      disabled={locked}
      title={locked ? '데이터 등록은 회원사가 하는 단계예요' : undefined}
      className={allDone ? 'e-tile e-fin' : now ? 'e-tile e-now' : 'e-tile'}
      style={{
        opacity: locked ? 0.5 : 1,
        animationDelay: delay,
        font: 'inherit',
        minWidth: 0,
        border: allDone ? '0' : next ? '1.5px dashed var(--fC7C7CC)' : now || run ? '0' : er || done ? '2px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)',
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 20,
        background: black ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)',
        color: black ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)',
        cursor: locked ? 'not-allowed' : 'pointer',
        textAlign: 'left',
        padding: '18px 18px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        minHeight: 220,
        ...style,
      }}
    >
      {done && !allDone && (
        <svg style={{ position: 'absolute', right: -6, top: 70, opacity: 0.09, stroke: 'var(--f1D1D1F)', pointerEvents: 'none' }} width="150" height="150" viewBox="0 0 24 24" fill="none" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      )}
      <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ width: 46, height: 46, borderRadius: 13, background: black ? 'rgba(255,255,255,.12)' : er ? 'var(--f1D1D1F)' : 'var(--fF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <svg style={{ stroke: black || er ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)' }} width="24" height="24" viewBox="0 0 24 24" fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={STAGE_ICON[def.key]} />
          </svg>
        </span>
        <span style={{ fontSize: 13, color: mute }}>{def.who}</span>
      </span>
      <span style={{ fontSize: 17, fontWeight: 600, marginTop: 12, wordBreak: 'keep-all' }}>{def.title}</span>
      <span style={{ display: 'flex', alignItems: 'baseline', gap: 5, marginTop: 4, whiteSpace: 'nowrap' }}>
        <span style={{ fontSize: 36, fontWeight: 500, letterSpacing: -0.5, lineHeight: 1.1 }}>{s.big}</span>
        <span style={{ fontSize: 17, color: mute }}>{s.unit}</span>
      </span>
      <span style={{ fontSize: 14, color: mute, marginTop: 2, wordBreak: 'keep-all' }}>{caption}</span>
      {s.agentLabel && (now || run) && (
        <span style={{ marginTop: 10, alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 500, padding: '3px 9px', borderRadius: 999, background: black ? 'rgba(255,255,255,.14)' : 'var(--fF2F2F4)', color: black ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)' }}>
          <span className="e-agdot" aria-hidden="true" />
          {s.agentLabel} 에이전트
        </span>
      )}
      {/* 2026-11-22(일) [카드가 위아래로 늘어나도 상태가 맨 아래로 떨어지지 않게] 상태 줄 위아래에 여백을 나눠 중간 아래에 둔다 */}
      <span aria-hidden="true" style={{ flexGrow: 1 }} />
      {/* 2026-11-23(월) [완료 · 진행 중 · 진행 전을 박스에서 바로 구분하려고] 목업 3안대로 진행 바와 완료 배경 체크 추가 */}
      <span aria-hidden="true" style={{ position: 'relative', display: 'block', height: 8, borderRadius: 4, marginTop: lift ? 12 : 8, overflow: 'hidden', background: black ? 'rgba(255,255,255,.2)' : next ? 'transparent' : 'var(--bE8E8ED)', border: next ? '1.5px dashed var(--fC7C7CC)' : 0, boxSizing: 'border-box' }}>
        {(done || allDone) && <span style={{ position: 'absolute', inset: 0, borderRadius: 4, background: black ? 'var(--fFFFFFF)' : 'var(--b1D1D1F)' }} />}
        {(now || run) && <span className="e-mv" style={{ background: black ? 'var(--fFFFFFF)' : 'var(--b1D1D1F)' }} />}
      </span>
      <span
        style={{
          marginTop: 12,
          paddingTop: 12,
          borderTop: `1px solid ${black ? 'rgba(255,255,255,.16)' : 'var(--fF0F0F2)'}`,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 14,
          fontWeight: now || er ? 600 : 500,
          color: black ? 'var(--fFFFFFF)' : next ? 'var(--f6E6E73)' : 'var(--f1D1D1F)',
        }}
      >
        {run ? <RunIcon size={16} /> : <Icon d={footIcon(s.state)} size={16} sw={2} />}
        {foot}
      </span>
      <span aria-hidden="true" style={{ flexGrow: lift ? 0.8 : 0 }} />
    </button>
  );
}

function TargetCard({ branch }: { branch: TargetBranchInfo }) {
  const status = branch.confirmed ? '설계 완료' : branch.completedCount ? `완료된 타겟 ${branch.completedCount}개` : branch.columns ? `설계 중 · 컬럼 ${branch.columns}개` : '대기 중';
  const action = branch.confirmed ? '설계 보기' : branch.columns ? '이어서 설계하기' : '설계 시작하기';
  const dark = branch.confirmed;
  return (
    <button
      type="button"
      onClick={branch.onOpen}
      className="e-tile"
      style={{ font: 'inherit', flex: 1, minHeight: 64, textAlign: 'left', cursor: 'pointer', borderRadius: 20, padding: '0 22px', display: 'flex', alignItems: 'center', gap: 16, background: dark ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)', color: dark ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', border: dark ? '0' : branch.columns ? '1.5px solid var(--f1D1D1F)' : '1.5px dashed var(--fC7C7CC)' }}
    >
      <span style={{ width: 44, height: 44, borderRadius: 12, background: dark ? 'rgba(255,255,255,.12)' : 'var(--fF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
        <svg style={{ stroke: dark ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)' }} width="22" height="22" viewBox="0 0 24 24" fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={TABLE_ICON} /></svg>
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 17, fontWeight: 600 }}>타겟 테이블 설계</span>
        <span style={{ display: 'block', fontSize: 14, color: dark ? 'var(--fA1A1A6)' : 'var(--f6E6E73)', marginTop: 2 }}>{status}</span>
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 500, whiteSpace: 'nowrap' }}>
        {action}
        <Icon d={I_ARROW} size={16} sw={2} />
      </span>
    </button>
  );
}
