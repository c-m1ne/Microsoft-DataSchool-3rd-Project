import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;

const flow = { exports: {} };
new Function('exports', 'require', 'module', compile('../src/pages/aiLocal/flowModel.ts'))(
  flow.exports,
  name => { throw new Error(`Unexpected flow dependency: ${name}`); },
  flow,
);

const model = { exports: {} };
new Function('exports', 'require', 'module', compile('../src/pages/aiLocal/targetAgentModel.ts'))(
  model.exports,
  name => {
    if (name === './flowModel') return flow.exports;
    if (name === './targetOutputNames') return { targetOutputNames: () => ({}) };
    throw new Error(`Unexpected model dependency: ${name}`);
  },
  model,
);

const { proposeTargetPhysicalName, selectApplicableTargetProposals } = model.exports;

test('invalid Source identifiers use distinct provisional SQL names requiring edit', () => {
  const sources = [
    { id: 'column-1', sourceName: 'PENDING_COLUMN_1' },
    { id: 'column-2', sourceName: '고객 이름' },
    { id: 'column-3', sourceName: 'PENDING_COLUMN_2' },
    { id: 'column-4', sourceName: '고객/번호' }
  ];
  const names = sources.map(source => proposeTargetPhysicalName(source, sources));
  assert.equal(names[0].physicalName, 'PENDING_COLUMN_1');
  assert.equal(names[0].needsPhysicalNameReview, false);
  assert.equal(names[1].physicalName, 'PENDING_COLUMN_2_1');
  assert.equal(names[1].needsPhysicalNameReview, true);
  assert.equal(names[2].physicalName, 'PENDING_COLUMN_2');
  assert.equal(names[3].physicalName, 'PENDING_COLUMN_4');
  assert.equal(names[3].needsPhysicalNameReview, true);
  assert.equal(new Set(names.map(item => item.physicalName)).size, sources.length);
  for (const name of names) assert.equal(flow.exports.physicalSqlIdentifier(name.physicalName), name.physicalName);
});

test('valid SQL identifiers remain unchanged, and unknown source is rejected', () => {
  const sources = [{ id: 'column-1', sourceName: 'cust_nm' }];
  assert.deepEqual(proposeTargetPhysicalName(sources[0], sources), {
    physicalName: 'CUST_NM', needsPhysicalNameReview: false
  });
  assert.equal(proposeTargetPhysicalName({ id: 'unknown', sourceName: '한글명' }, sources), null);
});

const candidate = (key, sourceId, logicalName, basis = 'unregistered') => ({
  key, sourceId, logicalName, basis, physicalName: 'FIELD_A', type: 'VARCHAR(100)',
  domain: '—', definition: '', matched: true, sources: []
});

test('one verified Source exposes independent public and AI alternatives', () => {
  const standard = { ...candidate('public-1', 'column-1', '고객명', 'public'), candidateId: 'term-1' };
  const ai = candidate('ai-1', 'column-1', '고객 이름');
  const other = candidate('ai-2', 'column-2', '다른 컬럼');
  const select = model.exports.selectTargetRecommendationPair;
  assert.deepEqual(select([standard], [ai, other], 'column-1', null), [standard, ai]);
  assert.deepEqual(select([], [ai], 'column-1', null), [ai]);
  assert.deepEqual(select([standard], [], 'column-1', null), [standard]);
  assert.deepEqual(select([standard], [ai], 'unknown', null), []);
  const ambiguous = { ...standard, key: 'public-2', candidateId: 'term-2' };
  assert.deepEqual(select([standard, ambiguous], [ai], 'column-1', null), [ai]);
  assert.deepEqual(select([standard, ambiguous], [ai], 'column-1', 'term-2'), [ambiguous, ai]);
});

test('alternative selection keeps one choice per Source without affecting other columns', () => {
  const standard = candidate('public-1', 'column-1', '고객명', 'public');
  const ai = candidate('ai-1', 'column-1', '고객 이름');
  const other = candidate('ai-2', 'column-2', '다른 컬럼');
  const options = [standard, ai, other];
  const toggle = model.exports.toggleTargetProposalSelection;
  assert.deepEqual(toggle(options, [standard.key, other.key], ai.key), [other.key, ai.key]);
  assert.deepEqual(toggle(options, [other.key, ai.key], ai.key), [other.key]);
  assert.deepEqual(toggle(options, [other.key], 'unknown'), [other.key]);
  assert.deepEqual(selectApplicableTargetProposals([standard, ai], [], [standard], [ai]), [standard]);
});

test('only current eligible proposals count as applied, with one proposal per Source', () => {
  const dictionary = [candidate('dict-1', 'column-1', '고객명', 'public')];
  const currentAi = [candidate('ai-1', 'column-1', '고객 이름'), candidate('ai-2', 'column-2', '상담 구분')];
  const selected = [
    dictionary[0], currentAi[0], currentAi[1],
    candidate('ai-old', 'column-3', '지난 추천'),
    candidate('ai-2', 'column-2', '변조된 추천'),
  ];
  const applied = selectApplicableTargetProposals(selected, [], dictionary, currentAi);
  assert.deepEqual(applied.map(item => item.key), ['dict-1', 'ai-2']);
  assert.deepEqual(selectApplicableTargetProposals(selected, ['column-1'], dictionary, currentAi)
    .map(item => item.key), ['ai-2']);
  assert.deepEqual(selectApplicableTargetProposals([candidate('ai-old', 'column-3', '지난 추천')], [], dictionary, currentAi), []);
});

