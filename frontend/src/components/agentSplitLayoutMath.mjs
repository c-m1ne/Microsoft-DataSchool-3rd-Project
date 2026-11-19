// Keep the main editor usable while allowing the assistant pane to be resized.
export const MIN_AGENT_WIDTH = 290;
export const MAX_AGENT_WIDTH = 680;
export const MIN_EDITOR_WIDTH = 560;
export const DIVIDER_SPACE = 28;

export function agentWidthLimits(containerWidth) {
  const available = Number.isFinite(containerWidth) ? containerWidth : 0;
  return {
    min: MIN_AGENT_WIDTH,
    max: Math.max(MIN_AGENT_WIDTH, Math.min(MAX_AGENT_WIDTH, available - MIN_EDITOR_WIDTH - DIVIDER_SPACE)),
  };
}

export function clampAgentWidth(requestedWidth, containerWidth) {
  const { min, max } = agentWidthLimits(containerWidth);
  const requested = Number.isFinite(requestedWidth) ? requestedWidth : min;
  return Math.round(Math.min(max, Math.max(min, requested)));
}
