// 2026-11-29(일) [DQ 결과 화면 2단계: 서버 집계로 기술 경고 · 의미 타입 검사 표를 만들어서] 계산 함수 타입 교체
import type { DqFile, DqSemanticRow, DqWarning } from '../../data/types';

export interface WarningRow {
  ruleId: string;
  name: string;
  affected: number | null;
  evaluated: number | null;
  rate: number | null;
}
export interface SemanticTableRow {
  key: string;
  file: string;
  column: string;
  type: string;
  stored: boolean;
  checked: number | null;
  missing: number | null;
  firstFail: number | null;
  passAfterClean: number | null;
  finalFail: number | null;
}
export function ratePercent(rate: number | null | undefined): number | null;
export function warningRows(warnings: DqWarning[] | undefined, fileId: string): WarningRow[];
export function semanticLabel(type: string | null | undefined): string;
export function semanticTable(rows: DqSemanticRow[] | undefined, fileId: string, files: DqFile[] | undefined): SemanticTableRow[];
