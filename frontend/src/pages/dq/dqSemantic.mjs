// 2026-11-28(토) [실버 테이블 적재 DQ 목업 반영]으로 의미 타입 검사 표 계산 추가
import { valueType } from '../profiling/profileReview.mjs';
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * 의미 타입 검사 한 줄. 목업의 숫자 관계(최초 실패 = 정제 후 통과 + 최종 실패)에 맞춰
 * 검사값 = 표준 + 정규화 가능 + 불일치, 누락값 = null_count + blank_count, 최초 실패 = 정규화 가능 + 불일치,
 * 정제 후 통과 = 정규화 가능, 최종 실패 = 불일치로 둔다.
 * 2026-11-29(일) [보련님 답변: total = null + blank + standard + normalizable + invalid]으로 누락값에 NULL을 더함 (검사값 + 누락값 = 전체 행). 최초 실패 · 정제 후 통과 · 최종 실패의 뜻은 목업 숫자 관계에 맞춘 해석이라 확인 전
 */
export function semanticRow(c) {
  const standard = num(c.standardCount);
  const normalizable = num(c.normalizableCount);
  const invalid = num(c.invalidCount);
  const blank = num(c.blankCount);
  const nul = num(c.nullCount);
  const vt = valueType({ semanticType: c.semanticType, semanticStatus: c.semanticStatus });
  const full = [standard, normalizable, invalid].every((v) => v !== null);
  return {
    name: c.name,
    semanticType: vt ? vt.label : null,
    semanticStatus: vt ? vt.status : null,
    checked: full ? standard + normalizable + invalid : null,
    missing: blank !== null && nul !== null ? nul + blank : null,
    firstFail: normalizable !== null && invalid !== null ? normalizable + invalid : null,
    passAfterClean: normalizable,
    finalFail: invalid,
  };
}

/** 의미 타입이 채워진 컬럼만 표에 올린다 */
export function semanticRows(columns) {
  return columns.filter((c) => c.semanticType).map(semanticRow);
}

// 2026-11-29(일) [후보 비율을 서버가 분모 설정대로 계산해서] 0~1 비율을 %(소수 둘째 자리까지)로 바꾸는 함수로 교체. 분모가 0이라 비율이 없으면 null
/** 서버가 준 Silver 후보 비율(0~1)을 %로. 값이 없으면 null */
export function ratePercent(rate) {
  return num(rate) === null ? null : Math.round(rate * 10000) / 100;
}
