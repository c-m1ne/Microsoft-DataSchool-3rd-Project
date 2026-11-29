// 2026-11-29(일) [격리 상세에도 개인정보 가리기 토글을 적용하려고] 가림 함수 타입 추가
export function maskName(v: string): string;
export function maskPhone(v: string): string;
export function maskEmail(v: string): string;
export function maskBirth(v: string): string;
export function maskValue<T extends string | null>(value: T, hint?: { semanticType?: string | null; column?: string | null }): T;
