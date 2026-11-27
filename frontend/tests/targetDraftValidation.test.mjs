import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const compile = source => ts.transpileModule(readFileSync(new URL(source, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const types = { exports: {} };
new Function('exports', 'require', 'module', compile('../src/pages/aiLocal/designBatchModel.ts'))(
  types.exports, () => { throw new Error('Unexpected import'); }, types,
);
const rules = { exports: {} };
new Function('exports', 'require', 'module', compile('../src/pages/aiLocal/flowModel.ts'))(
  rules.exports, () => { throw new Error('Unexpected import'); }, rules,
);
const validator = { exports: {} };
new Function('exports', 'require', 'module', compile('../src/pages/aiLocal/targetDraftValidation.ts'))(
  validator.exports, name => {
    if (name === './designBatchModel') return types.exports;
    if (name === './flowModel') return rules.exports;
    throw new Error('Unexpected import: ' + name);
  }, validator,
);
const { validateTargetDraft } = validator.exports;
const sources = Array.from({ length: 22 }, (_, index) => ({
  id: 'column-' + (index + 1), sourceName: 'SRC_' + (index + 1), candidates: [],
}));
const row = (sourceId, name, decision = 'pending', more = {}) => ({
  id: sourceId, sourceId, logicalName: name, physicalName: name, type: 'VARCHAR(100)',
  dictionary: 'unregistered', decision, ...more,
});
const draft = columns => ({
  tableName: 'Synthetic Target', physicalName: 'TB_SYNTHETIC', standardization: sources, columns,
});

test('partial review among 22 Source columns identifies only the unreviewed Target rows', () => {
  const columns = [
    row('column-1', 'FIELD_A', 'approved-preview'),
    row('column-2', 'FIELD_B'),
    row('column-3', 'FIELD_C'),
  ];
  const result = validateTargetDraft(draft(columns));
  assert.equal(result.issues.length, 2);
  assert(result.issues.every(item => item.reason.includes('검토 버튼')));
  assert.equal(result.selections.length, 1);
});

test('reviewing all selected GPT proposals creates exact Source-bound draft selections', () => {
  const columns = [
    row('column-1', 'FIELD_A', 'approved-preview'),
    row('column-2', 'FIELD_B', 'approved-preview'),
    row('column-3', 'FIELD_C', 'approved-preview', { type: 'DATE' }),
  ];
  const result = validateTargetDraft(draft(columns));
  assert.equal(result.issues.length, 0);
  assert.deepEqual(result.selections.map(item => item.sourceId), ['column-1', 'column-2', 'column-3']);
  assert.equal(result.selections[2].type, 'date');
  assert(result.selections.every(item => item.candidateId === null && item.reviewAcknowledged));
});

test('rejects stale bindings, duplicate Target names and invalid physical types', () => {
  const result = validateTargetDraft(draft([
    row('missing', 'FIELD_A', 'approved-preview'),
    row('column-2', 'FIELD_A', 'approved-preview'),
    row('column-3', 'FIELD_C', 'approved-preview', { type: 'VARCHAR(0)' }),
  ]));
  assert(result.issues.some(item => item.reason.includes('Source 스키마')));
  assert(result.issues.some(item => item.reason.includes('중복')));
  assert(result.issues.some(item => item.reason.includes('자료형')));
});

test('requires an edited physical identifier when a generated name is provisional', () => {
  const result = validateTargetDraft(draft([
    row('column-1', 'PENDING_COLUMN_1', 'approved-preview', { needsPhysicalNameReview: true }),
  ]));
  assert(result.issues.some(item => item.reason.includes('임시 물리명')));
});

test('server dictionary selections require a pinned current dictionary candidate', () => {
  const standardization = [{
    id: 'column-1', sourceName: 'SOURCE_A',
    candidates: [{ id: 'public-1', basis: 'public', version: 'snapshot-1' }],
  }];
  const valid = validateTargetDraft({ ...draft([
    row('column-1', 'FIELD_A', 'approved-preview', { candidateId: 'public-1', dictionary: 'public' }),
  ]), standardization });
  assert.equal(valid.issues.length, 0);
  assert.equal(valid.selections[0].candidateId, 'public-1');
  const stale = validateTargetDraft({ ...draft([
    row('column-1', 'FIELD_A', 'approved-preview', { candidateId: 'missing', dictionary: 'public' }),
  ]), standardization });
  assert(stale.issues.some(item => item.reason.includes('서버 사전')));
});

test('explicit Target-only column produces an unbound server draft selection', () => {
  const column = row('target-only-1', 'GRADE', 'approved-preview', {
    id: 'target-only-1', sourceId: undefined, sourceUnbound: true,
    logicalName: 'Customer Grade', physicalName: 'CUSTOMER_GRADE',
  });
  const checked = validateTargetDraft(draft([column]));
  assert.deepEqual(checked.issues, []);
  assert.deepEqual(checked.selections, [{
    sourceId: null, candidateId: null, name: 'CUSTOMER_GRADE', type: 'string',
    version: null, aiTerm: 'Customer Grade', reviewAcknowledged: true,
  }]);
});

test('no Source is not silently treated as a Target-only column', () => {
  const invalid = validateTargetDraft(draft([row('stale', 'FIELD_A', 'approved-preview', {
    sourceId: undefined, sourceUnbound: false,
  })]));
  assert(invalid.issues.some(item => item.reason.includes('Source 스키마')));
  const forged = validateTargetDraft(draft([row('stale', 'FIELD_A', 'approved-preview', {
    sourceId: 'column-1', sourceUnbound: true, candidateId: 'public-1',
  })]));
  assert(forged.issues.length > 0);
});

test('chosen physical types map to logical categories without altering the design input', () => {
  const types = ['VARCHAR2(50)', 'INT', 'DATETIME', 'BOOLEAN', 'NUMBER(18,2)'];
  const columns = types.map((type, i) => row('column-' + (i + 1), 'FIELD_' + (i + 1), 'approved-preview', { type }));
  const result = validateTargetDraft(draft(columns));
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.selections.map(s => s.type), ['string', 'integer', 'datetime', 'boolean', 'decimal']);
  assert.deepEqual(columns.map(c => c.type), types);
});


test('TEXT and TIMESTAMP are valid reviewed physical types', () => {
  const columns = ['TEXT', 'TIMESTAMP'].map((type, i) => row('column-' + (i + 1), 'FIELD_' + (i + 1), 'approved-preview', { type }));
  const result = validateTargetDraft(draft(columns));
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.selections.map(s => s.type), ['string', 'datetime']);
  assert.deepEqual(columns.map(c => c.type), ['TEXT', 'TIMESTAMP']);
});

test('code labels require a CD suffix and recommendations depend on column semantics', () => {
  assert.equal(rules.exports.codePhysicalName('Synthetic코드', 'TYPE_CODE'), 'TYPE_CD');
  assert.equal(rules.exports.codePhysicalName('Synthetic코드', 'TYPE_CD'), 'TYPE_CD');
  assert.equal(rules.exports.codePhysicalName('Synthetic명', 'TYPE'), 'TYPE');
  const invalid = validateTargetDraft(draft([row('column-1', 'TYPE', 'approved-preview', { logicalName: 'Synthetic코드' })]));
  assert(invalid.issues.some(i => i.reason.includes('_CD')));
  assert.equal(rules.exports.recommendTargetPhysicalType('Synthetic코드', 'string'), 'VARCHAR(40)');
  assert.equal(rules.exports.recommendTargetPhysicalType('Synthetic내용', 'string'), 'TEXT');
  assert.equal(rules.exports.recommendTargetPhysicalType('Synthetic일시', 'datetime'), 'TIMESTAMP');
  assert.equal(rules.exports.recommendTargetPhysicalType('Synthetic수량', 'integer'), 'INTEGER');
});

test('reviewed Azure Search standards remain public and preserve unbound identity and metadata', () => {
  const proof = { candidateId: 'search-public-term-1', searchPreviewId: 'a'.repeat(64), searchVersion: 'edition-1' };
  const column = row('target-only-1', 'STD_NAME', 'approved-preview', {
    sourceId: undefined, sourceUnbound: true, dictionary: 'public', logicalName: '합성명',
    standard: { physicalName: 'STD_NAME', sqlType: 'VARCHAR(100)' }, ...proof,
  });
  const valid = validateTargetDraft(draft([column]));
  assert.deepEqual(valid.issues, []);
  assert.deepEqual(valid.selections, [{
    sourceId: null, candidateId: proof.candidateId, version: proof.searchVersion, name: 'STD_NAME',
    type: 'string', searchPreviewId: proof.searchPreviewId, physicalDataType: 'VARCHAR(100)',
    logicalLabel: '합성명', reviewAcknowledged: true,
  }]);
  assert.equal(validateTargetDraft(draft([{ ...column, type: 'VARCHAR(40)' }])).selections.length, 0);
  assert.equal(validateTargetDraft(draft([{ ...column, decision: 'pending' }])).selections.length, 0);
});
