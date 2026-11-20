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
    referenceVersion: version, referenceProvider: 'local', answer: 'test', evidence: [],
    recommendationSource: 'not_applicable', suggestedTerm: null
  }));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  await assert.rejects(ask(preview, 'column-1', null, '근거는?', signal), /답변과 근거/);
  assert.deepEqual(JSON.parse(send.mock.calls[0].arguments[1].body),
    { previewId, sourceId: 'column-1', candidateId: null, text: '근거는?' });
});

test('assistant accepts successful Azure model responses without changing request scope', async t => {
  const sent = t.mock.method(globalThis, 'fetch', async () => Response.json({
    mode: 'evidence_assistant', previewId, revision, modelUsed: true, azureSearchUsed: false,
    referenceVersion: version, referenceProvider: 'local', answer: 'Synthetic model explanation',
    recommendationSource: 'not_applicable', suggestedTerm: null,
    evidence: [{ detail: 'Synthetic evidence', version: null }]
  }));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  const answer = await ask(preview, 'column-1', null, 'Evidence?', signal);
  assert.equal(answer.modelUsed, true);
  assert.equal(answer.answer, 'Synthetic model explanation');
  assert.deepEqual(JSON.parse(sent.mock.calls[0].arguments[1].body),
    { previewId, sourceId: 'column-1', candidateId: null, text: 'Evidence?' });
});

test('assistant preserves rule-based modelUsed false and rejects invalid provenance', async t => {
  const valid = {
    mode: 'evidence_assistant', previewId, revision, modelUsed: false, azureSearchUsed: false,
    referenceVersion: version, referenceProvider: 'local', answer: 'Synthetic rule evidence', evidence: [],
    recommendationSource: 'not_applicable', suggestedTerm: null
  };
  const sent = t.mock.method(globalThis, 'fetch', async () => Response.json(valid));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  assert.equal((await ask(preview, 'column-1', null, 'Evidence?', signal)).modelUsed, false);
  sent.mock.mockImplementation(async () => Response.json({ ...valid, modelUsed: 'true' }));
  await assert.rejects(ask(preview, 'column-1', null, 'Evidence?', signal), /답변과 근거/);
});

test('assistant reports Azure model unavailability without returning an invented answer', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(
    { code: 'AZURE_OPENAI_UNAVAILABLE' }, { status: 503 }));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  await assert.rejects(ask(preview, 'column-1', null, 'Evidence?', signal), /Azure OpenAI/);
});


test('assistant sends bounded customer context only for the selected question', async t => {
  const sent = t.mock.method(globalThis, 'fetch', async () => Response.json({
    mode: 'evidence_assistant', previewId, revision, modelUsed: true, azureSearchUsed: false,
    referenceVersion: version, referenceProvider: 'local', answer: 'Unverified context considered', evidence: [],
    recommendationSource: 'not_applicable', suggestedTerm: null
  }));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  await ask(preview, 'column-1', null, 'What does this mean?', signal, {
    customerMetadata: 'Customer supplied description', businessDefinition: 'Customer supplied business meaning'
  });
  assert.deepEqual(JSON.parse(sent.mock.calls[0].arguments[1].body), {
    previewId, sourceId: 'column-1', candidateId: null, text: 'What does this mean?',
    customerMetadata: 'Customer supplied description', businessDefinition: 'Customer supplied business meaning'
  });
});


test('assistant accepts an AI-new recommendation and rejects invented provenance', async t => {
  const answer = { mode: 'evidence_assistant', previewId, revision, modelUsed: true, azureSearchUsed: false,
    referenceVersion: version, referenceProvider: 'local', answer: 'AI-generated draft only', evidence: [],
    recommendationSource: 'ai_new', suggestedTerm: '상담 식별자' };
  const sent = t.mock.method(globalThis, 'fetch', async () => Response.json(answer));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  assert.equal((await ask(preview, 'column-1', null, '추천해줘', signal)).suggestedTerm, '상담 식별자');
  sent.mock.mockImplementation(async () => Response.json({ ...answer, modelUsed: false }));
  await assert.rejects(ask(preview, 'column-1', null, '추천해줘', signal), /답변과 근거/);
  sent.mock.mockImplementation(async () => Response.json({ ...answer, recommendationSource: 'public_standard' }));
  await assert.rejects(ask(preview, 'column-1', null, '추천해줘', signal), /답변과 근거/);
});
