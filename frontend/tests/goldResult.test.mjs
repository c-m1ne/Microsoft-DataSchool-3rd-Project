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
// 2026-11-29(일) [실제 Gold 결과 응답을 화면 모양으로 바꾸는 규칙 확인하려고] toGoldLoadResult · goldResultNotice 테스트 추가
const { summarizeGoldResult, formatCount, toGoldLoadResult, goldResultNotice } = mod.exports;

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

const raw = (over = {}) => ({
  mappingRunId: 'm1', goldRunId: 'g1', targetVersion: 'v1', startedAt: '2026-11-29T01:00:00Z', finishedAt: null,
  loadState: 'done', exportReady: true, readCode: null, readDetail: null, tables: [], ...over,
});

test('응답을 화면 모양으로 바꿀 때 모르는 값은 —이고 0은 0으로 남는다', () => {
  const r = toGoldLoadResult(raw({
    goldRunId: null, targetVersion: null, startedAt: null,
    tables: [{ name: 'A', load: 'done', goldRows: 0, quarantinedRows: null, csv: 'ready', failureStage: null, failureReason: null, schema: [] }],
  }), '회원사A', (v) => `KST ${v}`);
  assert.equal(r.goldRunId, '—');
  assert.equal(r.targetVersion, '—');
  assert.equal(r.startedAt, '—');
  assert.equal(r.finishedAt, undefined);
  assert.equal(r.exportReady, true);
  assert.equal(r.tables[0].goldRows, 0);
  assert.equal(r.tables[0].quarantinedRows, null);
  assert.equal(r.tables[0].failureReason, undefined);
});

test('시간은 넘겨 준 변환 함수로 바꾼다', () => {
  const r = toGoldLoadResult(raw({ finishedAt: '2026-11-29T02:00:00Z' }), '회원사A', (v) => `KST ${v}`);
  assert.equal(r.startedAt, 'KST 2026-11-29T01:00:00Z');
  assert.equal(r.finishedAt, 'KST 2026-11-29T02:00:00Z');
  assert.equal(r.batchLabel, '회원사A');
});

test('테이블별 결과를 못 읽어도 적재 상태와 이유를 안내한다', () => {
  assert.deepEqual(goldResultNotice({ loadState: 'done', readCode: 'no_export_rows' }), {
    title: '골드 적재는 끝났어요', reason: '테이블별 결과가 아직 기록되지 않았어요.', detail: undefined,
  });
  assert.equal(goldResultNotice({ loadState: 'running', readCode: 'not_found' }).title, '골드 테이블에 적재하는 중이에요');
  assert.equal(goldResultNotice({ loadState: 'failed', readCode: 'not_configured' }).title, '골드 적재에 실패했어요');
});

test('읽기 실패일 때만 상세를 붙인다', () => {
  assert.equal(goldResultNotice({ loadState: 'done', readCode: 'read_failed', readDetail: 'SqlException 18456' }).detail, 'SqlException 18456');
  assert.equal(goldResultNotice({ loadState: 'done', readCode: 'no_export_rows', readDetail: 'x' }).detail, undefined);
});
