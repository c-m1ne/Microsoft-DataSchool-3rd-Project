import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/pages/mapping/targetPreviewSummary.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  reportDiagnostics: true,
});
assert.equal(compiled.diagnostics?.length ?? 0, 0);
const loaded = { exports: {} };
new Function('exports', 'require', 'module', compiled.outputText)(loaded.exports,
  name => { throw new Error(`Unexpected runtime import: ${name}`); }, loaded);
const { summarizeTargetPreview } = loaded.exports;

const names = ['\uACE0\uAC1D\uBC88\uD638', '\uACE0\uAC1D\uBA85', '\uAC00\uC785\uC77C', '\uC8FC\uBB38\uAE08\uC561'];
const sourceTable = { id: 'source-revision-A', table: 'Source CSV', label: 'Synthetic CSV', origin: 'csv',
  columns: names.map((name, position) => ({ name, position, sourceType: ['string', 'string', 'date', 'integer'][position] })) };
function target(id, physicalName, status, sourceIndex = null) {
  return { id, physicalName, mappingStatus: status, sources: sourceIndex === null ? [] : [
    { tableId: sourceTable.id, column: names[sourceIndex], mapping: 'dictionary_term' },
  ] };
}
const first = { id: 'preview-1', targetLogical: 'Review one', targetPhysical: 'TB_CONSULTATION',
  sourceIds: [sourceTable.id], sources: [sourceTable], overrides: {},
  columns: [target('target-1', 'CUST_ID', 'candidate', 0), target('target-2', 'CUST_NM', 'candidate', 1)] };
const second = { ...first, id: 'preview-2', targetLogical: 'Review two', columns: [
  target('target-1', 'CUST_ID', 'candidate', 0), target('target-2', 'CUST_NM', 'candidate', 1),
  target('target-3', 'JOIN_DATE', 'unmapped'), target('target-4', 'ORDER_AMT', 'candidate', 3),
] };

test('same-named, independently created Target drafts keep separate candidate counts', () => {
  const before = structuredClone([first, second]);
  const firstResult = summarizeTargetPreview(first);
  const secondResult = summarizeTargetPreview(second);
  assert.equal(firstResult.id, 'preview-1');
  assert.equal(secondResult.id, 'preview-2');
  assert.equal(firstResult.candidateTargets, 2);
  assert.equal(secondResult.candidateTargets, 3);
  assert.deepEqual(firstResult.unusedSources, names.slice(2));
  assert.deepEqual(secondResult.unusedSources, [names[2]]);
  assert.deepEqual([first, second], before);
});

test('switching back to another preview never mixes Target mapping status', () => {
  const before = summarizeTargetPreview(second);
  summarizeTargetPreview(first);
  assert.deepEqual(summarizeTargetPreview(second), before);
  assert.deepEqual(before.unmappedTargets, ['JOIN_DATE']);
  assert.equal(before.heldTargets, 0);
  assert.equal(before.unassessedTargets, 0);
});

test('ambiguity and type review remain held, not accepted or unmapped', () => {
  const held = { ...first, id: 'preview-held', columns: [
    target('target-1', 'REVIEW_A', 'ambiguous', 0),
    target('target-2', 'REVIEW_B', 'type_review', 1),
    target('target-3', 'NOT_CHECKED', undefined),
  ] };
  const summary = summarizeTargetPreview(held);
  assert.equal(summary.candidateTargets, 0);
  assert.equal(summary.heldTargets, 2);
  assert.equal(summary.unassessedTargets, 1);
  assert.equal(summary.unmappedTargets.length, 0);
  assert.equal(summary.unusedSources.length, 4);
});

test('unknown or unproven source references do not falsely count as linked', () => {
  const invalid = { ...first, id: 'preview-invalid', columns: [
    target('target-1', 'CUST_ID', 'candidate', 0),
    { ...target('target-2', 'CUST_NM', 'candidate', 1), sources: [
      { tableId: 'wrong-revision', column: names[1], mapping: 'dictionary_term' },
    ] },
  ] };
  assert.deepEqual(summarizeTargetPreview(invalid).unusedSources, names.slice(1));
});
