import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const compiled = ts.transpileModule(readFileSync(new URL('../src/data/mappingExecution.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const exports = {};
new Function('exports', compiled.outputText)(exports);
const { executionDisplay, isPrepared, createMappingExecutionApi } = exports;

test('a finished Fabric job cannot stand in for verified preparation or candidate data', () => {
  const notebook = { fabricStatus: 'Completed', preparationPending: true };
  assert.equal(isPrepared(notebook), false);
  assert.equal(executionDisplay(notebook).polling, true);
  const pipeline = { fabricStatus: 'Completed', dispatchedAt: '2026-01-01' };
  assert.equal(executionDisplay(pipeline).polling, true);
  assert.notEqual(executionDisplay(pipeline).text, executionDisplay({
    ...pipeline, completedAt: '2026-01-01', executionStatus: 'CANDIDATE_READY',
  }).text);
});

test('the preparation gate requires an active release and verified package', () => {
  const verified = { preparedAt: '2026-01-01', preparationCode: 'package.content.verified.v1' };
  assert.equal(isPrepared(verified), true);
  assert.equal(isPrepared({ ...verified, revokedAt: '2026-01-01' }), false);
  assert.equal(isPrepared({ ...verified, preparedAt: null }), false);
});

test('existing release discovery uses a read and shares the selected batch and target scope', async () => {
  const requests = [];
  const api = createMappingExecutionApi(async (path, init) => {
    requests.push([path, init?.method ?? 'GET']);
  });
  await api.current('batch-a', 'target-a');
  await api.transition('batch-a', 'release-a', 'start');
  assert.deepEqual(requests, [
    ['/api/batches/batch-a/mapping-execution/releases/current?targetVersion=target-a', 'GET'],
    ['/api/batches/batch-a/mapping-execution/releases/release-a/start', 'POST'],
  ]);
});

test('current release read is not restarted by transient busy controls', () => {
  const panel = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  const ledger = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /\[api, batchId, targetVersion, reviewKey, deliveryRefresh, reload\]/);
  assert.doesNotMatch(panel, /\[api, batchId, targetVersion, disabled, working, reload\]/);
  assert.match(panel, /disabled \|\| working \|\| loading \|\| !loaded \|\| blocked/);
  assert.match(ledger, /deliveryRefresh=\{deliveryRefresh\}/);
  assert.match(ledger, /setDeliveryRefresh\(value => value \+ 1\)/);
});

test('failed preparation shows retry only when the server confirms eligibility', () => {
  const release = { fabricStatus: 'Failed', preparationPending: false, preparationCode: 'preparation.failed.v1' };
  assert.equal(executionDisplay(release).text, '실행 준비 실패');
  assert.match(executionDisplay({ ...release, preparationRetryAllowed: true }).text, /재시도 가능/);
  assert.doesNotMatch(executionDisplay({ ...release, preparationRetryAllowed: true, dispatchedAt: '2026-01-01' }).text, /재시도 가능/);
  assert.match(executionDisplay({ ...release, fabricStatus: 'Cancelled', preparationRetryAllowed: true }).text, /취소/);
});

test('client cancellation is distinct from network failure', () => {
  const source = readFileSync(new URL('../src/data/apiLog.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const log = {};
  new Function('exports', code)(log);
  const controller = new AbortController();
  assert.equal(log.isRequestCancelled(new TypeError('Failed to fetch'), controller.signal), false);
  assert.equal(log.isRequestCancelled(new DOMException('Aborted', 'AbortError')), true);
  controller.abort();
  assert.equal(log.isRequestCancelled(new Error('Aborted'), controller.signal), true);
});

test('execution and retry are separate controls, preserving the server retry gate', () => {
  const panel = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /disabled=\{controlsBlocked \|\| retryable\}/);
  assert.match(panel, /disabled=\{controlsBlocked \|\| !retryable\}/);
  assert.match(panel, /run\('execute'\)/);
  assert.match(panel, /run\('retry'\)/);
  assert.match(panel, /latest\?\.preparationPending/);
  assert.match(panel, /release\?\.fabricJobId/);
});
