import type { DirectSourceCsvResult } from './directSourceCsv';
import type { OperationalReview } from './operationalMappingReview';
import type { TargetColumn } from '../pages/aiLocal/flowModel';
export type Agreement = { matched: number; total: number; percent: number | null };
export function publicStandardAgreement(rows: readonly TargetColumn[], preview: DirectSourceCsvResult | undefined | null): Agreement & { referenced: number };
export function mappingReviewAgreement(snapshot: OperationalReview, tableId: string): Agreement & { targetCount: number; localCount: number };
