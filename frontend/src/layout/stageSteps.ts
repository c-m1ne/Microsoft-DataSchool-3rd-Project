// 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합치고 실버 적재 단계를 나눠서] 단계 이름 수정
// 2026-11-04(수) [단계 화면마다 반복되는 7단계 상태 계산]로 단계 상태 계산 도우미 추가
import type { StageStep } from './StageFrame';

// 2026-11-23(월) [화면 단계 이름을 맞추려고] 실버 적재를 실버 테이블 적재로, Gold를 골드 테이블 적재로 수정
export const STAGE_TITLES = ['데이터 등록', '브론즈 테이블 적재', '프로파일링', '프로파일링 리뷰', '실버 테이블 적재', 'AI 매핑', '골드 테이블 적재'] as const;

/** doneCount 앞의 단계는 완료, 그 단계는 지금 할 일, 나머지는 다음 단계 */
export function stageSteps(doneCount: number): StageStep[] {
  return STAGE_TITLES.map((title, i) => ({ title, state: i < doneCount ? 'done' : i === doneCount ? 'now' : 'next' }));
}
