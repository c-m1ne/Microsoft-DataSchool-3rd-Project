import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  reportDiagnostics: true,
}).outputText;

const flow = { exports: {} };
new Function('exports', 'require', 'module', compile('../src/pages/aiLocal/flowModel.ts'))(
  flow.exports, name => { throw new Error(`Unexpected flow import: ${name}`); }, flow,
);
const model = { exports: {} };
new Function('exports', 'require', 'module', compile('../src/pages/aiLocal/targetAgentModel.ts'))(
  model.exports, name => {
    if (name === './flowModel') return flow.exports;
    if (name === './targetOutputNames') return { targetOutputNames: () => ({}) };
    throw new Error(`Unexpected model import: ${name}`);
  }, model,
);

const names = [
  '\uACE0\uAC1D\uBC88\uD638', // synthetic customer number
  '\uACE0\uAC1D\uBA85', // synthetic customer name
  '\uAC00\uC785\uC77C', // synthetic registration date
  '\uC8FC\uBB38\uAE08\uC561', // synthetic order amount
];
const source = { id: 'synthetic-revision-1', table: 'SYNTHETIC_CSV',
  label: 'Synthetic four-column source', origin: 'csv',
  columns: names.map((name, position) => ({ name, position, sourceType: 'string' })) };
const target = { id: 'synthetic-target-1', sourceId: 'column-1',
  logicalName: 'Synthetic customer number', physicalName: 'CUSTOMER_NO',
  type: 'VARCHAR(100)', domain: '', score: null, dictionary: 'unregistered',
  words: [], definition: '', decision: 'pending', excluded: false,
  requiresRevalidation: true, required: true,
  sources: [{ tableId: source.id, column: names[0], mapping: 'exact_column_name' }] };
const input = overrides => ({
  customerName: 'Synthetic customer', targetLogical: 'Synthetic target',
  targetPhysical: 'TB_SYNTHETIC', columns: [target], tables: [source], overrides,
});

test('four-column fixture distinguishes one held candidate and three unmapped sources', () => {
  const items = model.exports.sourceColumnInventory(source, [target], {});
  assert.deepEqual(items.map(item => item.name), names);
  assert.deepEqual(items.map(item => item.status), ['pending', 'unmapped', 'unmapped', 'unmapped']);
  const spec = model.exports.mappingSpec(input({}));
  assert.equal(spec.sources[0].columns.length, 4);
  assert.deepEqual(spec.sources[0].unmappedSourceColumns.map(item => item.name), names.slice(1));
  assert.equal(spec.sources[0].mappings.length, 1);
  assert.equal(spec.preview, true);
  assert.equal(spec.persisted, false);
  const ddl = model.exports.mappingDdl(input({}));
  assert.equal((ddl.match(/-- Pending Source:/g) ?? []).length, 1);
  assert.equal((ddl.match(/-- Unmapped Source:/g) ?? []).length, 3);
  assert.ok(!ddl.includes(`-- Unmapped Source: ${source.table}.${names[0]}`));
});

test('rejected candidate remains distinct from unmapped and is never silently approved', () => {
  const overrides = { [model.exports.linkKey(source.id, target.id)]: { decision: 'rejected' } };
  const items = model.exports.sourceColumnInventory(source, [target], overrides);
  assert.deepEqual(items.map(item => item.status), ['rejected', 'unmapped', 'unmapped', 'unmapped']);
  assert.deepEqual(model.exports.mappingSpec(input(overrides)).sources[0].unmappedSourceColumns
    .map(item => item.name), names.slice(1));
  const ddl = model.exports.mappingDdl(input(overrides));
  assert.equal((ddl.match(/-- Rejected Source:/g) ?? []).length, 1);
  assert.equal((ddl.match(/-- Unmapped Source:/g) ?? []).length, 3);
});

test('explicit simulated approval is required before a candidate becomes mapped', () => {
  const overrides = { [model.exports.linkKey(source.id, target.id)]: { decision: 'approved' } };
  const items = model.exports.sourceColumnInventory(source, [target], overrides);
  assert.deepEqual(items.map(item => item.status), ['mapped', 'unmapped', 'unmapped', 'unmapped']);
  assert.deepEqual(model.exports.mappingSpec(input(overrides)).sources[0].unmappedSourceColumns
    .map(item => item.name), names.slice(1));
});

