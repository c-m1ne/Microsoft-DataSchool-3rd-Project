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

test('saved revisions with the same table name stay separately selectable', () => {
  const first = row('batch-a', 'ENTITY', 'v1', { isActive: true });
  const second = row('batch-a', 'ENTITY', 'v2', { isActive: false });
  assert.deepEqual(activeCustomerMappingTargets([second, first]), [second, first]);
  assert.equal(chooseCustomerMappingTarget([second, first], 'batch-a', undefined), first);
  assert.equal(chooseCustomerMappingTarget([second, first], 'batch-a', customerMappingTargetKey(second)), second);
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
  assert.match(page, /await targetApi.selectRevision\(id, row.revision, controller.signal\)[\s\S]*?selected.revision !== row.revision[\s\S]*?setEnteredTarget\(row\)/);
});

test('explicit target selection enables one automatic entry after server readiness verification', () => {
  const page = readFileSync(new URL('../src/pages/mapping/OperationalMappingPage.tsx', import.meta.url), 'utf8');
  const readiness = readFileSync(new URL('../src/pages/mapping/MappingReadinessPanel.tsx', import.meta.url), 'utf8');
  assert.match(page, /setSelectedKey\(key\);\s*setAutoEntryKey\(key\)/);
  assert.match(page, /current\.current\.selectedKey !== selectedKey/);
  assert.match(page, /function exitOperationalMapping\(\) \{\s*setAutoEntryKey\(undefined\)/);
  assert.match(readiness, /if \(!batchId \|\| !read \|\| busy \|\| entryBlocked \|\| !isComplete\(result\)\) return;/);
  assert.match(readiness, /attemptedAutoEntry\.current = key;\s*void enter\(\);/);
  assert.match(readiness, /const next = await read\(batchId, controller\.signal, targetVersion\);[\s\S]*?isComplete\(next\)\) onEnter\(batchId\)/);
});

