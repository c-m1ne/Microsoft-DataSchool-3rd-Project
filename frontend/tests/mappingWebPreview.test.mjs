import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/data/mappingWebPreview.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  reportDiagnostics: true,
});
assert.equal((compiled.diagnostics ?? []).length, 0);
const module = { exports: {} };
new Function('exports', 'module', compiled.outputText)(module.exports, module);
const { parseMappingWebPreview, createMappingWebPreviewApi } = module.exports;

const batchId = '12345678-1234-1234-1234-123456789abc';
function preview() {
  return {
    schemaVersion: 'maps-mapping-web-preview-1', status: 'read_only_review',
    scope: { customerId: 'synthetic-customer', projectId: 'synthetic-project',
      batchId: 'synthetic-source-batch', requestId: 'synthetic-request' },
    inputFingerprint: 'a'.repeat(64), resultFingerprint: 'b'.repeat(64), resultVersion: 'result-v1',
    metadataVersion: 'metadata-v1', targetVersion: 'target-v1', dictionaryVersion: 'dictionary-v1',
    rulesVersion: 'rule-v1', modelUsed: false, azureSearchUsed: false,
    sourceAuthorityVerified: false, targetAuthorityVerified: false,
    reviewRequired: true, approvalEligible: false, executionAllowed: false,
    rows: [
      { source: { systemId: 'synthetic-system', tableId: 'synthetic-source-table', columnId: 'synthetic-a',
        columnName: 'FIELD_A', dataType: 'string' },
        status: 'candidate', candidates: [{ target: { tableId: 'synthetic-target-table',
          tableName: 'TARGET_TABLE', columnId: 'synthetic-target', columnName: 'TARGET_A', dataType: 'string' },
          termId: 'synthetic-term', method: 'same_term_id_and_exact_data_type', ruleVersion: 'rule-v1',
          confidence: null, verifiedByReviewer: false }],
        holdReasons: [], reviewStatus: 'not_reviewed', confidence: null },
      { source: { systemId: 'synthetic-system', tableId: 'synthetic-source-table', columnId: 'synthetic-b',
        columnName: 'FIELD_B', dataType: 'string' }, status: 'held', candidates: [],
        holdReasons: ['target_not_confirmed'], reviewStatus: 'not_reviewed', confidence: null },
    ],
  };
}

test('reads exact Source and Target identities without invented scores or approvals', () => {
  const result = parseMappingWebPreview(preview());
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].candidates[0].target.columnId, 'synthetic-target');
  assert.equal(result.rows[1].status, 'held');
  assert.equal(result.approvalEligible, false);
  assert.equal(result.rows[0].candidates[0].confidence, null);
});

test('rejects forged model usage, approval, raw records, and confidence', () => {
  for (const mutate of [
    p => { p.modelUsed = true; },
    p => { p.executionAllowed = true; },
    p => { p.approvalEligible = true; },
    p => { p.rows[0].source.rawValues = ['private']; },
    p => { p.rows[0].candidates[0].confidence = 0.99; },
    p => { p.rows[0].candidates[0].verifiedByReviewer = true; },
    p => { p.rows[0].candidates[0].ruleVersion = 'stale'; },
  ]) {
    const input = preview();
    mutate(input);
    assert.throws(() => parseMappingWebPreview(input));
  }
});

test('rejects inconsistent mapping candidates, duplicate scopes, and unconfirmed target', () => {
  for (const mutate of [
    p => { p.rows[0].status = 'held'; },
    p => { p.rows[1].source.columnId = p.rows[0].source.columnId; },
    p => { p.targetVersion = null; },
    p => { p.rows[1].holdReasons = []; },
    p => { p.scope.unexpected = 'private'; },
  ]) {
    const input = preview();
    mutate(input);
    assert.throws(() => parseMappingWebPreview(input));
  }
});

test('uses a scoped authenticated GET without sending metadata or raw data', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    new Response(JSON.stringify(preview()), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  const api = createMappingWebPreviewApi('https://api.example.test', async () => ({ Authorization: 'Bearer synthetic-token' }));
  const result = await api(batchId, new AbortController().signal);
  assert.equal(result.rows[0].source.columnName, 'FIELD_A');
  assert.equal(fetchMock.mock.callCount(), 1);
  const [url, init] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, `https://api.example.test/api/batches/${batchId}/ai-mapping-preview`);
  assert.equal(init.method, 'GET');
  assert.equal(init.body, undefined);
  assert.equal(init.headers.Authorization, 'Bearer synthetic-token');
  assert.equal(init.cache, 'no-store');
});

test('empty and disabled previews stay absent, while version and permission errors remain explicit', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  const api = createMappingWebPreviewApi('https://api.example.test', async () => ({}));
  assert.equal(await api(batchId, new AbortController().signal), null);
  fetchMock.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  assert.equal(await api(batchId, new AbortController().signal), null);
  fetchMock.mock.mockImplementation(async () => new Response(null, { status: 409 }));
  await assert.rejects(api(batchId, new AbortController().signal), /판본/);
  fetchMock.mock.mockImplementation(async () => new Response(null, { status: 403 }));
  await assert.rejects(api(batchId, new AbortController().signal), /권한/);
  await assert.rejects(api('invalid', new AbortController().signal), /identifier/);
});
