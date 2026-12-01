// 2026-12-01(화) [기본 · 블루홀 모드를 잠그고 서큘러를 기본으로 해 달라는 요청]으로 기본값 · 모드 종류 시험을 잠금 기준으로 수정하고 잠금 시험 추가
// 2026-11-30(월) [서큘러 모드 요청]으로 서큘러 선택지 · 배경 그림 시험 추가
// 2026-11-30(월) [화면 모드를 블루홀과 기본만 남겨 달라는 요청]으로 라이트 · 다크 · 블루홀(서큘러) 시험을 빼고 두 모드만 확인하도록 수정
// 2026-11-30(월) [블루홀 테마를 사이트에 반영해 달라는 요청]으로 테마 선택지 · 색 토큰 빠짐 없음 · 회색 처리 상태 줄 시험 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const theme = read('../src/theme/blueholeTheme.css');
const global = read('../src/styles/global.css');

test('블루홀은 화면 모드 선택지에 남아 있고(잠김), 저장된 선택이 없으면 서큘러를 쓴다', () => {
  const ctx = read('../src/theme/ThemeContext.tsx');
  assert.match(ctx, /export type ThemeMode = 'base' \| 'bluehole' \| 'circular';/);
  assert.match(ctx, /\['bluehole', '블루홀'\]/);
  assert.match(ctx, /return 'circular';\s*\}/);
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

// 2026-11-30(월) [서버 연결 칩 라운딩 제거 · 계정 창 이메일 줄 바꿈 · 컬럼 상세 박스 높이 요청]으로 시험 추가
test('서버 연결 칩은 둥글지 않고, 계정 창은 이메일을 줄 바꿈하지 않으며, 컬럼 상세 박스는 목록 높이만큼 늘어난다', () => {
  assert.match(theme, /\.app-hdr-status\{background:#FFFFFF;border-radius:2px/);
  const header = read('../src/layout/AppHeader.tsx');
  assert.match(header, /width: 'max-content', minWidth: 264/);
  assert.match(header, /whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' \}\} title=\{session\.email/);
  assert.match(read('../src/pages/profiling/ProfileReviewBoard.tsx'), /1\.65fr\) minmax\(0, 1fr\)', gap: 16, alignItems: 'stretch'/);
});

// 2026-11-30(월) [업로드 중 표시를 데이터 업로드 제목 오른쪽으로 옮겨 달라는 요청]으로 시험 추가
test('요청사의 업로드 중 칩은 상단바가 아니라 단계 화면 제목 줄에 있다', () => {
  assert.doesNotMatch(read('../src/layout/AppHeader.tsx'), /uploadCompany/);
  const frame = read('../src/layout/StageFrame.tsx');
  assert.match(frame, /session\?\.role === 'requester' && uploadCompany/);
  assert.match(frame, /<span style=\{\{ color: 'var\(--f6E6E73\)' \}\}>업로드 중<\/span>/);
});

// 2026-11-30(월) [랜딩 페이지에도 블루홀 모드를 만들어 달라는 요청]으로 시험 추가
test('랜딩은 로그인 옆 톱니로 기본 · 블루홀을 고르고, 블루홀이면 파란 메뉴 막대를 쓴다', () => {
  const ctx = read('../src/theme/ThemeContext.tsx');
  assert.match(ctx, /LANDING_THEME_OPTIONS[\s\S]*\['base', '기본'\][\s\S]*\['bluehole', '블루홀'\]/);
  assert.match(ctx, /import '\.\/blueholeLandingTheme\.css'/);
  const layout = read('../src/pages/landing/LandingLayout.tsx');
  assert.match(layout, /<ModeGear \/>\s*<button type="button" className="lp-navbtn"/);
  assert.match(layout, /LANDING_THEME_OPTIONS\.map/);
  const land = read('../src/theme/blueholeLandingTheme.css');
  assert.match(land, /\.lp-nav\{background:#185A9D/);
  assert.match(land, /\.lp-nav \.lp-logo span\{color:#FFFFFF\}/);
  assert.match(read('../src/pages/landing/HeroBackground.tsx'), /--lp-trail/);
});

// 2026-11-30(월) [서큘러 모드 요청]으로 모드 세 가지(블루홀 · 서큘러 · 기본)만 허용하도록 시험 수정
test('화면 모드는 블루홀 · 서큘러 · 기본 세 가지뿐이다', () => {
  const code = (path) => read(path).split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
  const ctx = code('../src/theme/ThemeContext.tsx');
  assert.doesNotMatch(ctx, /'light'|'dark'|bluehole-circular|data-depth/);
  assert.doesNotMatch(global, /data-theme="(light|dark)"/);
  assert.match(ctx, /\(t === 'base' \|\| t === 'bluehole' \|\| t === 'circular'\) && !isThemeLocked\(t\)\) return t;/);
  assert.doesNotMatch(code('../src/layout/AppShell.tsx'), /data-depth|ApiInspector/);
});

test('서큘러는 블루홀 색 위에 배경 그림만 덮고 랜딩 · 로그인 · 앱 배경에 쓴다', () => {
  const ctx = read('../src/theme/ThemeContext.tsx');
  assert.match(ctx, /\['circular', '서큘러'\]/);
  assert.match(ctx, /setAttribute\('data-theme', 'bluehole'\)/);
  assert.match(ctx, /setAttribute\('data-circular', ''\)/);
  assert.match(ctx, /import '\.\/circularTheme\.css'/);
  const css = read('../src/theme/circularTheme.css');
  assert.match(css, /\.lp-hero,:root\[data-circular\] \.l6-bgwrap\{background:url\('\.\/circular\/hero\.jpg'\)/);
  assert.match(css, /\.maps-app-root\{background:url\('\.\/circular\/app\.jpg'\)/);
  assert.match(read('../src/layout/AppShell.tsx'), /'maps-app-root maps-sq'/);
});

// 2026-11-30(월) [블루홀 · 서큘러 로그인 화면 MAPS 흰색 요청]으로 시험 추가
test('블루홀 · 서큘러 모드에서 로그인 화면 왼쪽 위 MAPS는 흰색이다', () => {
  const css = read('../src/theme/blueholeLandingTheme.css');
  assert.match(css, /:root\[data-theme="bluehole"\] \.l6-root \.lp-logo span\{color:#FFFFFF/);
});

// 2026-11-30(월) [프로파일링 · DQ 요약 칸 이모티콘을 선 아이콘으로 바꿔 달라는 요청]으로 시험 추가
test('프로파일링 · DQ 요약 칸은 이모티콘 대신 연한 파랑 원 + 선 아이콘(BadgeIcon)을 쓴다', () => {
  const icon = read('../src/components/BadgeIcon.tsx');
  assert.match(icon, /borderRadius: '50%', background: 'var\(--bF2F2F4\)'/);
  assert.match(icon, /stroke="var\(--f1D1D1F\)"/);
  for (const f of ['../src/pages/profiling/ProfileReviewBoard.tsx', '../src/pages/dq/DqResultBoard.tsx']) {
    const src = read(f);
    assert.match(src, /<BadgeIcon name=\{icon\} \/>/);
    assert.doesNotMatch(src, /icon="[^a-z]/);
  }
});

// 2026-11-30(월) [상단바 MAPS 왼쪽 이모티콘을 지워 달라는 요청]으로 시험 수정
test('상단바 MAPS 홈 버튼 앞에는 이모티콘(빙하 마크) 이미지를 두지 않는다', () => {
  const header = read('../src/layout/AppHeader.tsx');
  assert.doesNotMatch(header, /agent-mark\.png/);
  assert.match(header, /aria-label="MAPS 홈"[\s\S]*?<Logo size=\{20\} \/>/);
});

// 2026-11-30(월) [서버 연결됨을 개인정보 가림 옆으로 옮겨 달라는 요청]으로 시험 추가
test('서버 연결됨은 관리자는 하단 상태 바(개인정보 가림 옆), 요청사는 상단바에 둔다', () => {
  const bar = read('../src/layout/StatusBar.tsx');
  assert.match(bar, /aria-label="연결 상태"[\s\S]*?BAR_NET_COLOR\[conn\.net\][\s\S]*?className="maps-bar-mask"/);
  const header = read('../src/layout/AppHeader.tsx');
  assert.match(header, /\{isRequester && \(\s*<span role="status" aria-label="연결 상태"/);
});

// 2026-11-30(월) [서큘러 랜딩에 붓으로 그리는 이펙트(2안) 요청]으로 시험 추가
test('서큘러 랜딩은 다발 없는 바탕 위에 붓질 마스크로 곡선 다발을 드러낸다', () => {
  const home = read('../src/pages/landing/LandingHome.tsx');
  assert.match(home, /theme === 'circular'/);
  assert.match(home, /\{brush && <BrushHero \/>\}/);
  const hero = read('../src/pages/landing/BrushHero.tsx');
  assert.match(hero, /<mask id="maps-brush-tr"/);
  assert.match(hero, /<mask id="maps-brush-br"/);
  assert.match(hero, /mask="url\(#maps-brush-br\)"/);
  const css = read('../src/theme/circularTheme.css');
  assert.match(css, /\.lp-hero\.main\.lp-brush\{background-image:url\('\.\/circular\/hero-base\.jpg'\)\}/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.maps-brush path\{animation:none!important/);
});

test('붓질 좌표는 위쪽 다발 5줄, 아래쪽 다발 9줄이다(아래쪽 끝 2줄이 맨 아래 빨간 선을 덮는다)', () => {
  const src = read('../src/pages/landing/brushStrokes.ts');
  const tr = src.split('export const BR_STROKES')[0].match(/d: 'M/g) ?? [];
  const br = src.split('export const BR_STROKES')[1].match(/d: 'M/g) ?? [];
  assert.equal(tr.length, 5);
  assert.equal(br.length, 9);
});

test('기본 · 블루홀은 지우지 않고 잠그며, 잠긴 모드는 저장된 값이어도 쓰지 않고 고를 수도 없다', () => {
  const ctx = read('../src/theme/ThemeContext.tsx');
  assert.match(ctx, /LOCKED_THEMES: ReadonlyArray<ThemeMode> = \['base', 'bluehole'\]/);
  assert.match(ctx, /if \(isThemeLocked\(t\)\) return;/);
  for (const path of ['../src/layout/AppHeader.tsx', '../src/pages/landing/LandingLayout.tsx']) {
    assert.match(read(path), /disabled=\{[^}]*[lL]ocked/, path);
  }
});
