// 2026-11-23(Mon) [AI Target design accepts Fabric Bronze sources] added client contract tests for Bronze source listing and analysis
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function load(filename, imports = {}) {
  const source = readFileSync(new URL('../src/data/' + filename, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const module = { exports: {} };
  new Function('exports', 'require', 'module', compiled)(module.exports,
    name => { assert.ok(name in imports, name); return imports[name]; }, module);
  return module.exports;
}

const parser = load('aiPreviewColumns.ts');
const direct = load('directSourceCsv.ts', { './aiPreviewColumns': parser });
const { createBronzeSourceApi } = load('bronzeSource.ts', { './directSourceCsv': direct });
const headers = async () => ({ Authorization: 'Bearer synthetic-test' });
const signal = new AbortController().signal;
const batchId = '11111111-2222-4333-8444-555555555555';
const fileId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const revision = 'd'.repeat(64);
const ref = { batchId, fileId, displayName: 'synthetic_source.csv', revision };
const analysis = {
  mode: 'fabric_bronze', previewId: 'b'.repeat(64), revision, rowCount: 1000, approvalEligible: false, executionAllowed: false,
  modelUsed: false, azureSearchUsed: false, referenceProvider: 'local', searchedColumns: ['call_id', 'started_at'],
  inferredColumns: [
    { id: 'column-1', type: 'string', status: 'inferred', nullable: true },
    { id: 'column-2', type: 'unknown', status: 'type_pending', nullable: false },
  ],
  standardization: [
    { id: 'column-1', sourceName: 'call_id', tableId: 'Fabric Bronze', state: 'held', selectedCandidateId: null, candidates: [] },
    { id: 'column-2', sourceName: 'started_at', tableId: 'Fabric Bronze', state: 'held', selectedCandidateId: null, candidates: [] },
  ],
  references: { public: 'maps-conversion-2026-11-11', project: null }, newStandardColumnIds: ['column-1', 'column-2'],
  mapping: null, targetDraft: null,
  source: { kind: 'fabric_bronze', batchId, fileId, tableName: 'bronze_file_' + fileId.replaceAll('-', ''), displayName: 'synthetic_source.csv',
    fabricRunId: null, state: 'ready', schemaId: 'schema-a', schemaHash: revision, revisionKind: 'schema_hash' },
};

test('list keeps every Bronze source of the selected batch and rejects another batch', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({ batchId, truncated: false, sources: [
    { batchId, fileId, tableName: 't1', displayName: 'a.csv', rowCount: 3, columnCount: 2, state: 'ready', reason: null,
      schemaId: 's', schemaHash: revision, revision, typeInferenceAvailable: true },
    { batchId, fileId: 'cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee', tableName: 't2', displayName: 'b.csv', rowCount: 3, columnCount: null,
      state: 'schema_pending', reason: 'schema_metadata_missing', schemaId: null, schemaHash: null, revision: null, typeInferenceAvailable: false },
  ] }));
  const api = createBronzeSourceApi('https://api.example.test', headers);
  const list = await api.list(batchId, signal);
  assert.equal(list.sources.length, 2);
  assert.equal(list.sources[1].state, 'schema_pending');
  assert.equal(list.sources[1].columnCount, null);
  assert.equal(send.mock.calls[0].arguments[0], `https://api.example.test/api/ai-validation/bronze-sources?batchId=${batchId}`);

  t.mock.method(globalThis, 'fetch', async () => Response.json({ batchId: 'ffffffff-2222-4333-8444-555555555555', truncated: false, sources: [] }));
  await assert.rejects(api.list(batchId, signal), /목록을 확인하지 못했어요/);
});

test('analysis sends only batch, file and revision identifiers and keeps the Bronze identity', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json(analysis));
  const api = createBronzeSourceApi('https://api.example.test', headers);
  const result = await api.analyze(ref, signal);
  assert.equal(result.source.fileId, fileId);
  assert.equal(result.source.schemaHash, revision);
  assert.equal(result.inferredColumns[1].status, 'type_pending');
  assert.deepEqual(JSON.parse(send.mock.calls[0].arguments[1].body), { batchId, fileId, expectedRevision: revision });
});

test('analysis rejects a CSV-mode result, another file, or a changed revision', async t => {
  const api = createBronzeSourceApi('https://api.example.test', headers);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...analysis, mode: 'direct_csv' }));
  await assert.rejects(api.analyze(ref, signal), /결과를 확인하지 못했어요/);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...analysis, source: { ...analysis.source, fileId: 'cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee' } }));
  await assert.rejects(api.analyze(ref, signal), /식별 정보가 요청과 달라요/);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...analysis, revision: 'e'.repeat(64), source: { ...analysis.source, schemaHash: 'e'.repeat(64) } }));
  await assert.rejects(api.analyze(ref, signal), /판본이 바뀌었어요/);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...analysis, source: { ...analysis.source, schemaHash: 'f'.repeat(64) } }));
  await assert.rejects(api.analyze(ref, signal), /식별 정보가 요청과 달라요/);
});

test('Fabric errors are reported as errors, not as an empty or CSV result', async t => {
  const api = createBronzeSourceApi('https://api.example.test', headers);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 'FABRIC_NOT_CONFIGURED' }, { status: 503 }));
  await assert.rejects(api.list(batchId, signal), /Fabric META 조회 설정이 없어요/);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 'SCHEMA_REVISION_MISMATCH', reason: 'schema_hash_mismatch' }, { status: 409 }));
  await assert.rejects(api.analyze(ref, signal), /판본이 서로 맞지 않아/);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 'SCHEMA_NOT_READY', reason: 'schema_metadata_missing' }, { status: 409 }));
  await assert.rejects(api.analyze(ref, signal), /메타데이터가 아직 없어요/);
});

test('direct CSV parsing still rejects Bronze-only statuses and modes', async t => {
  const run = direct.createDirectSourceCsvApi('https://api.example.test', headers);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...analysis, mode: 'direct_csv', rowCount: 1 }));
  await assert.rejects(run(new File(['A\n1'], 'synthetic.csv'), '', signal), /컬럼 검증 결과를 확인하지 못했어요/);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...analysis, rowCount: 1 }));
  await assert.rejects(run(new File(['A\n1'], 'synthetic.csv'), '', signal), /결과를 확인하지 못했어요/);
});

// META-only previews must not invent a row count or a physical table name.
test('META-only analysis accepts unknown row count and physical table', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...analysis, rowCount: null, source: { ...analysis.source, tableName: null } }));
  const result = await createBronzeSourceApi('https://api.example.test', headers).analyze(ref, signal);
  assert.equal(result.rowCount, null);
  assert.equal(result.source.tableName, null);
});
