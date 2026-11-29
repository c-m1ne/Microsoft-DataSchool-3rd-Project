// 2026-11-30(월) [단계가 깊어질수록 블루홀 색이 진해지게 해 달라는 요청]으로 경로에서 단계 번호(1~7)를 구하는 workDepth 추가
// 2026-11-25(수) [작업 영역 요청]으로 작업 영역 항목 정의와 이동 경로 계산 추가
import type { ProgressSnapshot, StageState } from '../data/types';
import { ROUTES, STAGE_ROUTES } from '../routes';

export interface WorkItem {
  title: string;
  route: string;
  /** 진행 현황 7단계 중 이 항목이 보여 줄 상태의 위치. 없으면 상태 표시를 하지 않는다 */
  stages: number[];
  /** 이 항목으로 강조할 경로들 (하위 경로 포함) */
  match: string[];
  /** 아이콘 path 두 개 */
  icon: [string, string];
}

const CYL = 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6';

/** 작업 영역 목록: 프로파일링과 프로파일링 리뷰는 한 항목으로 보인다 */
export const WORK_ITEMS: WorkItem[] = [
  { title: '데이터 등록', route: ROUTES.dataRegistration, stages: [0], match: [ROUTES.dataRegistration], icon: ['M5 3h9l5 5v13H5z', 'M12 17v-6 M9.5 13.5L12 11l2.5 2.5'] },
  { title: '브론즈 테이블 적재', route: ROUTES.bronze, stages: [1], match: [ROUTES.bronze], icon: [CYL, 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'] },
  { title: '프로파일링', route: ROUTES.profiling, stages: [2, 3], match: [ROUTES.profiling, ROUTES.dqReview, ROUTES.dqCheck], icon: ['M4 20V4 M4 20h16', 'M8 16v-5 M12 16V8 M16 16v-3'] },
  { title: '실버 테이블 적재', route: ROUTES.silverLoad, stages: [4], match: [ROUTES.silverLoad], icon: [CYL, 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3 M4 15c0 1.7 3.6 3 8 3s8-1.3 8-3'] },
  { title: '타겟 모델 설계', route: ROUTES.aiTargetPreview, stages: [], match: [ROUTES.aiTargetPreview], icon: ['M3 4h7v6H3z M14 4h7v6h-7z M8.5 14h7v6h-7z', 'M6.5 10v2h11v-2 M12 12v2'] },
  { title: 'AI 매핑', route: ROUTES.aiMapping, stages: [5], match: [ROUTES.aiMapping], icon: ['M4 5h5v5H4z M15 14h5v5h-5z', 'M9 7.5h3a3 3 0 0 1 3 3v3.5'] },
  { title: '골드 테이블 적재', route: ROUTES.gold, stages: [6], match: [ROUTES.gold], icon: ['M12 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10z', 'M9 13.5L7.5 21l4.5-2.5 4.5 2.5L15 13.5'] },
];

/** 이 경로가 작업 영역(단계 목록 옆)에 놓이는 화면인지 */
export function inWorkArea(pathname: string): boolean {
  return WORK_ITEMS.some((it) => it.match.some((m) => pathname === m || pathname.startsWith(`${m}/`)));
}

/** 이 경로의 단계 번호(1~7). 작업 영역 밖이면 0 */
export function workDepth(pathname: string): number {
  return WORK_ITEMS.findIndex((it) => isItemActive(it, pathname)) + 1;
}

export function isItemActive(item: WorkItem, pathname: string): boolean {
  return item.match.some((m) => pathname === m || pathname.startsWith(`${m}/`));
}

/** 여러 단계 상태를 하나로 합친다 (오류 > 실행 중 > 모두 완료 > 진행 중 > 대기) */
export function mergeStates(states: StageState[]): StageState {
  if (states.some((s) => s === 'err')) return 'err';
  if (states.some((s) => s === 'run')) return 'run';
  if (states.every((s) => s === 'done')) return 'done';
  if (states.some((s) => s === 'now' || s === 'done')) return 'now';
  return 'next';
}

/** 항목에 보일 상태. 진행 현황을 읽지 못했거나 상태가 없는 항목은 undefined */
export function itemState(item: WorkItem, snap: ProgressSnapshot | null): StageState | undefined {
  if (!snap || item.stages.length === 0) return undefined;
  const states = item.stages.map((i) => snap.stages[i]?.state).filter((s): s is StageState => !!s);
  return states.length ? mergeStates(states) : undefined;
}


/** 왼쪽 메뉴의 작업 영역을 눌렀을 때 갈 경로: 끝나지 않은 첫 단계. 읽지 못했으면 브론즈 테이블 적재 */
export function workAreaEntry(snap: ProgressSnapshot | null): string {
  if (!snap) return ROUTES.bronze;
  const idx = snap.stages.findIndex((s) => s.state !== 'done');
  if (idx < 0) return ROUTES.gold;
  // 데이터 등록은 회원사가 하는 단계라 관리자 · 조회자는 브론즈 테이블 적재에서 시작한다
  if (idx === 0) return ROUTES.bronze;
  return STAGE_ROUTES[idx];
}
