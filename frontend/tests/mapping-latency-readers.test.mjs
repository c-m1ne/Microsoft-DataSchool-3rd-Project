import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMappingDisplayReader } from '../src/data/mappingDisplayReader.mjs';
import { createLaterReader } from '../src/data/laterReader.mjs';
const running = { releaseId: 'release', dispatchedAt: 'now', completedAt: null };
const done = { ...running, completedAt: 'later' };
const active = x => !!x?.dispatchedAt && !x.completedAt;

test('running release discovery uses shared lightweight status and periodically rechecks scope', async () => {
  let time = 0, discoveries = 0, reads = 0;
  const reader = createMappingDisplayReader({ now: () => time, isActive: active,
    readCurrent: async () => { discoveries++; return running; },
    readRelease: async () => { reads++; return running; } });
  await reader.current('batch', 'target', 'file');
  await Promise.all([reader.current('batch', 'target', 'file'), reader.read('batch', 'release', 'file')]);
  assert.equal(discoveries, 1); assert.equal(reads, 1);
  time = 5000;
  await reader.current('batch', 'target', 'file');
  assert.equal(reads, 2); assert.equal(discoveries, 1);
  time = 31000;
  await reader.current('batch', 'target', 'file');
  assert.equal(discoveries, 2);
});

test('completion, failure, and scope changes trigger fresh discovery', async () => {
  let discoveries = 0, fail = false;
  const reader = createMappingDisplayReader({ isActive: active,
    readCurrent: async () => { discoveries++; return running; },
    readRelease: async () => { if (fail) throw new Error('temporary'); return done; } });
  await reader.current('b', 't', 'a');
  assert.deepEqual(await reader.current('b', 't', 'a'), done);
  await reader.current('b', 't', 'a');
  await reader.current('b', 't', 'b');
  assert.equal(discoveries, 3);
  fail = true;
  await assert.rejects(reader.current('b', 't', 'b'));
  await reader.current('b', 't', 'b');
  assert.equal(discoveries, 4);
});

test('pending discovery is shared; independent providers and scopes are isolated', async () => {
  let n = 0, finish;
  const make = () => createMappingDisplayReader({ isActive: active,
    readCurrent: () => { n++; return new Promise(resolve => { finish = resolve; }); }, readRelease: async () => running });
  const a = make();
  const p = a.current('b','t','f'); const q = a.current('b','t','f');
  await Promise.resolve(); assert.equal(n, 1); finish(running); await Promise.all([p,q]);
  const b = make(); const other = b.current('b','t','f');
  await Promise.resolve(); assert.equal(n, 2); finish(running); await other;
});

test('later reader never starts another request while one is pending beyond TTL', async () => {
  const reader = createLaterReader({ ttlMs: 0, waitMs: 1 });
  let n = 0, finish;
  const load = () => { n++; return new Promise(resolve => { finish = resolve; }); };
  await reader('batch', load); await reader('batch', load);
  assert.equal(n, 1); finish('done'); await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 2));
  await reader('batch', async () => { n++; return 'new'; });
  assert.equal(n, 2);
});
