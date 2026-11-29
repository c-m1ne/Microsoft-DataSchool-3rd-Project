// 2026-11-28(토) [프로파일링 리뷰 화면 목업 반영]으로 누락률 · 형식 불일치 · 100% 막대 · 필터 계산 테스트 추가
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { badCount, distributionNote, filterRows, hasDistribution, isCodeOrCategory, missRate, segments, summarize, valueType } from '../src/pages/profiling/profileReview.mjs';

const col = (name, over = {}) => ({ name, total: 1000, nullCount: 0, emptyCount: 0, invalidCount: 0, ...over });
// 2026-11-29(일) [형식 불일치 집계 불가 판정에 type_invalid_count · semantic_status가 필요해서] 요약 시험용 컬럼 추가
const sc = (name, over = {}) => col(name, { typeInvalidCount: 0, semanticStatus: 'NONE', ...over });

test('누락률은 NULL과 빈값을 더해 전체 행으로 나누고 소수 첫째 자리까지 본다', () => {
  assert.equal(missRate(col('a', { nullCount: 20, emptyCount: 15 })), 3.5);
  assert.equal(missRate(col('b')), 0);
});

test('전체 행이나 NULL · 빈값을 모르면 누락률도 모른다', () => {
  assert.equal(missRate(col('a', { total: null })), null);
  assert.equal(missRate(col('a', { total: 0 })), null);
  assert.equal(missRate(col('a', { nullCount: undefined })), null);
});

test('형식 불일치 건수는 invalid_count이고 없으면 null이다', () => {
  assert.equal(badCount(col('a', { invalidCount: 12 })), 12);
  assert.equal(badCount(col('a', { invalidCount: undefined })), null);
});

// 2026-11-29(일) [보련님 답변: total_count = null + blank + standard + normalizable + invalid]으로 막대 시험을 다섯 값 기준으로 수정
test('100% 막대는 다섯 값이 모두 있어야 만들고 합이 전체 행과 같은지 알려 준다', () => {
  const ok = segments(col('a', { standardCount: 900, normalizableCount: 53, invalidCount: 12, nullCount: 20, blankCount: 15 }));
  assert.equal(ok.sum, 1000);
  assert.equal(ok.matchesTotal, true);
  assert.deepEqual(ok.items.map((i) => i.label), ['표준 형식', '정규화 가능', '형식 불일치', 'NULL', '빈 값']);
  assert.equal(segments(col('a', { standardCount: 900, normalizableCount: 53, invalidCount: 12, nullCount: 20 })), null);
  assert.equal(segments(col('a', { standardCount: 900, normalizableCount: 53, invalidCount: 12, nullCount: 20, blankCount: 30 })).matchesTotal, false);
});

test('값 유형은 display_type을 먼저, 없으면 semantic_type을 쓴다', () => {
  assert.deepEqual(valueType(col('a', { displayType: 'IDENTIFIER_CANDIDATE', semanticType: 'EMAIL' })), { label: '식별자 후보', status: null });
  assert.deepEqual(valueType(col('a', { displayType: 'URL' })), { label: 'URL', status: null });
  assert.deepEqual(valueType(col('a', { semanticType: 'PHONE', semanticStatus: 'checked' })), { label: '전화번호', status: 'checked' });
  assert.deepEqual(valueType(col('a', { semanticType: 'DATE_OF_BIRTH' })), { label: '생년월일', status: null });
  assert.equal(valueType(col('a')), null);
  assert.equal(valueType(col('a', { displayType: 'NEW_KIND' })).label, 'NEW_KIND');
});

test('요약 카드는 컬럼마다 값이 있을 때만 센다', () => {
  const cols = [sc('a'), sc('b', { nullCount: 10 }), sc('c', { invalidCount: 3 })];
  assert.deepEqual(summarize(cols), { rows: 1000, columns: 3, missing: 1, bad: 1 });
});

// 2026-11-29(일) [보련님 요청: 형식 불일치 컬럼 카드는 불일치 없음이면 0, 집계 불가만 —]으로 시험을 새 규칙에 맞게 수정
test('형식 검사 대상이 아닌 컬럼(invalid_count NULL)이 섞여 있어도 불일치 컬럼 수를 센다', () => {
  const cols = [sc('EMAIL', { invalidCount: 8, semanticType: 'EMAIL', semanticStatus: 'CONFIRMED' }), sc('PHONE', { invalidCount: 6, semanticType: 'PHONE', semanticStatus: 'CONFIRMED' }), sc('NAME', { invalidCount: undefined }), sc('ID', { invalidCount: null }), sc('OK', { invalidCount: 0 })];
  assert.equal(summarize(cols).bad, 2);
});

test('검사 대상 컬럼이 없거나 불일치가 없으면 0이다', () => {
  assert.equal(summarize([sc('A', { invalidCount: null }), sc('B', { invalidCount: null })]).bad, 0);
  assert.equal(summarize([sc('EMAIL', { invalidCount: 0, semanticType: 'EMAIL', semanticStatus: 'CONFIRMED' })]).bad, 0);
});

