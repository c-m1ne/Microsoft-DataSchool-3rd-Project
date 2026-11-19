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
const { createDirectSourceCsvApi, createDirectCsvAssistantApi } =
  load('directSourceCsv.ts', { './aiPreviewColumns': parser });
const previewId = 'b'.repeat(64);
const revision = 'a'.repeat(64);
const version = 'maps-conversion-2026-11-11';
const headers = async () => ({ Authorization: 'Bearer synthetic-test' });
const signal = new AbortController().signal;
const preview = {
  mode: 'direct_csv', previewId, revision, rowCount: 1, approvalEligible: false, executionAllowed: false,
  modelUsed: false, azureSearchUsed: false, referenceProvider: 'local', searchedColumns: ['A'],
  inferredColumns: [{ id: 'column-1', type: 'integer', status: 'inferred', nullable: false }],
  standardization: [{ id: 'column-1', sourceName: 'A', tableId: 'CSV', state: 'held',
    selectedCandidateId: null, candidates: [] }],
  references: { public: version, project: null }, newStandardColumnIds: ['column-1'], mapping: null, targetDraft: null,
};

test('upload sends authenticated CSV bytes without a client file path', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json(preview));
  const run = createDirectSourceCsvApi('https://api.example.test', headers);
  const result = await run(new File(['A\n1'], 'synthetic.csv'), '', signal);
  assert.equal(result.previewId, previewId);
  const [uri, req] = send.mock.calls[0].arguments;
  assert.equal(uri, 'https://api.example.test/api/ai-validation/source-csv');
  assert.deepEqual(JSON.parse(req.body), { csv: 'QQox', businessContext: '', referenceProvider: 'local' });
  assert.equal(req.headers.Authorization, 'Bearer synthetic-test');
  assert.equal(req.cache, 'no-store');
});

test('preview parser rejects a response granting writes', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...preview, approvalEligible: true }));
  const run = createDirectSourceCsvApi('https://api.example.test', headers);
  await assert.rejects(run(new File(['A\n1'], 'synthetic.csv'), '', signal), /결과를 확인하지 못했어요/);
});

test('assistant sends only scoped references and rejects a response from another revision', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({
    mode: 'evidence_assistant', previewId, revision: 'c'.repeat(64), modelUsed: false, azureSearchUsed: false,
    referenceVersion: version, referenceProvider: 'local', answer: 'test', evidence: []
  }));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  await assert.rejects(ask(preview, 'column-1', null, '근거는?', signal), /답변과 근거/);
  assert.deepEqual(JSON.parse(send.mock.calls[0].arguments[1].body),
    { previewId, sourceId: 'column-1', candidateId: null, text: '근거는?' });
});
