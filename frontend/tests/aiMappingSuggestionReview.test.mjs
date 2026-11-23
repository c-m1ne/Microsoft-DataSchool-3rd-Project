import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../src/data/directSourceCsv.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const module = { exports: {} };
new Function('exports', 'require', 'module', code)(module.exports,
  name => name === './aiPreviewColumns' ? { parseAiReviewColumns: () => [] } : null, module);
const { createAiMappingSuggestionsApi } = module.exports;

const preview = {
  previewId: 'a'.repeat(64), revision: 'b'.repeat(64),
  mapping: {
    targets: [
      { id: 'target-1', name: 'CUST_ID', type: 'string', status: 'candidate',
        candidates: [{ sourceId: 'column-1' }] },
      { id: 'target-2', name: 'JOIN_DATE', type: 'date', status: 'unmapped', candidates: [] },
    ]
  },
  standardization: [
    { id: 'column-1', sourceName: 'CUST_ID' },
    { id: 'column-2', sourceName: 'JOINED_AT' },
  ],
  inferredColumns: [
    { id: 'column-1', type: 'string' },
    { id: 'column-2', type: 'string' },
  ]
};
const baseReply = {
  mode: 'mapping_ai_suggestions', previewId: preview.previewId, revision: preview.revision,
  modelUsed: true, approvalEligible: false, executionAllowed: false,
  existingRuleTargets: 1, unmatchedTargetCount: 1, suggestedCount: 1,
  suggestions: [{
    targetId: 'target-2', targetColumn: 'JOIN_DATE', targetType: 'date',
    sourceId: 'column-2', sourceColumn: 'JOINED_AT', sourceType: 'string',
    status: 'suggested', typeReviewRequired: true, reason: '날짜 문자열의 형식을 확인해야 합니다.'
  }]
};
const headers = async () => ({ Authorization: 'Bearer synthetic-test' });

test('AI additional mapping call keeps rule matches separate and never sends row values', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(baseReply));
  const client = createAiMappingSuggestionsApi('https://api.example.test', headers);
  const result = await client(preview, new AbortController().signal);
  assert.equal(result.existingRuleTargets, 1);
  assert.equal(result.suggestedCount, 1);
  assert.equal(result.suggestions[0].typeReviewRequired, true);
  assert.equal(mock.mock.callCount(), 1);
  const [url, req] = mock.mock.calls[0].arguments;
  assert.equal(url, 'https://api.example.test/api/ai-validation/source-csv/mapping-suggestions');
  assert.deepEqual(JSON.parse(req.body), { previewId: preview.previewId });
});

test('rejects model-supplied stale or rule-linked source IDs', async t => {
  const wrong = { ...baseReply, suggestions: [{
    ...baseReply.suggestions[0], sourceId: 'column-1', sourceColumn: 'CUST_ID',
  }] };
  t.mock.method(globalThis, 'fetch', async () => Response.json(wrong));
  const client = createAiMappingSuggestionsApi('https://api.example.test', headers);
  await assert.rejects(client(preview, new AbortController().signal), /식별자/);
});

test('held results are kept distinct from model-generated matches', async t => {
  const held = { ...baseReply, suggestedCount: 0,
    suggestions: [{ ...baseReply.suggestions[0], status: 'held', sourceId: null,
      sourceColumn: null, sourceType: null, typeReviewRequired: false }] };
  t.mock.method(globalThis, 'fetch', async () => Response.json(held));
  const client = createAiMappingSuggestionsApi('https://api.example.test', headers);
  const result = await client(preview, new AbortController().signal);
  assert.equal(result.suggestedCount, 0);
  assert.equal(result.suggestions[0].status, 'held');
});
