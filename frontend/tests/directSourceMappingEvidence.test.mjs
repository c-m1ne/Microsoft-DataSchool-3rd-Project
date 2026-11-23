import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/data/directSourceCsv.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const module = { exports: {} };
new Function('exports', 'require', 'module', compiled + '\nmodule.exports.checkMapping = validMapping;')(
  module.exports,
  name => name === './aiPreviewColumns' ? { parseAiReviewColumns: () => [] } : null,
  module,
);
const { checkMapping } = module.exports;

const reviewed = {
  targets: [
    { id: 'target-1', name: 'CONSULTATION_ID', type: 'string',
      status: 'candidate', candidates: [{
        sourceId: 'column-1', evidence: 'reviewed_source_binding',
        termVersion: null, transform: 'identity'
      }] },
    { id: 'target-2', name: 'ENDED_AT', type: 'datetime',
      status: 'type_review', candidates: [{
        sourceId: 'column-2', evidence: 'reviewed_source_binding',
        termVersion: null, transform: null
      }] },
  ],
  unmappedSourceIds: [],
};

test('reviewed Source binding survives the web response contract without approval', () => {
  assert.equal(checkMapping(reviewed, new Set(['column-1', 'column-2'])), true);
  assert.equal(reviewed.targets[0].status, 'candidate');
  assert.equal(reviewed.targets[1].status, 'type_review');
});

test('unknown evidence and source identities are rejected', () => {
  const invalidEvidence = structuredClone(reviewed);
  invalidEvidence.targets[0].candidates[0].evidence = 'verified_approval';
  assert.equal(checkMapping(invalidEvidence, new Set(['column-1', 'column-2'])), false);

  const invalidSource = structuredClone(reviewed);
  invalidSource.targets[0].candidates[0].sourceId = 'column-999';
  assert.equal(checkMapping(invalidSource, new Set(['column-1', 'column-2'])), false);
});
