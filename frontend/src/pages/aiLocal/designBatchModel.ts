import type { TargetColumn } from './flowModel';
export const validTargetType = (value: string): boolean => /^(?:VARCHAR2?|CHAR)\([1-9]\d{0,4}\)$|^(?:NUMBER|NUMERIC|DECIMAL)\([1-9]\d{0,2}(?:,\d{1,2})?\)$|^(?:TEXT|DATE|DATETIME|TIMESTAMP|INT|INTEGER|BIGINT|BOOLEAN)$/.test(value.trim().toUpperCase());
export const bronzeBatchComplete = (items: { loaded: boolean }[]): boolean => items.length > 0 && items.every(item => item.loaded);
export const validDesignColumns = (columns: TargetColumn[]): boolean => columns.length > 0 && columns.every(column => column.decision === 'approved-preview' && validTargetType(column.type));
export interface DictionaryEntry { logicalName: string; physicalName: string; type: string; definition: string; }
