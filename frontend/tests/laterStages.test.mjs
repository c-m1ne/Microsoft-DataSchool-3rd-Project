// 2026-11-29(일) [하단바가 타겟 모델 설계 · AI 매핑 · 골드 적재 단계의 할 일을 보이게 해 달라는 요청]으로 실버 적재 이후 단계 문구가 순서대로 나오는지 확인하려고 시험 추가
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyLaterStages, mergeGold, mergeMapping } from '../src/data/laterStages.mjs';
import { processBarState } from '../src/layout/processBarState.mjs';

const TITLES = ['데이터 등록', '브론즈 테이블 적재', '프로파일링', '프로파일링 리뷰', '실버 테이블 적재', 'AI 매핑', '골드 테이블 적재'];
const ROUTE = '/ai-target-design';
const fresh = () => ['done', 'done', 'done', 'done', 'done', 'next', 'next'].map((state) => ({ state, big: '—', unit: '', caption: '' }));
const run = (input) => {
  const stages = fresh();
  const todo = applyLaterStages(stages, input, ROUTE);
  return { stages, todo };
};

test('타겟이 확정되지 않았으면 타겟 모델 설계를 진행하라고 안내하고 그 화면으로 보낸다', () => {
  const { stages, todo } = run({ target: 'none' });
  assert.equal(todo.title, '타겟 모델 설계를 진행해 주세요');
  assert.equal(todo.targetRoute, ROUTE);
  assert.equal(stages[5].state, 'next');
});

test('타겟이 확정됐고 매핑 실행 기록이 없으면 AI 매핑을 진행하라고 안내한다', () => {
  const { stages, todo } = run({ target: 'confirmed', mapping: { tone: 'next', text: '' } });
  assert.equal(todo.title, 'AI 매핑을 진행해 주세요');
  assert.equal(todo.targetStage, 5);
  assert.equal(stages[5].state, 'now');
});

test('매핑엔진이 실행 중이면 AI 매핑 실행 중이라고 하고 단계를 진행 중으로 둔다', () => {
  const { stages, todo } = run({ target: 'confirmed', mapping: { tone: 'run', text: '매핑엔진 실행 중' } });
  assert.equal(todo.title, 'AI 매핑 실행 중이에요');
  assert.equal(stages[5].state, 'run');
});

test('매핑엔진이 실패하면 AI 매핑 오류로 보이고 하단바가 오류로 잡는다', () => {
  const { stages, todo } = run({ target: 'confirmed', mapping: { tone: 'err', text: '매핑엔진 실행 실패' } });
  assert.equal(stages[5].state, 'err');
  const bar = processBarState({ company: 'A사', snapshot: { stages, kpi: [], activity: [], todo } }, TITLES);
  assert.equal(bar.kind, 'err');
  assert.equal(bar.title, 'AI 매핑 중 문제가 생겼어요');
});

test('AI 매핑이 끝나고 골드 적재 전이면 골드 적재를 시작하라고 안내한다', () => {
  const { stages, todo } = run({ target: 'confirmed', mapping: { tone: 'done', text: '' }, gold: { phase: 'ready', text: '' } });
  assert.equal(stages[5].state, 'done');
  assert.equal(stages[6].state, 'now');
  assert.equal(todo.title, '골드 적재를 시작해 주세요');
});

test('골드 적재가 돌고 있으면 실행 중이라고 하고 끝나면 결과 확인 안내를 한다', () => {
  const running = run({ target: 'confirmed', mapping: { tone: 'done', text: '' }, gold: { phase: 'run', text: '골드 테이블에 적재하는 중이에요.' } });
  assert.equal(running.stages[6].state, 'run');
  assert.equal(running.todo.title, '골드 적재 실행 중이에요');
  const done = run({ target: 'confirmed', mapping: { tone: 'done', text: '' }, gold: { phase: 'done', text: '골드 테이블 적재가 끝났어요.' } });
  assert.equal(done.stages[6].state, 'done');
  assert.equal(done.todo.title, '골드 적재를 마쳤어요');
});

test('읽지 못한 값이 있으면 뒤 단계로 건너뛰지 않고 기본 문구로 둔다', () => {
  assert.equal(run(undefined).todo, undefined);
  assert.equal(run({}).todo, undefined);
  assert.equal(run({ target: 'confirmed' }).todo, undefined);
  const noGold = run({ target: 'confirmed', mapping: { tone: 'done', text: '' } });
  assert.equal(noGold.todo, undefined);
  assert.equal(noGold.stages[6].state, 'next');
});

