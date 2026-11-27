// Keep the main editor usable while allowing the assistant pane to be resized.
export const MIN_AGENT_WIDTH = 290;
export const MAX_AGENT_WIDTH = 680;
export const MIN_EDITOR_WIDTH = 560;
export const DIVIDER_SPACE = 28;

// 2026-11-28(토) [에이전트 창이 좁아지면 머리줄이 깨진다는 요청]으로 화면마다 최소 너비를 정할 수 있게 minWidth 인자 추가
export function agentWidthLimits(containerWidth, minWidth = MIN_AGENT_WIDTH) {
  const available = Number.isFinite(containerWidth) ? containerWidth : 0;
  return {
    min: minWidth,
    max: Math.max(minWidth, Math.min(MAX_AGENT_WIDTH, available - MIN_EDITOR_WIDTH - DIVIDER_SPACE)),
  };
}

export function clampAgentWidth(requestedWidth, containerWidth, minWidth = MIN_AGENT_WIDTH) {
  const { min, max } = agentWidthLimits(containerWidth, minWidth);
  const requested = Number.isFinite(requestedWidth) ? requestedWidth : min;
  return Math.round(Math.min(max, Math.max(min, requested)));
}
