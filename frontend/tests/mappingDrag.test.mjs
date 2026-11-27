// 2026-11-27(금) [원본 컬럼을 끌어 타겟에 놓아 매핑하는 기능 추가]로 끌기 연결과 선 스타일 확인 테스트 추가
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const panel = readFileSync(new URL('../src/pages/mapping/MappingLedgerReviewPanel.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/pages/mapping/mappingWebPreview.css', import.meta.url), 'utf8');

test('원본을 타겟에 놓으면 해당 원본과 타겟이 채워진 결정 팝업이 열린다', () => {
  assert.match(panel, /draggable=\{!busy && !d\}/);
  assert.match(panel, /onDrop=\{e=>\{[\s\S]*?setReview\(\{sourceId,target:l\.target,intent:'approve'\}\)/);
});

test('AI 추천은 연한 점선, 연결한 매핑은 검정 실선이다', () => {
  assert.match(panel, /l\.decision\?'am-link-line connected':'am-link-line suggested'/);
  assert.match(css, /\.am-link-line\.suggested \{[^}]*stroke-dasharray/);
  assert.match(css, /\.am-link-line\.connected \{[^}]*var\(--f1D1D1F\)/);
  assert.doesNotMatch(css.match(/\.am-link-line\.connected \{[^}]*\}/)[0], /dasharray/);
});
