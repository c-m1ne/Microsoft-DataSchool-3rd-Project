// 2026-11-28(토) [실버 테이블 적재 DQ 목업 반영]으로 의미 타입 검사 표 계산 타입 추가
import type { ProfilingColumn } from '../../data/types';

export interface SemanticRow {
  name: string;
  semanticType: string | null;
  semanticStatus: string | null;
  checked: number | null;
  missing: number | null;
  firstFail: number | null;
  passAfterClean: number | null;
  finalFail: number | null;
}
export function semanticRow(c: ProfilingColumn): SemanticRow;
export function semanticRows(columns: ProfilingColumn[]): SemanticRow[];
export function silverRate(ok: number | null, total: number | null): number | null;
