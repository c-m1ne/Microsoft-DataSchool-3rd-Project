import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/data/ApiDataProvider.ts', import.meta.url), 'utf8');

test('health probe has no application deadline', () => {
  const probe = source.split('checkConnection: async () => {')[1].split('getMyBatches:')[0];
  assert.doesNotMatch(probe, /setTimeout|\.abort\(/);
  assert.match(probe, /\/api\/health/);
});

test('Bronze retries have no fixed deadline and preserve caller cancellation', () => {
  const read = source.split('getBronzeResult: async (signal) => {')[1].split('getProfiling:')[0];
  assert.doesNotMatch(read, /\bdeadline\b|300_000/);
  assert.match(read, /\{ signal \}/);
  assert.match(read, /signal\?\.aborted/);
  assert.match(read, /setTimeout\(r, 4000\)/);
});