test('GPT Target labels resolve to their corresponding Source without positional fallback', () => {
  const targets = [
    { logicalName: '상담 식별자', sourceId: 'column-1' },
    { logicalName: '상담원 식별자', sourceId: 'column-19' },
    { logicalName: '상담원 이름', sourceId: 'column-20' },
  ];
  assert.equal(model.exports.sourceIdForTargetQuestion('상담원 식별자 원본 컬럼 다시 찾아줘', targets), 'column-19');
  assert.equal(model.exports.sourceIdForTargetQuestion('@상담원 식별자', targets), 'column-19');
  assert.equal(model.exports.sourceIdForTargetQuestion('상담원 이름 설명해줘', targets), 'column-20');
  assert.equal(model.exports.sourceIdForTargetQuestion('알 수 없는 컬럼', targets), null);
  assert.equal(model.exports.sourceIdForTargetQuestion('상담원 식별자', [
    { logicalName: '상담원 식별자', sourceId: 'column-19' },
    { logicalName: '상담원 식별자', sourceId: 'column-20' }
  ]), null);
});


test('only explicit all-column requests enter the bulk recommendation path', () => {
  const mode = model.exports.targetQuestionScope;
  assert.equal(mode('전체 컬럼 추천해줘', false), 'all');
  assert.equal(mode('공통 컬럼 추천받기', false), 'single');
  assert.equal(mode('공통 컬럼 추천해줘', false), 'single');
  assert.equal(mode('다른 공통 컬럼 추천해줘', false), 'single');
  assert.equal(mode('남은 Target 설계 후보 확인해줘', false), 'single');
  assert.equal(mode('전체 공통 컬럼 추천해줘', false), 'all');
  assert.equal(mode('모든 Source 컬럼 추천', false), 'all');
  assert.equal(mode('인바운드 추천해줘', false), 'single');
  assert.equal(mode('추천해줘', false), 'single');
  assert.equal(mode('상담 유형 컬럼 추가', true), 'single');
  assert.equal(mode('인바운드', false), 'single');
  assert.equal(mode('상담원 식별자 원본 다시 찾아줘', true), 'single');
});

test('sequential Target questions exclude previously proposed or already selected Source IDs', () => {
  const isNext = model.exports.isNextTargetSuggestionQuestion;
  const remaining = model.exports.availableTargetSourceIds;
  assert.equal(isNext('다른 공통 컬럼 추천해줘'), true);
  assert.equal(isNext('남은 Target 설계 후보 확인해줘'), true);
  assert.equal(isNext('다음 컬럼 알려줘'), true);
  assert.equal(isNext('공통 컬럼 추천해줘'), false);
  assert.equal(remaining(['source-a', 'source-b', 'source-c', 'source-c'],
    new Set(['source-a', 'source-b'])).join(','), 'source-c');
  assert.deepEqual(remaining(['source-a', 'source-b'], ['source-a', 'source-b']), []);
  assert.deepEqual(remaining([], []), []);
});

test('a held suggestion advances to the next Source without fabricating IDs', () => {
  const nextContext = model.exports.orderedNextTargetContext;
  const record = model.exports.recordTargetSuggestionAttempt;
  const sources = ['column-1', 'column-2', 'column-3'];
  const first = nextContext(sources, ['column-1']);
  assert.deepEqual(first, {
    preferredSourceId: 'column-2',
    excludedSourceIds: ['column-1', 'column-3'],
  });
  const held = record(['column-1'], first.preferredSourceId, sources);
  assert.deepEqual(held, ['column-1', 'column-2']);
  assert.deepEqual(nextContext(sources, held), {
    preferredSourceId: 'column-3',
    excludedSourceIds: ['column-1', 'column-2'],
  });
  assert.equal(nextContext(sources, record(held, 'column-3', sources)), null);
  assert.deepEqual(record(held, 'invented', sources), held);
  assert.deepEqual(nextContext(['column-1', 'column-1', 'column-2'], []), {
    preferredSourceId: 'column-1', excludedSourceIds: ['column-2'],
  });
});

