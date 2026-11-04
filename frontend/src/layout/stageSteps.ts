// 2026-11-04(수) [단계 화면마다 반복되는 7단계 상태 계산]로 단계 상태 계산 도우미 추가
import type { StageStep } from './StageFrame';

export const STAGE_TITLES = ['데이터 등록', 'Bronze 적재', '프로파일링', 'DQ 검사', 'DQ 리뷰', 'AI 매핑', 'Gold'] as const;

/** doneCount 앞의 단계는 완료, 그 단계는 지금 할 일, 나머지는 다음 단계 */
export function stageSteps(doneCount: number): StageStep[] {
  return STAGE_TITLES.map((title, i) => ({ title, state: i < doneCount ? 'done' : i === doneCount ? 'now' : 'next' }));
}
