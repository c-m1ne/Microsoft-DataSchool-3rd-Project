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
const { canConfirmAllDrafts, buildTargetConfirmBody, sourceQuarantineKeyPolicy, targetKeyPolicySelectionId } = load('../src/data/targetConfirm.ts');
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
  assert.deepEqual(body.tableSources, body.tables.map(table => ({ targetTableId: table.tableId, fileId })));
  assert.equal(buildTargetConfirmBody([{ ...draft, workspace: { ...draft.workspace, bronze: undefined, source: {} } }], 'req').sourceReferences, undefined);
  assert.throws(() => buildTargetConfirmBody([{ ...draft, workspace: { ...draft.workspace, bronze: { fileId, revision: 'b'.repeat(64) } } }], 'req'), e => e.code === 'TARGET_SOURCE_UNVERIFIED');
});

test('key policy is sent only for an explicitly selected table and leaves PK selection intact', () => {
  const first = { reviewedAll: true, preview: { previewId: 'first',
    targetDraft: { columns: [{ id: 'target-1', name: 'ID', type: 'string', sourceId: null }] } },
    workspace: { physicalName: 'ENTITY', logicalName: 'Entity', fields: {}, primaryKeyColumnId: 'target-1' } };
  const second = { ...first, preview: { ...first.preview, previewId: 'second' },
    workspace: { ...first.workspace, physicalName: 'OTHER' } };
  const absent = buildTargetConfirmBody([first, second], 'request', true);
  assert.equal(Object.hasOwn(absent.tables[0], 'keyPolicy'), false);
  const selected = buildTargetConfirmBody([first, second], 'request', true, false,
    { [targetKeyPolicySelectionId(first)]: sourceQuarantineKeyPolicy });
  assert.deepEqual(selected.tables[0].keyPolicy, { strategy: 'FROM_SOURCE', onDuplicateInBatch: 'QUARANTINE_ALL' });
  assert.equal(selected.tables[0].primaryKeyColumnId, 'target-1');
  assert.equal(Object.hasOwn(selected.tables[1], 'keyPolicy'), false);
  const noPk = { ...first, workspace: { ...first.workspace, primaryKeyColumnId: undefined } };
  assert.throws(() => buildTargetConfirmBody([noPk], 'request', true, false,
    { [targetKeyPolicySelectionId(noPk)]: sourceQuarantineKeyPolicy }),
    error => error.code === 'INVALID_TARGET_KEY_POLICY');
});

test('engine policy is attached only to the reviewer-selected primary keys', () => {
  const { buildSelectedPkPolicies } = load('../src/data/targetConfirm.ts');
  const columns = ['target-1', 'target-2'].map((id, i) => ({ id, name: `COL_${i}`, type: 'string', sourceId: null }));
  const first = { reviewedAll: true, preview: { previewId: 'first', targetDraft: { columns } },
    workspace: { physicalName: 'ENTITY', logicalName: 'Entity', fields: {}, primaryKeyColumnId: 'target-2' } };
  const second = { ...first, preview: { ...first.preview, previewId: 'second' },
    workspace: { ...first.workspace, physicalName: 'OTHER', primaryKeyColumnId: 'target-1' } };
  const noPk = { ...first, preview: { ...first.preview, previewId: 'third' },
    workspace: { ...first.workspace, physicalName: 'NO_PK', primaryKeyColumnId: undefined } };
  const drafts = [first, second, noPk];
  const { tables } = buildTargetConfirmBody(drafts, 'request', true, false, buildSelectedPkPolicies(drafts));
  assert.equal(tables[0].primaryKeyColumnId, 'target-2');
  assert.equal(tables[1].primaryKeyColumnId, 'target-1');
  assert.deepEqual(tables[0].keyPolicy, sourceQuarantineKeyPolicy);
  assert.deepEqual(tables[1].keyPolicy, sourceQuarantineKeyPolicy);
  assert.equal(Object.hasOwn(tables[2], 'primaryKeyColumnId'), false);
  assert.equal(Object.hasOwn(tables[2], 'keyPolicy'), false);
});

