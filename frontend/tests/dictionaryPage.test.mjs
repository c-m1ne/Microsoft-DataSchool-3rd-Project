import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/pages/ai/PublicTermSnapshotPage.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/pages/ai/publicStandards.css', import.meta.url), 'utf8');

test('표준사전은 결정 이력과 같은 PaneFrame 틀을 쓰고 사전 종류 5개를 왼쪽 메뉴로 보여 준다', () => {
  assert.match(page, /<PaneFrame pane=\{<SidePane title="사전 종류"/);
  for (const label of ['표준용어', '표준단어', '표준도메인', '표준코드', '프로젝트표준']) assert.ok(page.includes(`'${label}'`), label);
  assert.match(page, /onClick: \(\) => \{ clear\(\); setCategory\(label\); \}/);
});

test('Dictionary browsing, search and pagination remain available', () => {
  for (const s of ["api.browse(kind, text, number, referenceCategory ? '' : companyId, signal)", 'id="snapshot-term-query"', 'aria-label="공개 표준 검색"', 'void search(submitted, page.page - 1)', 'void search(submitted, page.page + 1)']) assert.ok(page.includes(s), s);
});

test('Dictionary has no agent panel, splitter or agent-only row controls', () => {
  for (const marker of ['AgentSplitLayout', 'dict-agent', 'dict-turns', 'AI Agent', 'setSelected', 'setAnswers', 'function ask(', 'aria-pressed']) assert.ok(!page.includes(marker), marker);
  assert.match(page, /<section className="dict-panel"/);
  assert.match(page, /<td className="dict-term">\{term\.label\}<\/td>/);
  assert.doesNotMatch(css, /\.dict-agent|\.dict-turns/);
});

test('스타일은 모드별 색 토큰만 쓰고 직접 쓴 색이 없다', () => {
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(body), false);
  assert.match(body, /\.dict-btn\.primary\{[^}]*var\(--on-strong\)/);
});

test('MAPS dictionary branding preserves the existing route and category labels', () => {
  const routes = readFileSync(new URL('../src/routes.ts', import.meta.url), 'utf8');
  assert.match(page, /title="맵스사전"/);
  assert.equal((routes.match(/label: '맵스사전'/g) ?? []).length, 2);
  assert.match(routes, /publicTermSnapshot: '\/standard-dictionary'/);
});

test('dictionary catalog uses the same pane for live words, terms and all-customer project standards', () => {
  for (const marker of ["표준용어: 'standard_term'", "표준단어: 'standard_word'", "프로젝트표준: 'project'", '전체 고객사', 'PUBLIC_STATUS[page.publicStatus]', 'term.companyName']) assert.ok(page.includes(marker), marker);
  assert.ok(page.includes('!CATEGORY_KEY[category]'));
});


test('reference domains and codes use a shared read-only catalog', () => {
  for (const marker of ["표준도메인: 'standard_domain'", "표준코드: 'standard_code'", "referenceCategory ? '' : companyId", "term.source === 'reference_standard'"]) assert.ok(page.includes(marker), marker);
});
