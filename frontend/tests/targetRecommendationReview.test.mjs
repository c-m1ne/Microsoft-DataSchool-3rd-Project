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