test('reusing a preview does not carry a key policy to a renamed table or a different primary key', () => {
  const columns = ['target-1', 'target-2'].map((id, i) => ({ id, name: `COL_${i}`, type: 'string', sourceId: null }));
  const draft = { reviewedAll: true, preview: { previewId: 'shared', targetDraft: { columns } },
    workspace: { physicalName: 'ENTITY', logicalName: 'Entity', fields: {}, primaryKeyColumnId: 'target-1' } };
  const chosen = { [targetKeyPolicySelectionId(draft)]: sourceQuarantineKeyPolicy };
  for (const change of [{ physicalName: 'OTHER' }, { primaryKeyColumnId: 'target-2' }, { primaryKeyColumnId: undefined }]) {
    const updated = { ...draft, workspace: { ...draft.workspace, ...change } };
    const table = buildTargetConfirmBody([updated], 'request', true, false, chosen).tables[0];
    assert.equal(Object.hasOwn(table, 'keyPolicy'), false);
    assert.equal(table.primaryKeyColumnId, updated.workspace.primaryKeyColumnId);
  }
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

test('confirmation preserves the reviewed physical type separately from the logical category', () => {
  for (const [logical, physical] of [['string', 'VARCHAR2(50)'], ['integer', 'INT'], ['datetime', 'DATETIME'], ['boolean', 'BOOLEAN'], ['decimal', 'NUMBER(18,2)']]) {
    const draft = { reviewedAll: true, preview: { targetDraft: { columns: [{ id: 'target-1', name: 'FIELD_A', type: logical, sourceId: null }] }, standardization: [] },
      workspace: { physicalName: 'ENTITY', logicalName: 'Entity', fields: {}, primaryKeyColumnId: 'target-1', physicalColumns: { 'target-1': { dataType: physical, logicalLabel: 'Field A' } } } };
    const body = buildTargetConfirmBody([draft], 'req', true, true);
    assert.equal(body.tables[0].columns[0].physicalDataType, physical);
    assert.equal(body.tables[0].columns[0].dataType, logical);
    assert.equal(body.autoPhysicalTypes, undefined);
  }
});

test('explicit target revocation pins the current revision and mapping decision inventory', async t => {
  const { createTargetConfirmApi } = load('../src/data/targetConfirm.ts');
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  const api = createTargetConfirmApi('https://api.example.test', async () => ({}));
  const state = { state: 'confirmed', revision: 't-1', mappingDecisionIds: ['10000000-0000-4000-8000-000000000001'] };
  await api.revokeWithMapping('batch-1', state);
  const [url, init] = mock.mock.calls[0].arguments;
  assert.equal(url, 'https://api.example.test/api/batches/batch-1/target/revoke-with-mapping');
  assert.deepEqual(JSON.parse(init.body), { expectedRevision: state.revision, mappingDecisionIds: state.mappingDecisionIds });
  assert.throws(() => api.revokeWithMapping('batch-1', { ...state, mappingDecisionIds: undefined }));
});

// 2026-11-26(목) [타겟 확정 탭으로 화면을 바꾸면서 클래스 이름이 mt-*로 바뀌어서] 초안 목록과 PK 지정 확인 항목 수정
test('final target management keeps draft selection without exposing PK duplicate policy controls', () => {
  const page = readFileSync(new URL('../src/pages/aiLocal/AiLocalScreens.tsx', import.meta.url), 'utf8');
  assert.match(page, /className="mt-drafts"/);
  assert.match(page, /aria-pressed=\{item.id === flow.activeDesignId\}/);
  assert.doesNotMatch(page, /테이블별 PK 중복 처리 정책/);
  assert.doesNotMatch(page, /keyPolicies|setKeyPolicies|activePolicies/);
  assert.match(page, /togglePrimaryKey\(row.id\)/);
  assert.match(page, /buildTargetConfirmBody\(pendingDrafts, '', supportsDesignSelection, supportsDesignMetadata,\s*buildSelectedPkPolicies\(pendingDrafts\)\)/);
});
