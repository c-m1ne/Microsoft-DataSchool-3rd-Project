import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const screen = readFileSync(new URL('../src/pages/aiLocal/AiLocalScreens.tsx', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../src/pages/aiLocal/DictionaryRegistrationDialog.tsx', import.meta.url), 'utf8');

test('registration panel is visible without opt-in and stays on confirmation', () => {
  assert.match(screen, /<DictionaryRegistrationPanel key=\{companyId\}/);
  assert.doesNotMatch(screen, /dictionaryReview|setRegistrationRow|타겟 확정 후 맵스사전 신규 적재 검토/);
  assert.match(panel, /aria-label="맵스사전 신규 적재" open/);
  assert.match(screen, /setRecentConfirmation\(\{ batchId, revision: confirmation.revision \}\)/);
});

test('panel loads verified candidates per target and refreshes after registering', () => {
  assert.match(panel, /api!\.registrationCandidates\(target.batchId, target.revision, target.tableId/);
  assert.match(panel, /rows.map\(\(\{ key, target, candidate \}\)/);
  assert.match(panel, /api.register\(target.batchId, target.revision, target.tableId/);
  assert.match(panel, /setRefreshVersion\(version => version \+ 1\)/);
  assert.match(panel, /partial.length > 0/);
});