test('unquoted SQL identifiers reject reserved words without rejecting safe compound names', () => {
  for (const name of ['AS', 'ORDER', 'TABLE', 'SELECT', 'GROUP', 'USER', 'DROP']) {
    assert.equal(flow.exports.physicalSqlIdentifier(name), null);
  }
  for (const name of ['CUST_ID', 'ORDER_ID', 'TB_SYNTHETIC']) {
    assert.equal(flow.exports.physicalSqlIdentifier(name), name);
  }
  assert.equal(flow.exports.physicalSqlIdentifier(' order_id '), 'ORDER_ID');
  const provisional = model.exports.proposeTargetPhysicalName(
    { id: 'column-1', sourceName: 'AS' }, [{ id: 'column-1', sourceName: 'AS' }],
  );
  assert.equal(provisional.needsPhysicalNameReview, true);
  assert.match(provisional.physicalName, /^PENDING_COLUMN_/);
  const ddl = flow.exports.syntheticFullTargetDdl('TB_SYNTHETIC', [
    { ...target, physicalName: 'AS' },
  ]);
  assert.match(ddl, /Review PENDING_COLUMN names/);
  assert.ok(!ddl.includes('    AS VARCHAR'));
});


test('reviewed Source identity appears as a pending mapping instead of unmapped', () => {
  const reviewed = { ...target, sources: [{ tableId: source.id,
    column: names[0], mapping: 'reviewed_source_binding' }] };
  const [link] = model.exports.buildLinks(source, [reviewed], {});
  assert.equal(link.source, names[0]);
  assert.equal(link.basis, 'reviewed-source');
  assert.equal(link.decision, 'pending');
  assert.equal(model.exports.mappingSpec({ ...input({}), columns: [reviewed] }).persisted, false);
});

test('manual Source override survives reviewer approval and can be cleared', () => {
  const key = model.exports.linkKey(source.id, target.id);
  const changed = model.exports.updateLinkOverrides({}, key, { source: names[2], decision: 'pending' });
  assert.equal(model.exports.buildLinks(source, [target], changed)[0].source, names[2]);
  const approved = model.exports.updateLinkOverrides(changed, key, { decision: 'approved' });
  assert.equal(approved[key].source, names[2]);
  assert.equal(model.exports.buildLinks(source, [target], approved)[0].decision, 'approved');
  assert.equal(model.exports.mappingSpec(input(approved)).persisted, false);
  const cleared = model.exports.updateLinkOverrides(approved, key, { source: null, decision: 'pending' });
  assert.equal(model.exports.buildLinks(source, [target], cleared)[0].source, null);
  assert.equal(model.exports.mappingProgress([source], [target], cleared).complete, false);
});

test('candidate source picker includes all schema columns and rejects invented source identities', () => {
  const key = model.exports.linkKey(source.id, target.id);
  const invalid = { [key]: { source: 'ABSENT', decision: 'pending' } };
  assert.equal(model.exports.buildLinks(source, [target], invalid)[0].source, names[0]);
  assert.deepEqual(model.exports.rankSourceCandidates(source, target), names);
});
test('whole-Target Gold navigation requires every Target mapping to be resolved', () => {
  const second = { ...target, id: 'synthetic-target-2', physicalName: 'STATUS_CD',
    sources: [] };
  const tasks = [
    { id: 'preview-a', columns: [target], sources: [source], sourceIds: [source.id] },
    { id: 'preview-b', columns: [second], sources: [source], sourceIds: [source.id] },
  ];
  const keyA = model.exports.linkKey(source.id, target.id);
  const keyB = model.exports.linkKey(source.id, second.id);
  const stored = { 'preview-a': { [keyA]: { decision: 'approved' } } };
  assert.equal(model.exports.allMappingDraftsReviewed(tasks, stored, 'preview-b', {}), false);
  const approved = { [keyB]: { source: names[1], decision: 'approved' } };
  assert.equal(model.exports.allMappingDraftsReviewed(tasks, stored, 'preview-b', approved), true);
  assert.equal(model.exports.allMappingDraftsReviewed(tasks, stored, 'preview-b', {
    [keyB]: { source: names[1], decision: 'pending' },
  }), false);
});