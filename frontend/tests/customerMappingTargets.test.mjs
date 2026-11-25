import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const compiled = ts.transpileModule(readFileSync(new URL('../src/pages/mapping/customerMappingTargets.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true,
});
assert.equal(compiled.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
const module = { exports: {} };
new Function('exports', 'require', 'module', compiled.outputText)(module.exports, name => { throw new Error(name); }, module);
const { activeCustomerMappingTargets, chooseCustomerMappingTarget, customerMappingTargetKey, mappingSourceLabel,
  verifiedMappingSourceName } = module.exports;

const row = (batchId, tableId, revision, extra = {}) => ({
  batchId, tableId, revision, runId: 'synthetic', name: tableId, status: 'confirmed',
  sourceScope: 'table', sourceFiles: [{ fileId: 'file-a', name: 'synthetic.csv' }],
  ...extra,
});

test('a deleted or superseded target is not silently replaced by another selection', () => {
  const first = row('batch-a', 'FIRST', 'v1');
  const second = row('batch-a', 'SECOND', 'v1');
  const key = customerMappingTargetKey(first);
  assert.equal(chooseCustomerMappingTarget([first, second], 'batch-a', key), first);
  assert.equal(chooseCustomerMappingTarget([second], 'batch-a', key), undefined);
  assert.equal(chooseCustomerMappingTarget([row('batch-a', 'FIRST', 'v2')], 'batch-a', key), undefined);
  assert.equal(chooseCustomerMappingTarget([second], 'batch-a', undefined), second);
});

test('only active rows are selectable and the default never crosses batch scope', () => {
  const other = row('batch-b', 'ENTITY', 'v1');
  const closed = row('batch-a', 'CLOSED', 'v1', { status: 'completed' });
  const rejected = row('batch-a', 'REJECTED', 'v1', { status: 'rejected' });
  assert.deepEqual(activeCustomerMappingTargets([closed, rejected, other]), [other]);
  assert.equal(chooseCustomerMappingTarget([other], 'batch-a', undefined), undefined);
  assert.equal(chooseCustomerMappingTarget([other], 'batch-a', customerMappingTargetKey(other)), undefined);
});

test('display a filename only from the matching target revision and Source file identity', () => {
  const target = row('batch-a', 'FIRST', 'v1');
  assert.equal(verifiedMappingSourceName([target], 'batch-a', 'v1', 'FIRST', 'file-a'), 'synthetic.csv');
  assert.equal(verifiedMappingSourceName([target], 'batch-a', 'v2', 'FIRST', 'file-a'), undefined);
  assert.equal(verifiedMappingSourceName([target], 'batch-b', 'v1', 'FIRST', 'file-a'), undefined);
  assert.equal(verifiedMappingSourceName([target], 'batch-a', 'v1', 'OTHER', 'file-a'), undefined);
  assert.equal(verifiedMappingSourceName([target], 'batch-a', 'v1', 'FIRST', 'file-b'), undefined);
  assert.equal(mappingSourceLabel({ ...target, sourceScope: 'unknown' }), 'Source 연결 미확인');
  assert.match(mappingSourceLabel({ ...target, sourceScope: 'batch' }), /배치 연결/);
});

test('operational entry rechecks the selected row before mounting the review panel', () => {
  const page = readFileSync(new URL('../src/pages/mapping/OperationalMappingPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /async function enterOperationalMapping[\s\S]*?listCustomerTables\(companyId, controller.signal\)[\s\S]*?chooseCustomerMappingTarget\(latest.tables, id, expected\)[\s\S]*?setEnteredBatch\(id\)/);
  assert.match(page, /initialTarget=\{enteredTarget\}/);
});

test('explicit target selection enables one automatic entry after server readiness verification', () => {
  const page = readFileSync(new URL('../src/pages/mapping/OperationalMappingPage.tsx', import.meta.url), 'utf8');
  const readiness = readFileSync(new URL('../src/pages/mapping/MappingReadinessPanel.tsx', import.meta.url), 'utf8');
  assert.match(page, /setSelectedKey\(key\);\s*setAutoEntryKey\(key\)/);
  assert.match(page, /current\.current\.selectedKey !== selectedKey/);
  assert.match(page, /function exitOperationalMapping\(\) \{\s*setAutoEntryKey\(undefined\)/);
  assert.match(readiness, /if \(!batchId \|\| !read \|\| busy \|\| entryBlocked \|\| !isComplete\(result\)\) return;/);
  assert.match(readiness, /attemptedAutoEntry\.current = key;\s*void enter\(\);/);
  assert.match(readiness, /const next = await read\(batchId, controller\.signal\);[\s\S]*?isComplete\(next\)\) onEnter\(batchId\)/);
});

test('entry target picker reuses the operational disclosure styles and keeps selection scoped', () => {
  const page = readFileSync(new URL('../src/pages/mapping/OperationalMappingPage.tsx', import.meta.url), 'utf8');
  const gate = readFileSync(new URL('../src/pages/mapping/MappingReadinessPanel.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/pages/mapping/mappingReadiness.css', import.meta.url), 'utf8');
  assert.match(page, /<details className="am-target-picker am-entry-target-picker"/);
  assert.match(page, /className="am-target-options" role="group"/);
  assert.match(page, /aria-pressed=\{selected\}/);
  assert.match(page, /selectCustomerTarget\(key\)/);
  assert.doesNotMatch(page, /<select aria-label="회원사 확정 타겟 선택"/);
  assert.match(page, /entryBlocked=\{useInventory && \(!selectedTarget \|\| inventoryBusy \|\| selectionBusy\)\}/);
  assert.match(gate, /className="maps-local-card am-entry-picker-card"/);
  assert.match(css, /\.am-entry-picker-layout\s*\{[\s\S]*?grid-template-columns:minmax/);
  assert.match(css, /@media\(max-width:850px\)\s*\{\s*\.am-entry-picker-layout/);
});
