// 2026-11-26(목) [회원사가 올린 업로드의 진행 상태를 관리자 메인과 같은 단계 카드로 보여 달라는 요청]으로 제출 기록의 단계(phase)를 7단계 카드 상태 · 처리 이력 · 안내 문구로 바꾸는 계산 추가
import type { MemberBatch, MemberBatchPhase, MemberStages, StageState } from '../../data/types';

export const TILE_COUNT = 7;

/** 7칸 순서: 등록, 브론즈, 프로파일링, 실버, 타겟 모델 설계, AI 매핑, 골드 */
export interface MemberTile {
  state: StageState;
  footText?: string;
}

const T = (state: StageState, footText?: string): MemberTile => ({ state, footText });

const PROFILING_FOOT: Partial<Record<StageState, string>> = { run: '진행 중', err: '관리자가 확인 중' };
const SILVER_FOOT: Partial<Record<StageState, string>> = { now: '관리자 확인 대기', run: '적재 중', err: '관리자가 확인 중' };

/**
 * 제출 기록의 시각만으로 알 수 있는 만큼만 보여 준다.
 * 프로파일링을 시작한 뒤에는 서버가 준 stages(프로파일링 · 실버)를 따른다.
 * 타겟 설계 · AI 매핑도 서버가 타겟 확정 · 매핑엔진 성공 기록으로 정해 준 stages를 따른다.
 * 골드는 시작 · 성공 기록이 없어서 대기로 둔다.
 */
// 2026-11-27(금) [회원사 진행 상황이 관리자 진행 현황과 같은 단계를 보이게 하려고] 프로파일링 이후에는 stages로 프로파일링 · 실버 카드 상태를 정하도록 수정
export function memberTiles(phase: MemberBatchPhase, stages?: MemberStages | null): MemberTile[] {
  const next = () => T('next');
  const rest = (n: number) => Array.from({ length: n }, next);
  switch (phase) {
    case 'waiting':
      return [T('done'), T('now', '관리자 확인 대기'), ...rest(5)];
    case 'bronze':
      return [T('done'), T('run', '관리자가 처리 중'), ...rest(5)];
    case 'prep':
      return [T('done'), T('done'), ...rest(5)];
    case 'profiling': {
      const profiling = stages?.profiling ?? 'run';
      const silver = stages?.silver ?? 'next';
      // 2026-11-27(금) [관리자가 AI 매핑 중인데 회원사 화면은 실버 적재로 보이던 문제]로 타겟 설계 · AI 매핑 칸도 stages를 따르도록 수정
      const target = stages?.target ?? 'next';
      const mapping = stages?.mapping ?? 'next';
      return [T('done'), T('done'), T(profiling, PROFILING_FOOT[profiling]), T(silver, SILVER_FOOT[silver]), T(target, target === 'now' ? '관리자가 설계 중' : undefined), T(mapping, mapping === 'run' || mapping === 'now' ? '관리자가 처리 중' : undefined), T('next')];
    }
    case 'finished':
      return Array.from({ length: TILE_COUNT }, () => T('done'));
    case 'rejected':
      return [T('err', '반려'), ...rest(6)];
  }
}

export interface MemberHeadline {
  title: string;
  description: string;
  /** 상태 칩 문구 (업로드 선택 목록에서도 쓴다) */
  chip: string;
  tone: 'wait' | 'run' | 'done' | 'rej';
}

// 2026-11-27(금) [회원사 진행 상황이 관리자 진행 현황과 같은 단계를 보이게 하려고] 프로파일링 이후 실버 적재 단계의 제목 · 칩 문구를 stages로 나누도록 수정
export function memberHeadline(phase: MemberBatchPhase, stages?: MemberStages | null): MemberHeadline {
  if (phase === 'profiling' && stages) {
    // 2026-11-27(금) [관리자가 AI 매핑 중인데 회원사 화면은 실버 적재로 보이던 문제]로 AI 매핑 진행 중 문구 추가
    // 2026-11-27(금) [타겟 확정과 매핑엔진 성공이라는 명확한 성공 기록이 있는데 회원사 화면이 못 따르던 문제]로 AI 매핑 완료 · 타겟 설계 중 문구 추가
    if (stages.mapping === 'done') return { title: 'AI 매핑을 마쳤어요', description: '골드 테이블 적재를 준비하고 있어요. 따로 하실 일은 없어요.', chip: '진행 중 · AI 매핑 완료', tone: 'run' };
    if (stages.target === 'now') return { title: '타겟 모델을 설계하고 있어요', description: '관리자가 타겟 모델을 설계하고 있어요. 따로 하실 일은 없어요.', chip: '진행 중 · 타겟 설계', tone: 'run' };
    if (stages.mapping === 'run' || stages.mapping === 'now') return { title: '데이터를 목표 형식에 맞추고 있어요', description: '관리자가 AI 매핑을 진행하고 있어요. 따로 하실 일은 없어요.', chip: '진행 중 · AI 매핑', tone: 'run' };
    if (stages.silver === 'done') return { title: '실버 테이블에 적재했어요', description: '다음 단계를 준비하고 있어요. 따로 하실 일은 없어요.', chip: '진행 중 · 실버 적재 완료', tone: 'run' };
    if (stages.silver === 'run' || stages.silver === 'now' || stages.silver === 'err') {
      return { title: '정리된 데이터를 실버 테이블에 옮기고 있어요', description: '관리자가 확인하고 적재하고 있어요. 따로 하실 일은 없어요.', chip: '진행 중 · 실버 적재', tone: 'run' };
    }
  }
  switch (phase) {
    case 'waiting':
      return { title: '업로드를 잘 받았어요', description: '관리자가 확인한 뒤 처리를 시작해요. 따로 하실 일은 없어요.', chip: '관리자 확인 대기', tone: 'wait' };
    case 'bronze':
      return { title: '원본 데이터를 보관하고 있어요', description: '관리자가 적재 결과를 확인하고 있어요. 따로 하실 일은 없어요.', chip: '진행 중 · 적재', tone: 'run' };
    case 'prep':
      return { title: '적재 확인을 마쳤어요', description: '다음 단계를 시작하기를 기다리고 있어요. 따로 하실 일은 없어요.', chip: '진행 중 · 적재 확인', tone: 'run' };
    case 'profiling':
      return { title: '데이터를 확인하고 정리하고 있어요', description: '프로파일링 이후 단계를 진행 중이에요. 따로 하실 일은 없어요.', chip: '진행 중 · 데이터 준비', tone: 'run' };
    case 'finished':
      return { title: '마이그레이션이 끝났어요', description: '모든 단계가 끝났어요.', chip: '완료', tone: 'done' };
    case 'rejected':
      return { title: '이 업로드는 반려됐어요', description: '자세한 내용은 관리자에게 문의해 주세요. 파일을 고쳐서 다시 올릴 수 있어요.', chip: '반려', tone: 'rej' };
  }
}

