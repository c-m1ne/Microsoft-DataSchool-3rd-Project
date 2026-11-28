import type { SourceRef } from './schemaMetadata';
import type { PublicStandardMetadata } from '../../data/aiPreviewColumns';
export type PreviewDecision = 'pending' | 'approved-preview' | 'rejected-preview';
export type PreviewDictionary = 'public' | 'project' | 'unregistered';
export type DictionaryAdditionOrigin = 'manual' | 'ai_new';

export interface TargetColumn {
  id: string;
  sourceId?: string;
  /** An explicitly reviewed Target-only column with no Source binding. */
  sourceUnbound?: boolean;
  /** Explicit row addition, never inferred from a missing dictionary ID. */
  dictionaryAdditionOrigin?: DictionaryAdditionOrigin;
  /** Explicit user selection in the Target design preview; never inferred from a name. */
  primaryKey?: boolean;
  candidateId?: string;
  searchPreviewId?: string;
  searchVersion?: string;
  standard?: PublicStandardMetadata;
  needsPhysicalNameReview?: boolean;
  mappingStatus?: 'unmapped' | 'ambiguous' | 'candidate' | 'type_review';
  logicalName: string;
  physicalName: string;
  type: string;
  domain: string;
  score: number | null;
  dictionary: PreviewDictionary;
  words: string[];
  definition: string;
  decision: PreviewDecision;
  excluded: boolean;
  requiresRevalidation: boolean;
  required: boolean;
  /** 2026-11-17 스키마 메타데이터에서 찾은 원본 컬럼 (Target 설계 대화로 추가한 컬럼) */
  sources?: SourceRef[];
}

export interface RemovedTargetColumn {
  column: TargetColumn;
  index: number;
}

/** In-memory preview only; never mutates the supplied row collection. */
export function removePreviewColumn(rows: TargetColumn[], id: string): {
  columns: TargetColumn[];
  removed: RemovedTargetColumn | null;
} {
  const index = rows.findIndex(row => row.id === id);
  if (index < 0) return { columns: rows, removed: null };
  return {
    columns: rows.filter(row => row.id !== id),
    removed: { column: rows[index], index },
  };
}

/** Restore the most recently removed preview column at its prior position. */
export function restorePreviewColumn(rows: TargetColumn[], removed: RemovedTargetColumn): TargetColumn[] {
  if (rows.some(row => row.id === removed.column.id)) return rows;
  const index = Math.max(0, Math.min(removed.index, rows.length));
  // Restoring a deleted column must not implicitly select a primary key.
  const restored = removed.column.primaryKey ? { ...removed.column, primaryKey: false, decision: 'pending' as const } : removed.column;
  return [...rows.slice(0, index), restored, ...rows.slice(index)];
}


