// 2026-11-23(월) [프로파일링, 프로파일링 리뷰, 실버 테이블 적재를 단계 막대에서 데이터 준비 하나로 보이려고] 7단계를 5단계로 합치는 도우미 추가
// 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합치고 실버 적재 단계를 나눠서] 단계 이름 수정
// 2026-11-04(수) [단계 화면마다 반복되는 7단계 상태 계산]로 단계 상태 계산 도우미 추가
import type { StageStep } from './StageFrame';

// 2026-11-23(월) [화면 단계 이름을 맞추려고] 실버 적재를 실버 테이블 적재로, Gold를 골드 테이블 적재로 수정
export const STAGE_TITLES = ['데이터 등록', '브론즈 테이블 적재', '프로파일링', '프로파일링 리뷰', '실버 테이블 적재', 'AI 매핑', '골드 테이블 적재'] as const;

/** doneCount 앞의 단계는 완료, 그 단계는 지금 할 일, 나머지는 다음 단계 */
export function stageSteps(doneCount: number): StageStep[] {
  return STAGE_TITLES.map((title, i) => ({ title, state: i < doneCount ? 'done' : i === doneCount ? 'now' : 'next' }));
}

/** 데이터 준비로 합쳐지는 7단계 중 3 · 4 · 5번째 (0부터 2~4) */
const PREP_FROM = 2;
const PREP_TO = 5;

/** 7단계 목록을 5단계로 줄인다. 프로파일링 · 프로파일링 리뷰 · 실버 테이블 적재는 데이터 준비 하나 */
export function collapseDataPrep(steps: StageStep[], current: number): { steps: StageStep[]; current: number } {
  const group = steps.slice(PREP_FROM, PREP_TO);
  const has = (s: StageStep['state']) => group.some((g) => g.state === s);
  const state: StageStep['state'] = has('err') ? 'err' : has('run') ? 'run' : group.every((g) => g.state === 'done') ? 'done' : has('now') || has('done') ? 'now' : 'next';
  const merged: StageStep[] = [...steps.slice(0, PREP_FROM), { title: '데이터 준비', state }, ...steps.slice(PREP_TO)];
  const cur = current < PREP_FROM ? current : current < PREP_TO ? PREP_FROM : current - (PREP_TO - PREP_FROM - 1);
  return { steps: merged, current: cur };
}

/** 합친 5단계의 i번째를 눌렀을 때 갈 7단계 쪽 경로 위치. 데이터 준비는 아직 끝나지 않은 첫 화면으로 간다 */
export function prepTargetIndex(i: number, sevenSteps: StageStep[]): number {
  if (i < PREP_FROM) return i;
  if (i > PREP_FROM) return i + (PREP_TO - PREP_FROM - 1);
  const open = sevenSteps.slice(PREP_FROM, PREP_TO).findIndex((s) => s.state !== 'done');
  return PREP_FROM + (open === -1 ? PREP_TO - PREP_FROM - 1 : open);
}
