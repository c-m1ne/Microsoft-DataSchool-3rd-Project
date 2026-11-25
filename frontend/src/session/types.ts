// 2026-11-04(수) [요청사 · 관리자 · 조회자 역할 정의 필요]로 세션 타입 추가
export type Role = 'requester' | 'admin' | 'viewer';

export const ROLE_LABEL: Record<Role, string> = {
  // 2026-11-18(수) [용어를 회원사로 통일]하려고 화면에 보이는 이름만 요청사에서 회원사로 수정 (코드의 requester 값은 그대로)
  requester: '회원사',
  admin: '관리자',
  viewer: '조회자',
};

export interface Session {
  role: Role;
  /** 개발계 가짜 사용자. Entra ID 연결 후에는 토큰의 사용자 정보로 바뀐다. */
  displayName: string;
  // 2026-11-25(수) [계정 창에 로그인한 계정을 보이려고] Entra 로그인 계정의 이메일(UPN) 추가. 개발용 로그인에는 없다
  email?: string;
}
