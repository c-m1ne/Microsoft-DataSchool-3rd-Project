import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const compiled = ts.transpileModule(readFileSync(new URL('../src/data/mappingExecution.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const exports = {};
new Function('exports', compiled.outputText)(exports);
const { executionDisplay, isPrepared, isExecutionReady, isCandidateReady, createMappingExecutionApi } = exports;

test('a finished Fabric job cannot stand in for verified preparation or candidate data', () => {
  const notebook = { fabricStatus: 'Completed', preparationPending: true };
  assert.equal(isPrepared(notebook), false);
  assert.equal(executionDisplay(notebook).polling, true);
  const pipeline = { fabricStatus: 'Completed', dispatchedAt: '2026-01-01' };
  assert.equal(executionDisplay(pipeline).polling, true);
  assert.notEqual(executionDisplay(pipeline).text, executionDisplay({
    ...pipeline, completedAt: '2026-01-01', executionStatus: 'CANDIDATE_READY',
  }).text);
});

test('the preparation gate requires an active release and verified package', () => {
  const verified = { preparedAt: '2026-01-01', preparationCode: 'package.content.verified.v1' };
  assert.equal(isPrepared(verified), true);
  assert.equal(isPrepared({ ...verified, revokedAt: '2026-01-01' }), false);
  assert.equal(isPrepared({ ...verified, preparedAt: null }), false);
});

test('deferred input permits execution without claiming the package or Gold candidate is ready', () => {
  const deferred = { preparationCode: 'preparation.deferred.v1', preparedAt: null, preparationPending: false };
  assert.equal(isPrepared(deferred), false);
  assert.equal(isExecutionReady(deferred), true);
  assert.equal(isCandidateReady(deferred), false);
  assert.equal(isExecutionReady({ ...deferred, revokedAt: '2026-01-01' }), false);
  assert.equal(isExecutionReady({ ...deferred, preparationPending: true }), false);
  assert.match(executionDisplay(deferred).text, /실행 시 패키지 검증/);
  const panel = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /const prepared = isExecutionReady\(release\)/);
});

test('existing release discovery uses a read and shares the selected batch and target scope', async () => {
  const requests = [];
  const api = createMappingExecutionApi(async (path, init) => {
    requests.push([path, init?.method ?? 'GET']);
  });
  await api.current('batch-a', 'target-a');
  await api.prepare('batch-a', 'target-a', 'release-a');
  await api.transition('batch-a', 'release-a', 'start');
  assert.deepEqual(requests, [
    ['/api/batches/batch-a/mapping-execution/releases/current?targetVersion=target-a', 'GET'],
    ['/api/batches/batch-a/mapping-execution/releases/prepare?targetVersion=target-a&expectedReleaseId=release-a', 'POST'],
    ['/api/batches/batch-a/mapping-execution/releases/release-a/start', 'POST'],
  ]);
});

test('current release read is not restarted by transient busy controls', () => {
  const panel = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  const ledger = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /JSON\.stringify\(\[batchId, targetVersion, reviewKey, deliveryRefresh, reload, fileId\]\)/);
  assert.match(panel, /\[api, batchId, targetVersion, requestKey, fileId\]/);
  assert.doesNotMatch(panel, /\[api, batchId, targetVersion, disabled, working, reload\]/);
  assert.match(panel, /disabled \|\| working \|\| loading \|\| !loaded \|\| blocked/);
  assert.match(ledger, /deliveryRefresh=\{deliveryRefresh\}/);
  assert.match(ledger, /setDeliveryRefresh\(value => value \+ 1\)/);
});

test('previous release details are hidden during delivery and until the current request is verified', () => {
  const panel = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /currentVerified = loaded && verifiedKey === requestKey/);
  assert.match(panel, /setVerifiedKey\(undefined\);\s*setRelease\(undefined\)/);
  assert.match(panel, /if \(controller.signal.aborted\) return;\s*setRelease\(value\);\s*setVerifiedKey\(requestKey\)/);
  assert.match(panel, /controlsBlocked = .*\|\| !currentVerified/);
  assert.match(panel, /showCurrentRelease = !disabled && !working && !loading && currentVerified/);
  assert.match(panel, /\{showCurrentRelease && <>[\s\S]*?release\?\.releaseId[\s\S]*?release\?\.fabricJobId[\s\S]*?release\?\.fabricStatus[\s\S]*?<\/>\}/);
  assert.match(panel, /\[api, batchId, releaseId, polling, disabled, working, currentVerified, requestKey, fileId\]/);
});

