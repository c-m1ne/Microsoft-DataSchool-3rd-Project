// 2026-11-29(일) [DQ 결과 화면 3단계: 격리 상세] 사유 문구와 페이지 범위 시험 추가
import assert from 'node:assert/strict';
import test from 'node:test';
import { failureReason, pageOffsets, pageRange } from '../src/pages/dq/dqQuarantine.mjs';

test('사유: 의미 타입이 있으면 형식 불일치, 없으면 규칙 ID, 둘 다 없으면 조회 불가', () => {
  assert.equal(failureReason({ semanticType: 'EMAIL', ruleId: 'X' }), '이메일 형식이 맞지 않아요');
  assert.equal(failureReason({ semanticType: null, ruleId: 'RULE_A' }), 'RULE_A');
  assert.equal(failureReason({ semanticType: null, ruleId: null }), '사유 조회 불가');
});

test('페이지 범위: 마지막 페이지는 남은 행까지, 행이 없으면 null', () => {
  assert.deepEqual(pageRange(40, 30, 10), { from: 31, to: 40, total: 40 });
  assert.deepEqual(pageRange(40, 0, 30), { from: 1, to: 30, total: 40 });
  assert.equal(pageRange(0, 0, 0), null);
});

test('이전 · 다음 위치: 첫 페이지는 이전이 없고 마지막 페이지는 다음이 없다', () => {
  assert.deepEqual(pageOffsets(40, 0, 30), { prev: null, next: 30 });
  assert.deepEqual(pageOffsets(40, 30, 30), { prev: 0, next: null });
  assert.deepEqual(pageOffsets(30, 0, 30), { prev: null, next: null });
  assert.deepEqual(pageOffsets(100, 90, 30), { prev: 60, next: null });
});
