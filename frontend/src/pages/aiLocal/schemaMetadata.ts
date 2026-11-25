export type SourceTableId = string;
export type SourceRef = { tableId: string; column: string; mapping?: 'dictionary_term' | 'exact_column_name' | 'reviewed_source_binding' };
// 2026-11-23(Mon) [Target drafts can be designed from Fabric Bronze sources] added the fabric_bronze origin
export type SourceTable = { id: string; table: string; label: string; fileName?: string; physicalTableName?: string | null; origin: 'csv' | 'fabric_bronze'; columns: {
  name: string; position: number; sourceType: string;
}[] };
export const sourceRefLabel = (ref: SourceRef) => ref.column;
