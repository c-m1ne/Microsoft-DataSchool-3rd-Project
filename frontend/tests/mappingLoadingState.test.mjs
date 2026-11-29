import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');

test('central recommendation loader is gated by the recommendation request only', () => {
  assert.equal((source.match(/<WaitingCard\b/g) ?? []).length, 1);
  assert.match(source, /\{recommending \? <section[\s\S]*?<WaitingCard[\s\S]*?\/>[\s\S]*?workspace\?\.editor/);
  assert.doesNotMatch(source, /const waiting = busy/);
});

test('ordinary reads use the existing progress bar without replacing a verified editor', () => {
  assert.match(source, /busy && !operation && !recommending[\s\S]*?tone: 'run' as const/);
  assert.match(source, /!workspace && busy && !recommending[\s\S]*?className="am-finish-bar run"/);
});

test('successful DB writes retain the locked review until verification and discard acknowledged drafts on read failure', () => {
  const save = source.slice(source.indexOf('async function completeReview()'), source.indexOf('async function discardDrafts()'));
  assert.ok(save.includes('locked.current = true'));
  assert.ok(save.includes('setBusy(true)'));
  const acknowledgment = save.indexOf('await api.completeReview(');
  const read = save.indexOf('latest = await api.read(');
  const firstClear = save.indexOf('setDrafts([])');
  const firstInvalidation = save.indexOf('setSnapshot(undefined)');
  assert.ok(acknowledgment >= 0 && read > acknowledgment);
  assert.ok(firstClear > read && firstInvalidation > read);
  assert.match(save, /catch \(e\) \{[\s\S]*?setDrafts\(\[\]\);\s*setSnapshot\(undefined\);\s*throw e;/);
  assert.match(save, /setDrafts\(\[\]\);\s*setSnapshot\(latest\);/);
  assert.match(save, /finally \{ locked\.current = false; setBusy\(false\)/);
});
