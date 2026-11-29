// 2026-11-28(토) [실버 테이블 적재 DQ 목업 반영]으로 의미 타입 검사 표 계산 시험 추가
import assert from 'node:assert/strict';
import test from 'node:test';
import { ratePercent, semanticRow, semanticRows } from '../src/pages/dq/dqSemantic.mjs';

const col = (o) => ({ name: 'email', total: 1000, semanticType: 'EMAIL', semanticStatus: null, standardCount: 971, normalizableCount: 8, invalidCount: 6, nullCount: 5, blankCount: 10, ...o });

// 2026-11-29(일) [보련님 답변: total = null + blank + standard + normalizable + invalid]으로 누락값에 NULL을 더하도록 시험 수정
test('검사값 + 누락값 = 전체 행, 최초 실패 = 정제 후 통과 + 최종 실패', () => {
  const r = semanticRow(col({}));
  assert.deepEqual(r, { name: 'email', semanticType: '이메일', semanticStatus: null, checked: 985, missing: 15, firstFail: 14, passAfterClean: 8, finalFail: 6 });
  assert.equal(r.checked + r.missing, 1000);
});

test('집계값이 모자라면 계산하지 않고 null', () => {
  const r = semanticRow(col({ standardCount: undefined, invalidCount: null }));
  assert.equal(r.checked, null);
  assert.equal(r.firstFail, null);
  assert.equal(r.finalFail, null);
  assert.equal(r.missing, 15);
  assert.equal(semanticRow(col({ nullCount: undefined })).missing, null);
});

test('의미 타입이 없는 컬럼은 표에 올리지 않는다', () => {
  assert.deepEqual(semanticRows([col({}), col({ name: 'memo', semanticType: null }), col({ name: 'x', semanticType: '' })]).map((r) => r.name), ['email']);
});

// 2026-11-29(일) [후보 비율을 서버가 계산해서] 비율 변환 시험으로 교체
test('Silver 후보 비율은 서버 값(0~1)을 %로 바꾸고 값이 없으면 null', () => {
  assert.equal(ratePercent(1991 / 2000), 99.55);
  assert.equal(ratePercent(0.991), 99.1);
  assert.equal(ratePercent(1), 100);
  assert.equal(ratePercent(0), 0);
  assert.equal(ratePercent(null), null);
  assert.equal(ratePercent(undefined), null);
});
