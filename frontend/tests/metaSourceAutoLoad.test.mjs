import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const batchId = '11111111-2222-4333-8444-555555555555';
const fileId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const revision = 'a'.repeat(64);
const source = { batchId, fileId, displayName: 'synthetic.csv', revision, state: 'ready', columnCount: 22, rowCount: null };
const list = (sources = [source], truncated = false) => ({ batchId, sources, truncated });
const code = ts.transpileModule(readFileSync(new URL('../src/pages/aiLocal/BronzeSourcePicker.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }, reportDiagnostics: true,
});
assert.equal(code.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);

function mount({ response = list(), flowOverrides = {}, disabled = false, pending = false } = {}) {
  let resolve;
  const calls = [];
  const effects = [];
  const flow = { batchId, columns: [], busy: false,
    bronzeSources: { list: async (id, signal) => {
      calls.push(['list', id, signal]);
      return pending ? await new Promise(r => { resolve = r; }) : response;
    } },
    analyzeBronze: async ref => { calls.push(['analyze', ref]); }, ...flowOverrides };
  const module = { exports: {} };
  const imports = {
    react: { useEffect: f => effects.push(f), useRef: current => ({ current }), useState: initial => [initial, () => {}] },
    'react/jsx-runtime': { jsx: () => null, jsxs: () => null, Fragment: Symbol('Fragment') },
    // 2026-11-27(금) [브라우저 확인 창을 사이트 안 팝업으로 바꿔서] 확인 팝업 훅을 시험용 값으로 대체
    '../../components/Confirm': { useConfirm: () => async () => true },
    '../../data/bronzeSource': { bronzeStateLabels: {} }, './DevAiFlow': { useDevAiFlow: () => flow },
  };
  new Function('exports', 'require', 'module', code.outputText)(module.exports, name => {
    assert.ok(name in imports, name); return imports[name];
  }, module);
  module.exports.BronzeSourcePicker({ disabled });
  const cleanups = effects.map(effect => effect());
  return { calls, flow, auto: module.exports.automaticMetaSource, ready: module.exports.isMetaDesignReady, resolve: value => resolve(value),
    unmount: () => cleanups.forEach(fn => fn?.()) };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('mount automatically loads the selected batch and binds its only usable file', async () => {
  const m = mount(); await flush();
  assert.equal(m.calls[0][0], 'list'); assert.equal(m.calls[0][1], batchId);
  assert.deepEqual(m.calls[1], ['analyze', { batchId, fileId, displayName: source.displayName, revision }]);
});
test('multiple sources and truncated lists are not automatically bound', async () => {
  for (const response of [list([source, { ...source, fileId: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee' }]), list([source], true)]) {
    const m = mount({ response }); await flush(); assert.equal(m.calls.length, 1);
  }
});
test('missing or unusable metadata never becomes an automatic source', async () => {
  for (const response of [list([]), list([{ ...source, state: 'schema_pending' }]), list([{ ...source, revision: null }]), list([{ ...source, columnCount: 65 }]), list([{ ...source, batchId: 'other' }])]) {
    const m = mount({ response }); await flush(); assert.equal(m.calls.length, 1);
  }
});
test('an existing CSV, draft, or analysis is not replaced', async () => {
  for (const flowOverrides of [{ file: {} }, { result: {} }, { bronze: {} }, { busy: true }, { columns: [{}] }, { targetFile: {} }]) {
    const m = mount({ flowOverrides }); await flush(); assert.equal(m.calls.length, 1);
  }
});
test('no selected batch or disabled design does not query META', async () => {
  for (const options of [{ disabled: true }, { flowOverrides: { batchId: undefined } }, { flowOverrides: { bronzeSources: undefined } }]) {
    const m = mount(options); await flush(); assert.equal(m.calls.length, 0);
  }
});
test('leaving the screen cancels an outstanding list request', async () => {
  const m = mount({ pending: true }); m.unmount(); assert.equal(m.calls[0][2].aborted, true);
  m.resolve(list()); await flush(); assert.equal(m.calls.length, 1);
});


test('design is available only for a connected ready META source in the selected batch', () => {
  const m = mount({ disabled: true });
  const result = { revision, source: { kind: 'fabric_bronze', batchId, state: 'ready', schemaHash: revision },
    standardization: [{ id: 'synthetic-column' }], inferredColumns: [{ id: 'synthetic-column' }] };
  assert.equal(m.ready(result, batchId), true);
  assert.equal(m.ready(undefined, batchId), false);
  assert.equal(m.ready({ ...result, source: undefined }, batchId), false);
  assert.equal(m.ready({ ...result, source: { ...result.source, state: 'type_pending' } }, batchId), false);
  assert.equal(m.ready(result, 'other-batch'), false);
  assert.equal(m.ready({ ...result, revision: 'b'.repeat(64) }, batchId), false);
  assert.equal(m.ready({ ...result, inferredColumns: [] }, batchId), false);
  assert.equal(m.ready({ ...result, standardization: [], inferredColumns: [] }, batchId), false);
});
