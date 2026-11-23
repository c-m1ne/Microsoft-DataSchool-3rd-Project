import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/data/directSourceCsv.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const module = { exports: {} };
new Function('exports', 'require', 'module', compiled)(module.exports,
  name => {
    assert.equal(name, './aiPreviewColumns');
    return { parseAiReviewColumns: () => [] };
  }, module);

const { createDirectCsvAssistantApi } = module.exports;
const previewId = 'b'.repeat(64);
const revision = 'a'.repeat(64);
const version = 'synthetic-reference';
const preview = {
  previewId, revision, referenceProvider: 'local', references: { public: version, project: null },
  standardization: [{ id: 'column-2', sourceName: 'FIELD_B' }]
};
const signal = new AbortController().signal;
const headers = async () => ({ Authorization: 'Bearer synthetic-test' });

test('all-column request sends one scoped batch without row values', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    mode: 'evidence_assistant', previewId, revision, modelUsed: true, azureSearchUsed: false,
    referenceVersion: version, referenceProvider: 'local', recommendationSource: 'not_applicable',
    suggestedTerm: null, answer: '22 review-only recommendations', evidence: [],
    bulkRecommendations: [{ sourceId: 'column-2', sourceName: 'FIELD_B',
      status: 'suggested', term: '합성 업무 컬럼', reason: '열 이름을 바탕으로 추정했습니다.' }]
  }));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  const response = await ask(preview, '__all__', null, '전체 컬럼 추천해줘', signal, {
    columnContexts: [{ sourceId: 'column-2', businessDefinition: 'Synthetic definition' }]
  });
  assert.equal(response.modelUsed, true);
  assert.match(response.answer, /22 review-only/);
  assert.equal(response.bulkRecommendations[0].term, '합성 업무 컬럼');
  assert.equal(fetchMock.mock.callCount(), 1);
  const [url, request] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, 'https://api.example.test/api/ai-validation/source-csv/assistant');
  assert.deepEqual(JSON.parse(request.body), {
    previewId, sourceId: '__all__', candidateId: null, text: '전체 컬럼 추천해줘',
    columnContexts: [{ sourceId: 'column-2', businessDefinition: 'Synthetic definition' }]
  });
});


test('rejects a mismatched bulk recommendation identity', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    mode: 'evidence_assistant', previewId, revision, modelUsed: true, azureSearchUsed: false,
    referenceVersion: version, referenceProvider: 'local', recommendationSource: 'not_applicable',
    suggestedTerm: null, answer: 'Synthetic response', evidence: [],
    bulkRecommendations: [{ sourceId: 'column-99', sourceName: 'FIELD_B',
      status: 'suggested', term: '합성 명칭', reason: '합성 근거' }]
  }));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  await assert.rejects(
    ask(preview, '__all__', null, '전체 컬럼 추천해줘', signal),
    /검증하지 못했어요/
  );
});


test('single-column response is strictly bound to one existing Source ID', async t => {
  const preview = {
    previewId, revision, referenceProvider: 'local', references: { public: version, project: null },
    standardization: [{ id: 'column-2', sourceName: 'INBOUND_TYPE' }]
  };
  const valid = {
    mode: 'evidence_assistant', previewId, revision, modelUsed: true, azureSearchUsed: false,
    referenceVersion: version, referenceProvider: 'local', recommendationSource: 'ai_new',
    suggestedTerm: '상담 인입 유형', singleSourceId: 'column-2', singleSourceName: 'INBOUND_TYPE',
    answer: '단일 Target 후보입니다.', evidence: []
  };
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(valid));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  const answer = await ask(preview, '__single__', null, '인바운드 추천해줘', signal);
  assert.equal(answer.singleSourceId, 'column-2');
  assert.equal(answer.suggestedTerm, '상담 인입 유형');
  assert.equal(answer.bulkRecommendations, undefined);
  assert.deepEqual(JSON.parse(mock.mock.calls[0].arguments[1].body), {
    previewId, sourceId: '__single__', candidateId: null, text: '인바운드 추천해줘'
  });
});

