import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function load(path, imports = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  });
  assert.equal(compiled.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const module = { exports: {} };
  new Function('exports', 'require', 'module', compiled.outputText)(module.exports, name => {
    assert.ok(name in imports, name); return imports[name];
  }, module);
  return module.exports;
}
const gate = load('../src/pages/ai/devE2eTargetGate.ts');
const { initialMappingTargetId } = load('../src/pages/mapping/initialMappingTarget.ts', {
  '../ai/devE2eTargetGate': gate,
});
const batchId = 'synthetic-batch';
const draft = (letter, name, e2eConfirmed = true) => ({
  reviewedAll: true, e2eConfirmed,
  workspace: { logicalName: name, physicalName: name },
  preview: {
    previewId: letter.repeat(64), revision: 'f'.repeat(64),
    standardization: [{ id: 'source-1' }],
    targetDraft: { confirmed: false, columns: [{ id: 'target-1', sourceId: 'source-1', name: 'FIELD', type: 'string' }] },
    mapping: { targets: [{ id: 'target-1', name: 'FIELD', type: 'string', status: 'candidate', candidates: [{ sourceId: 'source-1' }] }] },
  },
});
const tasksFor = drafts => drafts.map(d => ({ id: d.preview.previewId, columns: [{}] }));

test('initial mapping selection follows saved design order, not the last active Target', () => {
  const drafts = [draft('a', 'FIRST'), draft('b', 'SECOND')];
  assert.equal(initialMappingTargetId(drafts, tasksFor(drafts), batchId, false), drafts[0].preview.previewId);
  assert.equal(initialMappingTargetId(drafts.slice().reverse(), tasksFor(drafts), batchId, false), drafts[1].preview.previewId);
});

test('unconfirmed, missing or empty Targets do not bypass the existing DEV gate', () => {
  const drafts = [draft('a', 'FIRST', false), draft('b', 'SECOND')];
  assert.equal(initialMappingTargetId(drafts, tasksFor(drafts), batchId, false), drafts[1].preview.previewId);
  assert.equal(initialMappingTargetId(drafts, tasksFor(drafts).slice(0, 1), batchId, false), undefined);
  assert.equal(initialMappingTargetId(drafts, [], batchId, true), undefined);
  assert.equal(initialMappingTargetId(drafts, tasksFor(drafts), undefined, true), undefined);
});

test('existing explicit DEV demo mode can select the first available saved Target', () => {
  const drafts = [draft('a', 'FIRST', false), draft('b', 'SECOND')];
  assert.equal(initialMappingTargetId(drafts, tasksFor(drafts), batchId, true), drafts[0].preview.previewId);
});

test('operational mapping has no DEV preview entry and preserves the readiness gate', () => {
  const page = readFileSync(new URL('../src/pages/mapping/OperationalMappingPage.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /enterDevPreview|devPreviewReady|devPreviewVisible|previewEntered|setPreviewEntered|DEV 전용 AI 매핑 화면|DEV 매핑 화면 미리보기/);
  assert.doesNotMatch(page, /<MappingPage\b|onPreviewEnter=|initialMappingTargetId/);
  assert.match(page, /<MappingReadinessPanel\s+compact\s+onEnter=\{id => void enterOperationalMapping\(id\)\}/);
  assert.match(page, /<MappingLedgerReviewPanel[\s\S]*?initialTarget=\{enteredTarget\}/);
  const mapping = readFileSync(new URL('../src/pages/mapping/MappingPage.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(mapping, /initialMappingTargetId/);
});