test('하단바는 타겟 모델 설계 안내에서 경로를 돌려준다', () => {
  const { stages, todo } = run({ target: 'none' });
  const bar = processBarState({ company: 'A사', snapshot: { stages, kpi: [], activity: [], todo } }, TITLES);
  assert.equal(bar.kind, 'todo');
  assert.equal(bar.title, '타겟 모델 설계를 진행해 주세요');
  assert.equal(bar.route, ROUTE);
  assert.equal(bar.target, null);
});

test('프로파일링이나 실버 적재가 진행 중이면 하단바는 그 단계 문구를 보이고 타겟 문구는 나오지 않는다', () => {
  const stages = ['done', 'done', { state: 'run', caption: '프로파일링 중이에요' }, 'next', 'next', 'next', 'next'].map((s) => (typeof s === 'string' ? { state: s, caption: '' } : s));
  const bar = processBarState({ company: 'A사', snapshot: { stages, kpi: [], activity: [], todo: { title: '프로파일링 단계를 실행하고 있어요', description: '' } } }, TITLES);
  assert.equal(bar.kind, 'run');
  assert.equal(bar.title, '데이터 준비 실행 중이에요');
  const silver = ['done', 'done', 'done', 'done', { state: 'now', caption: '승인을 기다려요' }, 'next', 'next'].map((s) => (typeof s === 'string' ? { state: s, caption: '' } : s));
  const bar2 = processBarState({ company: 'A사', snapshot: { stages: silver, kpi: [], activity: [], todo: { title: '실버 테이블 적재에서 파일을 승인해 주세요', description: '' } } }, TITLES);
  assert.equal(bar2.title, '실버 테이블 적재에서 파일을 승인해 주세요');
});

test('원본 파일별 매핑 상태는 오류 → 실행 중 → 남은 일 → 모두 끝남 순으로 하나로 합친다', () => {
  const done = { tone: 'done', text: '' };
  assert.equal(mergeMapping([]), undefined);
  assert.equal(mergeMapping([done, { tone: 'err', text: '실패' }]).tone, 'err');
  assert.equal(mergeMapping([done, { tone: 'run', text: '실행 중' }]).tone, 'run');
  assert.equal(mergeMapping([done, { tone: 'next', text: '' }]).tone, 'next');
  assert.equal(mergeMapping([done, done]).tone, 'done');
});

test('원본 파일별 골드 적재 상태는 읽지 못한 파일이 있으면 합치지 않고 하나라도 남으면 시작 전으로 본다', () => {
  const done = { phase: 'done', text: '끝' };
  assert.equal(mergeGold([done, undefined]), undefined);
  assert.equal(mergeGold([done, { phase: 'ready', text: '' }]).phase, 'ready');
  assert.equal(mergeGold([done, { phase: 'run', text: '' }]).phase, 'run');
  assert.equal(mergeGold([done, { phase: 'err', text: '' }]).phase, 'err');
  assert.equal(mergeGold([done, done]).phase, 'done');
});

// 2026-11-29(일) [뒤 단계 읽기가 느려도 진행 현황이 막히지 않게 했는지 확인하려고] 읽기 대기 제한 시험 추가
import { createLaterReader } from '../src/data/laterReader.mjs';

test('returns the cached value while a refresh is pending and uses the completed value', { timeout: 2000 }, async (t) => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);

  const read = createLaterReader({ ttlMs: 100, waitMs: 20 });

  assert.equal(await read('a', () => Promise.resolve('first')), 'first');

  now += 101;

  let complete;
  const pending = new Promise((resolve) => {
    complete = resolve;
  });

  let refreshCalls = 0;
  const slow = () => {
    refreshCalls += 1;
    return pending;
  };

  assert.equal(await read('a', slow), 'first');
  assert.equal(refreshCalls, 1);

  complete('new');
  await pending;

  assert.equal(await read('a', () => {
    assert.fail('Refresh must not run before TTL expires');
  }), 'new');

  now += 100;

  assert.equal(
    await read('a', () => Promise.resolve('refreshed')),
    'refreshed'
  );
});

test('처음부터 느리면 값 없이 돌려주고 읽기가 실패해도 오류를 던지지 않는다', async () => {
  const read = createLaterReader({ ttlMs: 1000, waitMs: 10 });
  assert.equal(await read('b', () => new Promise((resolve) => setTimeout(() => resolve('late'), 50))), undefined);
  assert.equal(await createLaterReader()('c', () => Promise.reject(new Error('x'))), undefined);
});
