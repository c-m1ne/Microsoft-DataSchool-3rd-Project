// 2026-11-29(일) [DQ 결과 화면 3단계: 격리 상세] 격리 행 계산 함수 타입 추가
import type { QuarantineFailure } from '../../data/types';

export function failureReason(f: Pick<QuarantineFailure, 'semanticType' | 'ruleId'>): string;
export function pageRange(total: number, offset: number, count: number): { from: number; to: number; total: number } | null;
export function pageOffsets(total: number, offset: number, size: number): { prev: number | null; next: number | null };
