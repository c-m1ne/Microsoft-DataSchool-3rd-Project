// 2026-11-27(금) [브랜드 모드 추가와 화면 변경이 규칙대로인지 확인하려고] 브랜드 모드 · DQ 결과 표시 · 잠긴 매핑 카드 색 테스트 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('화면 모드에 브랜드가 있고 저장된 값으로 복원된다', () => {
  const src = read('../src/theme/ThemeContext.tsx');
  assert.match(src, /\['brand', '브랜드'\]/);
  assert.match(src, /t === 'brand'/);
});

test('브랜드 모드는 오렌지 하나와 회색 · 흰색만 쓴다', () => {
  const css = read('../src/styles/global.css');
  const block = css.match(/:root\[data-theme="brand"\]\{([^}]*)\}/)?.[1] ?? '';
  assert.match(block, /--b1D1D1F:#C74634/);
  assert.match(block, /--success:#48484A/);
  const hexes = [...block.matchAll(/#[0-9A-Fa-f]{6}/g)].map((m) => m[0].toUpperCase());
  assert.deepEqual([...new Set(hexes)].sort(), ['#48484A', '#C74634', '#F2F2F4', '#FFFFFF'].sort());
});

test('실버 테이블 적재 화면은 DQ 검사 결과를 버튼 없이 바로 보여준다', () => {
  const src = read('../src/pages/silver/SilverLoadPage.tsx');
  assert.doesNotMatch(src, />\s*\{?[^<]*DQ 검사 결과 보기/);
  assert.doesNotMatch(src, /setView/);
  assert.match(src, /<DqCheckView \/>/);
});

test('잠긴 AI 매핑 카드는 빨강 대신 회색을 쓴다', () => {
  const src = read('../src/pages/progress/ProgressView.tsx');
  assert.doesNotMatch(src, /red \? 'var\(--danger/);
  assert.match(src, /red \? 'var\(--bF2F2F4\)'/);
});
