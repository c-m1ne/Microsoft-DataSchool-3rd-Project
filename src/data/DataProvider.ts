/**
 * 화면이 데이터를 받는 유일한 통로.
 * 백엔드 · AI 미구현 단계에서는 빈 값을 돌려준다.
 * 연동 시 구현체만 교체한다 (화면 코드는 수정하지 않는다).
 */
export interface DataProvider {
  /** 개발계 확인 패널에 원본 그대로 보여줄 수 있도록 모든 응답을 기록한다. */
  readonly kind: 'empty' | 'api';
}

export const emptyProvider: DataProvider = { kind: 'empty' };
