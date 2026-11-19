import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/data/aiReviewReadonly.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled.outputText).toString('base64')}`;
const { parseAiReviewSnapshot, fetchAiReviewSnapshot, measuredScore, createRecommendationJobs } = await import(moduleUrl);

function snapshot() {
  const score = { status: 'not_measured', validated: false, value: null };
  return {
    schemaVersion: '1.0', batchId: '00000000-0000-4000-8000-000000000001',
    revision: 'a'.repeat(64), mode: 'live',
    capabilities: { recommendations: true, decisions: false, publish: false },
    preparation: { silver: 'unknown', dq: 'unknown' },
    standardization: [{ id: 'col-1', tableId: 'table-1', sourceName: 'STATUS_CD', state: 'held',
      selectedCandidateId: 'candidate-1',
      candidates: [{ id: 'candidate-1', basis: 'project', logicalName: 'Status code', version: 'v1',
        matchEvidence: ['source_name_alias_match'], evidence: ['business_meaning_not_validated'],
        confidence: { publicStandard: score, businessConcept: score } }] }],
  };
}

test('parse verified preview without manufacturing confidence', () => {
  const result = parseAiReviewSnapshot(snapshot());
  assert.equal(result.standardization[0].sourceName, 'STATUS_CD');
  assert.equal(result.capabilities.decisions, false);
  assert.equal(result.standardization[0].selectedCandidateId, 'candidate-1');
  assert.deepEqual(result.standardization[0].candidates[0].matchEvidence, ['source_name_alias_match']);
  assert.deepEqual(result.standardization[0].candidates[0].reviewReasons, ['business_meaning_not_validated']);
  assert.equal(measuredScore(result.standardization[0].candidates[0].confidence.publicStandard), '미측정');
});

test('unconfigured results retain an explicit disabled mode', () => {
  const value = snapshot();
  value.mode = 'unconfigured';
  value.capabilities.recommendations = false;
  value.standardization = [];
  assert.equal(parseAiReviewSnapshot(value).mode, 'unconfigured');
});

test('malformed response and repeated columns fail closed', () => {
  assert.throws(() => parseAiReviewSnapshot({ schemaVersion: '2.0' }));
  const value = snapshot();
  value.standardization.push(structuredClone(value.standardization[0]));
  assert.throws(() => parseAiReviewSnapshot(value));
});

test('invalid or unverified score is not promoted to measured confidence', () => {
  assert.equal(measuredScore({ status: 'measured', validated: false, value: .99 }), '미측정');
  const value = snapshot();
  value.standardization[0].candidates[0].confidence.publicStandard.value = 1.5;
  assert.throws(() => parseAiReviewSnapshot(value));
});

test('authenticated read never logs or mutates the AI result', async () => {
  const seen = [];
  const batchId = snapshot().batchId;
  const result = await fetchAiReviewSnapshot('https://api.example.test',
    async () => ({ Authorization: 'Bearer synthetic-token' }), batchId,
    async (url, init) => {
      seen.push({ url, init });
      return { ok: true, status: 200, json: async () => snapshot() };
    });
  assert.equal(result.mode, 'live');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, `https://api.example.test/api/batches/${batchId}/ai-review`);
  assert.equal(seen[0].init.method, 'GET');
  assert.equal(seen[0].init.cache, 'no-store');
});

test('a valid snapshot for a different batch is rejected', async () => {
  await assert.rejects(fetchAiReviewSnapshot('https://api.example.test', async () => ({}),
    '00000000-0000-4000-8000-000000000002', async () => ({ status: 200, ok: true, json: async () => snapshot() })),
  /could not be verified/);
});

test('failure does not show backend response body', async () => {
  await assert.rejects(fetchAiReviewSnapshot('https://api.example.test', async () => ({}),
    'synthetic-batch', async () => ({ status: 502, ok: false, text: async () => 'secret-in-error' })),
  error => error.message === 'AI review result could not be verified');
});

test('a missing result is distinguishable from failure and forbidden access', async () => {
  for (const [status, reason] of [[404, 'missing'], [403, 'forbidden'], [502, 'failure']]) {
    await assert.rejects(fetchAiReviewSnapshot('https://api.example.test', async () => ({}),
      snapshot().batchId, async () => ({ status, ok: false })), { reason });
  }
});

test('recommendation submission sends the selected batch and pinned source revision', async () => {
  const batch = snapshot().batchId;
  const requestId = '00000000-0000-4000-8000-000000000002';
  const sourceRevision = 'a'.repeat(64);
  const signal = new AbortController().signal;
  const api = createRecommendationJobs('', async () => ({}), async (url, init) => {
    assert.equal(url, `/api/batches/${batch}/ai-recommendations/jobs`);
    assert.equal(init.method, 'POST');
    assert.equal(init.signal, signal);
    assert.deepEqual(JSON.parse(init.body), { requestId, sourceRevision });
    return { status: 202, ok: true, json: async () => ({ state: 'queued', sourceRevision }) };
  });
  assert.equal((await api.submit(batch, requestId, sourceRevision, signal)).state, 'queued');
});

test('recommendation job completion requires valid source and result revisions', async () => {
  const result = { state: 'completed', requestId: 'b'.repeat(32),
    sourceRevision: 'a'.repeat(64), revision: 'c'.repeat(64) };
  const api = createRecommendationJobs('', async () => ({}), async () => ({
    status: 200, ok: true, json: async () => result,
  }));
  const signal = new AbortController().signal;
  assert.equal((await api.status(snapshot().batchId, signal)).revision, result.revision);
  result.revision = null;
  await assert.rejects(api.status(snapshot().batchId, signal));
});
