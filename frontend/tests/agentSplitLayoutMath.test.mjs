// 2026-11-28(토) [에이전트 창이 좁아지면 깨진다는 요청]으로 최소 너비 계산 시험 추가
import assert from 'node:assert/strict';
import test from 'node:test';
import { agentWidthLimits, clampAgentWidth } from '../src/components/agentSplitLayoutMath.mjs';

test('최소 너비를 따로 주면 그보다 좁아지지 않는다', () => {
  assert.equal(clampAgentWidth(300, 1400, 360), 360);
  assert.equal(clampAgentWidth(300, 1400), 300);
});

test('화면이 좁아도 최대 너비는 최소 너비보다 작아지지 않는다', () => {
  assert.deepEqual(agentWidthLimits(700, 360), { min: 360, max: 360 });
});