export interface TimelineRow {
  text: string;
  time: string | null;
  /** 시각이 없을 때 대신 보이는 문구 */
  note?: string;
  state: 'done' | 'now' | 'next' | 'bad';
}

/**
 * 처리 이력. 제출 기록에 시각이 있는 단계는 시각을 보여 주고,
 * 프로파일링 이후 단계는 시각이 없어서 단계 카드 상태로 완료 · 진행 중 · 대기를 정한다.
 */
// 2026-11-28(토) [처리 이력에 프로파일링부터 타겟 DB로 내보내기까지 전체 단계를 보여 달라는 요청]으로 이력 단계를 전체 흐름으로 늘리도록 수정
export function memberTimeline(b: MemberBatch): TimelineRow[] {
  const rows: TimelineRow[] = [{ text: '데이터 업로드 완료', time: b.submittedAt, state: 'done' }];
  if (b.rejectedAt) {
    if (b.startedAt) rows.push({ text: '브론즈 테이블 적재 시작', time: b.startedAt, state: 'done' });
    rows.push({ text: '반려', time: b.rejectedAt, state: 'bad' });
    return rows;
  }
  const tiles = memberTiles(b.phase, b.stages);
  const finished = b.phase === 'finished';
  const after = (t: MemberTile): TimelineRow['state'] => (t.state === 'done' ? 'done' : t.state === 'next' ? 'next' : 'now');
  const silverStarted = tiles[3].state !== 'next';
  const profilingState = after(tiles[2]);
  const reviewState: TimelineRow['state'] = finished || silverStarted ? 'done' : profilingState === 'done' ? 'now' : 'next';
  const steps: { text: string; time: string | null; state: TimelineRow['state']; waitNote?: string }[] = [
    { text: '브론즈 테이블 적재 시작', time: b.startedAt, state: b.startedAt ? 'done' : 'next', waitNote: '관리자 확인 대기' },
    { text: '브론즈 적재 확인', time: b.reviewedAt, state: b.reviewedAt ? 'done' : 'next' },
    { text: '프로파일링', time: null, state: b.reviewedAt ? profilingState : 'next' },
    { text: '프로파일링 리뷰 확인', time: null, state: b.reviewedAt ? reviewState : 'next' },
    { text: '실버 테이블 적재', time: null, state: after(tiles[3]) },
    { text: '타겟 모델 설계', time: null, state: after(tiles[4]) },
    { text: 'AI 매핑', time: null, state: after(tiles[5]) },
    { text: '골드 테이블 적재', time: null, state: after(tiles[6]) },
    { text: '타겟 DB로 내보내기', time: b.finishedAt, state: finished || b.finishedAt ? 'done' : 'next' },
  ];
  let nowUsed = false;
  for (const step of steps) {
    if (step.state === 'done') rows.push({ text: step.text, time: step.time, state: 'done' });
    else if (!nowUsed) {
      nowUsed = true;
      rows.push({ text: step.text, time: null, note: step.waitNote && !b.startedAt ? step.waitNote : '진행 중', state: 'now' });
    } else rows.push({ text: step.text, time: null, state: 'next' });
  }
  return rows;
}

/** "N단계 중 M단계 완료" 문구. 반려는 진행하지 않은 것으로 본다 */
// 2026-11-27(금) [회원사 진행 상황이 관리자 진행 현황과 같은 단계를 보이게 하려고] 완료 단계 수를 stages까지 반영하도록 수정
export function memberProgressText(phase: MemberBatchPhase, stages?: MemberStages | null): string {
  if (phase === 'rejected') return '진행하지 않음';
  if (phase === 'finished') return `${TILE_COUNT}단계 모두 완료`;
  const done = memberTiles(phase, stages).filter((t) => t.state === 'done').length;
  return `${TILE_COUNT}단계 중 ${done}단계 완료`;
}

/** 진행 중인 건인지 (자동으로 다시 읽을지 정할 때 쓴다) */
export function isActivePhase(phase: MemberBatchPhase): boolean {
  return phase !== 'finished' && phase !== 'rejected';
}
