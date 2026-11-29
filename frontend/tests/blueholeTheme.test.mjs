// 2026-11-30(월) [블루홀 테마를 사이트에 반영해 달라는 요청]으로 테마 선택지 · 색 토큰 빠짐 없음 · 회색 처리 상태 줄 시험 추가
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const theme = read('../src/theme/blueholeTheme.css');
const global = read('../src/styles/global.css');
const circ = read('../src/theme/blueholeCircularTheme.css');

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

// 2026-11-30(월) [단계가 깊어질수록 블루홀 색이 진해지게 해 달라는 요청]으로 수심 단계 색 시험 추가
test('작업 영역 7단계마다 색 블록이 있고 상단바만 바뀐다(처리 상태 줄은 그대로 회색)', () => {
  for (let n = 1; n <= 7; n++) {
    assert.match(circ, new RegExp(`\\[data-depth="${n}"\\]\\{`), `${n}단계 색 빠짐`);
    assert.match(circ, new RegExp(`\\[data-depth="${n}"\\] \\.app-header\\{background:#[0-9A-F]{6} !important`), `${n}단계 상단바 빠짐`);
  }
  assert.doesNotMatch(circ, /data-depth[^{]*\{[^}]*58585D/);
  assert.match(circ, /\[data-depth="1"\] \.app-header\{background:#3E92D6/);
  assert.match(circ, /\[data-depth="7"\] \.app-header\{background:#061F42/);
});

test('5단계부터는 글자를 밝게 바꾸고 1~4단계는 어두운 글자를 그대로 쓴다', () => {
  const block = (n) => circ.split('\n').find((l) => l.startsWith(`:root[data-theme="bluehole"][data-depth-theme] [data-depth="${n}"]{`));
  assert.match(block(4), /^(?!.*--f1D1D1F)/);
  for (const n of [5, 6, 7]) assert.match(block(n), /--f1D1D1F:#FFFFFF.*color-scheme:dark/);
});

test('단계 번호는 작업 영역 항목 순서이고 셸이 data-depth로 내려 준다', () => {
  assert.match(read('../src/layout/workArea.ts'), /export function workDepth/);
  assert.match(read('../src/layout/AppShell.tsx'), /data-depth=\{depth \|\| undefined\}/);
  assert.match(read('../src/layout/WorkAreaPane.tsx'), /수심 \{depth\} \/ \{WORK_ITEMS\.length\}/);
});

// 2026-11-30(월) [어두운 단계에서 박스 구분과 글자 읽기가 어렵다는 피드백]으로 카드를 바탕보다 밝게 하고 에이전트 이름을 흰색으로 하는 시험 추가
test('어두운 단계(5~7)는 카드가 바탕보다 밝고 테두리가 또렷하며, 에이전트 MAPS 글자는 흰색이다', () => {
  const lum = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).reduce((a, v) => a + v, 0);
  for (const n of [5, 6, 7]) {
    const b = circ.split('\n').find((l) => l.startsWith(`:root[data-theme="bluehole"][data-depth-theme] [data-depth="${n}"]{`));
    const page = b.match(/--bF5F5F7:(#[0-9A-F]{6})/)[1];
    const card = b.match(/--bFFFFFF:(#[0-9A-F]{6})/)[1];
    const line = b.match(/--bE5E5EA:(#[0-9A-F]{6})/)[1];
    assert.ok(lum(card) > lum(page), `${n}단계 카드가 바탕보다 밝아야 함`);
    assert.ok(lum(line) > lum(card), `${n}단계 테두리가 카드보다 밝아야 함`);
  }
  assert.match(theme, /\.maps-agent-wordmark i\{color:#FFFFFF !important\}/);
  assert.match(circ, /::placeholder\{color:#C4D9EF/);
});

// 2026-11-30(월) [블루홀은 그대로 두고 단계가 깊어질수록 진해지는 모드를 하나 더 달라는 요청]으로 블루홀(서큘러) 모드 시험 추가
test('블루홀(서큘러)는 블루홀 위에 data-depth-theme를 켜는 별도 모드이고, 블루홀 파일에는 단계 색이 없다', () => {
  const ctx = read('../src/theme/ThemeContext.tsx');
  assert.match(ctx, /\['bluehole-circular', '블루홀\(서큘러\)'\]/);
  assert.match(ctx, /applied === 'bluehole-circular' \? 'bluehole' : applied/);
  assert.match(ctx, /setAttribute\('data-depth-theme', ''\)/);
  assert.match(ctx, /import '\.\/blueholeCircularTheme\.css'/);
  assert.doesNotMatch(theme, /data-depth/);
  for (const line of circ.split('\n').filter((l) => l.startsWith(':root'))) assert.ok(line.startsWith(':root[data-theme="bluehole"][data-depth-theme]'), line.slice(0, 60));
  assert.ok(THEME_ORDER_OK(ctx));
});
function THEME_ORDER_OK(ctx) {
  return ctx.indexOf("['bluehole', '블루홀']") < ctx.indexOf("['bluehole-circular'");
}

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
test('랜딩은 로그인 옆 톱니로 기본 · 블루홀 · 블루홀(서큘러)를 고르고, 블루홀이면 파란 메뉴 막대를 쓴다', () => {
  const ctx = read('../src/theme/ThemeContext.tsx');
  assert.match(ctx, /LANDING_THEME_OPTIONS[\s\S]*\['base', '기본'\][\s\S]*\['bluehole', '블루홀'\][\s\S]*\['bluehole-circular', '블루홀\(서큘러\)'\]/);
  assert.match(ctx, /const beforeLogin = theme === 'bluehole' \|\| theme === 'bluehole-circular' \? theme : 'base'/);
  assert.match(ctx, /import '\.\/blueholeLandingTheme\.css'/);
  const layout = read('../src/pages/landing/LandingLayout.tsx');
  assert.match(layout, /<ModeGear \/>\s*<button type="button" className="lp-navbtn"/);
  assert.match(layout, /LANDING_THEME_OPTIONS\.map/);
  const land = read('../src/theme/blueholeLandingTheme.css');
  assert.match(land, /\.lp-nav\{background:#185A9D/);
  assert.match(land, /\.lp-nav \.lp-logo span\{color:#FFFFFF\}/);
  assert.match(read('../src/pages/landing/HeroBackground.tsx'), /--lp-trail/);
});