test('의미 타입이 확정 · 후보인데 invalid_count가 없거나 판정 값이 없으면 집계 불가(null)다', () => {
  assert.equal(summarize([sc('E', { invalidCount: null, semanticType: 'EMAIL', semanticStatus: 'CONFIRMED' })]).bad, null);
  assert.equal(summarize([sc('E', { invalidCount: null, semanticType: 'EMAIL', semanticStatus: 'CANDIDATE' })]).bad, null);
  assert.equal(summarize([sc('A', { typeInvalidCount: null })]).bad, null);
  assert.equal(summarize([sc('A', { semanticStatus: null })]).bad, null);
});

test('컬럼 찾기 · 누락 있음 · 형식 불일치 필터와 정렬', () => {
  const cols = [col('ID'), col('PHONE', { nullCount: 35, invalidCount: 12 }), col('URL', { nullCount: 5, invalidCount: 3 })];
  assert.deepEqual(filterRows(cols, { q: 'ph' }).map((c) => c.name), ['PHONE']);
  assert.deepEqual(filterRows(cols, { filter: 'miss' }).map((c) => c.name), ['PHONE', 'URL']);
  assert.deepEqual(filterRows(cols, { filter: 'bad', sort: 'bad' }).map((c) => c.name), ['PHONE', 'URL']);
  assert.deepEqual(filterRows(cols, { sort: 'miss' }).map((c) => c.name), ['PHONE', 'URL', 'ID']);
});

// 2026-11-28(토) [결과가 없을 때 0으로 보이면 거짓이라] 컬럼이 없으면 요약이 모두 null인지 시험 추가
test('컬럼이 하나도 없으면 요약은 모두 알 수 없음(null)', () => {
  assert.deepEqual(summarize([]), { rows: null, columns: null, missing: null, bad: null });
});

// 2026-11-29(일) [값 분포 컬럼이 column_profile에 생겨서] 값 분포 있음 판단 · 없는 이유 문구 · 필터 시험 추가
// 2026-11-29(일) [사용자 요청: 관측값 분포는 코드형과 범주형만]으로 시험을 코드 · 범주 후보 기준으로 수정
const CODE = { displayType: 'CODE_CANDIDATE' };

test('값 분포는 코드형이나 범주형이고 상위 값이 하나라도 있어야 있는 것으로 본다', () => {
  const dist = { topValues: [{ value: 'KO', count: 931, ratio: 0.931 }] };
  assert.equal(hasDistribution(col('a', { ...CODE, valueDistribution: dist })), true);
  assert.equal(hasDistribution(col('a', { displayType: 'CATEGORY_CANDIDATE', valueDistribution: dist })), true);
  assert.equal(hasDistribution(col('a', { ...CODE, valueDistribution: { topValues: [] } })), false);
  assert.equal(hasDistribution(col('a', { ...CODE, valueDistribution: null })), false);
  assert.equal(hasDistribution(col('a', CODE)), false);
});

test('코드형 · 범주형이 아니면 분포가 있어도 보이지 않는다', () => {
  const dist = { topValues: [{ value: 'KO', count: 931 }] };
  for (const displayType of ['URL', 'URI', 'IDENTIFIER_CANDIDATE', undefined, null]) {
    assert.equal(hasDistribution(col('a', { displayType, valueDistribution: dist })), false);
  }
  assert.equal(isCodeOrCategory(col('a', { displayType: 'code_candidate' })), true);
});

test('값 분포가 없을 때 이유는 상태로 알려 주고 모르는 상태는 이름 그대로 보인다', () => {
  assert.equal(distributionNote(col('a', CODE)), null);
  assert.equal(distributionNote(col('a', { ...CODE, valueDistributionStatus: 'PROVIDED', valueDistribution: { topValues: [{ value: 'x', count: 1 }] } })), null);
  assert.equal(distributionNote(col('a', { ...CODE, valueDistributionStatus: 'PROVIDED' })), '값 분포를 읽지 못했어요');
  assert.match(distributionNote(col('a', { ...CODE, valueDistributionStatus: 'EXCLUDED_PERSONAL_DATA' })), /개인정보/);
  assert.match(distributionNote(col('a', { ...CODE, valueDistributionStatus: 'EXCLUDED_PRIVACY_UNDETERMINED' })), /판단하지 못해/);
  assert.match(distributionNote(col('a', { ...CODE, valueDistributionStatus: 'NOT_CANDIDATE' })), /만들지 않았어요/);
  assert.equal(distributionNote(col('a', { ...CODE, valueDistributionStatus: 'SOMETHING_NEW' })), 'SOMETHING_NEW');
});

test('코드형 · 범주형이 아닌 컬럼은 유형 때문에 분포를 안 보인다고 알려 주고, 개인정보 제외가 먼저다', () => {
  assert.match(distributionNote(col('a', { displayType: 'URL' })), /코드형이나 범주형/);
  assert.match(distributionNote(col('a', { valueDistributionStatus: 'PROVIDED' })), /코드형이나 범주형/);
  assert.match(distributionNote(col('a', { displayType: 'URL', valueDistributionStatus: 'EXCLUDED_PERSONAL_DATA' })), /개인정보/);
});

test('값 분포 있음 필터는 코드형 · 범주형 분포가 있는 컬럼만 남긴다', () => {
  const dist = { topValues: [{ value: 'KO', count: 1 }] };
  const cols = [col('ID'), col('URL', { displayType: 'URL', valueDistribution: dist }), col('LANG', { ...CODE, valueDistribution: dist })];
  assert.deepEqual(filterRows(cols, { filter: 'dist' }).map((c) => c.name), ['LANG']);
});
