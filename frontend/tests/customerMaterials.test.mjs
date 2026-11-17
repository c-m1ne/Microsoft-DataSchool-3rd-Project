import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/data/customerMaterials.ts', import.meta.url), 'utf8');
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { createMaterialApi, materialFormat } = await import('data:text/javascript;base64,' + Buffer.from(output).toString('base64'));
const batch = '22222222-2222-2222-2222-222222222222';
const upload = '33333333-3333-3333-3333-333333333333';
const company = '11111111-1111-1111-1111-111111111111';
const sas = 'https://syntheticaccount.blob.core.windows.net/data/root/material.json?sig=synthetic';
const file = () => new File(['{"arbitrary":{"nested":[1,"001"]}}'], 'free-layout.json');
const pending = () => ({ uploadId: upload, status: 'pending', uploadUrl: sas, expiresAt: '2030-01-01T00:00:00Z', processingStarted: false, notification: null });
const complete = () => ({ uploadId: upload, status: 'completed', uploadUrl: null, expiresAt: null, processingStarted: false,
  notification: { customer_id: 'customer-a', project_id: 'project-a', upload_id: upload, receipt_fingerprint: 'a'.repeat(64) } });
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

test('registration, original-byte PUT and completion are separate and never call Fabric start', async () => {
  const requests = []; const phases = []; const original = file();
  const api = createMaterialApi('https://api.example.invalid', async () => ({ Authorization: 'Bearer synthetic' }), async (url, options) => {
    requests.push({ url, options });
    return requests.length === 1 ? json(pending()) : requests.length === 2 ? new Response(null, { status: 201 }) : json(complete());
  });
  const result = await api.upload(batch, upload, 'business_concept', original, p => phases.push(p));
  assert.equal(result.status, 'completed'); assert.equal(result.processingStarted, false);
  assert.deepEqual(phases, ['uploading', 'verifying', 'stored']);
  assert.equal(requests[1].options.body, original);
  assert.equal(requests[0].options.headers.Authorization, 'Bearer synthetic');
  assert.equal(requests[1].options.headers.Authorization, undefined);
  assert.equal(requests[1].options.credentials, 'omit');
  assert.equal(requests[1].options.headers['If-None-Match'], '*');
  assert.equal(requests[1].options.redirect, 'error');
  assert.equal(requests[1].options.referrerPolicy, 'no-referrer');
  assert.equal(JSON.parse(requests[0].options.body).requestId, upload);
  assert.ok(requests[2].url.endsWith('/' + upload + '/complete'));
  assert.ok(requests.every(r => !r.url.endsWith('/start')));
});

test('an already completed registration does not send file bytes again', async () => {
  let calls = 0;
  const api = createMaterialApi('', async () => ({}), async () => { calls++; return json(complete()); });
  assert.equal((await api.upload(batch, upload, 'customer_metadata', file(), () => {})).status, 'completed');
  assert.equal(calls, 1);
});

for (const status of [409, 412]) test(`uncertain previous PUT ${status} proceeds to server verification with the same upload ID`, async () => {
  let calls = 0;
  const api = createMaterialApi('', async () => ({}), async () => ++calls === 1 ? json(pending()) : calls === 2 ? new Response(null, { status }) : json(complete()));
  assert.equal((await api.upload(batch, upload, 'customer_metadata', file(), () => {})).status, 'completed');
  assert.equal(calls, 3);
});

for (const url of ['http://syntheticaccount.blob.core.windows.net/data/root/file', 'https://outside.example.invalid/file', 'https://user:secret@syntheticaccount.blob.core.windows.net/data/root/file']) {
  test('unsafe upload destination is rejected before any file transfer: ' + new URL(url).protocol + '/' + new URL(url).hostname, async () => {
    let calls = 0;
    const api = createMaterialApi('', async () => ({}), async () => { calls++; return json({ ...pending(), uploadUrl: url }); });
    await assert.rejects(api.upload(batch, upload, 'customer_metadata', file(), () => {}));
    assert.equal(calls, 1);
  });
}

for (const status of [401, 403, 409, 503]) test(`API error ${status} stops before transfer and hides raw server content`, async () => {
  let calls = 0;
  const api = createMaterialApi('', async () => ({}), async () => { calls++; return json({ message: sas }, status); });
  await assert.rejects(api.upload(batch, upload, 'business_concept', file(), () => {}), error => !error.message.includes('sig='));
  assert.equal(calls, 1);
});

test('pending completion and mismatched upload identity never report stored', async () => {
  for (const response of [pending(), { ...complete(), uploadId: company }]) {
    let calls = 0; const phases = [];
    const api = createMaterialApi('', async () => ({}), async () => ++calls === 1 ? json(pending()) : calls === 2 ? new Response(null, { status: 201 }) : json(response));
    await assert.rejects(api.upload(batch, upload, 'business_concept', file(), p => phases.push(p)));
    assert.ok(!phases.includes('stored'));
  }
});

test('format validation accepts arbitrary JSON and Excel without reading contents or requiring headers', () => {
  assert.equal(materialFormat(file()), 'json');
  assert.equal(materialFormat(new File(['unparsed'], 'any.XLSX')), 'xlsx');
  assert.equal(materialFormat(new File(['one line without headers'], 'notes.csv')), 'csv');
  assert.throws(() => materialFormat(new File([], 'empty.json')));
  assert.throws(() => materialFormat({ name: 'too-large.csv', size: 5 * 1024 * 1024 + 1 }));
  assert.throws(() => materialFormat(new File(['x'], 'legacy.xls')));
});

test('batch listing uses explicit company scope and validates returned identifiers', async () => {
  const requests = [];
  const api = createMaterialApi('', async () => ({}), async url => { requests.push(url); return json([{ id: batch, runId: 'MIG-SYNTHETIC' }]); });
  assert.deepEqual(await api.listBatches(company), [{ id: batch, runId: 'MIG-SYNTHETIC' }]);
  assert.equal(requests[0], '/api/ai-materials/batches?companyId=' + company);
  await assert.rejects(api.listBatches('untrusted'));
  const malformed = createMaterialApi('', async () => ({}), async () => json([{ id: 'not-a-batch', runId: 'x' }]));
  await assert.rejects(malformed.listBatches(company));
});

test('network error containing a SAS URL is replaced with a safe message', async () => {
  let calls = 0;
  const api = createMaterialApi('', async () => ({}), async () => { if (++calls === 1) return json(pending()); throw new Error(sas); });
  await assert.rejects(api.upload(batch, upload, 'business_concept', file(), () => {}), error => !error.message.includes('sig='));
});
