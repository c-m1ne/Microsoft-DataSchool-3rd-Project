import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const contents = readFileSync(new URL('../src/data/targetConfirm.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(contents, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = { exports: {} };
new Function('exports', 'require', 'module', compiled)(loaded.exports,
  name => { throw new Error(`Unexpected runtime import: ${name}`); }, loaded);
const { targetTables, buildTargetConfirmBody, targetConfirmMessage } = loaded.exports;

const draft = (reviewedAll = true) => ({
  reviewedAll,
  preview: {
    previewId: 'a'.repeat(64),
    standardization: [{ id: 'src-1', candidates: [{ id: 'public-term-00001', version: 'v1' }, { id: 'public-term-00002', version: 'v1' }] }],
    targetDraft: { confirmed: false, columns: [
      { id: 'col-1', sourceId: 'src-1', name: 'CUST_NM', type: 'string' },
      { id: 'col-2', sourceId: null, name: 'NEW_COL', type: 'integer' },
    ] },
  },
  workspace: { physicalName: ' TB_CUSTOMER ', fields: { 'src-1': { candidateId: 'public-term-00002' } } },
});

test('선택한 표준용어 후보와 판본을 보내고, Source 없는 컬럼은 후보 없이 보낸다', () => {
  const [table] = targetTables([draft()]);
  assert.equal(table.tableId, 'a'.repeat(64));
  assert.equal(table.name, 'TB_CUSTOMER');
  assert.deepEqual(table.columns[0], { columnId: 'col-1', name: 'CUST_NM', dataType: 'string',
    candidateId: 'public-term-00002', dictionaryVersion: 'v1', reviewed: true });
  assert.deepEqual(table.columns[1], { columnId: 'col-2', name: 'NEW_COL', dataType: 'integer',
    candidateId: null, dictionaryVersion: null, reviewed: true });
});

test('검토를 마치지 않은 초안은 reviewed가 false다', () => {
  assert.ok(targetTables([draft(false)])[0].columns.every(column => column.reviewed === false));
});

test('같은 내용이면 같은 requestId이고 내용이 다르면 달라진다', async () => {
  const first = await buildTargetConfirmBody([draft()]);
  const again = await buildTargetConfirmBody([draft()]);
  const other = await buildTargetConfirmBody([draft(false)]);
  assert.equal(first.requestId, again.requestId);
  assert.notEqual(first.requestId, other.requestId);
  assert.match(first.requestId, /^c-[a-f0-9]{40}$/);
  assert.equal(first.customerProvided, false);
});

test('서버 오류 코드를 안내 문구로 바꾼다', () => {
  assert.match(targetConfirmMessage('TARGET_UNREVIEWED_COLUMNS', 409), /검토하지 않은 컬럼/);
  assert.match(targetConfirmMessage('TARGET_STORE_NOT_CONFIGURED', 503), /저장소/);
  assert.match(targetConfirmMessage(undefined, 403), /권한/);
  assert.equal(targetConfirmMessage('UNKNOWN', 500, '서버 메시지'), '서버 메시지');
});
