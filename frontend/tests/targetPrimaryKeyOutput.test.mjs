import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const root = '../src/pages/aiLocal/';
function load(path, imports = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(root + path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  });
  assert.equal(compiled.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const module = { exports: {} };
  new Function('exports', 'require', 'module', compiled.outputText)(module.exports, name => {
    assert.ok(name in imports, name);
    return imports[name];
  }, module);
  return module.exports;
}
const flow = load('flowModel.ts');
const model = load('targetAgentModel.ts', { './flowModel': flow, './targetOutputNames': { targetOutputNames: () => ({}) } });
const completed = load('completedTargetModel.ts', { './flowModel': flow });
const operational = load('../../data/operationalMappingReview.ts');
const workbook = load('targetModelWorkbook.ts', { './flowModel': flow, './targetAgentModel': model, '../../data/operationalMappingReview': operational });
const column = (id, physicalName, primaryKey = false, domain = 'ID') => ({
  id, logicalName: physicalName, physicalName, primaryKey, domain, type: 'VARCHAR(100)', sources: [],
});
const task = (id, targetPhysical, columns) => ({ id, targetPhysical, targetLogical: targetPhysical, columns, sourceIds: [], sources: [], overrides: {} });
const first = task('a', 'FIRST', [column('a1', 'CUSTOMER_NO', true, 'other'), column('a2', 'OTHER_ID')]);
const second = task('b', 'SECOND', [column('b1', 'ACCOUNT_ID', true), column('b2', 'VALUE_TXT')]);
const input = task => ({ customerName: 'Synthetic', ...task, tables: task.sources });
const pkFields = { keyRole: 'PK', nullable: false, physicalPolicy: 'GENERATE_ID', keyPolicyPersisted: false };

test('explicit selection is the only PK evidence, regardless of suffix or domain', () => {
  assert.deepEqual(flow.targetPrimaryKeyPreview(first.columns[0]), pkFields);
  assert.deepEqual(flow.targetPrimaryKeyPreview(first.columns[1]), {});
  assert.deepEqual(flow.targetPrimaryKeyPreview(column('x', 'NAME')), {});
});

test('aggregate and single Target JSON preserve independent PK choices without claiming persistence', () => {
  const all = completed.completedTargetsJson('Synthetic', [first, second]);
  assert.equal(all.persisted, false);
  assert.equal(all.targets[0].columns[0].keyRole, 'PK');
  assert.equal(all.targets[0].columns[1].keyRole, undefined);
  assert.equal(all.targets[1].columns[0].physicalPolicy, 'GENERATE_ID');
  const single = model.mappingSpec(input(first));
  assert.equal(single.persisted, false);
  assert.deepEqual(single.target.columns[0], { logicalName: 'CUSTOMER_NO', physicalName: 'CUSTOMER_NO', dataType: 'VARCHAR(100)', confirmed: false, ...pkFields });
  assert.equal(single.target.columns[1].keyRole, undefined);
});

test('both DDL previews emit one explicit NOT NULL PRIMARY KEY and a non-execution notice', () => {
  for (const ddl of [flow.syntheticFullTargetDdl(first.targetPhysical, first.columns), model.mappingDdl(input(first))]) {
    assert.match(ddl, /CUSTOMER_NO VARCHAR\(100\) NOT NULL PRIMARY KEY/);
    assert.doesNotMatch(ddl, /OTHER_ID VARCHAR\(100\) NOT NULL PRIMARY KEY/);
    assert.equal((ddl.match(/NOT NULL PRIMARY KEY/g) ?? []).length, 1);
    assert.match(ddl, /GENERATE_ID \(preview only; engine not connected\)/);
  }
});

test('invalid or duplicate PK selection is not silently emitted as an executable constraint', () => {
  for (const columns of [[column('x', 'INVALID NAME', true)], [column('x', 'DUP_ID', true), column('y', 'DUP_ID')], [column('x', 'ONE_ID', true), column('y', 'TWO_ID', true)], [{ ...column('x', 'GOOD_ID', true), type: 'invalid' }]]) {
    for (const ddl of [flow.syntheticFullTargetDdl('FIRST', columns), model.mappingDdl(input(task('a', 'FIRST', columns)))]) {
      assert.doesNotMatch(ddl, /NOT NULL PRIMARY KEY/);
      assert.match(ddl, /Review invalid PK selection/);
    }
  }
});

function zipEntry(bytes, wanted) {
  const buf = Buffer.from(bytes);
  for (let pos = 0; pos + 30 <= buf.length && buf.readUInt32LE(pos) === 0x04034b50;) {
    const size = buf.readUInt32LE(pos + 18);
    const nameLength = buf.readUInt16LE(pos + 26);
    const extra = buf.readUInt16LE(pos + 28);
    const start = pos + 30 + nameLength + extra;
    if (buf.toString('utf8', pos + 30, pos + 30 + nameLength) === wanted) return buf.toString('utf8', start, start + size);
    pos = start + size;
  }
  throw Error('Missing workbook entry: ' + wanted);
}

