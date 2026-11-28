// 2026-11-28(토) [처리할 일 바를 모든 화면의 하단바로 옮기는 개편]으로 하단바에 보일 상태(안내 · 실행 중 · 오류) 계산 테스트 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const code = ts.transpileModule(readFileSync(new URL('../src/layout/barStatus.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
new Function('exports', 'require', 'module', code)(mod.exports, () => null, mod);
const { barStatus } = mod.exports;

const TITLES = ['데이터 등록', '브론즈 테이블 적재', '프로파일링', '프로파일링 리뷰', '실버 테이블 적재', 'AI 매핑', '골드 테이블 적재'];
const stage = (state, caption = '') => ({ state, big: '—', unit: '', caption });
const snap = (states, over = {}) => ({ stages: states.map((s) => stage(s)), kpi: [], activity: [], todo: { title: '할 일', description: '설명' }, ...over });
const run = (snapshot, over = {}) => barStatus({ company: 'A사', linkedOnly: false, snapshot, stageTitles: TITLES, ...over });

test('회원사를 고르기 전에는 선택 안내만 보인다', () => {
  const s = run(null, { company: null });
  assert.equal(s.kind, 'idle');
  assert.equal(s.title, '처리할 회원사를 선택해 주세요');
  assert.equal(s.sub, '파일을 업로드한 회원사를 위 버튼으로 골라요.');
});

test('연동 회원사만 고른 상태는 안내 문구를 보여 준다', () => {
  const s = run(null, { linkedOnly: true });
  assert.equal(s.kind, 'idle');
  assert.match(s.title, /A사은\(는\) 시스템 연동 회원사예요/);
});

test('진행 상황을 읽기 전에는 확인 중 문구를 보여 준다', () => {
  assert.equal(run(null).title, 'A사 건의 진행 상황을 확인하고 있어요');
});

test('실행 중인 단계가 있으면 run이고 단계 이름이 제목에 들어간다', () => {
  const s = run(snap(['done', 'done', 'run', 'next', 'next', 'next', 'next']));
  assert.equal(s.kind, 'run');
  assert.equal(s.title, '프로파일링 단계를 실행하고 있어요');
});

test('실행 중 설명은 지금 할 일이 같은 제목이면 그 설명을 쓰고, 아니면 단계 설명을 쓴다', () => {
  const same = run(snap(['done', 'done', 'run', 'next', 'next', 'next', 'next'], { todo: { title: '프로파일링 단계를 실행하고 있어요', description: '검사가 끝나면 이어져요' } }));
  assert.equal(same.sub, '검사가 끝나면 이어져요');
  const other = run({ ...snap(['done', 'done', 'done', 'done', 'done', 'run', 'next']), stages: ['done', 'done', 'done', 'done', 'done', 'run', 'next'].map((x, i) => stage(x, i === 5 ? '매핑 후보를 찾고 있어요' : '')) });
  assert.equal(other.title, 'AI 매핑 단계를 실행하고 있어요');
  assert.equal(other.sub, '매핑 후보를 찾고 있어요');
});

test('중단됐거나 실패한 단계는 err이다', () => {
  assert.equal(run(snap(['done', 'err', 'next', 'next', 'next', 'next', 'next'])).kind, 'err');
  const h = run(snap(['done', 'done', 'next', 'next', 'next', 'next', 'next'], { halted: { title: '멈췄어요', description: '다시 시작해 주세요' } }));
  assert.equal(h.kind, 'err');
  assert.equal(h.title, '멈췄어요');
});

test('실행 중이 아니면 지금 할 일을 안내하고, 바로 가기가 있으면 cta를 준다', () => {
  const s = run(snap(['done', 'done', 'now', 'next', 'next', 'next', 'next'], { todo: { title: '프로파일링을 시작해 주세요', description: '버튼으로 시작해요', ctaLabel: '프로파일링 열기', targetStage: 2 } }));
  assert.equal(s.kind, 'idle');
  assert.equal(s.title, '프로파일링을 시작해 주세요');
  assert.deepEqual(s.cta, { label: '프로파일링 열기', stage: 2 });
  assert.equal(run(snap(['done', 'now', 'next', 'next', 'next', 'next', 'next'])).cta, undefined);
});

test('모든 단계를 마치면 완료 안내를 보여 준다', () => {
  const s = run(snap(['done', 'done', 'done', 'done', 'done', 'done', 'done'], { allDone: { summary: '모두 적재했어요' } }));
  assert.equal(s.kind, 'idle');
  assert.equal(s.title, '마이그레이션을 모두 마쳤어요');
  assert.equal(s.sub, '모두 적재했어요');
});
