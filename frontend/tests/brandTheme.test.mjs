// 2026-11-28(토) [브랜드 모드를 빼 달라는 요청]으로 브랜드 모드 관련 시험을 지우고 남은 시험의 브랜드 색 확인을 정리
// 2026-11-27(금) [브랜드 모드 추가와 화면 변경이 규칙대로인지 확인하려고] 브랜드 모드 · DQ 결과 표시 · 잠긴 매핑 카드 색 테스트 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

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

// 2026-11-27(금) [브랜드 모드에서 진행된 단계를 연한 오렌지로 보이게 하려고] 완료 카드 · 연결선 · 막대 · 왼쪽 메뉴 선택 막대가 색 토큰을 쓰는지 테스트 추가
test('완료 단계와 왼쪽 메뉴 선택 막대는 모드별 색 토큰을 쓴다', () => {
  const view = readFileSync(new URL('../src/pages/progress/ProgressView.tsx', import.meta.url), 'utf8');
  const rail = readFileSync(new URL('../src/layout/AppRail.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8');
  assert.match(view, /done \? 'var\(--done-soft\)'/);
  assert.match(view, /1\.5px solid var\(--done\)/);
  assert.match(view, /var\(--done-badge\)/);
  assert.match(rail, /active \? 'var\(--mark\)'/);
  assert.match(css, /:root\{--done:var\(--accent\)/);
});

// 2026-11-27(금) [상단 바 브랜드 컬러 · MAPS 로고 마이크로소프트 색 · Fabric 모니터링 링크 요청]으로 관련 테스트 추가
test('로고는 마이크로소프트 색이며 Fabric 모니터링 주소가 기본으로 있다', () => {
  const css = read('../src/styles/global.css');
  const lp = read('../src/pages/landing/landing.css');
  const header = read('../src/layout/AppHeader.tsx');
  const env = read('../src/config/env.ts');
  assert.match(lp, /#F25022.*#7FBA00.*#00A4EF.*#FFB900/s);
  assert.match(header, /<Logo size=\{20\} \/>\s*\)\}/);
  assert.match(env, /\|\| 'https:\/\/app\.fabric\.microsoft\.com\/monitoringhub'/);
});

// 2026-11-27(금) [로고 배경을 옅은 색으로, 분야별 에이전트 자리에 처리 중인 회원사를 두라는 요청]으로 테스트 추가
test('처리 중인 회원사 선택은 상태 줄에 있다', () => {
  const css = read('../src/styles/global.css');
  const header = read('../src/layout/AppHeader.tsx');
  const status = read('../src/layout/StatusBar.tsx');
  assert.doesNotMatch(header, /aria-label=\{selected/);
  assert.match(status, /처리 중인 회원사 \$\{selected\.company\}/);
  assert.doesNotMatch(status, /aria-label="분야별 에이전트"/);
});

// 2026-11-28(토) [브랜드 모드를 빼 달라는 요청]으로 브랜드 모드가 다시 생기지 않는지 확인하는 시험 추가
test('화면 모드는 기본 · 라이트 · 다크 셋뿐이고 브랜드 모드 색은 없다', () => {
  const src = read('../src/theme/ThemeContext.tsx');
  assert.doesNotMatch(src, /'brand'/);
  assert.doesNotMatch(read('../src/styles/global.css'), /data-theme="brand"/);
});
