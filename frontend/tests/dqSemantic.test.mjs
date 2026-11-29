// 2026-11-29(일) [DQ 결과 화면 2단계: 기술 경고 · 의미 타입 검사 탭을 서버 집계로 채워서] 프로파일링 값 계산 시험을 서버 집계 정리 시험으로 교체
import assert from 'node:assert/strict';
import test from 'node:test';
import { ratePercent, semanticLabel, semanticTable, warningRows } from '../src/pages/dq/dqSemantic.mjs';

test('Silver 후보 비율은 서버 값(0~1)을 %로 바꾸고 값이 없으면 null', () => {
  assert.equal(ratePercent(1991 / 2000), 99.55);
  assert.equal(ratePercent(1), 100);
  assert.equal(ratePercent(0), 0);
  assert.equal(ratePercent(null), null);
  assert.equal(ratePercent(undefined), null);
});

const w = (fileId, ruleId, affected, evaluated) => ({ fileId, ruleId, name: ruleId, affected, evaluated, rate: affected !== null && evaluated ? affected / evaluated : null });

test('기술 경고: 파일을 고르면 그 파일 행만 준다', () => {
  const rows = warningRows([w('a', 'R1', 12, 900), w('a', 'R2', 0, 900), w('b', 'R1', 3, 100)], 'a');
  assert.deepEqual(rows.map((r) => [r.ruleId, r.affected, r.evaluated]), [['R1', 12, 900], ['R2', 0, 900]]);
});

test('기술 경고: 전체는 규칙별로 영향 행과 검사 행을 더하고 비율을 다시 계산한다', () => {
  const rows = warningRows([w('a', 'R1', 12, 900), w('b', 'R1', 3, 100), w('a', 'R2', 0, 900), w('b', 'R2', 0, 100)], 'all');
  assert.deepEqual(rows.map((r) => r.ruleId), ['R1', 'R2']);
  assert.equal(rows[0].affected, 15);
  assert.equal(rows[0].evaluated, 1000);
  assert.equal(rows[0].rate, 0.015);
  assert.equal(rows[1].affected, 0);
});

test('기술 경고: 한 파일이라도 값을 모르면 전체 합계는 null이고 0으로 보이지 않는다', () => {
  const rows = warningRows([w('a', 'R1', 12, 900), w('b', 'R1', null, null)], 'all');
  assert.equal(rows[0].affected, null);
  assert.equal(rows[0].evaluated, null);
  assert.equal(rows[0].rate, null);
  assert.deepEqual(warningRows(undefined, 'all'), []);
});

const s = (fileId, position, column, state, o = {}) => ({ fileId, position, column, semanticType: 'EMAIL', state, ruleId: 'SEM_EMAIL', evaluated: 891, nullOrBlank: 109, initialPass: 880, initialFail: 11, cleansedPass: 3, finalFail: 8, ...o });

test('의미 타입 검사: 파일을 고르면 그 파일 컬럼만, 전체면 파일 이름을 붙여 모두 준다', () => {
  const files = [{ id: 'a', label: '상담' }, { id: 'b', label: '민원' }];
  const rows = [s('a', 2, 'CONTACT_EMAIL', 'stored'), s('b', 2, 'MAIL', 'stored')];
  assert.deepEqual(semanticTable(rows, 'a', files).map((r) => r.column), ['CONTACT_EMAIL']);
  const all = semanticTable(rows, 'all', files);
  assert.deepEqual(all.map((r) => r.file), ['상담', '민원']);
  assert.deepEqual([all[0].checked, all[0].missing, all[0].firstFail, all[0].passAfterClean, all[0].finalFail], [891, 109, 11, 3, 8]);
  assert.equal(all[0].type, '이메일');
});

test('의미 타입 검사: 저장되지 않은 컬럼은 숫자가 null이고 stored가 false', () => {
  const [r] = semanticTable([s('a', 3, 'TEL', 'not_stored', { semanticType: 'PHONE', ruleId: null, evaluated: null, nullOrBlank: null, initialFail: null, cleansedPass: null, finalFail: null })], 'all', []);
  assert.equal(r.stored, false);
  assert.equal(r.checked, null);
  assert.equal(r.finalFail, null);
  assert.equal(r.type, '전화번호');
  assert.equal(r.file, 'a');
});

test('의미 타입 이름: 모르는 값은 그대로, 없으면 -', () => {
  assert.equal(semanticLabel('EMAIL'), '이메일');
  assert.equal(semanticLabel('CUSTOM'), 'CUSTOM');
  assert.equal(semanticLabel(null), '-');
});
