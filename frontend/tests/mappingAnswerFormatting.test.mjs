import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/pages/mapping/mappingAnswerFormatting.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;
const module = { exports: {} };
new Function('exports', 'module', compiled)(module.exports, module);
const { parseMappingAnswer, parseMappingAnswerInline } = module.exports;

test('formats Source-to-Target explanation using bold, code, and bullet lists', () => {
  const raw = '`SRC_ID` → `TARGET_ID` is a candidate.\n\n- **Evidence:** same type `string`\n- **State:** not approved';
  const blocks = parseMappingAnswer(raw);
  assert.deepEqual(blocks.map(item => item.kind), ['paragraph', 'list']);
  assert.equal(blocks[0].lines[0][0].kind, 'code');
  assert.equal(blocks[0].lines[0][0].text, 'SRC_ID');
  assert.equal(blocks[1].lines[0][0].kind, 'strong');
  assert.equal(blocks[1].lines[1][1].text, ' not approved');
});

test('preserves multiple plain lines and numbered list items', () => {
  const blocks = parseMappingAnswer('First line\nSecond line\n\n1. alpha\n2. beta');
  assert.deepEqual(blocks.map(block => block.kind), ['paragraph', 'list']);
  assert.equal(blocks[0].lines.length, 2);
  assert.equal(blocks[1].lines.length, 2);
});

test('does not treat raw HTML or markdown links as executable markup', () => {
  const input = '<img src=x onerror=alert(1)> **Important** [link](https://invalid.example)';
  const spans = parseMappingAnswerInline(input);
  assert.equal(spans[0].kind, 'text');
  assert.match(spans[0].text, /<img src=x/);
  assert.equal(spans[1].kind, 'strong');
  assert.match(spans[2].text, /\[link\]/);
});

test('preserves empty and heading responses without throwing', () => {
  assert.deepEqual(parseMappingAnswer('  '), []);
  assert.deepEqual(parseMappingAnswer('## Mapping evidence').map(b => b.kind), ['heading']);
});
