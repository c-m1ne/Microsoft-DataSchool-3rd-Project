// 2026-11-04(수) [화면설계서 SCR-011과의 화면 비교]로 테스트 전용 결정 이력 데이터 추가
import type { HistoryEntry } from '../../src/data/types';

export const historyFixture: HistoryEntry[] = [
  { time: '08:47', stage: 'Gold', action: 'Gold 반영', target: 'homepage_complaint 규칙 18건', who: '[사용자 이름]', note: 'gold_validation_run' },
  { time: '08:41', stage: 'AI 매핑', action: '일괄 승인', target: '12개 컬럼', who: '[사용자 이름]' },
  { time: '08:30', stage: 'AI 매핑', action: '승인', target: '민원 유형', who: '[사용자 이름]', reverted: true, note: '되돌림' },
  { time: '08:20', stage: 'DQ 리뷰', action: '일괄 Silver 반영', target: '파일 5개', who: '[사용자 이름]' },
  { time: '08:02', stage: '데이터 등록', action: '워크플로 시작', target: '5개 파일', who: '[사용자 이름]', note: '7,667건' },
  { time: '08:00', stage: '데이터 등록', action: '회원사 선택', target: '태평양 > 고객센터팀', who: '[사용자 이름]' },
];