test('execution requires a server-verified delivery and rechecks the same release before preparing', () => {
  const panel = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  const ledger = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /deliveryVerified = currentVerified && Boolean\(release\?\.releaseId\)/);
  assert.match(panel, /controlsBlocked = .*\|\| !deliveryVerified/);
  assert.match(panel, /!latest \|\| latest\.releaseId !== release\?\.releaseId/);
  assert.match(panel, /api\.prepare\(batchId, targetVersion, latest\.releaseId, fileId\)/);
  assert.match(ledger, /delivered = executionStatus\?\.deliveryVerified === true/);
  assert.match(executionDisplay(undefined).text, /타겟모델을 저장/);
});

test('failed preparation shows retry only when the server confirms eligibility', () => {
  const release = { fabricStatus: 'Failed', preparationPending: false, preparationCode: 'preparation.failed.v1' };
  assert.equal(executionDisplay(release).text, '실행 준비 실패');
  assert.match(executionDisplay({ ...release, preparationRetryAllowed: true }).text, /재시도 가능/);
  assert.doesNotMatch(executionDisplay({ ...release, preparationRetryAllowed: true, dispatchedAt: '2026-01-01' }).text, /재시도 가능/);
  assert.match(executionDisplay({ ...release, fabricStatus: 'Cancelled', preparationRetryAllowed: true }).text, /취소/);
});

test('client cancellation is distinct from network failure', () => {
  const source = readFileSync(new URL('../src/data/apiLog.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const log = {};
  new Function('exports', code)(log);
  const controller = new AbortController();
  assert.equal(log.isRequestCancelled(new TypeError('Failed to fetch'), controller.signal), false);
  assert.equal(log.isRequestCancelled(new DOMException('Aborted', 'AbortError')), true);
  controller.abort();
  assert.equal(log.isRequestCancelled(new Error('Aborted'), controller.signal), true);
});

test('execution and retry are separate controls, preserving the server retry gate', () => {
  const panel = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /disabled=\{controlsBlocked \|\| retryable\}/);
  assert.match(panel, /disabled=\{controlsBlocked \|\| !retryable\}/);
  assert.match(panel, /run\('execute'\)/);
  assert.match(panel, /run\('retry'\)/);
  assert.match(panel, /latest\?\.preparationPending/);
  assert.match(panel, /release\?\.fabricJobId/);
});

test('mapping delivery actions precede the shared log without changing the execution gates', () => {
  const ledger = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  const workbook = readFileSync(new URL('../src/pages/mapping/OperationalWorkbookButton.tsx', import.meta.url), 'utf8');
  const execution = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/pages/mapping/mapping.css', import.meta.url), 'utf8');
  // 2026-11-27(금) [저장 및 실행 영역을 위 줄(엑셀 다운로드 · 매핑결과 DB저장)과 아래 줄(타겟모델저장 · 매핑엔진실행)로 나눠서] 순서 확인을 수정
  // 2026-11-30(월) [매핑결과저장 · 타겟모델저장 · 매핑엔진실행을 한 줄로, 새로고침 아래에 엑셀 다운로드를 두는 요청]으로 순서 확인을 수정
  assert.match(ledger, /className="am-finish-toolbar"[\s\S]*?completeReview\(\)[\s\S]*?publish\(\)[\s\S]*?\{executionButtons\}[\s\S]*?className="am-finish-side"[\s\S]*?\{side\}[\s\S]*?className="am-finish-bar[\s\S]*?className="am-finish-details"[\s\S]*?\{workbookLog\}[\s\S]*?\{executionLog\}/);
  assert.match(ledger, /<>\{backButton\}\{refreshButton\}\{workbookButton\}<\/>/);
  assert.match(ledger, /disabled=\{busy \|\| executionBusy \|\| !allReviewed \|\| !drafts.length\}/);
  assert.match(ledger, /disabled=\{busy \|\| executionBusy \|\| executionPreparing \|\| !complete\}/);
  assert.match(workbook, /render\(button, log\)/);
  assert.match(execution, /render\(buttons, log, \{ text: statusText, tone: statusTone, candidateReady: [^}]*\}\)/);
  assert.match(execution, /release\?\.releaseId/);
  assert.match(execution, /release\?\.fabricJobId/);
  assert.match(execution, /release\?\.fabricStatus/);
  assert.match(css, /\.am-finish-toolbar\s*\{[\s\S]*?flex-direction: row;[\s\S]*?flex-wrap: wrap;/);
  assert.doesNotMatch(ledger, /확정된 검토를 저장하고, 서버 전달과 매핑엔진 실행 상태를 확인하세요/);
});

// 2026-11-27(금) [매핑엔진 실행이 성공하면 골드 적재로 가는 버튼이 나와야 한다는 요청]으로 버튼 노출 조건 시험 추가
test('Gold 후보가 준비되면 AI 매핑 화면에 골드 테이블 적재하러 가기 버튼이 나온다', () => {
  const panel = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  const exec = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /executionStatus\?\.candidateReady && [\s\S]*?: ROUTES\.gold\}>골드 테이블 적재하러 가기/);
  assert.match(exec, /candidateReady: currentVerified && !working && isCandidateReady\(release\)/);
  assert.equal(isCandidateReady({ completedAt: 'x', executionStatus: 'CANDIDATE_READY' }), true);
  assert.equal(isCandidateReady({ completedAt: 'x', executionStatus: 'CANDIDATE_READY_WITH_QUARANTINE' }), true);
  assert.equal(isCandidateReady({ completedAt: 'x', executionStatus: 'RUNNING' }), false);
  assert.equal(isCandidateReady({ completedAt: 'x', revokedAt: 'y', executionStatus: 'CANDIDATE_READY' }), false);
});

