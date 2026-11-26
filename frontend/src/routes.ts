// 2026-11-26(목) [회원사가 올린 데이터의 진행 상태를 보게 하려고] 회원사 진행 상황 경로 추가
// 2026-11-25(수) [작업 영역 요청]으로 왼쪽 메뉴 항목 정의 추가
// 2026-11-24(화) [개인정보 처리방침 게시]로 처리방침 경로 추가
// 2026-11-24(화) [랜딩 리뉴얼 목업 확정]으로 랜딩 하위 화면 경로 추가
// 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합치고 실버 적재 단계를 나눠서] 실버 적재 경로 추가, 단계 경로와 메뉴 이름 수정
// 2026-11-04(수) [화면 경로와 역할별 주 메뉴를 한 곳에서 관리할 필요]로 경로 정의 추가
import type { Role } from './session/types';

export const ROUTES = {
  landing: '/',
  login: '/login',
  landingIntro: '/intro',
  landingTypes: '/types',
  landingFeatures: '/features',
  landingInquiry: '/inquiry',
  landingJoin: '/inquiry/join',
  landingAsk: '/inquiry/ask',
  landingDirections: '/directions',
  landingPrivacy: '/privacy',
  dataRegistration: '/data-registration',
  // 2026-11-23(월) [한 계정이 여러 회원사에 속할 때 먼저 고르게] 회원사 선택 경로 추가
  selectCompany: '/select-company',
  progress: '/progress',
  uploadProgress: '/upload-progress',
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
  // 2026-11-26(목) [타겟 설계를 설계 · 검토 · 확정 3탭으로 나누려고] 타겟 검토 탭 주소 추가
  aiTargetReview: '/ai-target-design/review',
  gold: '/gold',
  history: '/history',
  publicTermSnapshot: '/standard-dictionary',
  members: '/members',
} as const;

// 2026-11-26(목) [업로드 확인을 왼쪽 메뉴에서도 열 수 있게] 데이터 등록 화면 안에서 업로드 확인을 구분하는 쿼리 값 추가
export const CONFIRM_VIEW = 'confirm';

export interface NavItem {
  label: string;
  path: string;
}

/** 주 메뉴 (요청사는 메뉴 없음, 회원사 관리는 관리자만) — 화면설계서 v0.9 p.10 */
export function navFor(role: Role): NavItem[] {
  if (role === 'requester') return [];
  // 2026-11-23(월) [주 메뉴를 단순하게 하려고] 프로파일링 리뷰, AI Target 설계, AI 매핑, 골드 테이블 적재를 메뉴에서 제거 (각 단계는 진행 현황에서 들어간다)
  const items: NavItem[] = [
    { label: '진행 현황', path: ROUTES.progress },
    { label: '표준사전', path: ROUTES.publicTermSnapshot },
    { label: '결정 이력', path: ROUTES.history },
  ];
  if (role === 'admin') items.push({ label: '회원사 관리', path: ROUTES.members });
  return items;
}

export type RailKind = 'home' | 'work' | 'members' | 'dict' | 'history';

export interface RailItem {
  kind: RailKind;
  label: string;
  /** 작업 영역은 진행 상태에 따라 갈 곳이 달라서 path가 비어 있다 */
  path: string;
}

/** 왼쪽 메뉴 (요청사는 없음, 회원사는 관리자만) */
export function railFor(role: Role): RailItem[] {
  if (role === 'requester') return [];
  const items: RailItem[] = [
    { kind: 'home', label: '홈', path: ROUTES.progress },
    { kind: 'work', label: '작업 영역', path: '' },
  ];
  if (role === 'admin') items.push({ kind: 'members', label: '회원사', path: ROUTES.members });
  items.push({ kind: 'dict', label: '표준사전', path: ROUTES.publicTermSnapshot }, { kind: 'history', label: '결정 이력', path: ROUTES.history });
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