// The preview emits unquoted SQL identifiers. Reject common T-SQL reserved words.
// This guard is not a substitute for server-side SQL validation.
const UNQUOTED_SQL_RESERVED = new Set([
  'ADD', 'ALL', 'ALTER', 'AND', 'ANY', 'AS', 'ASC', 'AUTHORIZATION',
  'BACKUP', 'BEGIN', 'BETWEEN', 'BREAK', 'BROWSE', 'BULK', 'BY',
  'CASCADE', 'CASE', 'CHECK', 'CLOSE', 'CLUSTERED', 'COALESCE', 'COLLATE',
  'COLUMN', 'COMMIT', 'CONSTRAINT', 'CONTAINS', 'CONTINUE', 'CONVERT',
  'CREATE', 'CROSS', 'CURRENT', 'CURRENT_DATE', 'CURRENT_TIME',
  'CURRENT_TIMESTAMP', 'CURRENT_USER', 'CURSOR', 'DATABASE', 'DBCC',
  'DEALLOCATE', 'DECLARE', 'DEFAULT', 'DELETE', 'DENY', 'DESC', 'DISTINCT',
  'DISTRIBUTED', 'DOUBLE', 'DROP', 'DUMP', 'ELSE', 'END', 'ERRLVL',
  'ESCAPE', 'EXCEPT', 'EXEC', 'EXECUTE', 'EXISTS', 'EXTERNAL', 'FETCH',
  'FILE', 'FILLFACTOR', 'FOR', 'FOREIGN', 'FREETEXT', 'FROM', 'FULL',
  'FUNCTION', 'GOTO', 'GRANT', 'GROUP', 'HAVING', 'HOLDLOCK', 'IDENTITY',
  'IF', 'IN', 'INDEX', 'INNER', 'INSERT', 'INTERSECT', 'INTO', 'IS',
  'JOIN', 'KEY', 'KILL', 'LEFT', 'LIKE', 'LINENO', 'LOAD', 'MERGE',
  'NATIONAL', 'NOCHECK', 'NONCLUSTERED', 'NOT', 'NULL', 'OF', 'OFF',
  'ON', 'OPEN', 'OPTION', 'OR', 'ORDER', 'OUTER', 'OVER', 'PERCENT',
  'PIVOT', 'PLAN', 'PRECISION', 'PRIMARY', 'PRINT', 'PROC', 'PROCEDURE',
  'PUBLIC', 'RAISERROR', 'READ', 'RECONFIGURE', 'REFERENCES', 'REPLICATION',
  'RESTORE', 'RESTRICT', 'RETURN', 'REVERT', 'REVOKE', 'RIGHT', 'ROLLBACK',
  'ROWCOUNT', 'RULE', 'SAVE', 'SCHEMA', 'SELECT', 'SESSION_USER', 'SET',
  'SHUTDOWN', 'SOME', 'STATISTICS', 'SYSTEM_USER', 'TABLE', 'TABLESAMPLE',
  'TEXTSIZE', 'THEN', 'TO', 'TOP', 'TRAN', 'TRANSACTION', 'TRIGGER',
  'TRUNCATE', 'TRY_CONVERT', 'UNION', 'UNIQUE', 'UNPIVOT', 'UPDATE',
  'UPDATETEXT', 'USE', 'USER', 'VALUES', 'VARYING', 'VIEW', 'WAITFOR',
  'WHEN', 'WHERE', 'WHILE', 'WITH', 'WRITETEXT',
]);

export function physicalSqlIdentifier(raw: string): string | null {
  const normalized = raw.trim().toUpperCase();
  return /^[A-Z][A-Z0-9_]{0,59}$/.test(normalized) &&
    !UNQUOTED_SQL_RESERVED.has(normalized) ? normalized : null;
}
/** Apply the code-column naming convention without inventing an identifier. */
export function codePhysicalName(logicalName: string, physicalName: string): string {
  if (!logicalName.trim().endsWith('코드')) return physicalName;
  const name = physicalSqlIdentifier(physicalName);
  if (!name || name.endsWith('_CD')) return physicalName;
  return name.replace(/_CODE$/, '') + '_CD';
}

/** Preserve the actual registered name; apply the code suffix rule to other names. */
export function targetColumnPhysicalName(row: Pick<TargetColumn, 'dictionary' | 'standard' | 'logicalName' | 'physicalName'>,
  logicalName = row.logicalName, physicalName = row.physicalName): string {
  return row.dictionary === 'public' && row.standard?.physicalName === physicalName
    ? physicalName : codePhysicalName(logicalName, physicalName);
}

/** Metadata-based fallback; the reviewer may change the type before confirmation. */
export function recommendTargetPhysicalType(logicalName: string, inferredType?: string): string {
  const label = logicalName.trim();
  if (label.endsWith('코드')) return 'VARCHAR(40)';
  if (inferredType === 'integer') return 'INTEGER';
  if (inferredType === 'decimal') return 'DECIMAL(18,2)';
  if (inferredType === 'boolean') return 'BOOLEAN';
  if (inferredType === 'date') return 'DATE';
  if (inferredType === 'datetime') return 'TIMESTAMP';
  if (/(?:등록일시|수정일시|처리일시|생성일시|일시|시간)$/.test(label)) return 'TIMESTAMP';
  if (/(?:일자|날짜|생년월일)$/.test(label)) return 'DATE';
  if (/(?:내용|설명|비고|메모|본문|상세)$/.test(label)) return 'TEXT';
  if (/(?:여부)$/.test(label)) return 'CHAR(1)';
  if (/(?:명|이름)$/.test(label)) return 'VARCHAR(100)';
  return 'TEXT';
}

/** Every valid, reviewed physical name can be selected manually. */
export function canSelectTargetPrimaryKey(row: Pick<TargetColumn, 'physicalName' | 'needsPhysicalNameReview'>): boolean {
  return !!physicalSqlIdentifier(row.physicalName) && !row.needsPhysicalNameReview;
}