test('unified mapping workspace keeps target and source selection scoped and preserves server readiness', () => {
  const page = readFileSync(new URL('../src/pages/mapping/OperationalMappingPage.tsx', import.meta.url), 'utf8');
  const gate = readFileSync(new URL('../src/pages/mapping/MappingReadinessPanel.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/pages/mapping/mappingWebPreview.css', import.meta.url), 'utf8');
  assert.match(page, /<main className="maps-local-page maps-unified-mapping">/);
  assert.match(page, /<select aria-label="\uB9E4\uD551\uD560 \uD0C0\uAC9F \uD14C\uC774\uBE14"/);
  assert.match(page, /<select aria-label="\uB9E4\uD551\uD560 \uACE0\uAC1D \uC6D0\uBCF8"/);
  assert.match(page, /onChange=\{event => selectCustomerTarget\(event.target.value\)\}/);
  assert.match(page, /onChange=\{event => selectCustomerSource\(event.target.value\)\}/);
  assert.match(page, /disabled=\{blocked \|\| !targets.length\}/);
  assert.match(page, /disabled=\{blocked \|\| !sourceGroups.size\}/);
  assert.match(page, /row.sourceScope === 'unknown' \|\| !row.sourceFiles.length/);
  assert.match(page, /JSON.stringify\(\[row.batchId, row.sourceFiles.map\(file => file.fileId\).sort\(\)\]\)/);
  assert.match(page, /sourceFilterKey \? rows.filter\(row => sourceBindingKey\(row\) === sourceFilterKey\)/);
  assert.match(page, /renderScopePicker=\{renderScopePicker\}/);
  assert.match(page, /\{renderScopePicker\(false\)\}/);
  assert.doesNotMatch(page, /<details className="am-target-picker am-entry-target-picker"/);
  assert.match(page, /<MappingReadinessPanel compact onEnter=\{id => void enterOperationalMapping\(id\)\}/);
  assert.match(page, /entryBlocked=\{reviewing \|\| !selectedTarget \|\| inventoryBusy \|\| selectionBusy\}/);
  assert.match(page, /<PageHeading[\s\S]*?right=\{status\}/);
  assert.match(page, /<h3>컬럼 연결 검토<\/h3>\s*\{actions\}/);
  assert.match(gate, /const status = <div className="am-header-readiness"/);
  assert.match(gate, /const actions = <div className="am-inline-readiness"/);
  assert.match(gate, /const complete = !busy && item.check.state === 'complete'/);
  assert.match(gate, /busy \? '확인 중' : labels\[item.check.state\]/);
  assert.match(gate, /renderCompact\(status, actions\)/);
  assert.match(css, /\.am-header-readiness-item\.done \.am-header-readiness-icon/);
  assert.match(gate, /disabled=\{busy \|\| entryBlocked \|\| !isComplete\(result\)\}/);
  assert.match(css, /\.am-unified-fields\s*\{[\s\S]*?grid-template-columns:/);
  assert.match(css, /@media \(max-width: 850px\)\s*\{\s*\.am-unified-fields/);
});

test('mapping scope selectors are blocked during unsaved review and active operations', () => {
  const panel = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  const execution = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /renderScopePicker\?\.\(busy \|\| asking \|\| executionBusy \|\| drafts.length > 0\)/);
  assert.match(panel, /onWorkingChange=\{setExecutionBusy\}/);
  assert.match(execution, /onWorkingChange\?\.\(working\)/);
});

test('mapping recommendation uses the shared spinner only while the recommendation request is active', () => {
  const panel = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /import \{ WaitingCard \} from '\.\.\/\.\.\/components\/WaitingCard';/);
  assert.match(panel, /setRecommending\(true\);\s*try\s*\{\s*await api\.recommend\(batchId, controller\.signal, initialTarget\?\.revision\);\s*\} finally \{\s*if \(!controller\.signal\.aborted\) setRecommending\(false\);/);
  assert.match(panel, /setRecommending\(true\);\s*try\s*\{\s*await api\.recommend\(batchId, undefined, initialTarget\?\.revision\);\s*\} finally \{\s*setRecommending\(false\);/);
  assert.match(panel, /const waiting = busy && \(!snapshot \|\| recommending\)/);
  assert.match(panel, /<AgentSplitLayout storageKey="mapping"[\s\S]*?agent=\{agent\}>[\s\S]*?\{waiting \? <section[\s\S]*?<WaitingCard ring minHeight=\{240\}/);
  assert.match(panel, /const agent = <aside className="maps-agent-panel maps-agent-mapping"/);
  assert.match(panel, /\{workspace\?\.agentContent\}/);
  assert.match(panel, /disabled=\{asking \|\| busy \|\| !workspace\}/);
  assert.match(panel, /renderScopePicker\?\.\(busy \|\| asking \|\| executionBusy \|\| drafts.length > 0\)/);
  assert.match(panel, /\{workspace\?\.after\}/);
  const waiting = readFileSync(new URL('../src/components/WaitingCard.tsx', import.meta.url), 'utf8');
  assert.match(waiting, /ring = false/);
  assert.match(waiting, /<circle cx="12" cy="12" r="9" stroke="var\(--fE5E5EA\)"/);
  assert.match(waiting, /<path d="M12 3a9 9 0 0 1 0 18"/);
  assert.match(waiting, /<Spinner size=\{56\} stroke=\{1.8\} ring=\{ring\}/);
  assert.doesNotMatch(panel, /AI \uB9E4\uD551 \uD6C4\uBCF4\uB97C \uC900\uBE44\uD558\uB294 \uC911\u2026/);
});

test('independent mapping renders the file selector in the unified scope instead of a duplicate lower selector', () => {
  const page = readFileSync(new URL('../src/pages/mapping/OperationalMappingPage.tsx', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  assert.ok(page.includes("selectedTarget?.mappingMode === 'independent'"));
  assert.ok(page.includes('selectedTarget.sourceFiles.length === 2'));
  assert.ok(page.includes('sourcePicker ?? (independentFiles ?'));
  assert.ok(page.includes('value={independentFiles[0].fileId} disabled'));
  assert.ok(panel.includes('props.renderScopePicker(blocked, sourcePicker)'));
  assert.ok(panel.includes('key={fileId} fileId={fileId}'));
  assert.ok(panel.includes('value={fileId} disabled={blocked} onChange={event => setSelectedFile(event.target.value)}'));
  assert.ok(!panel.includes('매핑할 원본 파일'));
});
