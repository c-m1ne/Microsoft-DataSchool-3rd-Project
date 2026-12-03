import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../src/data/operationalMappingReview.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const module = { exports: {} };
new Function('exports', 'require', 'module', code)(module.exports, () => null, module);
const { validateOperationalReview, buildReviewDecision, createOperationalMappingReviewApi, canPublishMapping, reviewDeliveryKey, reviewTargetLinks, registeredAiRecommendations } = module.exports;

const batchId = '10000000-0000-4000-8000-000000000001';
const requestId = '20000000-0000-4000-8000-000000000001';
const source = { columnId: 'column-1', name: 'SOURCE', sourceDataType: 'string', inferredType: 'STRING' };
const target = { tableId: 'ENTITY', columnId: 'target-1', name: 'TARGET', dataType: 'DATE', isPrimaryKey: false };
const snapshot = { batchId, executionAllowed: false, binding: { resultVersion: 'r1', resultFingerprint: 'a'.repeat(64),
  targetVersion: 't1', targetFingerprint: 'b'.repeat(64) }, scope: { systemId: 'fabric_bronze', tableId: 'file-1',
  sourceTable: 'bronze_file_synthetic', sources: [source], targets: [target], candidates: [] }, decisions: [] };
const choice = { action: 'approve', sourceColumnId: source.columnId, target, operation: 'parse_date',
  format: 'yyyyMMdd', reason: 'Synthetic review', requestId };

test('displays registered AI recommendations and their reasons for the selected Target without a model call', () => {
  const otherTarget = { ...target, tableId: 'OTHER', columnId: 'target-2' };
  const otherSource = { ...source, columnId: 'column-2', name: 'OTHER_SOURCE' };
  const value = { ...snapshot, scope: { ...snapshot.scope,
    sources: [source, otherSource], targets: [target, otherTarget],
    candidates: [
      { sourceColumnId: source.columnId, targetTableId: target.tableId, targetColumnId: target.columnId, kind: 'ai', reason: 'Synthetic match' },
      { sourceColumnId: otherSource.columnId, targetTableId: otherTarget.tableId, targetColumnId: otherTarget.columnId, kind: 'rule' },
    ] } };
  assert.deepEqual(registeredAiRecommendations(value, target.tableId), [{ source, target, reason: 'Synthetic match' }]);
  assert.deepEqual(registeredAiRecommendations(value, otherTarget.tableId), []);
  assert.deepEqual(registeredAiRecommendations(snapshot, target.tableId), []);
  assert.deepEqual(value.decisions, []);
});

test('builds explicit source and Target scope, fixed versions and a structured date rule', () => {
  const result = buildReviewDecision(validateOperationalReview(snapshot, batchId), choice);
  assert.equal(result.targetId, target.columnId);
  assert.deepEqual(result.body.source, { systemId: 'fabric_bronze', tableId: 'file-1', columnId: 'column-1' });
  assert.equal(result.body.resultVersion, 'r1');
  assert.equal(result.body.targetVersion, 't1');
  assert.deepEqual(JSON.parse(result.body.transformationRule), { op: 'parse_date', args: { format: 'yyyyMMdd' } });
});

test('COPY follows the Target string allowlist regardless of Source type', () => {
  function request(dataType, operation, sourceDataType = 'DATE') {
    const current = { ...snapshot, scope: { ...snapshot.scope, sources: [{ ...source, sourceDataType }],
      targets: [{ ...target, dataType }] } };
    return buildReviewDecision(current, { ...choice, operation }).body;
  }
  for (const type of ['VARCHAR(20)', 'VARCHAR2(20)', 'NVARCHAR(20)', 'TEXT', 'STRING'])
    assert.equal(request(type, 'COPY').transformationRule, 'COPY');
  for (const type of ['CHAR(20)', 'DATE', 'TIMESTAMP', 'DATETIME', 'INT', 'BOOLEAN'])
    assert.throws(() => request(type, 'COPY'), /COPY/);
  for (const type of ['INT', 'DOUBLE', 'DECIMAL(18,2)', 'BOOLEAN', 'CHAR(20)'])
    assert.deepEqual(JSON.parse(request(type, 'unresolved').transformationRule), { op: 'unresolved', args: {} });
  assert.throws(() => request('INT', 'cast'));
  assert.throws(() => request('BOOLEAN', 'parse_boolean'));
});

