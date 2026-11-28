// 2026-11-26(목) [골드 적재 시작 조건과 진행 문구가 규칙대로인지 확인하려고] 골드 적재 판정 · 상태 문구 테스트 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../src/data/mappingExecution.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('exports', 'require', 'module', code)(mod.exports, () => null, mod);
const { isCandidateReady, goldLoadDisplay, describeExecutionCode, executionDisplay, executionError } = mod.exports;

const release = (over) => ({ completedAt: '2026-11-26T08:00:00Z', revokedAt: null, executionStatus: 'CANDIDATE_READY', ...over });

test('Gold 후보가 준비되고 철회되지 않은 실행만 적재할 수 있다', () => {
  assert.equal(isCandidateReady(release()), true);
  assert.equal(isCandidateReady(release({ executionStatus: 'CANDIDATE_READY_WITH_QUARANTINE' })), true);
  assert.equal(isCandidateReady(release({ executionStatus: 'SUCCEEDED' })), false);
  assert.equal(isCandidateReady(release({ completedAt: null })), false);
  assert.equal(isCandidateReady(release({ revokedAt: '2026-11-26T09:00:00Z' })), false);
  assert.equal(isCandidateReady(undefined), false);
});

test('Fabric 상태별 안내와 폴링 여부', () => {
  assert.deepEqual(goldLoadDisplay(null), { text: '아직 적재를 시작하지 않았어요.', polling: false, failed: false });
  assert.equal(goldLoadDisplay('InProgress').polling, true);
  assert.equal(goldLoadDisplay('NotStarted').polling, true);
  assert.equal(goldLoadDisplay('Unavailable').polling, true);
  assert.equal(goldLoadDisplay('RUNNING', 'Completed').polling, true);
  assert.equal(goldLoadDisplay('GOLD_LOADED').polling, false);
  assert.equal(goldLoadDisplay('NOTHING_TO_LOAD').text, '적재할 Gold 후보 행이 없어요.');
  assert.equal(goldLoadDisplay('Failed').failed, true);
  assert.equal(goldLoadDisplay('Cancelled').polling, false);
});

test('골드 적재 오류 코드는 안내 문구로 바뀐다', () => {
  assert.match(describeExecutionCode('gold_load_mapping_run_unconfirmed'), /매핑 실행 ID/);
  assert.match(describeExecutionCode('gold_load_configuration_required'), /GoldPipelineId/);
});

test('Unprepared release is ready for explicit preparation rather than indefinite polling', () => {
  const state = { preparedAt: null, preparationCode: null, preparationPending: false };
  assert.match(executionDisplay(state).text, /준비할 수 있어요/);
  assert.notEqual(executionDisplay(state).polling, true);
});

test('Unknown preparation acceptance remains blocked and displays a reconciliation message', () => {
  const state = { preparationCode: 'preparation.pending.v1', preparationPending: true, preparationJobRegistered: false };
  assert.match(executionDisplay(state).text, /중복 요청을 차단/);
  assert.equal(executionDisplay(state).polling, true);
});

test('Definite Fabric rejection has an actionable sanitized error', () => {
  assert.match(executionError({ status: 503, message: JSON.stringify({ code: 'mapping_preparation_fabric_permission_required' }) }), /실행 권한/);
  assert.match(describeExecutionCode('mapping_preparation_fabric_item_not_found'), /Notebook/);
});
