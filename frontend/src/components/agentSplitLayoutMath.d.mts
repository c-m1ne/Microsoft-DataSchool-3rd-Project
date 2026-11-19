export declare const MIN_AGENT_WIDTH: number;
export declare const MAX_AGENT_WIDTH: number;
export declare const MIN_EDITOR_WIDTH: number;
export declare const DIVIDER_SPACE: number;
export declare function agentWidthLimits(containerWidth: number): { min: number; max: number };
export declare function clampAgentWidth(requestedWidth: number, containerWidth: number): number;
