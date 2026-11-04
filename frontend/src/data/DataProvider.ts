import type { ProgressSnapshot } from './types';

/**
 * 화면이 데이터를 받는 유일한 통로.
 * 백엔드 · AI 미구현 단계에서는 빈 값을 돌려준다.
 * 연동 시 구현체만 교체한다 (화면 코드는 수정하지 않는다).
 */
export interface DataProvider {
  readonly kind: 'empty' | 'api';
  /** 진행 현황 (SCR-003). 데이터가 아직 없으면 null */
  getProgress(): Promise<ProgressSnapshot | null>;
}

export const emptyProvider: DataProvider = {
  kind: 'empty',
  getProgress: async () => null,
};