// 2026-11-27(금) [저장 및 실행 영역을 컬럼 연결 검토 위로 옮기고 안내 문구를 지우라는 요청]으로 위치 · 이름 시험 추가
test('저장 및 실행 영역은 컬럼 연결 검토 위에 있고 버튼 이름은 매핑결과저장이다', () => {
  const ledger = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  assert.ok(ledger.indexOf('workspace.finish(') > 0 && ledger.indexOf('workspace.finish(') < ledger.indexOf('{workspace?.before}'));
  assert.match(ledger, />매핑결과저장<\/button>/);
  assert.doesNotMatch(ledger, /매핑결과 DB저장/);
  assert.doesNotMatch(ledger, /Receipt 저장 및 읽기 검증을 완료했어요/);
});

// 2026-11-27(금) [매핑엔진 테스트에서 REQUIRED_TARGET_UNMAPPED가 영어 코드 그대로 보인다는 제보]로 안내 문구 시험 추가
test('REQUIRED_TARGET_UNMAPPED는 한국어 안내로 바뀐다', () => {
  assert.match(exports.describeExecutionCode('REQUIRED_TARGET_UNMAPPED'), /필수 타겟 컬럼/);
});

// 2026-11-27(금) [매핑엔진 실행 준비 중에는 타겟모델 엑셀과 타겟모델저장이 눌리면 안 된다는 요청]으로 시험 추가
test('매핑엔진 실행 상태를 확인하거나 준비하는 동안 타겟모델 엑셀 다운로드와 타겟모델저장이 막힌다', () => {
  const ledger = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  const exec = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  assert.match(exec, /const preparing = working \|\| loading \|\| Boolean\(release\?\.preparationPending\)/);
  assert.match(ledger, /onPreparingChange=\{setExecutionPreparing\}/);
  assert.match(ledger, /<OperationalWorkbookButton[^>]*disabled=\{busy \|\| executionBusy \|\| executionPreparing \|\| !complete\}/);
  assert.match(ledger, /disabled=\{busy \|\| executionBusy \|\| executionPreparing \|\| !complete \|\| delivered\}\s*onClick=\{\(\) => void publish\(\)\}/);
});

