// 2026-11-29(일) [골드 적재 결과 화면의 집계 · 상태 문구가 규칙대로인지 확인하려고] 골드 적재 결과 요약 테스트 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../src/data/goldResult.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('exports', 'require', 'module', code)(mod.exports, () => null, mod);
const { summarizeGoldResult, formatCount } = mod.exports;

const table = (load, goldRows, quarantinedRows, csv) => ({ name: 'T', load, goldRows, quarantinedRows, csv, schema: [] });

test('일부 테이블이 실패하면 오류로 보이고 집계된 테이블만 부분 집계로 더한다', () => {
  const s = summarizeGoldResult([table('done', 3, 1, 'ready'), table('done', 2, 0, 'making'), table('failed', null, null, 'none')]);
  assert.equal(s.gold.kind, 'failed');
  assert.equal(s.gold.text, '일부 적재 실패 · 2/3개 완료');
  assert.equal(s.done, 2);
  assert.equal(s.rows, 5);
  assert.equal(s.quarantined, 1);
  assert.equal(s.partial, true);
  assert.equal(s.active, true);
  assert.deepEqual(s.csv, { text: '파일 생성 중 · 1/2개', tone: 'run' });
});

test('모든 테이블이 끝나고 CSV도 준비되면 완료다', () => {
  const s = summarizeGoldResult([table('done', 3, 1, 'ready'), table('done', 2, 0, 'ready')]);
  assert.equal(s.gold.kind, 'done');
  assert.equal(s.gold.text, '적재 완료 · 2/2개');
  assert.equal(s.partial, false);
  assert.equal(s.active, false);
  assert.deepEqual(s.csv, { text: '다운로드 가능 · 2/2개', tone: 'ok' });
});

test('집계된 값이 하나도 없으면 0이 아니라 null이다', () => {
  const s = summarizeGoldResult([table('running', null, null, 'waiting'), table('waiting', null, null, 'waiting')]);
  assert.equal(s.gold.kind, 'running');
  assert.equal(s.rows, null);
  assert.equal(s.quarantined, null);
  assert.equal(s.partial, false);
  assert.equal(s.active, true);
  assert.deepEqual(s.csv, { text: '생성 대기', tone: 'wait' });
  assert.equal(formatCount(null), '—');
  assert.equal(formatCount(0), '0');
  assert.equal(formatCount(1450), '1,450');
});

test('CSV 생성에 실패해도 골드 적재 상태는 완료로 남는다', () => {
  const s = summarizeGoldResult([table('done', 3, 0, 'ready'), table('done', 2, 0, 'failed')]);
  assert.equal(s.gold.kind, 'done');
  assert.deepEqual(s.csv, { text: '일부 생성 실패 · 1/2개 가능', tone: 'err' });
  assert.equal(s.active, false);
});

test('CSV 대상이 아닌 테이블은 CSV 집계에서 뺀다', () => {
  const s = summarizeGoldResult([table('done', 3, 0, 'ready'), table('failed', null, null, 'none')]);
  assert.deepEqual(s.csv, { text: '다운로드 가능 · 1/1개', tone: 'ok' });
});
