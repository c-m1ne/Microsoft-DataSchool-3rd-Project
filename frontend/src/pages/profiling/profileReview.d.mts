import type { ProfilingColumn } from '../../data/types';

export interface ReviewSegments {
  sum: number;
  /** 네 값의 합이 전체 행과 같은지 */
  matchesTotal: boolean;
  items: Array<{ key: 'standard' | 'normalizable' | 'invalid' | 'blank'; label: string; count: number }>;
}
export interface ReviewSummary {
  rows: number | null;
  columns: number | null;
  missing: number | null;
  bad: number | null;
}
export type ReviewFilter = 'all' | 'miss' | 'bad';
export type ReviewSort = 'orig' | 'miss' | 'bad';

export declare function missRate(c: ProfilingColumn): number | null;
export declare function badCount(c: ProfilingColumn): number | null;
export declare function segments(c: ProfilingColumn): ReviewSegments | null;
export declare function summarize(columns: ProfilingColumn[]): ReviewSummary;
export declare function filterRows(columns: ProfilingColumn[], opts?: { q?: string; filter?: ReviewFilter; sort?: ReviewSort }): ProfilingColumn[];
