// 2026-11-28(토) [프로파일링 리뷰 화면 목업 반영]으로 컬럼 요약 · 필터 · 정렬 계산 추가
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 누락률(%) = (NULL + 빈값) / 전체 행, 소수 첫째 자리까지. 값이 모자라면 null. 누락의 뜻은 데이터 팀 확인 전(blank_count와 같은지 확인 안 됨) */
export function missRate(c) {
  const total = num(c.total);
  const nul = num(c.nullCount);
  const emp = num(c.emptyCount);
  if (total === null || total <= 0 || nul === null || emp === null) return null;
  return Math.round(((nul + emp) / total) * 1000) / 10;
}

/** 형식 불일치 건수. invalid_count로 보며 type_invalid_count와 어느 쪽이 맞는지는 데이터 팀 확인 전. 없으면 null */
export function badCount(c) {
  return num(c.invalidCount);
}

/** 100% 누적 막대 구간(표준 형식 · 정규화 가능 · 형식 불일치 · 누락). 네 값이 모두 있어야 하며, 합이 전체 행과 같은지도 함께 돌려준다 */
export function segments(c) {
  const parts = [num(c.standardCount), num(c.normalizableCount), num(c.invalidCount), num(c.blankCount)];
  if (parts.some((v) => v === null)) return null;
  const [standard, normalizable, invalid, blank] = parts;
  const sum = standard + normalizable + invalid + blank;
  const total = num(c.total);
  return {
    sum,
    matchesTotal: total !== null && sum === total,
    items: [
      { key: 'standard', label: '표준 형식', count: standard },
      { key: 'normalizable', label: '정규화 가능', count: normalizable },
      { key: 'invalid', label: '형식 불일치', count: invalid },
      { key: 'blank', label: '누락', count: blank },
    ],
  };
}

/** 요약 카드 네 개: 전체 행 · 전체 컬럼 · 누락이 있는 컬럼 · 형식 불일치 컬럼. 알 수 없으면 null */
// 2026-11-28(토) [결과가 없을 때 0으로 보이면 거짓이라] 컬럼이 하나도 없으면 모든 값을 null(알 수 없음)로 돌려주도록 수정
export function summarize(columns) {
  if (columns.length === 0) return { rows: null, columns: null, missing: null, bad: null };
  const rows = columns.length > 0 ? num(columns[0].total) : null;
  const rates = columns.map(missRate);
  const bads = columns.map(badCount);
  return {
    rows,
    columns: columns.length,
    missing: rates.some((v) => v === null) ? null : rates.filter((v) => v > 0).length,
    bad: bads.some((v) => v === null) ? null : bads.filter((v) => v > 0).length,
  };
}

/** 컬럼 찾기와 필터(전체 · 누락 있음 · 형식 불일치)와 정렬(원본 순서 · 누락률 높은 순 · 형식 불일치 많은 순) */
export function filterRows(columns, { q = '', filter = 'all', sort = 'orig' } = {}) {
  const needle = q.trim().toLowerCase();
  let rows = columns.filter((c) => !needle || c.name.toLowerCase().includes(needle));
  if (filter === 'miss') rows = rows.filter((c) => (missRate(c) ?? 0) > 0);
  if (filter === 'bad') rows = rows.filter((c) => (badCount(c) ?? 0) > 0);
  if (sort === 'miss') rows = [...rows].sort((a, b) => (missRate(b) ?? -1) - (missRate(a) ?? -1));
  if (sort === 'bad') rows = [...rows].sort((a, b) => (badCount(b) ?? -1) - (badCount(a) ?? -1));
  return rows;
}
