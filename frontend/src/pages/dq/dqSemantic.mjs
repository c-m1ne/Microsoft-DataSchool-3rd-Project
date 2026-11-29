// 2026-11-29(일) [DQ 결과 화면 2단계: 기술 경고 · 의미 타입 검사 탭이 dq_check_result 집계를 쓰게] 프로파일링 값으로 계산하던 의미 타입 표를 서버가 준 집계 행 정리로 교체하고, 기술 경고 표 계산 추가
import { valueType } from '../profiling/profileReview.mjs';
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// 2026-11-29(일) [후보 비율을 서버가 분모 설정대로 계산해서] 0~1 비율을 %(소수 둘째 자리까지)로 바꾸는 함수로 교체. 분모가 0이라 비율이 없으면 null
/** 서버가 준 Silver 후보 비율(0~1)을 %로. 값이 없으면 null */
export function ratePercent(rate) {
  return num(rate) === null ? null : Math.round(rate * 10000) / 100;
}

/**
 * 기술 경고 표. 파일을 고르면 그 파일의 규칙 행을, 전체면 규칙별로 합친다.
 * 한 파일이라도 영향 행이나 검사 행을 모르면(null) 합계도 알 수 없어 null이다 (0으로 보이면 거짓이라서)
 */
export function warningRows(warnings, fileId) {
  const list = warnings ?? [];
  if (fileId !== 'all') return list.filter((w) => w.fileId === fileId).map((w) => ({ ruleId: w.ruleId, name: w.name, affected: num(w.affected), evaluated: num(w.evaluated), rate: num(w.rate) }));
  const order = [];
  const byRule = new Map();
  for (const w of list) {
    if (!byRule.has(w.ruleId)) {
      byRule.set(w.ruleId, { ruleId: w.ruleId, name: w.name, affected: 0, evaluated: 0 });
      order.push(w.ruleId);
    }
    const t = byRule.get(w.ruleId);
    t.affected = t.affected === null || num(w.affected) === null ? null : t.affected + w.affected;
    t.evaluated = t.evaluated === null || num(w.evaluated) === null ? null : t.evaluated + w.evaluated;
  }
  return order.map((id) => {
    const t = byRule.get(id);
    return { ...t, rate: t.affected !== null && t.evaluated !== null && t.evaluated > 0 ? t.affected / t.evaluated : null };
  });
}

/** 의미 타입 이름. 모르는 값은 서버가 준 그대로 보여 준다 */
export function semanticLabel(type) {
  return valueType({ semanticType: type })?.label ?? type ?? '-';
}

/**
 * 의미 타입 검사 표. 파일을 고르면 그 파일의 컬럼만, 전체면 모든 파일을 파일 이름과 함께 준다.
 * not_stored는 자동 판정 확정이지만 집계가 저장되지 않은 컬럼이라 숫자가 모두 null(조회 불가)이다
 */
export function semanticTable(rows, fileId, files) {
  const label = new Map((files ?? []).map((f) => [f.id, f.label]));
  return (rows ?? [])
    .filter((r) => fileId === 'all' || r.fileId === fileId)
    .map((r) => ({
      key: `${r.fileId}/${r.position}/${r.ruleId ?? ''}`,
      file: label.get(r.fileId) ?? r.fileId,
      column: r.column,
      type: semanticLabel(r.semanticType),
      stored: r.state === 'stored',
      checked: num(r.evaluated),
      missing: num(r.nullOrBlank),
      firstFail: num(r.initialFail),
      passAfterClean: num(r.cleansedPass),
      finalFail: num(r.finalFail),
    }));
}
