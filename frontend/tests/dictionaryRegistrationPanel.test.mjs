import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const screen = readFileSync(new URL('../src/pages/aiLocal/AiLocalScreens.tsx', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../src/pages/aiLocal/DictionaryRegistrationDialog.tsx', import.meta.url), 'utf8');

test('registration panel is visible without opt-in and stays on confirmation', () => {
  assert.match(screen, /<DictionaryRegistrationPanel key=\{JSON\.stringify\(\[companyId, batchId, currentConfirmation\?\.revision\]\)\}/);
  assert.match(screen, /scope=\{currentConfirmation\}/);
  assert.doesNotMatch(screen, /dictionaryReview|setRegistrationRow|타겟 확정 후 맵스사전 신규 적재 검토/);
  assert.match(panel, /aria-label="맵스사전 신규 적재" open/);
  assert.match(screen, /setRecentConfirmation\(\{ batchId, revision: confirmation\.revision, companyId, session \}\)/);
});

test('panel queries only the current confirmation, never historical or other-batch targets', () => {
  assert.match(screen, /recentConfirmation\.batchId === batchId/);
  assert.match(screen, /recentConfirmation\.companyId === companyId && recentConfirmation\.session === session && !pendingDrafts\.length/);
  assert.match(panel, /if \(!api \|\| !inventory \|\| !scope\)/);
  assert.match(panel, /target\.batchId === scope\.batchId &&\s*target\.revision === scope\.revision && target\.status !== 'rejected'/);
  assert.match(panel, /\[api, scope, inventory, refreshVersion\]/);
});

test('panel loads verified candidates per target and refreshes after registering', () => {
  assert.match(panel, /api!\.registrationCandidates\(target.batchId, target.revision, target.tableId/);
  assert.match(panel, /rows.map\(\(\{ key, target, candidate \}\)/);
  assert.match(panel, /api.register\(target.batchId, target.revision, target.tableId/);
  assert.match(panel, /setRefreshVersion\(version => version \+ 1\)/);
  assert.match(panel, /partial.length > 0/);
});

const flow = readFileSync(new URL('../src/pages/aiLocal/DevAiFlow.tsx', import.meta.url), 'utf8');
const confirm = readFileSync(new URL('../src/data/targetConfirm.ts', import.meta.url), 'utf8');
test('only explicitly added manual rows or accepted autonomous recommendations carry dictionary provenance', () => {
  assert.match(flow, /sourceUnbound: true, dictionaryAdditionOrigin: 'manual'/);
  assert.match(flow, /item.autonomousNew === true/);
  assert.match(flow, /dictionaryAdditionOrigin: workspace.physicalColumns/);
  assert.match(flow, /dictionaryAdditionOrigin: row.dictionaryAdditionOrigin/);
  assert.match(confirm, /!workspace.suppliedTarget && !candidateId && !search/);
  assert.match(panel, /candidate.origin === 'manual' \? '직접 행 추가' : 'AI 자율 추천'/);
});

test('target registration is opt-in and submits standard terms only', () => {
  assert.match(panel, /useState<Record<string, boolean>>\(\{\}\)/);
  assert.match(panel, /setRows\(\[\]\); setCheckedRows\(\{\}\)/);
  assert.match(panel, /rows\.filter\(row => !!checkedRows\[row\.key\]\)/);
  assert.match(panel, /<input type="checkbox"/);
  assert.match(panel, /checked=\{!!checkedRows\[key\]\}/);
  assert.match(panel, /disabled=\{busy \|\| !selected\.length\}/);
  assert.match(panel, /group\.map\(row => \(\{ columnId: row\.candidate\.columnId, kind: 'standard_term' \}\)\)/);
  assert.doesNotMatch(panel, /<select\b|<option\b|standard_word|setChoices/);
});