test('an unresolved date or timestamp format is explicit and discards any previous input', () => {
  const date = buildReviewDecision(snapshot, { ...choice, operation: 'parse_date_unresolved' });
  assert.deepEqual(JSON.parse(date.body.transformationRule), { op: 'parse_date', args: {} });
  assert.throws(() => buildReviewDecision(snapshot, { ...choice, format: '' }));
  assert.throws(() => buildReviewDecision(snapshot, { ...choice, format: '  ' }));
  const time = { ...snapshot, scope: { ...snapshot.scope, targets: [{ ...target, dataType: 'DATETIME' }] } };
  const timestamp = buildReviewDecision(time, { ...choice, operation: 'parse_timestamp_unresolved' });
  assert.deepEqual(JSON.parse(timestamp.body.transformationRule), { op: 'parse_timestamp', args: {} });
  assert.throws(() => buildReviewDecision(time, { ...choice, operation: 'parse_date_unresolved' }));
});

test('exclusion and rejection never invent a Target link', () => {
  const excluded = buildReviewDecision(snapshot, { ...choice, action: 'exclude' });
  const rejected = buildReviewDecision(snapshot, { ...choice, action: 'reject' });
  assert.equal(excluded.targetId, source.columnId);
  assert.equal(excluded.body.mappingType, 'EXCLUDE');
  assert.equal(excluded.body.processType, 'NONE');
  assert.equal(excluded.body.targetTableId, undefined);
  assert.equal(rejected.body.decision, 'reject');
  assert.equal(rejected.body.targetTableId, undefined);
});

test('rejects stale scope, invalid target, oversized reason and unsupported date format', () => {
  assert.throws(() => validateOperationalReview({ ...snapshot, executionAllowed: true }, batchId));
  assert.throws(() => validateOperationalReview(snapshot, requestId));
  assert.throws(() => buildReviewDecision(snapshot, { ...choice, target: { ...target, tableId: 'WRONG' } }));
  assert.throws(() => buildReviewDecision(snapshot, { ...choice, reason: 'x'.repeat(501) }));
  assert.throws(() => buildReviewDecision(snapshot, { ...choice, format: 'invalid!' }));
});

test('uses exact explicit batch and never calls a bulk or execution endpoint', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  const api = createOperationalMappingReviewApi('https://api.example.test', async () => ({}));
  await api.decide(snapshot, choice);
  assert.equal(mock.mock.callCount(), 1);
  const [url, init] = mock.mock.calls[0].arguments;
  assert.equal(url, 'https://api.example.test/api/batches/' + batchId + '/mapping/target-1/decision');
  assert.equal(init.method, 'POST');
  assert.equal(JSON.parse(init.body).requestId, requestId);
});

const reviewed = { ...snapshot, decisions: [{ sourceColumnId: source.columnId, decisionId: requestId,
  status: 'approved', targetTableId: target.tableId, targetColumnId: target.columnId, processType: 'FORMAT', stale: false }] };

test('delivery requires every current source decision and is pinned to the review revision', () => {
  assert.equal(canPublishMapping(snapshot), false);
  assert.equal(canPublishMapping(reviewed), true);
  assert.equal(canPublishMapping({ ...reviewed, decisions: [{ ...reviewed.decisions[0], stale: true }] }), false);
  assert.notEqual(reviewDeliveryKey(reviewed), reviewDeliveryKey(snapshot));
  assert.notEqual(reviewDeliveryKey(reviewed), reviewDeliveryKey({ ...reviewed, binding: { ...reviewed.binding, resultVersion: 'r2' } }));
});

test('delivery calls only the existing mapped-model publication endpoint after complete review', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  const api = createOperationalMappingReviewApi('https://api.example.test', async () => ({}));
  await assert.rejects(() => api.publish(snapshot));
  assert.equal(mock.mock.callCount(), 0);
  await api.publish(reviewed);
  assert.equal(mock.mock.callCount(), 1);
  const [url, init] = mock.mock.calls[0].arguments;
  assert.equal(url, 'https://api.example.test/api/batches/' + batchId + '/target/publish-model-with-mapping?expectedTargetVersion=t1');
  assert.equal(init.method, 'POST');
});

test('delivery rejects an unexpected success response instead of reporting stored data', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 200 }));
  const api = createOperationalMappingReviewApi('https://api.example.test', async () => ({}));
  await assert.rejects(() => api.publish(reviewed));
});

