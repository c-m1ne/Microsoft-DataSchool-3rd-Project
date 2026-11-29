import type { StageInfo, TodoInfo } from './types';

export interface LaterInput {
  /** none: 타겟 미확정, confirmed: 확정. 읽지 못했으면 undefined */
  target?: 'none' | 'confirmed';
  /** 매핑엔진 실행 상태. 읽지 못했으면 undefined */
  mapping?: { tone: 'next' | 'now' | 'run' | 'err' | 'done'; text: string };
  /** 골드 적재 상태. 읽지 못했으면 undefined */
  gold?: { phase: 'ready' | 'run' | 'err' | 'done'; text: string };
}
export declare function applyLaterStages(stages: StageInfo[], input: LaterInput | undefined, targetRoute: string): TodoInfo | undefined;
export declare function mergeMapping(list: Array<NonNullable<LaterInput['mapping']>>): LaterInput['mapping'];
export declare function mergeGold(list: Array<LaterInput['gold']>): LaterInput['gold'];
