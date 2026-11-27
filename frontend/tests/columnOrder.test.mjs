// 2026-11-27(금) [타겟 설계의 컬럼 순서를 마우스로 바꾸게 해 달라는 요청]으로 순서 바꾸기 함수 시험 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../src/pages/aiLocal/columnOrder.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('exports', 'require', 'module', code)(mod.exports, () => null, mod);
const { moveRow, moveRowBy } = mod.exports;

const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
const ids = (list) => list.map((r) => r.id).join('');

test('행을 다른 행의 앞 · 뒤로 옮긴다', () => {
  assert.equal(ids(moveRow(rows, 'a', 'c', false)), 'bacd');
  assert.equal(ids(moveRow(rows, 'a', 'c', true)), 'bcad');
  assert.equal(ids(moveRow(rows, 'd', 'a', false)), 'dabc');
  assert.equal(ids(moveRow(rows, 'b', 'd', true)), 'acdb');
});

test('제자리나 없는 행이면 같은 배열을 돌려준다', () => {
  assert.equal(moveRow(rows, 'b', 'b', true), rows);
  assert.equal(moveRow(rows, 'b', 'a', true), rows);
  assert.equal(moveRow(rows, 'x', 'a', true), rows);
  assert.equal(moveRow(rows, 'a', 'x', true), rows);
});

test('키보드로 한 칸씩 옮기고 끝에서는 멈춘다', () => {
  assert.equal(ids(moveRowBy(rows, 'b', -1)), 'abcd'.replace('ab', 'ba'));
  assert.equal(ids(moveRowBy(rows, 'b', 1)), 'acbd');
  assert.equal(moveRowBy(rows, 'a', -1), rows);
  assert.equal(moveRowBy(rows, 'd', 1), rows);
});
