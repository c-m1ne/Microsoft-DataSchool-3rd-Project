// 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합치고 실버 적재 단계를 나눠서] 실버 적재 경로 추가, 단계 경로와 메뉴 이름 수정
// 2026-11-04(수) [화면 경로와 역할별 주 메뉴를 한 곳에서 관리할 필요]로 경로 정의 추가
import type { Role } from './session/types';

export const ROUTES = {
  landing: '/',
  login: '/login',
  dataRegistration: '/data-registration',
  progress: '/progress',
  bronze: '/bronze',
  submitted: '/submitted',
  // 2026-11-04(수) [SCR-013 구현]으로 마이그레이션 종료 경로 추가
  finished: '/finished',
  // 2026-11-04(수) [CMN-007 구현]으로 처리 중 화면 경로 추가
  processing: '/processing',
  profiling: '/profiling',
  dqCheck: '/dq-check',
  dqReview: '/dq-review',
  silverLoad: '/silver-load',
  aiMapping: '/ai-mapping',
  aiTargetPreview: '/ai-target-design',
  aiMappingErd: '/ai-mapping/erd',
  aiTargetFinal: '/ai-target-design/final-review',
  gold: '/gold',
  history: '/history',
  publicTermSnapshot: '/standard-dictionary',
  members: '/members',
} as const;

export interface NavItem {
  label: string;
  path: string;
}

/** 주 메뉴 (요청사는 메뉴 없음, 회원사 관리는 관리자만) — 화면설계서 v0.9 p.10 */
export function navFor(role: Role): NavItem[] {
  if (role === 'requester') return [];
  const items: NavItem[] = [
    { label: '진행 현황', path: ROUTES.progress },
    { label: '프로파일링 리뷰', path: ROUTES.dqReview },
    { label: 'AI 매핑', path: ROUTES.aiMapping },
    // 2026-11-23(월) [화면 단계 이름을 맞추려고] Gold를 골드 테이블 적재로 수정
    { label: '골드 테이블 적재', path: ROUTES.gold },
    { label: '표준사전', path: ROUTES.publicTermSnapshot },
    { label: '결정 이력', path: ROUTES.history },
  ];
  if (role === 'admin' && (import.meta.env.MODE === 'development' || import.meta.env.VITE_APP_ENV === 'development'))
    items.splice(2, 0, { label: 'AI Target 설계', path: ROUTES.aiTargetPreview });
  if (role === 'admin') items.push({ label: '회원사 관리', path: ROUTES.members });
  return items;
}

// 2026-11-04(수) [SCR-003 타일 클릭 이동 구현]으로 단계별 경로 목록 추가
/** 파이프라인 7단계의 화면 경로 (진행 현황 타일 클릭 이동) */
export const STAGE_ROUTES = [
  ROUTES.dataRegistration,
  ROUTES.bronze,
  ROUTES.profiling,
  ROUTES.dqReview,
  ROUTES.silverLoad,
  ROUTES.aiMapping,
  ROUTES.gold,
] as const;
