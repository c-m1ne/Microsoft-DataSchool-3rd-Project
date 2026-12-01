// 2026-12-01(화) [성과 발표회 카드를 내부 소식으로 바꾸고 일정 · 장소를 넣어 달라는 요청]으로 카드 제목을 내부 소식으로 바꾸고 사진 위에 일정과 장소 추가(사진 아래 응원 문구는 유지)
// 2026-12-01(화) [사진을 가로로 긴 사진으로 바꾸고 범례를 오른쪽에 고정해 달라는 요청]으로 overview일 때 요약 카드 기준 폭 340px, 성과 발표회 카드는 남는 폭을 더 가져가고 사진을 카드 폭에 맞춰 위에, 문구를 아래 한 줄로 수정
// 2026-12-01(화) [요약 카드에 전체 데이터 표준 적용률을 보여 달라는 요청]으로 overview가 있을 때 요약 카드의 제목 · 부제 · 내용을 표준 적용률(발표용 고정값)로 교체
// 2026-12-01(화) [문구를 화이팅~~!으로 바꾸고 사진이 잘려서 나온다는 요청]으로 성과 발표회 카드의 사진을 자르지 않고 전체가 보이게, 문구는 사진 옆으로 수정
// 2026-12-01(화) [성과 발표회에 맞춰 회원사를 고르기 전 화면의 최근 활동 카드를 팀 응원 카드로 바꿔 달라는 요청]으로 overview가 있을 때 카드 이름 · 문구 · 사진 교체
// 2026-12-01(화) [회원사를 고르기 전에는 전체 회원사 진행 현황을 보여 달라는 요청]으로 단계 카드 격자 대신 넣을 화면(overview) 연결 추가
// 2026-11-29(일) ["단계 카드를 눌러 이어서 진행해요" 안내를 빼 달라는 요청]으로 처리 중 안내의 설명 문구 삭제, 설명이 없으면 줄을 그리지 않도록 수정
// 2026-11-28(토) [처리할 일을 요약 · 최근 활동 옆으로 옮겨 달라는 요청]으로 처리할 일 막대를 요약 · 최근 활동과 같은 크기의 카드로 바꿔 세 카드를 한 줄에 배치
// 2026-11-27(금) [브랜드 모드에서 완료 표시 색도 모드별로 바뀌게] 현재 단계 위의 완료 글자색을 --accent-on으로 수정
// 2026-11-27(금) [브랜드 모드에서 진행된 단계를 연한 오렌지로 보이게 하려고] 완료 카드의 배경 · 테두리 · 막대 · 연결선 · 모서리 표시를 --done 계열 색으로 수정
// 2026-11-27(금) [잠긴 AI 매핑 카드를 빨간색이 아니라 회색으로 보이게 해 달라는 요청]으로 잠김 표시 색을 빨강에서 회색으로 수정
// 2026-11-26(목) [회원사 진행 상황도 관리자 메인과 같은 워크플로를 보여 달라는 요청]으로 단계 카드 격자를 StageFlow로 빼고 누를 수 없는 읽기 전용(readOnly)과 하단 문구 바꾸기(footText) 추가
// 2026-11-26(목) [잠긴 AI 매핑 카드를 완료 카드처럼 빨간색으로 보이게 해 달라는 요청]으로 잠김 표시 색을 빨강으로 수정
// 2026-11-26(목) [타겟 모델 설계를 프로파일링 · 실버 아래 두 번째 줄로 옮기고 AI 매핑을 잠가 달라는 요청]으로 단계 카드를 6칸 2줄(작은 카드 + 전체 높이 카드)로 바꾸고 AI 매핑 잠금 표시 추가
// 2026-11-25(수) [목업과 같게 해 달라는 요청]으로 단계 카드를 목업의 7칸 한 줄(프로파일링 하나, 타겟 모델 설계 포함, 완료 ✓ 표시)과 처리할 일 막대로 수정하고 모서리를 줄임
// 2026-11-24(화) [시스템 연동 회원사는 업로드 대신 파이프라인으로 데이터를 가져와서] 데이터 등록 카드를 "연동 데이터 가져오기" 버튼으로 바꾸는 importStage 추가
// 2026-11-22(일) [양옆 카드가 위아래로 너무 길어 보여서] 단계 카드 · 타겟 설계 카드 최소 높이를 줄이고, 단계 이름 변경에 맞춰 안내 문구 수정
// 2026-11-22(일) [단계 상태가 아래 끝에 떨어져 있어 카드가 비어 보여서] 상태 줄을 카드 중간 아래로 올리고 진행 중 아이콘을 원 모양으로 수정
// 2026-11-22(일) [데이터 준비와 타겟 설계가 두 갈래로 합쳐지는 흐름이 한눈에 보이게] 7단계 타일 배치를 두 갈래 합류형(A안)으로 수정
// 2026-11-22(일) [용어를 한글 "타겟"으로 통일하려고] 화면 문구의 "Target 테이블"을 "타겟 테이블"로 수정
// 2026-11-04(수) [화면설계서 SCR-003 구현]로 7단계 타일 · 요약 · 최근 활동 · 지금 할 일 화면 추가
import type { CSSProperties, ReactNode } from 'react';
import type { ProgressSnapshot, StageInfo, StageState } from '../../data/types';
import teamPhoto from '../../assets/team-photo.jpg';
import { StandardRate } from './StandardRate';
// 2026-11-18(수) [관리자가 처리할 회원사를 고르게] 제목 옆 회원사 선택 · 변경 버튼 아이콘 추가
// 2026-11-19(목) [관리자는 회원사가 하는 데이터 등록 단계로 갈 수 없어야 해서] 누를 수 없는 단계(lockedStages) 추가
import { mergeStates, WORK_ITEMS } from '../../layout/workArea';
import { I_ALERT, I_ARROW, I_CHECK, I_CLOCK, STAGE_IDLE_CAPTION } from './stages';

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
  // 2026-11-27(금) [프로파일링 이후 나갔다가 다시 이어서 하려고] 건을 닫지 않고 저장하고 나가는 버튼 동작 추가
  onSaveExit?: () => void;
  // 2026-11-25(수) [적재 후 프로파일링 전에는 종료하면서 데이터도 지워야 해서] 종료 후 데이터 삭제 버튼 연결 추가
  onFinishDelete?: () => void;
  // 2026-11-23(월) [브론즈 적재를 관리자가 시작하게 바뀌어서] 선택한 회원사의 적재를 시작하는 버튼 연결 추가
  onStartBronze?: () => void;
  /** 누를 수 없는 단계 번호 (관리자 · 조회자는 0번 데이터 등록) */
  lockedStages?: number[];
  /** 시스템 연동 회원사를 골랐을 때 데이터 등록 카드를 가져오기 버튼으로 바꾼다 */
  importStage?: ImportStageInfo;
  /** AI 매핑 잠금. 실버 테이블 적재와 타겟 설계가 끝나기 전에는 locked. 잠금을 적용하지 않는 상황이면 넘기지 않는다 */
  mappingLock?: { locked: boolean; hint: string };
  /** 있으면 단계 카드 격자 대신 이것을 보여 준다 (회원사를 고르기 전의 전체 회원사 현황) */
  overview?: ReactNode;
}

