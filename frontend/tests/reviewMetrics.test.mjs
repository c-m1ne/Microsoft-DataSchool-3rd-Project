import test from 'node:test';
import assert from 'node:assert/strict';
import { publicStandardAgreement, mappingReviewAgreement } from '../src/data/reviewMetrics.mjs';
const standard = { physicalName: 'FIELD_CD', sqlType: 'VARCHAR(10)' };
const preview = { previewId: 'p1', standardization: [{ id: 's1', candidates: [{ id: 'c1', basis: 'public', standard }] }] };
const row = { dictionary: 'public', candidateId: 'c1', sourceId: 's1', physicalName: 'FIELD_CD', type: 'VARCHAR(10)' };
test('empty design has no score', () => assert.equal(publicStandardAgreement([], preview).percent, null));
test('new and modified fields remain in denominator; excluded fields do not', () => {
  assert.deepEqual(publicStandardAgreement([row, { ...row, type: 'VARCHAR(20)' }, { dictionary: 'unregistered' }, { ...row, excluded: true }], preview), { matched: 1, total: 3, percent: 33.3, referenced: 2 });
});
test('search evidence must belong to current preview', () => {
  const searched = { ...row, candidateId: 'search-public-1', searchPreviewId: 'p1', searchVersion: 'v1', standard };
  assert.equal(publicStandardAgreement([searched], preview).percent, 100);
  assert.equal(publicStandardAgreement([{ ...searched, searchPreviewId: 'old' }], preview).percent, 0);
});
test('candidate metadata comes from current source', () => {
  assert.equal(publicStandardAgreement([{ ...row, candidateId: 'unknown', standard }], preview).matched, 0);
  assert.equal(publicStandardAgreement([{ ...row, physicalName: 'OTHER' }], preview).matched, 0);
});
const snapshot = { scope: { sources: ['s1', 's2', 's3', 's4'].map(columnId => ({ columnId })), targets: [{ tableId: 't1', columnId: 'a' }, { tableId: 't1', columnId: 'b' }, { tableId: 't2', columnId: 'a' }], candidates: [{ sourceColumnId: 's1', targetTableId: 't1', targetColumnId: 'a', kind: 'ai' }, { sourceColumnId: 's1', targetTableId: 't1', targetColumnId: 'a', kind: 'rule' }, { sourceColumnId: 's2', targetTableId: 't2', targetColumnId: 'a', kind: 'ai' }] }, decisions: [] };
const approval = (sourceColumnId, targetColumnId, extra = {}) => ({ sourceColumnId, targetColumnId, targetTableId: 't1', status: 'approved', stale: false, ...extra });
test('unreviewed candidates do not create an accuracy score', () => assert.deepEqual(mappingReviewAgreement(snapshot, 't1'), { matched: 0, total: 0, percent: null, targetCount: 2, localCount: 0 }));
test('manual overrides are disagreements; local decisions are identified', () => {
  assert.deepEqual(mappingReviewAgreement({ ...snapshot, decisions: [approval('s1', 'a'), approval('s2', 'b', { local: true })] }, 't1'), { matched: 1, total: 2, percent: 50, targetCount: 2, localCount: 1 });
});
test('stale, excluded, rejected, and other-table decisions are excluded', () => {
  assert.deepEqual(mappingReviewAgreement({ ...snapshot, decisions: [approval('s1', 'a'), approval('s2', 'b', { stale: true }), approval('s3', 'b', { status: 'excluded' }), approval('s4', 'b', { status: 'rejected' }), approval('s2', 'a', { targetTableId: 't2' })] }, 't1'), { matched: 1, total: 1, percent: 100, targetCount: 2, localCount: 0 });
});
