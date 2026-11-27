// 2026-11-26(목) [회원사 진행 상황의 단계 카드 계산이 규칙대로인지 확인하려고] 제출 단계별 카드 상태 · 처리 이력 · 진행 문구 테스트 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../src/pages/memberProgress/memberFlow.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('exports', 'require', 'module', code)(mod.exports, () => null, mod);
const { memberTiles, memberTimeline, memberProgressText, memberHeadline, isActivePhase } = mod.exports;

const batch = (over) => ({ id: 'b', runId: 'r', phase: 'waiting', fileCount: 1, files: ['a.csv'], submittedAt: '2026-11-26 15:48', startedAt: null, reviewedAt: null, finishedAt: null, rejectedAt: null, ...over });
const states = (phase) => memberTiles(phase).map((t) => t.state);

test('모든 단계에서 카드는 7칸이다', () => {
  for (const p of ['waiting', 'bronze', 'prep', 'profiling', 'finished', 'rejected']) assert.equal(memberTiles(p).length, 7, p);
});

test('관리자 확인 전에는 등록만 완료이고 브론즈가 지금 단계다', () => {
  assert.deepEqual(states('waiting'), ['done', 'now', 'next', 'next', 'next', 'next', 'next']);
  assert.equal(memberTiles('waiting')[1].footText, '관리자 확인 대기');
});

test('프로파일링을 시작한 뒤의 세부 단계는 대기로 둔다', () => {
  assert.deepEqual(states('profiling'), ['done', 'done', 'run', 'next', 'next', 'next', 'next']);
});

test('종료하면 모두 완료이고 반려는 등록 카드에 반려를 표시한다', () => {
  assert.ok(states('finished').every((s) => s === 'done'));
  assert.deepEqual(states('rejected').slice(0, 2), ['err', 'next']);
  assert.equal(memberTiles('rejected')[0].footText, '반려');
});

// 2026-11-28(토) [처리 이력에 프로파일링부터 타겟 DB로 내보내기까지 전체 단계를 보여 달라는 요청]으로 전체 단계 이력 테스트로 수정
test('처리 이력은 시각이 있는 단계를 완료로, 첫 빈 단계를 지금으로 둔다', () => {
  const rows = memberTimeline(batch({ startedAt: '2026-11-26 16:00' }));
  assert.deepEqual(rows.map((r) => [r.text, r.state]), [
    ['데이터 업로드 완료', 'done'], ['브론즈 테이블 적재 시작', 'done'], ['브론즈 적재 확인', 'now'], ['프로파일링', 'next'], ['프로파일링 리뷰 확인', 'next'],
    ['실버 테이블 적재', 'next'], ['타겟 모델 설계', 'next'], ['AI 매핑', 'next'], ['골드 테이블 적재', 'next'], ['타겟 DB로 내보내기', 'next'],
  ]);
});

test('프로파일링 이후 이력은 단계 카드 상태를 따른다', () => {
  const done = batch({ phase: 'profiling', startedAt: '2026-11-26 16:00', reviewedAt: '2026-11-26 16:10', stages: { profiling: 'done', silver: 'done', target: 'now', mapping: 'next' } });
  const rows = memberTimeline(done);
  assert.deepEqual(rows.map((r) => r.state), ['done', 'done', 'done', 'done', 'done', 'done', 'now', 'next', 'next', 'next']);
  const profiling = memberTimeline(batch({ phase: 'profiling', startedAt: 'a', reviewedAt: 'b' }));
  assert.deepEqual(profiling.slice(3, 6).map((r) => r.state), ['now', 'next', 'next']);
});

test('종료한 건의 처리 이력은 모두 완료이고 내보내기에 종료 시각이 보인다', () => {
  const rows = memberTimeline(batch({ phase: 'finished', startedAt: 'a', reviewedAt: 'b', finishedAt: 'c' }));
  assert.ok(rows.every((r) => r.state === 'done'));
  assert.equal(rows.at(-1).time, 'c');
});

test('반려한 건의 처리 이력은 반려로 끝난다', () => {
  const rows = memberTimeline(batch({ rejectedAt: '2026-11-27 09:10', finishedAt: '2026-11-27 09:10' }));
  assert.deepEqual(rows.map((r) => [r.text, r.state]), [['데이터 업로드 완료', 'done'], ['반려', 'bad']]);
});

test('진행 문구와 진행 중 여부', () => {
  assert.equal(memberProgressText('waiting'), '7단계 중 1단계 완료');
  assert.equal(memberProgressText('profiling'), '7단계 중 2단계 완료');
  assert.equal(memberProgressText('finished'), '7단계 모두 완료');
  assert.equal(memberProgressText('rejected'), '진행하지 않음');
  assert.equal(isActivePhase('bronze'), true);
  assert.equal(isActivePhase('finished'), false);
  assert.equal(memberHeadline('rejected').tone, 'rej');
});

