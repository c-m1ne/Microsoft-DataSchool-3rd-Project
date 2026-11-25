import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function load(path) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const module = { exports: {} };
  new Function('exports', 'module', compiled)(module.exports, module);
  return module.exports;
}
const { canSelectTargetPrimaryKey, isPrimaryKeyCandidate, toggleTargetPrimaryKey, removePreviewColumn, restorePreviewColumn } =
  load('../src/pages/aiLocal/flowModel.ts');
const { canConfirmAllDrafts, buildTargetConfirmBody } = load('../src/data/targetConfirm.ts');
const row = (id, physicalName) => ({ id, physicalName, decision: 'approved-preview' });

test('ID suffix is a hint and any valid column can be manually selected', () => {
  const rows = [row('a', 'CUSTOMER_ID'), row('b', 'name'), row('c', 'order_id')];
  assert.deepEqual(rows.map(isPrimaryKeyCandidate), [true, false, true]);
  assert.equal(rows.some(r => r.primaryKey), false);
  assert.equal(isPrimaryKeyCandidate({ physicalName: 'PENDING_ID', needsPhysicalNameReview: true }), false);
  assert.equal(isPrimaryKeyCandidate({ physicalName: 'INVALID ID' }), false);
  assert.deepEqual(rows.map(canSelectTargetPrimaryKey), [true, true, true]);
  assert.equal(toggleTargetPrimaryKey(rows, 'b')[1].primaryKey, true);
  assert.equal(rows[1].primaryKey, undefined);
  const invalid = [row('bad', 'INVALID ID')];
  assert.equal(canSelectTargetPrimaryKey(invalid[0]), false);
  assert.equal(toggleTargetPrimaryKey(invalid, 'bad'), invalid);
});

test('explicit click selects one key and switching clears and reopens review', () => {
  const rows = [row('a', 'CUSTOMER_ID'), row('b', 'ORDER_NO')];
  const first = toggleTargetPrimaryKey(rows, 'a');
  assert.equal(first[0].primaryKey, true);
  assert.equal(first[0].decision, 'pending');
  assert.equal(rows[0].primaryKey, undefined);
  const next = toggleTargetPrimaryKey(first, 'b');
  assert.deepEqual(next.map(r => !!r.primaryKey), [false, true]);
  assert.equal(next[0].decision, 'pending');
  assert.equal(next[1].decision, 'pending');
  assert.equal(toggleTargetPrimaryKey(next, 'b').some(r => r.primaryKey), false);
});

test('undo of a removed key does not implicitly select it again', () => {
  const rows = toggleTargetPrimaryKey([row('a', 'CUSTOMER_ID'), row('b', 'ORDER_ID')], 'a');
  const removed = removePreviewColumn(rows, 'a');
  const switched = toggleTargetPrimaryKey(removed.columns, 'b');
  assert.deepEqual(restorePreviewColumn(switched, removed.removed).map(r => !!r.primaryKey), [false, true]);
});

test('PK session drafts cannot silently lose key metadata on server confirmation', () => {
  const draft = { reviewedAll: true, preview: { targetDraft: { columns: [{ id: 'target-1' }] } },
    workspace: { physicalName: 'CUSTOMER', primaryKeyColumnId: 'target-1' } };
  assert.equal(canConfirmAllDrafts([draft]), false);
  assert.throws(() => buildTargetConfirmBody([draft], 'req'), error => error.code === 'TARGET_KEY_CONTRACT_NOT_READY');
  assert.equal(canConfirmAllDrafts([{ ...draft, workspace: { physicalName: 'CUSTOMER' } }]), true);
  const supported = { ...draft, workspace: { ...draft.workspace, logicalName: 'Customer', fields: {} },
    preview: { ...draft.preview, targetDraft: { columns: [{ id: 'target-1', name: 'CUSTOMER_ID', type: 'string', sourceId: null }] } } };
  assert.equal(canConfirmAllDrafts([supported], true), true);
  const body = buildTargetConfirmBody([supported], 'req', true);
  assert.equal(body.tables[0].primaryKeyColumnId, 'target-1');
  assert.equal(body.tables[0].columns[0].dataType, 'string');
  const metadata = { ...supported, workspace: { ...supported.workspace,
    physicalColumns: { 'target-1': { dataType: 'VARCHAR(10)', logicalLabel: 'Identifier' } } } };
  assert.equal(canConfirmAllDrafts([metadata], true, false), false);
  assert.throws(() => buildTargetConfirmBody([metadata], 'req', true, false), error => error.code === 'TARGET_DESIGN_METADATA_NOT_READY');
  assert.equal(canConfirmAllDrafts([metadata], true, true), true);
  const physical = buildTargetConfirmBody([metadata], 'req', true, true).tables[0].columns[0];
  assert.equal(physical.dataType, 'string');
  assert.equal(physical.physicalDataType, 'VARCHAR(10)');
  assert.equal(physical.logicalLabel, 'Identifier');
  const incomplete = { ...metadata, workspace: { ...metadata.workspace, physicalColumns: {} } };
  assert.equal(canConfirmAllDrafts([incomplete], true, true), false);
  const stale = { ...supported, workspace: { ...supported.workspace, primaryKeyColumnId: 'missing' } };
  assert.equal(canConfirmAllDrafts([stale], true), false);
  assert.throws(() => buildTargetConfirmBody([stale], 'req', true), error => error.code === 'INVALID_TARGET');
});

