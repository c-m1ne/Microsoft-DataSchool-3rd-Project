import type { ProgressSnapshot } from '../data/types';

export type ProcessBarKind = 'idle' | 'wait' | 'run' | 'err' | 'done' | 'todo';
export interface ProcessBarState {
  kind: ProcessBarKind;
  title: string;
  sub: string;
  /** 눌렀을 때 갈 7단계 번호. 갈 곳이 없으면 null */
  target: number | null;
  /** 7단계에 없는 화면으로 갈 경로. 없으면 null */
  route: string | null;
  /** true면 누르면 처리할 회원사 선택 팝업이 열린다 */
  pick: boolean;
}
export declare function stageLabel(index: number, titles: readonly string[]): string;
export declare function processBarState(input: { company: string | null | undefined; snapshot: ProgressSnapshot | null; linked?: boolean }, titles: readonly string[]): ProcessBarState;