// 2026-11-27(금) [타겟모델 저장 중 다른 화면에 갔다 오면 AI 매핑 메뉴가 막히던 제보]로 방어 시험 추가
test('AI 매핑 열림 게이트는 읽기 실패로 확정 값을 지우지 않고 다시 읽으며, 저장이 끝나면 알림을 받는다', () => {
  const gate = readFileSync(new URL('../src/layout/useMappingGate.ts', import.meta.url), 'utf8');
  const screens = readFileSync(new URL('../src/pages/aiLocal/AiLocalScreens.tsx', import.meta.url), 'utf8');
  assert.match(gate, /done: prev\?\.id === batchId && prev\.done, failed: true/);
  assert.match(gate, /TARGET_RETRY_MS/);
  assert.match(gate, /addEventListener\(TARGET_CONFIRMED_EVENT, again\)/);
  assert.match(gate, /addEventListener\('focus', again\)/);
  assert.match(gate, /targetUnknown/);
  assert.match(screens, /await targetApi\.confirm\([\s\S]{0,200}dispatchEvent\(new Event\(TARGET_CONFIRMED_EVENT\)\)/);
});

test('file-scoped execution requests select and verify the exact source release', async () => {
  const requests = [];
  const api = createMappingExecutionApi(async (path, init) => {
    requests.push([path, init?.method ?? 'GET']);
    return { releaseId: 'release-b', fileId: 'file-b' };
  });
  await api.current('batch-a', 'target-a', undefined, 'file-b');
  await api.prepare('batch-a', 'target-a', 'release-b', 'file-b');
  await api.read('batch-a', 'release-b', undefined, 'file-b');
  assert.deepEqual(requests, [
    ['/api/batches/batch-a/mapping-execution/releases/current?targetVersion=target-a&fileId=file-b', 'GET'],
    ['/api/batches/batch-a/mapping-execution/releases/prepare?targetVersion=target-a&fileId=file-b&expectedReleaseId=release-b', 'POST'],
    ['/api/batches/batch-a/mapping-execution/releases/release-b', 'GET'],
  ]);
  await assert.rejects(api.current('batch-a', 'target-a', undefined, 'file-a'), /file scope mismatch/);
  await assert.rejects(api.read('batch-a', 'release-b', undefined, 'file-a'), /file scope mismatch/);
});

test('common target execution panel passes file scope through review and preparation', () => {
  const panel = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  const ledger = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /operationalMappingReview\.read\(batchId, undefined, fileId\)/);
  assert.match(panel, /api\.prepare\(batchId, targetVersion, latest\.releaseId, fileId\)/);
  assert.match(ledger, /return complete \? <MappingExecutionPanel[\s\S]*?fileId=\{fileId\}/);
  // 2026-11-29(일) [원본 파일을 고른 매핑에서도 골드 적재 버튼이 보이게 해 달라는 제보]로 버튼을 숨기던 조건을 고른 파일을 넘기는 링크로 수정하며 시험 수정
  assert.match(ledger, /<Link[^>]*to=\{fileId \? `\$\{ROUTES\.gold\}\?file=\$\{encodeURIComponent\(fileId\)\}` : ROUTES\.gold\}/);
  assert.doesNotMatch(ledger, /!fileId && <Link[^>]*to=\{ROUTES\.gold\}/);
});

test('another active release produces an explicit batch lock message', () => {
  const message = exports.describeExecutionCode('mapping_execution_batch_active');
  assert.match(message, /다른 매핑 실행 릴리스/);
  assert.match(message, /잠금 해제/);
});


test('execution retry uses the exact previous job and a separate server gate', async () => {
  const requests = [];
  const api = createMappingExecutionApi(async (path, init) => { requests.push([path, init?.method]); });
  await api.retryExecution('batch-a', 'release-a', 'old-job');
  assert.deepEqual(requests, [['/api/batches/batch-a/mapping-execution/releases/release-a/retry-execution?expectedJobId=old-job', 'POST']]);
  const release = { dispatchedAt: '2026-01-01', fabricStatus: 'Failed', executionStatus: 'DISPATCH_RESERVED' };
  assert.equal(executionDisplay(release).text, '매핑엔진 실행 실패');
  assert.match(executionDisplay({ ...release, executionRetryAllowed: true }).text, /재시도 가능/);
  assert.doesNotMatch(executionDisplay({ ...release, executionRetryAllowed: true, completedAt: 'x' }).text, /재시도 가능/);
  assert.doesNotMatch(executionDisplay({ ...release, executionRetryAllowed: true, revokedAt: 'x' }).text, /재시도 가능/);
  const panel = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  assert.ok(panel.includes('latest.fabricJobId !== previousJobId'));
  assert.ok(panel.includes('latest.executionRetryAllowed !== true'));
  assert.ok(panel.includes('api.retryExecution(batchId, latest.releaseId, previousJobId)'));
});


