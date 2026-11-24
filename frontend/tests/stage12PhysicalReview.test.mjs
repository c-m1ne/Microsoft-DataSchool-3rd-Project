import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const compiled = ts.transpileModule(readFileSync(new URL('../src/data/stage12PhysicalReview.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  reportDiagnostics: true,
});
assert.equal(compiled.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
const module = { exports: {} };
new Function('exports', 'module', compiled.outputText)(module.exports, module);
const { prepareStage12PhysicalReview: prepare, Stage12PhysicalReviewError } = module.exports;

function fixture() {
  const drafts = ['ENTITY', 'DETAIL'].map(name => ({
    reviewedAll: true,
    workspace: { physicalName: name, primaryKeyColumnId: 'pk' },
    preview: { previewId: `preview-${name}`, revision: `revision-${name}`, targetDraft: { columns: [
      { id: 'pk', name: `${name}_ID`, type: 'string', sourceId: null },
      { id: 'value', name: 'VALUE_TXT', type: 'string', sourceId: 'source-column' },
      { id: 'grade', name: 'GRADE_CD', type: 'string', sourceId: null },
    ] } },
  }));
  const reviews = drafts.map(d => ({ tableId: d.workspace.physicalName, previewId: d.preview.previewId,
    previewRevision: d.preview.revision, columns: d.preview.targetDraft.columns.map(c => ({
      columnId: c.id, dataType: c.id === 'grade' ? 'VARCHAR(10)' : 'VARCHAR(80)',
      nullable: c.id === 'pk' ? 'N' : 'Y', description: 'Synthetic field', reviewed: true,
    })) }));
  const constants = drafts.map(d => ({ systemId: 'system-1', tableId: 'source-1',
    targetTableId: d.workspace.physicalName, targetColumnId: 'grade', value: 'A', reviewed: true }));
  return { drafts, reviews, order: ['DETAIL', 'ENTITY'], constants };
}
function run(f) { return prepare(f.drafts, f.reviews, f.order, f.constants); }
function rejects(f, code) {
  assert.throws(() => run(f), err => err instanceof Stage12PhysicalReviewError && err.code === code);
}

test('projects explicit values and selected PK, preserves order and does not mutate input', () => {
  const f = fixture(); const before = structuredClone(f);
  const result = run(f);
  assert.deepEqual(f, before);
  assert.equal(result.status, 'prepared_not_persisted');
  assert.equal(result.executionAllowed, false);
  assert.deepEqual(result.tableOrder, ['DETAIL', 'ENTITY']);
  assert.deepEqual(result.columns.filter(c => c.key === 'PK').map(c => c.columnName), ['DETAIL_ID', 'ENTITY_ID']);
  assert.equal(result.columns[2].dataType, 'VARCHAR(10)');
  assert.equal(result.constants[0].value, 'A');
  assert.equal('targetDecisionId' in result, false);
  assert.equal('targetFingerprint' in result, false);
});
test('rejects missing and stale physical reviews', () => {
  let f = fixture(); f.reviews.pop(); rejects(f, 'PHYSICAL_REVIEW_INCOMPLETE');
  f = fixture(); f.reviews[0].previewRevision = 'old'; rejects(f, 'PHYSICAL_REVIEW_STALE');
  f = fixture(); f.reviews[0].previewId = 'other'; rejects(f, 'PHYSICAL_REVIEW_STALE');
});
test('rejects unreviewed draft and physical columns', () => {
  let f = fixture(); f.drafts[0].reviewedAll = false; rejects(f, 'PHYSICAL_TARGET_NOT_REVIEWED');
  f = fixture(); f.reviews[0].columns[1].reviewed = false; rejects(f, 'PHYSICAL_COLUMN_REVIEW_INVALID');
  f = fixture(); f.reviews[0].columns.pop(); rejects(f, 'PHYSICAL_COLUMN_REVIEW_INCOMPLETE');
});
test('requires explicit PK selection and non-nullability, not an ID suffix guess', () => {
  let f = fixture(); delete f.drafts[0].workspace.primaryKeyColumnId; rejects(f, 'PHYSICAL_PK_REQUIRED');
  f = fixture(); f.reviews[0].columns[0].nullable = 'Y'; rejects(f, 'PHYSICAL_PK_NULLABLE');
  f = fixture(); f.drafts[0].preview.targetDraft.columns[0].name = 'CUSTOMER_NO';
  assert.equal(run(f).columns.find(c => c.tableId === 'ENTITY' && c.key === 'PK').columnName, 'CUSTOMER_NO');
});
test('rejects invalid or incomplete user order', () => {
  let f = fixture(); f.order = ['ENTITY']; rejects(f, 'PHYSICAL_TARGET_ORDER_INVALID');
  f = fixture(); f.order = ['DETAIL', 'DETAIL']; rejects(f, 'PHYSICAL_TARGET_ORDER_INVALID');
});
test('requires approved scalar constants for new non-PK columns without fabricating values', () => {
  let f = fixture(); f.constants.pop(); rejects(f, 'PHYSICAL_CONSTANT_REQUIRED');
  f = fixture(); f.constants[0].value = null; rejects(f, 'PHYSICAL_CONSTANT_UNCONFIRMED');
  f = fixture(); f.constants[0].value = 0; f.constants[1].value = false;
  assert.deepEqual(run(f).constants.map(c => c.value), [0, false]);
  f = fixture(); f.constants[0].value = Number.MAX_SAFE_INTEGER + 1; rejects(f, 'PHYSICAL_CONSTANT_UNCONFIRMED');
});
test('rejects constants on source-backed or selected PK columns and duplicate bindings', () => {
  let f = fixture(); f.constants[0].targetColumnId = 'pk'; rejects(f, 'PHYSICAL_CONSTANT_TARGET_INVALID');
  f = fixture(); f.constants[0].targetColumnId = 'value'; rejects(f, 'PHYSICAL_CONSTANT_TARGET_INVALID');
  f = fixture(); f.constants.push({ ...f.constants[0] }); rejects(f, 'PHYSICAL_CONSTANT_DUPLICATE');
});
test('omits extra relationship fields and does not infer source identities', () => {
  const f = fixture(); f.reviews[0].columns[1].key = 'FK'; f.reviews[0].columns[1].referencedTableId = 'DETAIL';
  f.constants[0].sourceColumn = 'fabricated';
  const result = run(f);
  const row = result.columns.find(c => c.tableId === 'ENTITY' && c.columnId === 'value');
  assert.equal(row.key, ''); assert.equal('referencedTableId' in row, false);
  assert.equal('sourceColumn' in result.constants[0], false);
});
test('rejects invalid physical type syntax and ambiguous column names', () => {
  let f = fixture(); f.reviews[0].columns[1].dataType = 'VARCHAR(10); DROP TABLE T'; rejects(f, 'PHYSICAL_COLUMN_REVIEW_INVALID');
  f = fixture(); f.drafts[0].preview.targetDraft.columns[1].name = 'entity_id'; rejects(f, 'PHYSICAL_COLUMN_NAME_INVALID');
});
