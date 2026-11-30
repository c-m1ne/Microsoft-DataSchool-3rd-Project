import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const code = ts.transpileModule(readFileSync(new URL('../src/pages/aiLocal/mappingCustomerContext.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
new Function('exports', 'require', 'module', code)(module.exports, () => null, module);
const { MappingCustomerContextCache } = module.exports;
const owner = {};
const src = (fileId, revision = 'r1', batchId = 'b1') => ({ fileId, revision, batchId });
const upload = notes => ({ name: 'synthetic.csv', notes, linked: Object.keys(notes).length, unmatched: 0, ambiguous: 0, total: Object.keys(notes).length });

test('combines metadata and business notes, only for exact selected source', () => {
  const cache = new MappingCustomerContextCache();
  cache.remember(owner, src('a'), ['CODE', 'OTHER'], 'customer_metadata', upload({ CODE: 'Declared identifier', UNKNOWN: 'Ignored' }));
  cache.remember(owner, src('a'), ['CODE', 'OTHER'], 'business_concept', upload({ CODE: 'Synthetic business code' }));
  cache.remember(owner, src('b'), ['CODE'], 'customer_metadata', upload({ CODE: 'Different source' }));
  assert.deepEqual(cache.getContexts(owner, 'b1', ['a']), [{ fileId: 'a', schemaRevision: 'r1', columnName: 'CODE', customerMetadata: 'Declared identifier', businessDefinition: 'Synthetic business code' }]);
  assert.equal(cache.getContexts(owner, 'b1', ['a', 'b', 'a']).length, 2);
  assert.deepEqual(cache.getContexts(owner, 'b1', ['c']), []);
});
test('isolates session and batch, and clear removes references', () => {
  const cache = new MappingCustomerContextCache();
  cache.remember(owner, src('a'), ['CODE'], 'customer_metadata', upload({ CODE: 'Synthetic' }));
  assert.deepEqual(cache.getContexts({}, 'b1', ['a']), []);
  assert.deepEqual(cache.getContexts(owner, 'b2', ['a']), []);
  cache.clear();
  assert.deepEqual(cache.getContexts(owner, 'b1', ['a']), []);
});
test('new source revision cannot inherit previous revision notes', () => {
  const cache = new MappingCustomerContextCache();
  cache.remember(owner, src('a'), ['CODE'], 'customer_metadata', upload({ CODE: 'Old revision' }));
  assert.deepEqual(cache.getUploads(owner, src('a', 'r2')), {});
  cache.remember(owner, src('a', 'r2'), ['CODE'], 'business_concept', upload({ CODE: 'New revision' }));
  assert.equal(cache.getContexts(owner, 'b1', ['a'])[0].customerMetadata, undefined);
  assert.equal(cache.getContexts(owner, 'b1', ['a'])[0].schemaRevision, 'r2');
});
test('ambiguous normalized columns and unsafe-length notes are not forwarded', () => {
  const cache = new MappingCustomerContextCache();
  cache.remember(owner, src('a'), ['Code', 'CODE', 'LONG', 'CTL', 'OK'], 'customer_metadata',
    upload({ CODE: 'Ambiguous', LONG: 'x'.repeat(241), CTL: 'a\nb', OK: 'Valid' }));
  assert.deepEqual(cache.getContexts(owner, 'b1', ['a']).map(row => row.columnName), ['OK']);
});
test('new batch write does not retain old batch context', () => {
  const cache = new MappingCustomerContextCache();
  cache.remember(owner, src('a'), ['CODE'], 'customer_metadata', upload({ CODE: 'First' }));
  cache.remember(owner, src('a', 'r1', 'b2'), ['CODE'], 'customer_metadata', upload({ CODE: 'Second' }));
  assert.deepEqual(cache.getContexts(owner, 'b1', ['a']), []);
  assert.equal(cache.getContexts(owner, 'b2', ['a'])[0].customerMetadata, 'Second');
});
test('observing a changed schema drops stale cached notes before mapping', () => {
  const cache = new MappingCustomerContextCache();
  cache.remember(owner, src('a'), ['CODE'], 'customer_metadata', upload({ CODE: 'Old revision' }));
  cache.observe(owner, src('a', 'r2'));
  assert.deepEqual(cache.getContexts(owner, 'b1', ['a']), []);
});