test('Target confirmation carries only explicit Bronze file and schema references', () => {
  const fileId = '11111111-1111-4111-8111-111111111111';
  const revision = 'a'.repeat(64);
  const draft = { reviewedAll: true,
    preview: { revision, targetDraft: { columns: [{ id: 'target-1', name: 'ID', type: 'string', sourceId: null }] } },
    workspace: { physicalName: 'ENTITY', logicalName: 'Entity', fields: {}, bronze: { fileId, revision } } };
  const body = buildTargetConfirmBody([draft, { ...draft, workspace: { ...draft.workspace, physicalName: 'OTHER' } }], 'req');
  assert.deepEqual(body.sourceReferences, [{ fileId, schemaRevision: revision }]);
  assert.equal(buildTargetConfirmBody([{ ...draft, workspace: { ...draft.workspace, bronze: undefined, source: {} } }], 'req').sourceReferences, undefined);
  assert.throws(() => buildTargetConfirmBody([{ ...draft, workspace: { ...draft.workspace, bronze: { fileId, revision: 'b'.repeat(64) } } }], 'req'), e => e.code === 'TARGET_SOURCE_UNVERIFIED');
});


test('reviewed agent new terms keep their Source binding and can be confirmed without a dictionary ID', () => {
  const source = { id: 'column-1', candidates: [] };
  const column = { id: 'target-1', sourceId: source.id, name: 'CUSTOMER_GRADE', type: 'string',
    logicalName: 'Customer Grade', standardVerified: false };
  const target = { id: column.id, candidates: [{ sourceId: source.id, evidence: 'reviewed_source_binding' }] };
  const draft = { reviewedAll: true, preview: { standardization: [source],
    mapping: { targets: [target] }, targetDraft: { columns: [column] } },
    workspace: { physicalName: 'CUSTOMER', logicalName: 'Customer', fields: {},
      physicalColumns: { 'target-1': { dataType: 'VARCHAR(10)', logicalLabel: 'Customer Grade' } } } };
  const body = buildTargetConfirmBody([draft], 'req', true, true);
  const value = body.tables[0].columns[0];
  assert.equal(value.isNew, false);
  assert.equal(value.candidateId, null);
  assert.equal(value.reviewedNewTerm, 'Customer Grade');
  assert.equal(value.physicalDataType, 'VARCHAR(10)');
  const unreviewed = buildTargetConfirmBody([{ ...draft, reviewedAll: false }], 'req', true, true);
  assert.equal(unreviewed.tables[0].columns[0].reviewedNewTerm, undefined);
  const missing = { ...draft, preview: { ...draft.preview, mapping: { targets: [] } } };
  assert.equal(buildTargetConfirmBody([missing], 'req', true, true).tables[0].columns[0].reviewedNewTerm, undefined);
  const stale = { ...draft, preview: { ...draft.preview, targetDraft: { columns: [{ ...column, standardVerified: true }] } } };
  assert.equal(buildTargetConfirmBody([stale], 'req', true, true).tables[0].columns[0].reviewedNewTerm, undefined);
  const free = { ...draft, preview: { ...draft.preview, targetDraft: { columns: [{ ...column, sourceId: null }] } } };
  const freeColumn = buildTargetConfirmBody([free], 'req', true, true).tables[0].columns[0];
  assert.equal(freeColumn.isNew, true);
  assert.equal(freeColumn.reviewedNewTerm, undefined);
});

test('automatic physical design sends logical types and labels, not client physical choices', () => {
  const draft = { reviewedAll: true, preview: { targetDraft: { columns: [{ id: 'target-1', name: 'ENTITY_ID', type: 'string', logicalName: 'Identifier', sourceId: null }] }, standardization: [] },
    workspace: { physicalName: 'ENTITY', logicalName: 'Entity', fields: {}, primaryKeyColumnId: 'target-1', physicalColumns: { 'target-1': { dataType: 'VARCHAR(10)', logicalLabel: 'Identifier' } } } };
  assert.equal(canConfirmAllDrafts([draft], true, true, true), true);
  const body = buildTargetConfirmBody([draft], 'req', true, true, true);
  assert.equal(body.autoPhysicalTypes, true);
  assert.equal(body.tables[0].columns[0].physicalDataType, undefined);
  assert.equal(body.tables[0].columns[0].logicalLabel, 'Identifier');
  assert.equal(body.tables[0].columns[0].dataType, 'string');
  assert.equal(body.tables[0].primaryKeyColumnId, 'target-1');
});