test('target-centric cards use exact identities, show name matches only as manual hints, and never invent approvals', () => {
  const same = { ...snapshot, scope: { ...snapshot.scope, targets: [{ ...target, name: source.name }] } };
  assert.equal(reviewTargetLinks(same, target.tableId)[0].basis, 'same-name');
  assert.equal(reviewTargetLinks(same, target.tableId)[0].source.columnId, source.columnId);
  assert.equal(reviewTargetLinks(same, target.tableId)[0].decision, undefined);
  assert.equal(reviewTargetLinks(snapshot, target.tableId)[0].basis, 'none');
  const ambiguous = { ...same, scope: { ...same.scope, sources: [source, { ...source, columnId: 'column-2' }] } };
  assert.equal(reviewTargetLinks(ambiguous, target.tableId)[0].basis, 'none');
  assert.equal(reviewTargetLinks(reviewed, target.tableId)[0].basis, 'approved');
  const excluded = { ...same, decisions: [{ ...reviewed.decisions[0], status: 'excluded', targetTableId: null, targetColumnId: null }] };
  assert.equal(reviewTargetLinks(excluded, target.tableId)[0].basis, 'none');
});


test('registration date aliases are unambiguous manual review hints only', () => {
  const alias = { ...snapshot, scope: { ...snapshot.scope,
    sources: [{ ...source, name: 'REG_DT' }], targets: [{ ...target, name: 'REG_DTM', dataType: 'TIMESTAMP' }] } };
  const link = reviewTargetLinks(alias, target.tableId)[0];
  assert.equal(link.basis, 'date-alias');
  assert.equal(link.source.columnId, source.columnId);
  assert.equal(link.decision, undefined);
  const ambiguous = { ...alias, scope: { ...alias.scope,
    sources: [...alias.scope.sources, { ...source, columnId: 'column-2', name: 'REG DTM' }] } };
  assert.equal(reviewTargetLinks(ambiguous, target.tableId)[0].basis, 'none');
  const conflict = { ...alias, scope: { ...alias.scope,
    targets: [...alias.scope.targets, { ...target, columnId: 'target-2', name: 'REG_DT' }] } };
  assert.equal(reviewTargetLinks(conflict, target.tableId)[0].basis, 'none');
});

test('remaining exclusion explicitly pins the inventory and current decisions', () => {
  const { buildRemainingExclusion } = module.exports;
  const extra = { ...source, columnId: 'column-2', name: 'UNUSED' };
  const partial = { ...reviewed, scope: { ...reviewed.scope, sources: [source, extra], targets: [{ ...target, isPrimaryKey: true }] } };
  const body = buildRemainingExclusion(partial, 'Unused');
  assert.deepEqual(body.sourceColumnIds, ['column-2']);
  assert.deepEqual(body.expectedDecisionIds, [reviewed.decisions[0].decisionId]);
  assert.equal(body.resultFingerprint, reviewed.binding.resultFingerprint);
  assert.equal(buildRemainingExclusion(partial, '').reason, 'Reviewer did not provide a written reason.');
  assert.throws(() => buildRemainingExclusion({ ...partial, decisions: [] }, 'Unused'));
});

test('draft review is in memory and cannot be published before one complete save', async t => {
  const { overlayReviewDrafts, reviewComplete, buildCompleteReview } = module.exports;
  const extra = { ...source, columnId: 'column-2', name: 'UNUSED' };
  const base = { ...snapshot, scope: { ...snapshot.scope, sources: [source, extra] } };
  const choices = [choice, { ...choice, action: 'exclude', sourceColumnId: extra.columnId, requestId: batchId }];
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  const draft = overlayReviewDrafts(base, choices);
  assert.equal(base.decisions.length, 0);
  assert.equal(mock.mock.callCount(), 0);
  assert.equal(reviewComplete(draft), true);
  assert.equal(canPublishMapping(draft), false);
  assert.throws(() => buildCompleteReview(base, [choice]));
  assert.throws(() => overlayReviewDrafts(base, [choice, choice]));
  const api = createOperationalMappingReviewApi('https://api.example.test', async () => ({}));
  await assert.rejects(() => api.publish(draft));
  await api.completeReview(base, choices);
  assert.equal(mock.mock.callCount(), 1);
  const [url, init] = mock.mock.calls[0].arguments;
  assert.equal(url, 'https://api.example.test/api/batches/' + batchId + '/mapping/complete-review');
  const body = JSON.parse(init.body);
  assert.equal(body.items.length, 2);
  assert.equal(body.items[1].body.mappingType, 'EXCLUDE');
  assert.deepEqual(body.expectedDecisionIds, []);
});