test('the next-column flow requests independent public and conversational recommendations', () => {
  const implementation = readFileSync(new URL('../src/pages/aiLocal/DevAiFlow.tsx', import.meta.url), 'utf8');
  assert.match(implementation, /await askRecommendations\(result, '__single__'/);
  assert.match(implementation, /provider\.publicTargetSearch\?\.\(result, scope/);
  assert.match(implementation, /provider\.directCsvAssistant!\(result, scope, null/);
  assert.doesNotMatch(implementation, /directCsvAssistant\(result, remaining\[0\]/);
  assert.match(implementation, /orderedNextTargetContext\(/);
  assert.match(implementation, /recordTargetSuggestionAttempt\(/);
});

test('both Target-one recommendation actions use one sequential, non-bulk request', () => {
  const prompt = model.exports.targetPriorityPrompt;
  const classify = model.exports.targetQuestionScope;
  const sequential = model.exports.isSequentialTargetSuggestionQuestion;
  assert.equal(prompt, 'Target 컬럼 1개 추천해줘');
  assert.equal(classify(prompt, true), 'single');
  assert.equal(sequential(prompt), true);
  assert.equal(sequential('다른 공통 컬럼 추천해줘'), true);
  assert.equal(sequential('남은 Target 설계 후보 확인해줘'), true);
  assert.equal(sequential('전체 컬럼 추천해줘'), false);
  assert.equal(classify('전체 컬럼 추천해줘', true), 'all');
});

test('single-column requests do not display multiple dictionary candidates', () => {
  const choices = [
    { sourceId: 'column-1', candidateId: 'candidate-a' },
    { sourceId: 'column-1', candidateId: 'candidate-b' },
    { sourceId: 'column-2', candidateId: 'candidate-c' }
  ];
  const select = model.exports.selectSingleDictionaryProposal;
  assert.equal(select(choices, 'column-1', null).length, 0);
  assert.deepEqual(select(choices, 'column-1', 'candidate-a'), [choices[0]]);
  assert.deepEqual(select(choices, 'column-2', null), [choices[2]]);
});


test('non-recommendation free-text does not expand to the entire Source schema', () => {
  const classify = model.exports.targetQuestionScope;
  assert.equal(classify('이 컬럼은 무슨 의미야?', false), 'single');
  assert.equal(classify('자료형을 어떻게 정해야 해?', false), 'single');
  assert.equal(classify('왜 그렇게 추천했어?', false), 'single');
  assert.equal(classify('다른 것도 보여줘', false), 'single');
  assert.equal(classify('내 질문에 답해줘', false), 'single');
  assert.equal(classify('왜 그렇게 추천했어?', true), 'single');
  assert.equal(classify('이 컬럼 자료형 설명해줘', true), 'single');
  assert.equal(classify('필드 전체를 추천해줘', false), 'all');
});


test('first chat example uses available schema names across domains, without a fixed field', () => {
  const prompt = model.exports.targetExampleQuestion;
  assert.equal(prompt(['order_total', 'shipping_zip']), 'order_total 컬럼 추천해줘');
  assert.equal(prompt(['', 'sensor_reading']), 'sensor_reading 컬럼 추천해줘');
  assert.equal(prompt(['  ', 'document_id']), 'document_id 컬럼 추천해줘');
  assert.equal(prompt([]), '추천해줘');
});

test('a named Target-only request is parsed without fabricating a Source identity', () => {
  const requested = model.exports.requestedUnboundTargetConcept;
  assert.equal(requested('고객등급 추천해줘'), '고객등급');
  assert.equal(requested('고객등급 컬럼 추천해줘'), '고객등급');
  assert.equal(requested('전체 컬럼 추천해줘'), '전체');
  assert.equal(requested('왜 그랬어?'), null);
  const provisional = model.exports.provisionalUnboundPhysicalName;
  assert.equal(provisional([{ physicalName: 'PENDING_COLUMN_1' }]), 'PENDING_COLUMN_2');
  assert.equal(provisional([]), 'PENDING_COLUMN_1');
});

test('public proposal fields preserve the reference SQL type and physical name', () => {
  const standard = { physicalName: 'STD_ID', sqlType: 'VARCHAR(20)', domainName: 'Synthetic domain', definition: 'Synthetic description' };
  const fields = model.exports.publicStandardProposalFields(standard);
  assert.equal(fields.physicalName, 'STD_ID');
  assert.equal(fields.type, 'VARCHAR(20)');
  assert.equal(fields.domain, 'Synthetic domain');
  assert.equal(fields.standardUnavailable, false);
  const unavailable = model.exports.publicStandardProposalFields(undefined);
  assert.equal(unavailable.type, '');
  assert.equal(unavailable.physicalName, '');
  assert.equal(unavailable.standardUnavailable, true);
  const reference = { ...candidate('public-1', 'column-1', '합성 식별자', 'public'), ...fields };
  assert.deepEqual(selectApplicableTargetProposals([reference], [], [reference], []), [reference]);
  assert.deepEqual(selectApplicableTargetProposals([{ ...reference, type: 'TEXT' }], [], [reference], []), []);
  const missing = { ...reference, ...unavailable };
  assert.deepEqual(selectApplicableTargetProposals([missing], [], [missing], []), []);
});

test('a registered physical name is not changed by the code suffix fallback', () => {
  const row = { dictionary: 'public', logicalName: '합성코드', physicalName: 'STD_CODE', standard: { physicalName: 'STD_CODE' } };
  assert.equal(flow.exports.targetColumnPhysicalName(row), 'STD_CODE');
  assert.equal(flow.exports.targetColumnPhysicalName({ ...row, dictionary: 'unregistered' }), 'STD_CD');
});
