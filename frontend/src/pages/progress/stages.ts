// 2026-11-23(월) [승인 · 반영을 실버 테이블 적재로 옮겨서] 프로파일링 리뷰는 확인, 실버 테이블 적재는 수동으로 수정
// 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합치고 실버 적재 단계를 나눠서] 7단계 정의의 이름 · 순서 수정
// 2026-11-04(수) [진행 현황 타일의 단계 이름 · 아이콘 정의 공유]로 단계 정의 추가
import { ICON } from '../landing/landingContent';

export const STAGE_DEFS = [
  { key: 'reg', title: '데이터 등록', who: '회원사' },
  { key: 'bronze', title: '브론즈 테이블 적재', who: '자동' },
  { key: 'prof', title: '프로파일링', who: '자동' },
  { key: 'dqr', title: '프로파일링 리뷰', who: '확인' },
  // 2026-11-23(월) [화면 단계 이름을 맞추려고] 실버 적재를 실버 테이블 적재로, Gold를 골드 테이블 적재로 수정
  { key: 'silver', title: '실버 테이블 적재', who: '수동' },
  { key: 'ai', title: 'AI 매핑', who: '수동' },
  { key: 'gold', title: '골드 테이블 적재', who: '수동' },
] as const;

/** 데이터가 없을 때 보여 주는 단계 설명 (고정 문구만, 수치 없음) */
export const STAGE_IDLE_CAPTION = ['', '원본 그대로 보관', '', '결과를 확인해요', '', '', '승인된 규칙으로 변환'] as const;

export const STAGE_ICON = ICON;

export const I_CHECK = 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M9 12l2 2 4-4';
export const I_ARROW = 'M5 12h14 M12 5l7 7-7 7';
export const I_CLOCK = 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M12 6v6l4 2';
export const I_ALERT = 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M12 8v4 M12 16h.01';