// 2026-11-27(금) [회원사 진행 상황이 관리자 진행 현황과 같은 단계를 보이게 하려고] 프로파일링 이후 실버 적재 단계 반영 테스트 추가
test('프로파일링 뒤에는 서버가 준 단계 상태로 프로파일링과 실버 카드를 정한다', () => {
  assert.deepEqual(memberTiles('profiling', { profiling: 'done', silver: 'run' }).map((t) => t.state), ['done', 'done', 'done', 'run', 'next', 'next', 'next']);
  assert.deepEqual(memberTiles('profiling', { profiling: 'done', silver: 'now' }).map((t) => t.state).slice(2, 4), ['done', 'now']);
  assert.equal(memberTiles('profiling', { profiling: 'done', silver: 'now' })[3].footText, '관리자 확인 대기');
  assert.deepEqual(memberTiles('profiling', null).map((t) => t.state), ['done', 'done', 'run', 'next', 'next', 'next', 'next']);
});

test('실버 적재 중이면 제목과 칩이 실버 적재로 바뀌고 완료 단계 수가 늘어난다', () => {
  const stages = { profiling: 'done', silver: 'run' };
  assert.equal(memberHeadline('profiling', stages).chip, '진행 중 · 실버 적재');
  assert.equal(memberHeadline('profiling', { profiling: 'done', silver: 'done' }).chip, '진행 중 · 실버 적재 완료');
  assert.equal(memberHeadline('profiling', { profiling: 'run', silver: 'next' }).chip, '진행 중 · 데이터 준비');
  assert.equal(memberProgressText('profiling', stages), '7단계 중 3단계 완료');
});

// 2026-11-27(금) [관리자가 AI 매핑 중인데 회원사 화면은 실버 적재로 보이던 문제]로 타겟 설계 · AI 매핑 단계 시험 추가
test('AI 매핑이 진행 중이면 타겟 설계는 완료, AI 매핑 칸이 진행 중이고 제목도 바뀐다', () => {
  const stages = { profiling: 'done', silver: 'done', target: 'done', mapping: 'run' };
  assert.deepEqual(memberTiles('profiling', stages).map((t) => t.state), ['done', 'done', 'done', 'done', 'done', 'run', 'next']);
  assert.equal(memberHeadline('profiling', stages).chip, '진행 중 · AI 매핑');
  assert.equal(memberProgressText('profiling', stages), '7단계 중 5단계 완료');
});

test('구버전 서버처럼 target · mapping이 없으면 이전처럼 대기로 둔다', () => {
  const stages = { profiling: 'done', silver: 'done' };
  assert.deepEqual(memberTiles('profiling', stages).map((t) => t.state), ['done', 'done', 'done', 'done', 'next', 'next', 'next']);
});

// 2026-11-27(금) [타겟 확정과 매핑엔진 성공이라는 명확한 성공 기록이 있는데 회원사 화면이 못 따르던 문제]로 시험 추가
test('실버 적재 뒤 타겟 확정 전이면 타겟 설계 칸이 지금 단계이고 제목도 바뀐다', () => {
  const stages = { profiling: 'done', silver: 'done', target: 'now', mapping: 'next' };
  assert.deepEqual(memberTiles('profiling', stages).map((t) => t.state), ['done', 'done', 'done', 'done', 'now', 'next', 'next']);
  assert.equal(memberHeadline('profiling', stages).chip, '진행 중 · 타겟 설계');
});

test('타겟 확정 뒤 매핑 기록이 아직 없으면 AI 매핑 칸이 지금 단계로 보인다', () => {
  const stages = { profiling: 'done', silver: 'done', target: 'done', mapping: 'now' };
  assert.deepEqual(memberTiles('profiling', stages).map((t) => t.state), ['done', 'done', 'done', 'done', 'done', 'now', 'next']);
  assert.equal(memberHeadline('profiling', stages).chip, '진행 중 · AI 매핑');
});

test('매핑엔진이 성공하면 AI 매핑 칸이 완료이고 골드는 대기로 남는다', () => {
  const stages = { profiling: 'done', silver: 'done', target: 'done', mapping: 'done' };
  assert.deepEqual(memberTiles('profiling', stages).map((t) => t.state), ['done', 'done', 'done', 'done', 'done', 'done', 'next']);
  assert.equal(memberHeadline('profiling', stages).chip, '진행 중 · AI 매핑 완료');
  assert.equal(memberProgressText('profiling', stages), '7단계 중 6단계 완료');
});