const IDLE_STAGE: StageInfo = { state: 'next', big: '—', unit: '', caption: '' };

// 2026-11-26(목) [두 줄 배치에서도 전체 높이를 맞추려고] 작은 카드 높이 두 개와 줄 간격이 전체 높이 카드 하나와 같게 정함
const SM_H = 112;
const ROW_GAP = 16;
const COL_GAP = 28;
/** 6칸 2줄: 프로파일링 · 실버는 윗줄, 타겟 모델 설계는 그 아래 두 칸, 나머지는 전체 높이 */
const LAYOUT: { col: string; row: string; compact: boolean }[] = [
  { col: '1', row: '1 / 3', compact: false },
  { col: '2', row: '1 / 3', compact: false },
  { col: '3', row: '1', compact: true },
  { col: '4', row: '1', compact: true },
  { col: '3 / 5', row: '2', compact: true },
  { col: '5', row: '1 / 3', compact: false },
  { col: '6', row: '1 / 3', compact: false },
];
const MID1 = SM_H / 2;
const MID2 = SM_H + ROW_GAP + SM_H / 2;
/** 카드를 잇는 선: 앞 카드(from) 오른쪽에서 뒤 카드(to) 왼쪽 가장자리(top)로 */
const LINKS: { from: number; to: number; top: number | string }[] = [
  { from: 0, to: 1, top: '50%' },
  { from: 1, to: 2, top: '50%' },
  { from: 1, to: 4, top: '50%' },
  { from: 2, to: 3, top: '50%' },
  { from: 3, to: 5, top: MID1 },
  { from: 4, to: 5, top: MID2 },
  { from: 5, to: 6, top: '50%' },
];

