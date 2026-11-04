// 2026-11-04(수) [요청사 · 관리자 · 조회자 역할 정의 필요]로 세션 타입 추가
export type Role = 'requester' | 'admin' | 'viewer';

export const ROLE_LABEL: Record<Role, string> = {
  requester: '요청사',
  admin: '관리자',
  viewer: '조회자',
};

export interface Session {
  role: Role;
  /** 개발계 가짜 사용자. Entra ID 연결 후에는 토큰의 사용자 정보로 바뀐다. */
  displayName: string;
}
