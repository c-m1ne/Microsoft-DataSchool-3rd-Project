// 2026-11-30(월) [블루홀 테마를 사이트에 반영해 달라는 요청]으로 테마 선택지 · 색 토큰 빠짐 없음 · 회색 처리 상태 줄 시험 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const theme = read('../src/theme/blueholeTheme.css');
const global = read('../src/styles/global.css');

test('블루홀은 화면 모드 선택지에 있고 저장된 선택이 없으면 기본으로 쓴다', () => {
  const ctx = read('../src/theme/ThemeContext.tsx');
  assert.match(ctx, /'base' \| 'light' \| 'dark' \| 'bluehole'/);
  assert.match(ctx, /\['bluehole', '블루홀'\]/);
  assert.match(ctx, /return 'bluehole';\s*\}/);
  assert.match(ctx, /import '\.\/blueholeTheme\.css'/);
});

test('기본 모드의 전경 · 배경 색 토큰을 블루홀이 모두 다시 정의한다', () => {
  const root = global.split('\n').find((l) => l.startsWith(':root{--f1D1D1F'));
  const names = [...root.matchAll(/--([fb][0-9A-F]{6}):/g)].map((m) => m[1]);
  assert.ok(names.length >= 40);
  const block = theme.split('\n').find((l) => l.startsWith(':root[data-theme="bluehole"]{'));
  for (const n of names) assert.ok(block.includes(`--${n}:`), `${n} 빠짐`);
});

test('상단바는 파랑 + 흰색 MAPS, 처리 상태 줄은 회색으로 고정한다', () => {
  assert.match(theme, /\.app-header\{background:#185A9D !important/);
  assert.match(theme, /\.app-header \.lp-logo span\{color:#FFFFFF !important\}/);
  assert.match(theme, /\[aria-label="처리 상태"\]\{background:#58585D !important\}/);
  const header = read('../src/layout/AppHeader.tsx');
  for (const c of ['app-hdr-chip', 'app-hdr-status', 'app-hdr-badge']) assert.ok(header.includes(c), c);
});
