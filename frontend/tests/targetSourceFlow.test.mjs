import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = name => readFileSync(new URL('../src/pages/aiLocal/' + name, import.meta.url), 'utf8');
const screen = read('AiLocalScreens.tsx');
const picker = read('BronzeSourcePicker.tsx');
const multi = read('MultiSourceTargetDesign.tsx');
const styles = read('targetSourceFlow.css');

test('same-target selection is shown only for an editable pending design with another source', () => {
  assert.ok(screen.includes('additionalFiles.length > 0 && hasPendingDesign && !viewOnly'));
  assert.ok(screen.includes('에도 이 타겟테이블을 사용할까요?'));
  assert.ok(screen.includes('<option value="">현재 원본만 사용</option>'));
  assert.ok(screen.includes('delete body.tableSources;'));
});

test('join design opens from the source picker with the active source preselected', () => {
  assert.ok(!screen.includes('여러 원본으로 타겟 1개 설계'));
  assert.ok(screen.includes('onConnectSources={() => setMultiSourceDesign(true)}'));
  assert.ok(screen.includes('initialFileId={flow.bronze?.fileId}'));
  assert.ok(picker.includes('canConnectSources &&'));
  assert.ok(multi.includes('setSelected([initialFileId])'));
  assert.ok(multi.includes('selected.length < 2'));
});

test('source controls use existing stage color tokens and rounded sizing', () => {
  // 2026-11-30(월) [소스 카드와 파일 박스 라운딩을 지우라는 요청]으로 둥근 모서리 확인을 제거
  assert.ok(!styles.includes('border-radius: 20px'));
  assert.ok(styles.includes('border-radius: 12px'));
  assert.ok(styles.includes('min-height: 44px'));
  assert.ok(styles.includes('var(--b1D1D1F)'));
  assert.ok(screen.includes('className="target-source-select"'));
});
