// 2026-11-29(일) [격리 상세에도 개인정보 가리기 토글을 적용하려고] 값 모양으로 가리는 함수를 한 곳으로 모으고(기존 이름 · 전화번호 가림은 MaskingContext에서 옮김) 이메일 · 생년월일 · 값 종류 추정 가림 추가

/** 이름은 첫 · 끝 글자만 보인다 (화면설계서 POP-006) */
export function maskName(v) {
  if (v.length <= 1) return v;
  if (v.length === 2) return `${v[0]}*`;
  return `${v[0]}${'*'.repeat(v.length - 2)}${v[v.length - 1]}`;
}

/** 전화번호는 가운데를 가린다 */
export function maskPhone(v) {
  const parts = v.split('-');
  if (parts.length === 3) return `${parts[0]}-****-${parts[2]}`;
  return v.length > 4 ? `${v.slice(0, 3)}****${v.slice(-1)}` : v;
}

/** 이메일은 계정의 첫 글자와 도메인만 보인다 */
export function maskEmail(v) {
  const at = v.lastIndexOf('@');
  if (at <= 0) return maskName(v);
  return `${v[0]}${'*'.repeat(Math.max(2, Math.min(at - 1, 6)))}${v.slice(at)}`;
}

/** 생년월일은 앞 4자리만 보인다 */
export function maskBirth(v) {
  return v.length <= 4 ? v : `${v.slice(0, 4)}${v.slice(4).replace(/[0-9]/g, '*')}`;
}

const EMAIL = /^[^\s@]+@[^\s@]+$/;
const PHONE = /^\+?[0-9][0-9\-() ]{7,}$/;
const NAME_COLUMN = /이름|성명|고객명|name/i;
const BIRTH_COLUMN = /생년|생일|birth|dob/i;

/**
 * 값 하나를 가린다. 의미 타입(EMAIL · PHONE · DATE_OF_BIRTH)을 알면 그것을, 모르면 컬럼 이름과 값 모양으로 짐작한다.
 * 컬럼에 개인정보 표시가 없어서 짐작이라 놓치는 값이 있을 수 있다
 */
export function maskValue(value, { semanticType, column } = {}) {
  if (typeof value !== 'string' || value === '') return value;
  const t = (semanticType ?? '').toUpperCase();
  if (t === 'EMAIL' || EMAIL.test(value)) return maskEmail(value);
  if (t === 'PHONE' || (PHONE.test(value) && value.replace(/\D/g, '').length >= 9)) return maskPhone(value);
  if (t === 'DATE_OF_BIRTH' || (column && BIRTH_COLUMN.test(column))) return maskBirth(value);
  if (column && NAME_COLUMN.test(column)) return maskName(value);
  return value;
}
