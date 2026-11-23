import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const contents = readFileSync(new URL('../src/pages/ai/devE2eTargetGate.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(contents, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = { exports: {} };
new Function('exports', 'require', 'module', compiled)(loaded.exports,
  name => { throw new Error(`Unexpected runtime import: ${name}`); }, loaded);
const { canMarkDevE2eTarget, canEnterDevE2eMapping } = loaded.exports;

function fixture() {
  const preview = {
    previewId: 'a'.repeat(64), revision: 'b'.repeat(64),
    standardization: [{ id: 'source-1' }, { id: 'source-2' }],
    targetDraft: { confirmed: false, columns: [
      { id: 'target-1', sourceId: 'source-1', name: 'CUSTOMER_NM', type: 'string' },
      { id: 'target-2', sourceId: 'source-2', name: 'STATUS_CD', type: 'string' },
    ] },
    mapping: { targets: [
      { id: 'target-1', name: 'CUSTOMER_NM', type: 'string', status: 'candidate',
        candidates: [{ sourceId: 'source-1' }] },
      { id: 'target-2', name: 'STATUS_CD', type: 'string', status: 'unmapped',
        candidates: [{ sourceId: 'source-2' }] },
    ] },
  };
  return { reviewedAll: true, e2eConfirmed: true, preview,
    workspace: { physicalName: 'TB_CUSTOMER', logicalName: 'Customer' } };
}

test('reviewed and explicitly marked session Target permits DEV-only preview', () => {
  const data = fixture();
  assert.equal(canMarkDevE2eTarget(data, 'batch-01'), true);
  assert.equal(canEnterDevE2eMapping(data, data.preview, 'batch-01'), true);
});

test('unreviewed or unmarked Target cannot be used', () => {
  const data = fixture();
  assert.equal(canMarkDevE2eTarget({ ...data, reviewedAll: false }, 'batch-01'), false);
  assert.equal(canEnterDevE2eMapping({ ...data, e2eConfirmed: false }, data.preview, 'batch-01'), false);
  assert.equal(canEnterDevE2eMapping(data, data.preview, undefined), false);
});

test('rejects stale Source revision and other preview IDs', () => {
  const data = fixture();
  assert.equal(canEnterDevE2eMapping(data, { ...data.preview, revision: 'c'.repeat(64) }, 'batch-01'), false);
  assert.equal(canEnterDevE2eMapping(data, { ...data.preview, previewId: 'd'.repeat(64) }, 'batch-01'), false);
  assert.equal(canEnterDevE2eMapping(data, { ...data.preview, mapping: { targets: [] } }, 'batch-01'), false);
});

test('rejects target identity or physical layout changes', () => {
  const data = fixture();
  const mismatch = structuredClone(data);
  mismatch.preview.mapping.targets[1].name = 'DIFFERENT';
  assert.equal(canMarkDevE2eTarget(mismatch, 'batch-01'), false);
  const duplicate = structuredClone(data);
  duplicate.preview.targetDraft.columns[1].name = 'customer_nm';
  assert.equal(canMarkDevE2eTarget(duplicate, 'batch-01'), false);
  const scope = structuredClone(data);
  scope.preview.targetDraft.columns[0].sourceId = 'outside-source';
  assert.equal(canMarkDevE2eTarget(scope, 'batch-01'), false);
});

test('held mapping still remains visible, not falsely approved', () => {
  const data = fixture();
  assert.equal(data.preview.mapping.targets[1].status, 'unmapped');
  assert.equal(canEnterDevE2eMapping(data, data.preview, 'batch-01'), true);
  assert.equal('approvalEligible' in data, false);
});

test('missing or manipulated target draft cannot be marked', () => {
  const data = fixture();
  assert.equal(canMarkDevE2eTarget({ ...data, preview: { ...data.preview, targetDraft: null } }, 'batch-01'), false);
  assert.equal(canMarkDevE2eTarget({ ...data, preview: { ...data.preview, targetDraft: { ...data.preview.targetDraft, confirmed: true } } }, 'batch-01'), false);
});
test('whole-session reviewed Target navigation needs all saved snapshots', () => {
  const first = fixture();
  const second = fixture();
  second.preview = { ...second.preview, previewId: 'c'.repeat(64) };
  second.workspace = { physicalName: 'TB_STATUS', logicalName: 'Status' };
  const markAll = loaded.exports.canMarkAllDevE2eTargets;
  const enterAll = loaded.exports.canEnterAllDevE2eMapping;
  const drafts = [first, second];
  assert.equal(markAll(drafts, second.preview, 'batch-01'), true);
  assert.equal(enterAll(drafts, second.preview, 'batch-01'), true);
  assert.equal(markAll(drafts, { ...second.preview, revision: 'd'.repeat(64) }, 'batch-01'), false);
  assert.equal(enterAll([first, { ...second, e2eConfirmed: false }], second.preview, 'batch-01'), false);
  assert.equal(markAll([first, { ...second, reviewedAll: false }], second.preview, 'batch-01'), false);
  assert.equal(markAll(drafts, undefined, 'batch-01'), false);
  assert.equal(markAll([first, first], first.preview, 'batch-01'), false);
});
test('reviewed Source-unbound Target is allowed only as truly unmapped', () => {
  const data = fixture();
  data.preview.targetDraft.columns[1].sourceId = null;
  data.preview.mapping.targets[1].status = 'unmapped';
  data.preview.mapping.targets[1].candidates = [];
  assert.equal(loaded.exports.canMarkDevE2eTarget(data, 'batch-01'), true);
  data.preview.mapping.targets[1].status = 'candidate';
  assert.equal(loaded.exports.canMarkDevE2eTarget(data, 'batch-01'), false);
});
