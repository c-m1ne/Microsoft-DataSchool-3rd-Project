// 2026-11-18(수) [계정에 연결된 회원사가 없을 때와 회원사 저장이 서버에서 거절될 때]를 화면이 구분하도록 오류 타입 추가
export type MemberAccessCode = 'NO_COMPANY' | 'COMPANY_INACTIVE';

export class MemberAccessError extends Error {
  readonly code: MemberAccessCode;
  constructor(code: MemberAccessCode, message?: string) {
    super(message ?? (code === 'NO_COMPANY' ? '연결된 회원사가 없어요.' : '사용할 수 없는 회원사예요.'));
    this.name = 'MemberAccessError';
    this.code = code;
  }
}

/** fieldErrors: 서버가 항목별로 돌려준 입력 오류(예: entraAccounts). message: 항목이 없는 서버 안내(예: Entra 권한 없음) */
export class CompanySaveError extends Error {
  readonly fieldErrors: Record<string, string>;
  constructor(fieldErrors: Record<string, string>, message?: string) {
    super(message ?? '저장하지 못했어요.');
    this.name = 'CompanySaveError';
    this.fieldErrors = fieldErrors;
  }
}
