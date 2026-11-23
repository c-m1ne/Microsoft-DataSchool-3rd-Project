import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/data/ragWebReview.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  reportDiagnostics: true,
});
assert.equal((compiled.diagnostics ?? []).length, 0);
const module = { exports: {} };
new Function('exports', 'module', compiled.outputText)(module.exports, module);
const { parseRagWebReview, createRagWebReviewApi } = module.exports;
const batch = '12345678-1234-1234-1234-123456789abc';

function sample() {
  return {
    schemaVersion: 'maps-rag-web-review-1', status: 'review_only',
    scope: { customerId: 'synthetic-customer', projectId: 'synthetic-project',
      batchId: 'synthetic-source-batch', requestId: 'synthetic-request' },
    source: { systemId: 'synthetic-system', tableId: 'synthetic-table',
      columnId: 'synthetic-column', columnName: 'CUSTOMER_LABEL', dataType: 'string' },
    versions: { snapshot: 'synthetic-snapshot', metadata: 'synthetic-metadata',
      business: 'synthetic-business' },
    retrieval: { method: 'hybrid_keyword_vector', embeddingUsed: true,
      modelUsed: true, azureSearchUsed: true },
    reviewRequired: true, approvalEligible: false, executionAllowed: false,
    accuracyMeasured: false,
    candidates: [{ origin: 'public_standard', referenceId: 'reference-1',
      referenceVersion: 'reference-v1', catalogVersion: 'catalog-v1',
      referenceType: 'standard_term', selectionMethod: 'retrieved_reference_review' }],
    holdReasons: ['independent_business_review_required'],
  };
}

test('accepts review-only hybrid evidence and Source revision', () => {
  const review = parseRagWebReview(sample());
  assert.equal(review.retrieval.method, 'hybrid_keyword_vector');
  assert.equal(review.source.columnId, 'synthetic-column');
  assert.equal(review.candidates[0].referenceId, 'reference-1');
  assert.equal(review.approvalEligible, false);
});

test('rejects approval, unknown fields, forged confidence and false provenance', () => {
  for (const change of [
    value => { value.approvalEligible = true; },
    value => { value.rawRecords = ['private']; },
    value => { value.candidates[0].confidence = 0.95; },
    value => { value.retrieval.method = 'not_executed'; },
    value => { value.retrieval.embeddingUsed = false; },
    value => { value.accuracyMeasured = true; },
  ]) {
    const item = sample();
    change(item);
    assert.throws(() => parseRagWebReview(item));
  }
});

test('rejects empty evidence, duplicate references and mismatched candidate state', () => {
  const item = sample();
  item.candidates.push({ ...item.candidates[0] });
  assert.throws(() => parseRagWebReview(item));
  const empty = sample();
  empty.candidates = [];
  empty.holdReasons = [];
  assert.throws(() => parseRagWebReview(empty));
  const unproven = sample();
  unproven.retrieval.modelUsed = false;
  assert.throws(() => parseRagWebReview(unproven));
});

test('handles nonexecuted RAG as held, never as an invented candidate', () => {
  const item = sample();
  item.candidates = [];
  item.holdReasons = ['hybrid_retrieval_not_authorized_or_verified'];
  item.retrieval = { method: 'not_executed', embeddingUsed: false, modelUsed: false, azureSearchUsed: false };
  assert.equal(parseRagWebReview(item).candidates.length, 0);
});

test('uses only authenticated scoped GET and does not send sensitive payloads', async () => {
  const original = globalThis.fetch;
  let seen = 0;
  globalThis.fetch = async (url, init) => {
    seen++;
    assert.equal(String(url), `/api/batches/${batch}/ai-rag-review`);
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.Authorization, 'Bearer synthetic-auth');
    assert.equal(init.body, undefined);
    return new Response(JSON.stringify(sample()), { status: 200 });
  };
  try {
    const review = await createRagWebReviewApi('', async () => ({ Authorization: 'Bearer synthetic-auth' }))(batch, new AbortController().signal);
    assert.equal(review.candidates.length, 1);
    assert.equal(seen, 1);
  } finally { globalThis.fetch = original; }
});

test('does not expose disabled data and surfaces version conflicts', async () => {
  const original = globalThis.fetch;
  const reader = createRagWebReviewApi('', async () => ({}));
  try {
    globalThis.fetch = async () => new Response(null, { status: 503 });
    assert.equal(await reader(batch, new AbortController().signal), null);
    globalThis.fetch = async () => new Response('{"code":"RAG_REVIEW_REVISION_CONFLICT"}', { status: 409 });
    await assert.rejects(() => reader(batch, new AbortController().signal), /판본/);
  } finally { globalThis.fetch = original; }
});