test('blocker retirement pins the release, version and observed job; no automatic retirement of another source', async () => {
  const requests = [];
  const api = createMappingExecutionApi(async (path, init) => { requests.push([path, init?.method ?? 'GET']); });
  await api.blocker('batch-a', 'new-release');
  await api.retireBlocker('batch-a', 'new-release', { releaseId: 'old-release', version: 'old-version', fabricJobId: 'old-job' });
  assert.deepEqual(requests, [
    ['/api/batches/batch-a/mapping-execution/releases/new-release/blocker', 'GET'],
    ['/api/batches/batch-a/mapping-execution/releases/new-release/retire-blocker?expectedBlockerId=old-release&expectedBlockerVersion=old-version&expectedJobId=old-job', 'POST'],
  ]);
  const retired = { executionStatus: 'RETIRED_UNCLAIMED', revokedAt: 'x', completedAt: 'x' };
  assert.match(executionDisplay(retired).text, /종료/);
  assert.equal(exports.executionTone(retired), 'err');
  assert.equal(isCandidateReady(retired), false);
  const panel = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  assert.ok(panel.includes('blocker && !blocker.retirementAllowed'));
  assert.ok(panel.includes('if (!accepted) return;'));
  assert.ok(panel.indexOf('api.retireBlocker(batchId, latest.releaseId, blocker)') < panel.indexOf("api.transition(batchId, latest.releaseId, 'activate')"));
});


test('a verified delivery disables the gray target save button while a new revision can be saved', () => {
  const ledger = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/pages/mapping/mapping.css', import.meta.url), 'utf8');
  assert.match(ledger, /const delivered = executionStatus\?\.deliveryVerified === true/);
  assert.match(ledger, /className="maps-local-button dark am-target-model-save" disabled=\{[^}]*\|\| delivered\}/);
  assert.match(css, /\.am-target-model-save:disabled\s*\{[^}]*background: var\(--bF2F2F4\)/);
});

test('one execution click continues from verified input to approval, activation and start', () => {
  const panel = readFileSync(new URL('../src/pages/mapping/MappingExecutionPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /api\.prepare\(batchId, targetVersion, latest\.releaseId, fileId\)[\s\S]*?isExecutionReady\(checked\)[\s\S]*?latest = checked;[\s\S]*?api\.transition\(batchId, latest\.releaseId, 'approve'\)[\s\S]*?api\.transition\(batchId, latest\.releaseId, 'activate'\)[\s\S]*?api\.transition\(batchId, latest\.releaseId, 'start'\)/);
  assert.match(panel, /checked\.releaseId !== latest\.releaseId/);
});

test('a completed pre-package failure can retry only when the server permits it', () => {
  const failed = { preparationCode: 'preparation.claim_failed.v1', preparedAt: null,
    dispatchedAt: 'x', completedAt: 'y', executionStatus: 'FAILED', fabricStatus: 'Failed' };
  assert.match(executionDisplay({ ...failed, executionRetryAllowed: true }).text, /재시도 가능/);
  assert.doesNotMatch(executionDisplay(failed).text, /재시도 가능/);
  assert.equal(executionDisplay({ ...failed, preparationFailureAwaitingFabric: true }).polling, true);
  assert.equal(isCandidateReady(failed), false);
});


test('only an actual recommendation request shows the central AI waiting card', () => {
  const ledger = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  assert.match(ledger, /const waiting = busy && recommending;/);
  assert.match(ledger, /waiting \? <section[\s\S]*?<WaitingCard ring minHeight=\{240\} title="AI가 추천 중입니다\.\.\."/);
  assert.match(ledger, /!workspace && busy && !recommending && <section[\s\S]*?className="am-finish-bar run"/);
  assert.doesNotMatch(ledger, /busy && \(!snapshot \|\| recommending\)/);
});

test('saving keeps the locked review visible until the authoritative read completes', () => {
  const ledger = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
  const save = ledger.slice(ledger.indexOf('async function completeReview()'), ledger.indexOf('async function discardDrafts()'));
  const success = save.slice(save.indexOf('await api.completeReview'), save.indexOf('} catch (e)'));
  assert.match(success, /acknowledged = true;[\s\S]*?await api\.read\(batchId, undefined, fileId\);[\s\S]*?assertSelectedTarget\(latest, initialTarget\);[\s\S]*?setDrafts\(\[\]\);[\s\S]*?setSnapshot\(latest\);/);
  assert.doesNotMatch(success, /setSnapshot\(undefined\)/);
  assert.match(save, /if \(acknowledged && !reconciled\) \{\s*setDrafts\(\[\]\);\s*setSnapshot\(undefined\);/);
  assert.match(ledger, /steps\.find\(x => x\.key === operation && x\.tone === 'run'\)[\s\S]*?steps\.find\(x => x\.tone === 'err'\)/);
});