test('Excel target sheet exports KEY, NULLABLE and PHYSICAL_POLICY without guessing other columns', () => {
  const sheet = zipEntry(workbook.targetModelWorkbook([first, second]), 'xl/worksheets/sheet2.xml');
  assert.match(sheet, /<t>KEY<\/t>/);
  assert.match(sheet, /<t>NULLABLE<\/t>/);
  assert.match(sheet, /<t>PHYSICAL_POLICY<\/t>/);
  assert.match(sheet, /<c r="I2" t="inlineStr" s="2"><is><t>PK<\/t>/);
  assert.match(sheet, /<c r="J2" t="inlineStr" s="2"><is><t>N<\/t>/);
  assert.match(sheet, /<c r="K2" t="inlineStr" s="2"><is><t>GENERATE_ID<\/t>/);
  assert.match(sheet, /<c r="I3" t="inlineStr" s="2"><is><t><\/t>/);
  assert.match(sheet, /<c r="J3" t="inlineStr" s="2"><is><t><\/t>/);
  assert.match(sheet, /<c r="I4" t="inlineStr" s="3"><is><t>PK<\/t>/);
});

test('ERD uses the explicit PK selection rather than a domain guess', () => {
  const erd = readFileSync(new URL('../src/pages/mapping/MappingErd.tsx', import.meta.url), 'utf8');
  assert.match(erd, /column\.primaryKey === true && <b className="am-erd-pk-badge"/);
  assert.doesNotMatch(erd, /column\.domain === 'ID'/);
});


test('Excel distinguishes approved, pending and rejected links and includes Source provenance', () => {
  const names = ['A', 'B', 'C', 'D'];
  const source = { id: 'source', table: 'Fabric META', label: 'synthetic.csv', fileName: 'synthetic.csv',
    physicalTableName: 'BRONZE_SYNTHETIC', origin: 'fabric_bronze',
    columns: names.map((name, position) => ({ name, position, sourceType: 'string' })) };
  const columns = names.slice(0, 3).map(name => ({ ...column(name, 'TARGET_' + name),
    sources: [{ tableId: source.id, column: name, mapping: 'exact_column_name' }] }));
  const preview = { ...task('review', 'TARGET', columns), sourceIds: [source.id], sources: [source],
    overrides: { [model.linkKey(source.id, 'A')]: { source: 'A', decision: 'approved' },
      [model.linkKey(source.id, 'C')]: { source: 'C', decision: 'rejected' } } };
  const bytes = workbook.targetModelWorkbook([preview]);
  const links = zipEntry(bytes, 'xl/worksheets/sheet3.xml');
  assert.match(links, /TARGET_A/);
  assert.doesNotMatch(links, /TARGET_B|TARGET_C/);
  const inventory = zipEntry(bytes, 'xl/worksheets/sheet4.xml');
  for (const value of ['synthetic.csv', 'BRONZE_SYNTHETIC', 'fabric_bronze', 'mapped', 'pending', 'rejected', 'unmapped', 'TARGET_B', 'TARGET_C']) {
    assert.ok(inventory.includes(value), value);
  }
});


test('confirmed workbook reads only complete current ledger decisions', () => {
  const batchId = '10000000-0000-4000-8000-000000000001';
  const source = (id, name) => ({ columnId: id, name, sourceDataType: 'string', inferredType: 'STRING' });
  const target = (id, name) => ({ tableId: 'TARGET', columnId: id, name, dataType: 'TEXT', isPrimaryKey: false });
  const snapshot = { batchId, executionAllowed: false,
    binding: { resultVersion: 'r1', resultFingerprint: 'a'.repeat(64), targetVersion: 't1', targetFingerprint: 'b'.repeat(64) },
    scope: { systemId: 'fabric_bronze', tableId: 'file-1', sourceTable: 'BRONZE_SYNTHETIC',
      sources: [source('s1', 'SRC_A'), source('s2', 'SRC_B'), source('s3', 'SRC_C')],
      targets: [target('t1', 'DST_A'), target('t2', 'DST_B')],
      candidates: [{ sourceColumnId: 's2', targetTableId: 'TARGET', targetColumnId: 't2', kind: 'rule' }] },
    decisions: [
      { sourceColumnId: 's1', decisionId: '20000000-0000-4000-8000-000000000001', status: 'approved', targetTableId: 'TARGET', targetColumnId: 't1', processType: 'COPY', stale: false },
      { sourceColumnId: 's2', decisionId: '20000000-0000-4000-8000-000000000002', status: 'excluded', targetTableId: null, targetColumnId: null, processType: 'NONE', stale: false },
      { sourceColumnId: 's3', decisionId: '20000000-0000-4000-8000-000000000003', status: 'rejected', targetTableId: null, targetColumnId: null, processType: null, stale: false },
    ] };
  const bytes = workbook.operationalModelWorkbook(snapshot, 'synthetic.csv');
  const links = zipEntry(bytes, 'xl/worksheets/sheet3.xml');
  const inventory = zipEntry(bytes, 'xl/worksheets/sheet4.xml');
  const models = zipEntry(bytes, 'xl/worksheets/sheet2.xml');
  assert.match(links, /SRC_A/);
  assert.doesNotMatch(links, /SRC_B|SRC_C|DST_B/);
  for (const value of ['synthetic.csv', 'file-1', 'BRONZE_SYNTHETIC', 'SRC_A', 'SRC_B', 'SRC_C', 'Mapped', 'Excluded', 'Rejected']) assert.ok(inventory.includes(value), value);
  assert.doesNotMatch(inventory, /Pending|pending/);
  assert.match(models, /Unmapped/);
  assert.throws(() => workbook.operationalModelWorkbook({ ...snapshot, decisions: snapshot.decisions.slice(0, 2) }, 'synthetic.csv'));
  assert.throws(() => workbook.operationalModelWorkbook({ ...snapshot, decisions: snapshot.decisions.map((d, i) => i ? d : { ...d, stale: true }) }, 'synthetic.csv'));
  assert.throws(() => workbook.operationalModelWorkbook(snapshot, ''));
});
