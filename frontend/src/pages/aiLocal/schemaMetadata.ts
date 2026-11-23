export type SourceTableId = string;
export type SourceRef = { tableId: string; column: string; mapping?: 'dictionary_term' | 'exact_column_name' | 'reviewed_source_binding' };
export type SourceTable = { id: string; table: string; label: string; origin: 'csv'; columns: {
  name: string; position: number; sourceType: string;
}[] };
export const sourceRefLabel = (ref: SourceRef) => ref.column;