const card: CSSProperties = {
  background: 'var(--bFFFFFF)',
  border: '1px solid var(--fE5E5EA)',
  borderRadius: 4,
  padding: '24px',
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
  return state === 'done' ? 'M20 6L9 17l-5-5' : I_CLOCK;
}

export function ProgressView({ snapshot, branch, onOpenStage, onResume, onNotifyRequester, onOpenHistory, onPickMember, selectedCompany, onFinish, onSaveExit, onFinishDelete, onStartBronze, lockedStages, importStage, mappingLock, overview }: Props) {
  const stages: StageInfo[] = [0, 1, 2, 3, 4, 5, 6].map((i) => snapshot?.stages[i] ?? IDLE_STAGE);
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
        ? { title: `${selectedCompany} 건을 처리하고 있어요`, description: '' }
        : { title: '업로드를 기다리고 있어요', description: '회원사가 파일 업로드를 마치면 여기서 이어서 진행해요' });

  // 목업의 7칸: 등록, 브론즈, 프로파일링(프로파일링 + 리뷰), 실버, 타겟 모델 설계, AI 매핑, 골드
  const profState = mergeStates([stages[2].state, stages[3].state]);
  const aiStarted = stages[5].state === 'run' || stages[5].state === 'done' || stages[5].state === 'err';
  const targetState: StageState = branch?.confirmed || aiStarted ? 'done' : (branch?.columns ?? 0) > 0 || stages[4].state === 'done' ? 'now' : 'next';
  const profInfo: StageInfo = { ...stages[2], state: profState, caption: stages[2].caption || stages[3].caption, nowCta: (stages[2].state === 'done' ? stages[3].nowCta : stages[2].nowCta) ?? stages[2].nowCta ?? stages[3].nowCta };
  const targetInfo: StageInfo = {
    state: targetState,
    big: branch?.columns ? String(branch.columns) : '—',
    unit: branch?.columns ? '개 컬럼' : '',
    caption: '옮겨 갈 타겟 테이블 구조를 설계해요',
    nowCta: branch?.confirmed ? '설계 보기' : branch?.columns ? '이어서 설계하기' : '설계하기',
  };
  // 2026-11-26(목) [AI 매핑이 열리면 바로 시작할 수 있게] 열렸는데 아직 대기면 지금 할 일로 보이도록 추가
  const aiInfo: StageInfo = mappingLock && !mappingLock.locked && stages[5].state === 'next' ? { ...stages[5], state: 'now', nowCta: 'AI 매핑 열기' } : stages[5];
  const tiles: FlowTile[] = [
    { info: stages[0], caption: stages[0].caption || STAGE_IDLE_CAPTION[0], agent: false, locked: !!lockedStages?.includes(0) && !importStage, open: () => (importStage ? (importStage.state === 'run' ? undefined : importStage.onStart()) : onOpenStage(0)) },
    { info: stages[1], caption: stages[1].caption || STAGE_IDLE_CAPTION[1], agent: false, locked: !!lockedStages?.includes(1), open: () => onOpenStage(1) },
    { info: profInfo, caption: profInfo.caption || '컬럼 특성과 DQ를 검사하고 결과를 확인해요', agent: true, locked: false, open: () => onOpenStage(stages[2].state === 'done' ? 3 : 2) },
    { info: stages[4], caption: stages[4].caption || '정제된 테이블로 적재해요', agent: false, locked: false, open: () => onOpenStage(4) },
    { info: targetInfo, caption: targetInfo.caption, agent: false, locked: !branch, open: () => branch?.onOpen() },
    { info: aiInfo, caption: mappingLock?.locked ? '실버 적재와 타겟 설계가 끝나면 열려요' : aiInfo.caption || '타깃 구조에 맞춰 매핑해요', agent: true, locked: !!mappingLock?.locked, lockLabel: mappingLock?.locked ? mappingLock.hint : undefined, open: () => onOpenStage(5) },
    { info: stages[6], caption: stages[6].caption || STAGE_IDLE_CAPTION[6], agent: false, locked: false, open: () => onOpenStage(6) },
  ];
  const btn: CSSProperties = { font: 'inherit', height: 32, padding: '0 14px', borderRadius: 2, fontSize: 13, fontWeight: 500, cursor: 'pointer', border: 0 };

  return (
    <div className="e-in" style={{ padding: '32px 40px 48px', display: 'flex', flexDirection: 'column', gap: 28, minWidth: 0 }}>
      <section>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 16 }}>
          <h1 style={{ flex: '1 1 320px', margin: 0, fontSize: 24, lineHeight: 1.3, fontWeight: 600 }}>마이그레이션 워크플로</h1>
          {onStartBronze && (
            <button type="button" onClick={onStartBronze} style={{ ...btn, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>
              브론즈 적재 시작
            </button>
          )}
          {onFinishDelete && (
            <button type="button" onClick={onFinishDelete} style={{ ...btn, background: 'var(--bE8E8ED)', color: 'var(--danger)' }}>
              종료 후 데이터 삭제
            </button>
          )}
          {/* 2026-11-27(금) [프로파일링 이후 나갔다가 다시 이어서 하려고] 종료하기를 건을 닫지 않는 저장하고 나가기로 바꾸고, 완전한 종료는 모든 단계를 마친 뒤에만 보이도록 수정 */}
          {onSaveExit && (
            <button type="button" onClick={onSaveExit} style={onFinishDelete || onFinish ? { ...btn, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)' } : { ...btn, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>
              저장하고 나가기
            </button>
          )}
          {onFinish && (
            <button type="button" onClick={onFinish} style={{ ...btn, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>
              마이그레이션 종료
            </button>
          )}
          {onPickMember && (
            <button type="button" onClick={onPickMember} aria-haspopup="dialog" style={{ ...btn, height: 36, padding: '0 16px', fontSize: 14, fontWeight: 400, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
              {selectedCompany ? '처리할 회원사 변경' : '처리할 회원사 선택'}
              <Icon d="M6 9l6 6 6-6" size={12} sw={2} />
            </button>
          )}
        </div>

        {allDone && snapshot?.allDone && (
          <section className="e-pop" aria-live="polite" style={{ marginTop: 14, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', borderRadius: 4, padding: '16px 20px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
            <Icon d={I_CHECK} size={28} sw={1.75} />
            <div style={{ flex: '1 1 280px', minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 600 }}>마이그레이션을 모두 마쳤어요</div>
              <div style={{ fontSize: 13, color: 'var(--fA1A1A6)', marginTop: 2 }}>{snapshot.allDone.summary}</div>
            </div>
            <button type="button" onClick={onOpenHistory} style={{ ...btn, height: 36, background: 'rgba(var(--paper-rgb),.14)', color: 'var(--fFFFFFF)' }}>
              결정 이력 보기
            </button>
            <button type="button" onClick={onNotifyRequester} disabled={!!snapshot.allDone.requesterNotifiedAt} style={{ ...btn, height: 36, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', opacity: snapshot.allDone.requesterNotifiedAt ? 0.5 : 1, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Icon d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9 M10.3 21a1.94 1.94 0 0 0 3.4 0" size={16} sw={2} />
              {snapshot.allDone.requesterNotifiedAt ? `회원사에게 Teams 알림 보냄 · ${snapshot.allDone.requesterNotifiedAt}` : '회원사에게 Teams 알림'}
            </button>
          </section>
        )}

        {halted && (
          <section className="e-pop" role="alert" style={{ marginTop: 14, background: 'var(--bFFFFFF)', border: '1.5px solid var(--f1D1D1F)', borderRadius: 4, padding: '14px 20px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
            <Icon d={I_ALERT} size={22} sw={1.9} />
            <div style={{ flex: '1 1 280px', minWidth: 0 }}>
              <div style={{ fontSize: 15, fontWeight: 600 }}>{halted.title}</div>
              <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginTop: 2 }}>{halted.description}</div>
            </div>
            <button type="button" onClick={onResume} style={{ ...btn, height: 36, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>
              이어서 하기
            </button>
          </section>
        )}

        {overview ?? <StageFlow tiles={tiles} allDone={allDone} />}
      </section>

      <section style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'stretch' }}>
        <div style={{ ...card, flex: overview ? '1 1 340px' : '1 1 280px', minWidth: 0, minHeight: 148, display: 'flex', flexDirection: 'column', gap: 22 }}>
          {overview ? (
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>전체 데이터 표준 적용률</h2>
              <p style={{ margin: '3px 0 0', fontSize: 13, color: 'var(--f6E6E73)' }}>전체 확정 타겟 컬럼 기준</p>
            </div>
          ) : (
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>요약</h2>
          )}
          {overview ? (
            <StandardRate />
          ) : snapshot && snapshot.kpi.length > 0 ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '18px 20px' }}>
              {snapshot.kpi.map((k) => (
                <div key={k.title} className="e-it">
                  <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{k.title}</div>
                  <div style={{ fontSize: 22, fontWeight: 500, marginTop: 2 }}>{k.value}</div>
                  <div style={{ height: 3, background: 'var(--fE5E5EA)', overflow: 'hidden', marginTop: 8 }}>
                    <div className="e-bar" style={{ height: '100%', width: k.percent, background: 'var(--b1D1D1F)' }} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p style={{ margin: 0, fontSize: 14, color: 'var(--f6E6E73)', lineHeight: 1.6 }}>자동 검사가 끝나면 적재·품질 수치가 여기에 표시돼요.</p>
          )}
        </div>
        {overview ? (
          <div style={{ ...card, flex: '3 1 280px', minWidth: 0, minHeight: 148, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>내부 소식</h2>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 20 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 18, fontWeight: 500, lineHeight: 1.5, color: 'var(--f424245)' }}>
                <div>일정 : 2026.12.02 성과 공유회</div>
                <div>장소 : 공덕 서울창업허브 2F 네트워크존</div>
              </div>
              <img src={teamPhoto} alt="MAPS 4팀 단체 사진" style={{ width: '100%', height: 'auto', borderRadius: 4, display: 'block' }} />
              <div style={{ fontSize: 30, fontWeight: 800, lineHeight: 1.3, letterSpacing: -0.5, color: 'var(--f1D1D1F)' }}>
                MAPS 4팀 화이팅~~!
              </div>
            </div>
          </div>
        ) : (
        <div style={{ ...card, flex: '1 1 280px', minWidth: 0, minHeight: 148, display: 'flex', flexDirection: 'column', gap: 22 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>최근 활동</h2>
          {snapshot && snapshot.activity.length > 0 ? (
            <div>
              {snapshot.activity.map((l) => (
                <div key={`${l.time}-${l.message}`} className="e-it" style={{ display: 'flex', gap: 12, padding: '9px 0', borderBottom: '1px solid var(--fF0F0F2)', fontSize: 14 }}>
                  <span style={{ color: 'var(--f6E6E73)', width: 42, flex: 'none' }}>{l.time}</span>
                  <span>{l.message}</span>
                </div>
              ))}
            </div>
          ) : (
            <p style={{ margin: 0, fontSize: 14, color: 'var(--f6E6E73)', lineHeight: 1.6 }}>아직 활동이 없어요.</p>
          )}
        </div>
        )}
        <div style={{ ...card, flex: '1 1 280px', minWidth: 0, minHeight: 148, display: 'flex', flexDirection: 'column', gap: 22, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', border: 0 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>처리할 일</h2>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
            <span style={{ width: 40, height: 40, borderRadius: 4, border: '1px solid rgba(255,255,255,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
              <Icon d="M5 12h14 M13 6l6 6-6 6" size={20} sw={1.8} />
            </span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 15 }}>{todo.title}</div>
              {todo.description && <div style={{ marginTop: 2, fontSize: 13, opacity: 0.72 }}>{todo.description}</div>}
            </div>
          </div>
          {todo.ctaLabel && todo.targetStage !== undefined && (
            <button type="button" onClick={() => onOpenStage(todo.targetStage as number)} style={{ ...btn, alignSelf: 'flex-start', height: 36, padding: '0 18px', fontSize: 14, background: '#6E6E73', color: '#FFFFFF' }}>
              {todo.ctaLabel}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

export interface FlowTile {
  info: StageInfo;
  caption: string;
  agent: boolean;
  locked: boolean;
  lockLabel?: string;
  /** 카드 아래 상태 문구를 바꾼다 (예: 회원사 화면의 "관리자 확인 대기") */
  footText?: string;
  open: () => void;
}

/** 7단계 카드 격자 (격자 배경 + 카드 + 연결선). 관리자 메인과 회원사 진행 상황이 함께 쓴다 */
export function StageFlow({ tiles, allDone, readOnly, top = 14 }: { tiles: FlowTile[]; allDone: boolean; readOnly?: boolean; top?: number }) {
  return (
    <div style={{ marginTop: top, overflowX: 'auto', padding: '28px 24px', border: '1px solid var(--fE5E5EA)', backgroundColor: 'var(--bF5F5F7)', backgroundImage: 'linear-gradient(to right, rgba(var(--ink-rgb),.07) 1px, transparent 1px), linear-gradient(to bottom, rgba(var(--ink-rgb),.07) 1px, transparent 1px)', backgroundSize: '24px 24px' }}>
      <nav aria-label="작업 단계" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(132px, 1fr))', gridTemplateRows: `repeat(2, ${SM_H}px)`, columnGap: COL_GAP, rowGap: ROW_GAP, minWidth: 940 }}>
        {tiles.map((t, i) => (
          <div key={WORK_ITEMS[i].title} style={{ position: 'relative', display: 'flex', gridColumn: LAYOUT[i].col, gridRow: LAYOUT[i].row }}>
            {LINKS.filter((l) => l.to === i).map((l) => (
              <span key={l.from} aria-hidden="true" style={{ position: 'absolute', left: -COL_GAP, width: COL_GAP, height: 2, top: l.top, marginTop: -1, background: allDone || tiles[l.from].info.state === 'done' ? 'var(--done)' : 'var(--fC7C7CC)' }} />
            ))}
            <StageTile i={i} s={t.info} allDone={allDone} locked={t.locked} lockLabel={t.lockLabel} footText={t.footText} caption={t.caption} agent={t.agent} compact={LAYOUT[i].compact} readOnly={readOnly} onOpen={t.open} />
          </div>
        ))}
      </nav>
    </div>
  );
}

interface TileProps {
  i: number;
  s: StageInfo;
  allDone: boolean;
  locked: boolean;
  /** 잠긴 이유. 있으면 잠김 표시와 함께 보인다 */
  lockLabel?: string;
  caption: string;
  agent: boolean;
  /** 작은 카드(윗줄 · 아랫줄). 아이콘 · 제목 · 숫자를 한 줄에 둔다 */
  compact?: boolean;
  footText?: string;
  /** 누를 수 없는 표시 전용 카드 */
  readOnly?: boolean;
  onOpen: () => void;
}

const LOCK_PATH = 'M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4';

function StageTile({ i, s, allDone, locked, lockLabel, caption, agent, compact, footText, readOnly, onOpen }: TileProps) {
  const item = WORK_ITEMS[i];
  const now = s.state === 'now';
  const run = s.state === 'run';
  const er = s.state === 'err';
  const done = s.state === 'done';
  const next = s.state === 'next';
  const on = allDone || now || run;
  const mute = on ? 'var(--fA1A1A6)' : 'var(--f6E6E73)';
  const doneFg = on ? 'var(--accent-on)' : 'var(--accent)';
  const foot = footText ?? (lockLabel ? '잠김' : now ? s.nowCta ?? '' : run ? '진행 중' : er ? '오류 · 다시 실행 필요' : done ? `완료${s.completedAt ? ` · ${s.completedAt}` : ''}` : '대기 중');
  const footPath = lockLabel ? LOCK_PATH : footIcon(s.state);
  const red = !!lockLabel;
  const base: CSSProperties = {
    flex: '1 1 0',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    font: 'inherit',
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 2,
    boxShadow: '0 1px 3px rgba(0,0,0,.10)',
    cursor: readOnly ? 'default' : locked ? 'not-allowed' : 'pointer',
    opacity: locked && !red ? 0.5 : 1,
    background: red ? 'var(--bF2F2F4)' : on ? 'var(--b1D1D1F)' : done ? 'var(--done-soft)' : 'var(--bFFFFFF)',
    color: on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)',
    border: red ? '1.5px solid var(--f8E8E93)' : allDone ? '0' : next ? '1.5px dashed var(--fC7C7CC)' : on ? '0' : done ? '1.5px solid var(--done)' : er ? '1.5px solid var(--f8E8E93)' : '1px solid var(--fE5E5EA)',
  };
  const title = locked ? lockLabel ?? (i === 0 ? '데이터 등록은 회원사가 하는 단계예요' : undefined) : compact ? `${item.title} · ${caption}` : undefined;
  const Root = (readOnly ? 'div' : 'button') as 'button';
  const rootProps = readOnly ? {} : { type: 'button' as const, onClick: () => !locked && onOpen(), disabled: locked };
  if (compact) {
    return (
      <Root {...rootProps} title={title} className="e-tile" style={{ ...base, padding: '10px 12px 8px', textAlign: 'left', alignItems: 'stretch' }}>
        {done && !allDone && (
          <span aria-hidden="true" style={{ position: 'absolute', top: 0, left: 0, width: 18, height: 18, background: 'var(--done-badge)', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon d="M20 6L9 17l-5-5" size={12} sw={3} />
          </span>
        )}
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, paddingLeft: done && !allDone ? 8 : 0 }}>
          <svg style={{ stroke: on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', flex: 'none' }} width="22" height="22" viewBox="0 0 24 24" fill="none" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={item.icon[0]} />
            <path d={item.icon[1]} />
          </svg>
          <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap' }}>{item.title}</span>
        </span>
        <span style={{ marginTop: 5, fontSize: 12, lineHeight: 1.35, color: mute, wordBreak: 'keep-all' }}>
          {agent && (now || run) ? (
            <>
              <span className="e-agdot" aria-hidden="true" style={{ marginRight: 6 }} />
              {s.agentLabel ? `${s.agentLabel} 에이전트` : '분야별 에이전트'}
            </>
          ) : (
            caption
          )}
        </span>
        <span aria-hidden="true" style={{ flex: '1 1 auto' }} />
        <span aria-hidden="true" style={{ position: 'relative', display: 'block', alignSelf: 'stretch', height: 4, overflow: 'hidden', background: on ? 'rgba(255,255,255,.22)' : next ? 'transparent' : 'var(--bE8E8ED)', border: next ? '1.5px dashed var(--fC7C7CC)' : 0, boxSizing: 'border-box' }}>
          {(done || allDone) && <span style={{ position: 'absolute', inset: 0, background: done && !allDone ? 'var(--done)' : on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)' }} />}
          {(now || run) && <span className="e-mv" style={{ borderRadius: 0, background: 'var(--fFFFFFF)' }} />}
        </span>
        <span style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: done && !allDone ? doneFg : 'inherit', fontWeight: now || er ? 600 : 500 }}>
          {run ? <RunIcon size={14} /> : <Icon d={footPath} size={14} sw={2} />}
          <span style={{ flex: 1, minWidth: 0, textAlign: 'left', wordBreak: 'keep-all' }}>{foot}</span>
          {!next && s.big !== '—' && <span style={{ flex: 'none', fontWeight: 600, color: 'var(--f1D1D1F)', ...(on ? { color: 'var(--fFFFFFF)' } : {}) }}>{s.big}{s.unit}</span>}
        </span>
      </Root>
    );
  }
  return (
    <Root
      {...rootProps}
      title={title}
      className="e-tile"
      style={{ ...base, padding: '12px 14px 10px', alignItems: 'center', gap: 4, textAlign: 'center' }}
    >
      {done && !allDone && (
        <span aria-hidden="true" style={{ position: 'absolute', top: 0, left: 0, width: 22, height: 22, background: 'var(--done-badge)', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon d="M20 6L9 17l-5-5" size={14} sw={3} />
        </span>
      )}
      {red && (
        <span aria-hidden="true" style={{ position: 'absolute', top: 0, left: 0, width: 22, height: 22, background: 'var(--b6E6E73)', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon d={LOCK_PATH} size={13} sw={2.6} />
        </span>
      )}
      <span style={{ marginTop: 8, display: 'flex' }}>
        <svg style={{ stroke: on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)' }} width="32" height="32" viewBox="0 0 24 24" fill="none" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={item.icon[0]} />
          <path d={item.icon[1]} />
        </svg>
      </span>
      <span style={{ fontSize: 14, fontWeight: 600, marginTop: 8, wordBreak: 'keep-all', lineHeight: 1.3 }}>{item.title}</span>
      <span style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: 4, marginTop: 2, whiteSpace: 'nowrap' }}>
        <span style={{ fontSize: 26, fontWeight: 500, letterSpacing: -0.5, lineHeight: 1.15 }}>{next ? '—' : s.big}</span>
        <span style={{ fontSize: 14, color: mute }}>{next ? '' : s.unit}</span>
      </span>
      <span style={{ fontSize: 12, color: mute, wordBreak: 'keep-all', lineHeight: 1.4 }}>{caption}</span>
      {agent && (now || run) && (
        <span style={{ marginTop: 6, padding: '2px 8px', borderRadius: 2, fontSize: 11, background: 'rgba(255,255,255,.16)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span className="e-agdot" aria-hidden="true" />
          {s.agentLabel ? `${s.agentLabel} 에이전트` : '분야별 에이전트'}
        </span>
      )}
      <span aria-hidden="true" style={{ flex: '1 1 auto' }} />
      <span aria-hidden="true" style={{ position: 'relative', display: 'block', alignSelf: 'stretch', height: 6, marginTop: 8, overflow: 'hidden', background: on ? 'rgba(255,255,255,.22)' : next ? 'transparent' : 'var(--bE8E8ED)', border: next && !red ? '1.5px dashed var(--fC7C7CC)' : 0, boxSizing: 'border-box' }}>
        {(done || allDone || red) && <span style={{ position: 'absolute', inset: 0, background: red ? 'var(--bAEAEB2)' : done && !allDone ? 'var(--done)' : on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)' }} />}
        {(now || run) && <span className="e-mv" style={{ borderRadius: 0, background: 'var(--fFFFFFF)' }} />}
      </span>
      <span style={{ marginTop: 10, paddingTop: 10, alignSelf: 'stretch', borderTop: `1px solid ${on ? 'rgba(255,255,255,.16)' : 'var(--fE5E5EA)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 12, color: red ? 'var(--f6E6E73)' : done && !allDone ? doneFg : 'inherit', fontWeight: red || now || er ? 600 : 500 }}>
        {run ? <RunIcon size={16} /> : <Icon d={footPath} size={16} sw={2} />}
        {foot}
      </span>
    </Root>
  );
}
