// 2026-11-28(토) [프로파일링 리뷰 화면 목업 반영]으로 컬럼 요약 · 필터 · 정렬 계산 추가
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// 2026-11-29(일) [보련님 답변: 누락은 null_count + empty_count, blank_count에는 NULL이 없다]으로 확인 안 됨 문구 정리
/** 누락률(%) = (NULL + 빈값) / 전체 행, 소수 첫째 자리까지. 값이 모자라면 null */
export function missRate(c) {
  const total = num(c.total);
  const nul = num(c.nullCount);
  const emp = num(c.emptyCount);
  if (total === null || total <= 0 || nul === null || emp === null) return null;
  return Math.round(((nul + emp) / total) * 1000) / 10;
}

/** 형식 불일치 건수 = invalid_count(이메일 · 전화번호 · 생년월일 형식 오류). type_invalid_count(추론 타입 변환 실패)는 다른 검사라 더하지 않는다. 없으면 null */
export function badCount(c) {
  return num(c.invalidCount);
}

// 2026-11-29(일) [보련님 답변: total_count = null + blank + standard + normalizable + invalid]으로 NULL 구간을 추가하고 누락 구간을 빈 값(blank_count)으로 수정
/** 100% 누적 막대 구간(표준 형식 · 정규화 가능 · 형식 불일치 · NULL · 빈 값). 다섯 값이 모두 있어야 하며, 합이 전체 행과 같은지도 함께 돌려준다. 형식 검사를 한 컬럼에서만 합이 맞는다 */
export function segments(c) {
  const parts = [num(c.standardCount), num(c.normalizableCount), num(c.invalidCount), num(c.nullCount), num(c.blankCount)];
  if (parts.some((v) => v === null)) return null;
  const [standard, normalizable, invalid, nul, blank] = parts;
  const sum = standard + normalizable + invalid + nul + blank;
  const total = num(c.total);
  return {
    sum,
    matchesTotal: total !== null && sum === total,
    items: [
      { key: 'standard', label: '표준 형식', count: standard },
      { key: 'normalizable', label: '정규화 가능', count: normalizable },
      { key: 'invalid', label: '형식 불일치', count: invalid },
      { key: 'null', label: 'NULL', count: nul },
      { key: 'blank', label: '빈 값', count: blank },
    ],
  };
}

const DISPLAY_TYPE = { URL: 'URL', URI: 'URI', IDENTIFIER_CANDIDATE: '식별자 후보', CODE_CANDIDATE: '코드 후보', CATEGORY_CANDIDATE: '범주 후보' };
const SEMANTIC_TYPE = { EMAIL: '이메일', PHONE: '전화번호', DATE_OF_BIRTH: '생년월일' };

// 2026-11-29(일) [보련님 답변: 값 유형은 display_type과 semantic_type 두 곳에 나뉘어 있다]으로 값 유형 표시 계산 추가
/** 값 유형 표시. display_type이 있으면 그것을, 없으면 semantic_type(EMAIL · PHONE · DATE_OF_BIRTH)을 쓴다. semantic_status는 함께 돌려준다. 둘 다 없으면 null */
export function valueType(c) {
  const d = typeof c.displayType === 'string' && c.displayType ? c.displayType : null;
  if (d) return { label: DISPLAY_TYPE[d.toUpperCase()] ?? d, status: null };
  const t = typeof c.semanticType === 'string' && c.semanticType ? c.semanticType : null;
  if (!t) return null;
  const status = typeof c.semanticStatus === 'string' && c.semanticStatus ? c.semanticStatus : null;
  return { label: SEMANTIC_TYPE[t.toUpperCase()] ?? t, status };
}

// 2026-11-29(일) [보련님 요청: 형식 검사 대상이 아닌 컬럼은 invalid_count가 NULL이 정상이라 불일치 없음이 —로 나오던 문제]로 집계 불가 판정을 추가
/** 형식 불일치를 세지 못하는 컬럼인지: 형식 검사 결과(type_invalid_count)나 판정 상태(semantic_status)가 없거나, 의미 타입이 확정 · 후보인데 invalid_count가 없는 컬럼 */
function cannotCountBad(c) {
  if (num(c.typeInvalidCount) === null || !c.semanticStatus) return true;
  return !!c.semanticType && ['CONFIRMED', 'CANDIDATE'].includes(c.semanticStatus) && num(c.invalidCount) === null;
}