test('delivery reports a safe specific error code instead of an unexplained failure', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({code:'target_delivery_evidence_invalid'}), {status:409}));
  const api = createOperationalMappingReviewApi('https://api.example.test', async () => ({}));
  await assert.rejects(() => api.publish(reviewed), /target_delivery_evidence_invalid/);
  assert.equal(mock.mock.callCount(), 1);
});
test('gateway timeout is not reported as a successful delivery', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, {status:504}));
  const api = createOperationalMappingReviewApi('https://api.example.test', async () => ({}));
  await assert.rejects(() => api.publish(reviewed), /HTTP 504/);
});

test('AI candidates are rendered distinctly from manual name hints', () => {
  const ai = {...snapshot, scope:{...snapshot.scope, candidates:[{sourceColumnId:source.columnId,targetTableId:target.tableId,targetColumnId:target.columnId,kind:'ai',reason:'Synthetic match'}]}};
  assert.equal(reviewTargetLinks(validateOperationalReview(ai,batchId),target.tableId)[0].basis,'ai');
});
test('recommendation and evidence chat use the current batch API', async t => {
  const mock = t.mock.method(globalThis,'fetch',async url=>url.endsWith('/ask')?new Response(JSON.stringify({answer:'Synthetic explanation'}),{status:200}):new Response(null,{status:204}));
  const api=createOperationalMappingReviewApi('https://api.example.test',async()=>({}));
  await api.recommend(batchId);
  assert.equal(await api.ask(snapshot,target.tableId,'Explain mapping',[]),'Synthetic explanation');
  assert.match(mock.mock.calls[0].arguments[0],/mapping\/start\?recommend=true$/);
  assert.equal(JSON.parse(mock.mock.calls[1].arguments[1].body).resultFingerprint,snapshot.binding.resultFingerprint);
});

test('independent recommendation and evidence chat retain the selected file scope', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async url => url.includes('/mapping/ask?')
    ? new Response(JSON.stringify({answer:'Synthetic explanation'}), {status:200})
    : new Response(null, {status:204}));
  const api = createOperationalMappingReviewApi('https://api.example.test', async () => ({}));
  const fileId = '11111111-1111-4111-8111-111111111111';
  await api.recommend(batchId, undefined, snapshot.binding.targetVersion, fileId);
  await api.ask(snapshot, target.tableId, 'Explain mapping', [], fileId);
  const urls = mock.mock.calls.map(call => new URL(call.arguments[0]));
  assert.equal(urls[0].searchParams.get('recommend'), 'true');
  assert.equal(urls[0].searchParams.get('fileId'), fileId);
  assert.equal(urls[0].searchParams.get('expectedTargetVersion'), snapshot.binding.targetVersion);
  assert.equal(urls[1].searchParams.get('fileId'), fileId);
});

test('explicit recommendation confirmation stages unique registered links without guessing transformations', () => {
  const { buildRecommendedChoices, confirmableRecommendationLinks, overlayReviewDrafts } = module.exports;
  const extra = { ...source, columnId: 'column-2', name: 'TEXT_SOURCE' };
  const textTarget = { ...target, columnId: 'target-2', name: 'TEXT_TARGET', dataType: 'VARCHAR(20)' };
  const candidate = (s, t, kind) => ({ sourceColumnId: s.columnId, targetTableId: t.tableId, targetColumnId: t.columnId, kind });
  const base = { ...snapshot, scope: { ...snapshot.scope, sources: [source, extra],
    targets: [target, textTarget], candidates: [candidate(source, target, 'ai'), candidate(extra, textTarget, 'rule')] } };
  let index = 0;
  const choices = buildRecommendedChoices(base, target.tableId, () => [requestId, batchId][index++]);
  assert.equal(choices.length, 2);
  assert.deepEqual(choices.map(c => c.operation), ['parse_date_unresolved', 'COPY']);
  assert.deepEqual(JSON.parse(buildReviewDecision(base, choices[0]).body.transformationRule), { op: 'parse_date', args: {} });
  assert.equal(base.decisions.length, 0);
  const staged = overlayReviewDrafts(base, choices);
  assert.equal(canPublishMapping(staged), false);
  assert.equal(confirmableRecommendationLinks(staged, target.tableId).length, 0);
  assert.equal(buildRecommendedChoices(base, target.tableId, () => requestId, textTarget.columnId).length, 1);
  const conflict = { ...base, scope: { ...base.scope, candidates: [...base.scope.candidates, candidate(extra, target, 'ai')] } };
  assert.equal(confirmableRecommendationLinks(conflict, target.tableId).length, 0);
  assert.equal(confirmableRecommendationLinks({ ...base, decisions: [{ ...reviewed.decisions[0], stale: true }] }, target.tableId).length, 0);
  assert.equal(confirmableRecommendationLinks({ ...snapshot, scope: { ...snapshot.scope,
    targets: [{ ...target, name: source.name }] } }, target.tableId).length, 0);
});

