// 2026-11-28(토) [어느 화면에서든 처리 상태를 보이는 하단바가 선택한 회원사 기준으로 바뀌는지 확인하려고] 하단바 상태 계산 테스트 추가
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processBarState, stageLabel } from '../src/layout/processBarState.mjs';

const TITLES = ['데이터 등록', '브론즈 테이블 적재', '프로파일링', '프로파일링 리뷰', '실버 테이블 적재', 'AI 매핑', '골드 테이블 적재'];
const stage = (state, caption = '') => ({ state, caption });
const snap = (states, over = {}) => ({ stages: states.map((s) => (typeof s === 'string' ? stage(s) : s)), kpi: [], activity: [], todo: { title: '', description: '' }, ...over });
const bar = (input) => processBarState(input, TITLES);

test('프로파일링 · 프로파일링 리뷰 · 실버 적재는 데이터 준비 하나로 부른다', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((i) => stageLabel(i, TITLES)), ['데이터 등록', '브론즈 테이블 적재', '데이터 준비', '데이터 준비', '데이터 준비', 'AI 매핑', '골드 테이블 적재']);
});

test('회원사를 고르지 않았으면 회원사 선택 안내를 보이고 누르면 선택 팝업이 열린다', () => {
  const s = bar({ company: null, snapshot: null });
  assert.equal(s.kind, 'idle');
  assert.equal(s.title, '처리할 회원사를 선택해 주세요');
  assert.equal(s.pick, true);
  assert.equal(s.sub, '');
  assert.equal(s.target, null);
});

test('회원사는 골랐지만 진행 상태를 아직 못 읽었으면 확인 중으로 보인다', () => {
  const s = bar({ company: 'A사', snapshot: null });
  assert.equal(s.kind, 'wait');
  assert.match(s.title, /A사/);
  assert.equal(s.pick, false);
});

test('건 없이 고른 연동 회원사는 회원사 이름만 보이고 두 번째 줄은 비어 있다', () => {
  const s = bar({ company: 'B사', snapshot: null, linked: true });
  assert.equal(s.kind, 'todo');
  assert.match(s.title, /B사/);
  assert.equal(s.sub, '');
});

test('실행 중인 단계가 있으면 그 단계 이름과 실행 문구를 보이고 그 단계로 이동할 수 있다', () => {
  const s = bar({ company: 'A사', snapshot: snap(['done', 'done', stage('run', '컬럼 타입을 추정하고 있어요.'), 'next', 'next', 'next', 'next']) });
  assert.equal(s.kind, 'run');
  assert.equal(s.title, '데이터 준비 실행 중이에요');
  assert.equal(s.sub, '컬럼 타입을 추정하고 있어요.');
  assert.equal(s.target, 2);
});

test('AI 매핑이 실행 중이면 AI 매핑 이름으로 보인다', () => {
  const s = bar({ company: 'A사', snapshot: snap(['done', 'done', 'done', 'done', 'done', 'run', 'next']) });
  assert.equal(s.title, 'AI 매핑 실행 중이에요');
  assert.equal(s.target, 5);
});

test('오류가 난 단계가 있으면 오류로 보이고 그 단계로 이동할 수 있다', () => {
  const s = bar({ company: 'A사', snapshot: snap(['done', stage('err', '파일을 읽지 못했어요.'), 'next', 'next', 'next', 'next', 'next']) });
  assert.equal(s.kind, 'err');
  assert.equal(s.title, '브론즈 테이블 적재 중 문제가 생겼어요');
  assert.equal(s.sub, '파일을 읽지 못했어요.');
  assert.equal(s.target, 1);
});

test('중단 안내가 있으면 그 문구를 우선 쓴다', () => {
  const s = bar({ company: 'A사', snapshot: snap(['done', 'done', 'next', 'next', 'next', 'next', 'next'], { halted: { title: '검증을 멈췄어요', description: '기준을 넘는 오류가 있어요.' } }) });
  assert.equal(s.kind, 'err');
  assert.equal(s.title, '검증을 멈췄어요');
  assert.equal(s.sub, '기준을 넘는 오류가 있어요.');
});

test('실행도 오류도 없고 할 일이 있으면 할 일 문구와 이동 단계를 보인다', () => {
  const s = bar({ company: 'A사', snapshot: snap(['done', 'done', 'done', 'now', 'next', 'next', 'next'], { todo: { title: '프로파일링 리뷰를 확인해 주세요', description: '확인하면 다음 단계로 넘어가요.', targetStage: 3 } }) });
  assert.equal(s.kind, 'todo');
  assert.equal(s.title, '프로파일링 리뷰를 확인해 주세요');
  assert.equal(s.target, 3);
});

test('모든 단계를 마치면 완료로 보인다', () => {
  const s = bar({ company: 'A사', snapshot: snap(['done', 'done', 'done', 'done', 'done', 'done', 'done'], { allDone: { summary: '골드 테이블 적재까지 끝났어요.' } }) });
  assert.equal(s.kind, 'done');
  assert.equal(s.sub, '골드 테이블 적재까지 끝났어요.');
  assert.equal(s.target, null);
});

test('회원사가 바뀌면 같은 계산이 새 회원사의 상태로 바뀐다', () => {
  const running = snap(['done', 'done', stage('run', '분석 중이에요.'), 'next', 'next', 'next', 'next']);
  const erroring = snap(['done', stage('err'), 'next', 'next', 'next', 'next', 'next']);
  assert.equal(bar({ company: 'A사', snapshot: running }).kind, 'run');
  assert.equal(bar({ company: 'B사', snapshot: erroring }).kind, 'err');
  assert.equal(bar({ company: 'C사', snapshot: null }).kind, 'wait');
  assert.equal(bar({ company: null, snapshot: null }).kind, 'idle');
});