test('single-column response rejects an invented Source identity', async t => {
  const preview = {
    previewId, revision, referenceProvider: 'local', references: { public: version, project: null },
    standardization: [{ id: 'column-2', sourceName: 'INBOUND_TYPE' }]
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    mode: 'evidence_assistant', previewId, revision, modelUsed: true, azureSearchUsed: false,
    referenceVersion: version, referenceProvider: 'local', recommendationSource: 'ai_new',
    suggestedTerm: '상담 인입 유형', singleSourceId: 'column-99', singleSourceName: 'INBOUND_TYPE',
    answer: 'Source ID 검증 필요', evidence: []
  }));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  await assert.rejects(ask(preview, '__single__', null, '인바운드 추천해줘', signal), /Source 연결/);
});


test('generic recommendation sends limited dialog and current Target bindings, not row values', async t => {
  const preview = {
    previewId, revision, referenceProvider: 'local',
    references: { public: version, project: null },
    standardization: [{ id: 'column-1', sourceName: 'CUSTOMER_ID' },
      { id: 'column-2', sourceName: 'ORDER_TOTAL' }]
  };
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    mode: 'evidence_assistant', previewId, revision, modelUsed: true, azureSearchUsed: false,
    referenceVersion: version, referenceProvider: 'local', recommendationSource: 'ai_new',
    suggestedTerm: '주문 합계', singleSourceId: 'column-2', singleSourceName: 'ORDER_TOTAL',
    answer: '미검증 단일 추천입니다.', evidence: []
  }));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  const context = {
    preferredSourceId: 'column-2',
    excludedSourceIds: ['column-1'],
    recentTurns: [{ role: 'user', text: '한 컬럼 추천해줘' },
      { role: 'assistant', text: '이전 답변의 검토 요약' }]
  };
  const answer = await ask(preview, '__single__', null, '추천해줘', signal, context);
  assert.equal(answer.singleSourceId, 'column-2');
  assert.equal(answer.suggestedTerm, '주문 합계');
  assert.equal(mock.mock.callCount(), 1);
  assert.deepEqual(JSON.parse(mock.mock.calls[0].arguments[1].body), {
    previewId, sourceId: '__single__', candidateId: null, text: '추천해줘',
    preferredSourceId: context.preferredSourceId, excludedSourceIds: context.excludedSourceIds,
    recentTurns: context.recentTurns
  });
});

test('natural-language followup answer does not create a fabricated Target suggestion', async t => {
  const preview = { previewId, revision, referenceProvider: 'local', references: { public: version },
    standardization: [{ id: 'column-2', sourceName: 'ORDER_TOTAL' }] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    mode: 'evidence_assistant', previewId, revision, modelUsed: true, azureSearchUsed: false,
    referenceVersion: version, referenceProvider: 'local', recommendationSource: 'not_applicable',
    suggestedTerm: null, singleSourceId: null, singleSourceName: null,
    answer: '실제 값과 업무 정의를 확인해야 합니다.', evidence: []
  }));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  const answer = await ask(preview, '__single__', null, '왜 추천했어?', signal, {
    recentTurns: [{ role: 'assistant', text: '기존 추천 이유 요약' }]
  });
  assert.equal(answer.suggestedTerm, null);
  assert.equal(answer.recommendationSource, 'not_applicable');
});

test('single reply cannot impersonate a full-column recommendation', async t => {
  const preview = { previewId, revision, referenceProvider: 'local', references: { public: version },
    standardization: [{ id: 'column-1', sourceName: 'SRC_ID' }] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    mode: 'evidence_assistant', previewId, revision, modelUsed: true, azureSearchUsed: false,
    referenceVersion: version, referenceProvider: 'local', recommendationSource: 'not_applicable',
    suggestedTerm: null, singleSourceId: null, singleSourceName: null,
    answer: '설명입니다.', evidence: [], bulkRecommendations: []
  }));
  const ask = createDirectCsvAssistantApi('https://api.example.test', headers);
  await assert.rejects(ask(preview, '__single__', null, '설명해줘', signal), /혼합/);
});