test('bulk confirmation is limited to the selected table and never excludes unlinked sources', () => {
  const { buildRecommendedChoices, overlayReviewDrafts } = module.exports;
  const extra = { ...source, columnId: 'column-2', name: 'OTHER' };
  const otherTarget = { ...target, tableId: 'OTHER_TABLE', columnId: 'target-2', dataType: 'BOOLEAN' };
  const base = { ...snapshot, scope: { ...snapshot.scope, sources: [source, extra], targets: [target, otherTarget],
    candidates: [{ sourceColumnId: source.columnId, targetTableId: target.tableId, targetColumnId: target.columnId, kind: 'ai' },
      { sourceColumnId: extra.columnId, targetTableId: otherTarget.tableId, targetColumnId: otherTarget.columnId, kind: 'rule' }] } };
  const choices = buildRecommendedChoices(base, target.tableId, () => requestId);
  assert.equal(choices.length, 1);
  assert.equal(choices[0].action, 'approve');
  assert.equal(overlayReviewDrafts(base, choices).decisions.length, 1);
  const other = buildRecommendedChoices(base, otherTarget.tableId, () => batchId);
  assert.equal(other[0].operation, 'unresolved');
});

test('blank review reasons preserve the audit contract for every decision', () => {
  for (const action of ['approve', 'exclude', 'reject']) {
    const result = buildReviewDecision(snapshot, { ...choice, action, reason: '  ' });
    assert.equal(result.body.overrideReason, 'Reviewer did not provide a written reason.');
  }
  assert.equal(buildReviewDecision(snapshot, { ...choice, reason: '  Reviewed  ' }).body.overrideReason, 'Reviewed');
});

test('unlinked bulk exclusion preserves reviewed sources and candidates in other tables', () => {
  const { remainingUnlinkedExclusion, overlayReviewDrafts } = module.exports;
  const unused = { ...source, columnId: 'unused', name: 'UNUSED' };
  const other = { ...source, columnId: 'other', name: 'OTHER' };
  const hint = { ...source, columnId: 'hint', name: 'HINT' };
  const otherTarget = { ...target, tableId: 'OTHER_TABLE', columnId: 'target-2', name: 'HINT', isPrimaryKey: false };
  const current = { ...reviewed, scope: { ...reviewed.scope, sources: [source, unused, other, hint],
    targets: [{ ...target, isPrimaryKey: true }, otherTarget],
    candidates: [{ sourceColumnId: other.columnId, targetTableId: otherTarget.tableId, targetColumnId: otherTarget.columnId, kind: 'ai' }] } };
  assert.deepEqual(remainingUnlinkedExclusion(current).map(s => s.columnId), ['unused']);
  assert.deepEqual(remainingUnlinkedExclusion({ ...current, decisions: [] }), []);
  assert.deepEqual(remainingUnlinkedExclusion({ ...current, decisions: current.decisions.map(d => ({ ...d, stale: true })) }), []);
  const staged = overlayReviewDrafts(current, [{ action: 'exclude', sourceColumnId: unused.columnId,
    operation: 'COPY', format: '', reason: '', requestId: batchId }]);
  assert.equal(staged.decisions.at(-1).status, 'excluded');
  assert.equal(staged.decisions.at(-1).local, true);
  assert.equal(current.decisions.length, 1);
  assert.deepEqual(remainingUnlinkedExclusion(staged), []);
});
