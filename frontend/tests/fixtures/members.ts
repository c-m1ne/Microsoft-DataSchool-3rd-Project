// 2026-11-09(월) [팀 개념 제거]로 테스트 데이터를 회원사 단위로 수정
// 2026-11-04(수) [화면설계서 SCR-004와의 화면 비교]로 테스트 전용 회원사 데이터 추가
import type { SelectableMember } from '../../src/data/types';

/** 테스트 전용 고정 데이터 — 화면설계서 v0.9 p.18~21 화면과 비교하기 위한 값 (앱에는 포함되지 않음) */
export const membersFixture: SelectableMember[] = [
  { id: 'c1', company: '태평양', industry: '화장품' },
  { id: 'c2', company: 'MAPS손해보험', industry: '보험' },
];
