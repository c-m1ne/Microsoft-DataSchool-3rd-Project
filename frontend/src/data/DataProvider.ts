import type { MemberTeam, ProgressSnapshot } from './types';

/**
 * 화면이 데이터를 받는 유일한 통로.
 * 백엔드 · AI 미구현 단계에서는 빈 값을 돌려준다.
 * 연동 시 구현체만 교체한다 (화면 코드는 수정하지 않는다).
 */
export interface DataProvider {
  readonly kind: 'empty' | 'api';
  /** 진행 현황 (SCR-003). 데이터가 아직 없으면 null */
  getProgress(): Promise<ProgressSnapshot | null>;
  /** 데이터 등록(SCR-004)의 회원사 선택 목록. 없으면 빈 배열 */
  getSelectableMembers(): Promise<MemberTeam[]>;
}

export const emptyProvider: DataProvider = {
  kind: 'empty',
  getProgress: async () => null,
  getSelectableMembers: async () => [],
};