/** An ID suffix is a visual hint only; it never assigns a key. */
export function isPrimaryKeyCandidate(row: Pick<TargetColumn, 'physicalName' | 'needsPhysicalNameReview'>): boolean {
  const name = physicalSqlIdentifier(row.physicalName);
  return canSelectTargetPrimaryKey(row) && !!name && name.endsWith('_ID');
}

/** One explicit click selects or clears a single PK within the current table. */
export function toggleTargetPrimaryKey(rows: TargetColumn[], id: string): TargetColumn[] {
  const chosen = rows.find(row => row.id === id);
  if (!chosen || (!chosen.primaryKey && !canSelectTargetPrimaryKey(chosen))) return rows;
  const selecting = !chosen.primaryKey;
  return rows.map(row => {
    const next = selecting && row.id === id;
    if (!!row.primaryKey === next) return row;
    return { ...row, primaryKey: next, decision: 'pending', requiresRevalidation: true };
  });
}

/** Export only the explicit user selection; this is not a persisted key policy. */
export function targetPrimaryKeyPreview(column: Pick<TargetColumn, 'primaryKey'>) {
  return column.primaryKey === true
    ? { keyRole: 'PK' as const, nullable: false as const, physicalPolicy: 'GENERATE_ID' as const, keyPolicyPersisted: false as const }
    : {};
}

/** Do not emit a PK constraint for an invalid or ambiguous selection. */
export function selectedPrimaryKeyDdlColumn(rows: readonly TargetColumn[]): TargetColumn | undefined {
  const selected = rows.filter(row => row.primaryKey === true);
  if (selected.length !== 1) return undefined;
  const key = selected[0];
  const name = physicalSqlIdentifier(key.physicalName);
  return name && !key.needsPhysicalNameReview && rows.filter(row => physicalSqlIdentifier(row.physicalName) === name).length === 1
    ? key : undefined;
}

/** Build a complete, unexecuted Target DDL preview, including held columns. */
export function syntheticFullTargetDdl(table: string, rows: TargetColumn[]): string {
  const tableName = physicalSqlIdentifier(table);
  if (!tableName) return '-- Check the Target physical table name before generating SQL.';
  if (!rows.length) return '-- Add Target columns to generate SQL.';
  const seen = new Set<string>();
  let requiresReview = false;
  const primaryKey = selectedPrimaryKeyDdlColumn(rows);
  let emittedKey = false;
  const declarations = rows.map((row, index) => {
    const validIdentifier = physicalSqlIdentifier(row.physicalName);
    let identifier = validIdentifier ?? `PENDING_COLUMN_${index + 1}`;
    if (!validIdentifier) requiresReview = true;
    if (seen.has(identifier)) {
      requiresReview = true;
      identifier = `PENDING_COLUMN_${index + 1}`;
    }
    seen.add(identifier);
    // Never interpolate arbitrary editable type text into executable SQL.
    const type = row.type.trim().toUpperCase();
    const allowed = /^(?:VARCHAR2?|CHAR)\([1-9]\d{0,4}\)$|^(?:NUMBER|NUMERIC|DECIMAL)\([1-9]\d{0,2}(?:,\d{1,2})?\)$|^(?:TEXT|DATE|DATETIME|TIMESTAMP|INT|INTEGER|BIGINT|BOOLEAN)$/.test(type);
    if (!allowed) requiresReview = true;
    const key = primaryKey === row && allowed && identifier === validIdentifier;
    if (key) emittedKey = true;
    return `    ${identifier} ${allowed ? type : 'VARCHAR(100)'}${key ? ' NOT NULL PRIMARY KEY' : ''}`;
  });
  const policy = emittedKey ? '-- PK policy: GENERATE_ID (preview only; engine not connected).\n'
    : rows.some(row => row.primaryKey === true) ? '-- Review invalid PK selection before use; no PK constraint emitted.\n' : '';
  return `${requiresReview ? '-- Review PENDING_COLUMN names and substituted types before use.\n' : ''}-- DEV Target DDL preview. Not executed or published.\n${policy}CREATE TABLE ${tableName} (\n${declarations.join(',\n')}\n);`;
}
