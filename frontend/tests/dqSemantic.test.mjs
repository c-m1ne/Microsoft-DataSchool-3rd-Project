// 2026-11-28(토) [실버 테이블 적재 DQ 목업 반영]으로 의미 타입 검사 표 계산 시험 추가
import assert from 'node:assert/strict';
import test from 'node:test';
import { semanticRow, semanticRows, silverRate } from '../src/pages/dq/dqSemantic.mjs';

const col = (o) => ({ name: 'email', semanticType: '이메일', standardCount: 971, normalizableCount: 8, invalidCount: 6, blankCount: 10, ...o });

test('목업의 숫자 관계: 최초 실패 = 정제 후 통과 + 최종 실패, 검사값 + 누락값 = 입력 행 - 빈 행', () => {
  const r = semanticRow(col({}));
  assert.deepEqual(r, { name: 'email', semanticType: '이메일', checked: 985, missing: 10, firstFail: 14, passAfterClean: 8, finalFail: 6 });
  assert.equal(r.checked + r.missing, 995);
});

test('집계값이 모자라면 계산하지 않고 null', () => {
  const r = semanticRow(col({ standardCount: undefined, invalidCount: null }));
  assert.equal(r.checked, null);
  assert.equal(r.firstFail, null);
  assert.equal(r.finalFail, null);
  assert.equal(r.missing, 10);
});

test('의미 타입이 없는 컬럼은 표에 올리지 않는다', () => {
  assert.deepEqual(semanticRows([col({}), col({ name: 'memo', semanticType: null }), col({ name: 'x', semanticType: '' })]).map((r) => r.name), ['email']);
});

test('Silver 후보 비율', () => {
  assert.equal(silverRate(982, 1000), 98.2);
  assert.equal(silverRate(0, 0), 0);
  assert.equal(silverRate(null, 1000), null);
});