/** 요약 카드 네 개: 전체 행 · 전체 컬럼 · 누락이 있는 컬럼 · 형식 불일치 컬럼. 알 수 없으면 null */
// 2026-11-28(토) [결과가 없을 때 0으로 보이면 거짓이라] 컬럼이 하나도 없으면 모든 값을 null(알 수 없음)로 돌려주도록 수정
export function summarize(columns) {
  if (columns.length === 0) return { rows: null, columns: null, missing: null, bad: null };
  const rows = columns.length > 0 ? num(columns[0].total) : null;
  const rates = columns.map(missRate);
  return {
    rows,
    columns: columns.length,
    missing: rates.some((v) => v === null) ? null : rates.filter((v) => v > 0).length,
    // 2026-11-29(일) [보련님 요청: 불일치 없음은 0, 집계 불가만 —]으로 집계 불가 컬럼이 하나라도 있으면 null, 아니면 불일치가 있는 컬럼 수(없으면 0)로 수정
    bad: columns.some(cannotCountBad) ? null : columns.filter((c) => (badCount(c) ?? 0) > 0).length,
  };
}

// 2026-11-29(일) [값 분포 컬럼이 column_profile에 생겨서] 값 분포가 있는지와 없을 때 이유 문구 계산 추가. 상태 값의 뜻은 표에서 본 값으로 짐작한 것이라 데이터 팀 확인 전
// 2026-11-29(일) [사용자 요청: 관측값 분포는 코드형과 범주형만]으로 값 분포를 코드 후보 · 범주 후보 컬럼에만 보이도록 수정
const DISTRIBUTION_TYPES = ['CODE_CANDIDATE', 'CATEGORY_CANDIDATE'];

/** 값 분포를 보일 수 있는 유형인지: display_type이 코드 후보 또는 범주 후보 */
export function isCodeOrCategory(c) {
  return typeof c.displayType === 'string' && DISTRIBUTION_TYPES.includes(c.displayType.toUpperCase());
}

/** 값 분포를 보일 수 있는지: 코드 · 범주 유형이고, 풀린 값 분포에 상위 값이 하나라도 있어야 한다 */
export function hasDistribution(c) {
  const d = c.valueDistribution;
  return isCodeOrCategory(c) && !!d && Array.isArray(d.topValues) && d.topValues.length > 0;
}

const NOTE = {
  NOT_CANDIDATE: '코드나 범주로 보이지 않아 값 분포를 만들지 않았어요',
  EXCLUDED_PERSONAL_DATA: '개인정보 컬럼이라 값 분포를 제공하지 않아요',
};

/** 값 분포가 없을 때 이유. 상태를 모르면 상태 이름을 그대로 보이고, 상태도 없으면 null */
export function distributionNote(c) {
  const s = typeof c.valueDistributionStatus === 'string' && c.valueDistributionStatus ? c.valueDistributionStatus : null;
  if (s?.startsWith('EXCLUDED_')) return NOTE[s] ?? '개인정보 여부를 판단하지 못해 값 분포를 제공하지 않아요';
  if (!isCodeOrCategory(c)) return '코드형이나 범주형 컬럼만 값 분포를 보여줘요';
  if (!s) return null;
  if (s === 'PROVIDED') return hasDistribution(c) ? null : '값 분포를 읽지 못했어요';
  if (NOTE[s]) return NOTE[s];
  return s.startsWith('EXCLUDED_') ? '개인정보 여부를 판단하지 못해 값 분포를 제공하지 않아요' : s;
}

/** 컬럼 찾기와 필터(전체 · 누락 있음 · 형식 불일치 · 값 분포 있음)와 정렬(원본 순서 · 누락률 높은 순 · 형식 불일치 많은 순) */
export function filterRows(columns, { q = '', filter = 'all', sort = 'orig' } = {}) {
  const needle = q.trim().toLowerCase();
  let rows = columns.filter((c) => !needle || c.name.toLowerCase().includes(needle));
  if (filter === 'miss') rows = rows.filter((c) => (missRate(c) ?? 0) > 0);
  if (filter === 'bad') rows = rows.filter((c) => (badCount(c) ?? 0) > 0);
  if (filter === 'dist') rows = rows.filter(hasDistribution);
  if (sort === 'miss') rows = [...rows].sort((a, b) => (missRate(b) ?? -1) - (missRate(a) ?? -1));
  if (sort === 'bad') rows = [...rows].sort((a, b) => (badCount(b) ?? -1) - (badCount(a) ?? -1));
  return rows;
}
