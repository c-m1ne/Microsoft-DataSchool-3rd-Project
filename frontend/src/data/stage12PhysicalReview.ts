/** Client-side preparation only. The server must verify scope, revisions and approval before storage. */
export interface PhysicalReviewTargetDraft {
  reviewedAll?: boolean;
  workspace: { physicalName: string; primaryKeyColumnId?: string };
  preview: {
    previewId: string;
    revision: string;
    targetDraft: { columns: readonly { id: string; name: string; type: string; sourceId: string | null }[] } | null;
  };
}

export interface PhysicalColumnReview {
  columnId: string;
  dataType: string;
  nullable: 'Y' | 'N';
  description: string;
  reviewed: boolean;
}

export interface PhysicalTableReview {
  tableId: string;
  previewId: string;
  previewRevision: string;
  columns: readonly PhysicalColumnReview[];
}

export type ConstantValue = string | number | boolean;
export interface PhysicalConstantReview {
  systemId: string;
  tableId: string;
  targetTableId: string;
  targetColumnId: string;
  value: ConstantValue;
  reviewed: boolean;
}

export interface Stage12PhysicalReviewDraft {
  status: 'prepared_not_persisted';
  executionAllowed: false;
  draftReferences: { tableId: string; previewId: string; previewRevision: string }[];
  columns: {
    tableId: string; columnId: string; tableName: string; columnName: string;
    dataType: string; key: 'PK' | ''; nullable: 'Y' | 'N'; description: string;
  }[];
  tableOrder: string[];
  constants: Omit<PhysicalConstantReview, 'reviewed'>[];
}

const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const revisionText = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
// Syntax only. The server and engine remain responsible for supported type and constraint semantics.
const physicalType = /^[A-Za-z][A-Za-z0-9_]*(?:\s*\(\s*(?:[0-9]+|MAX)(?:\s*,\s*[0-9]+)?\s*\))?$/i;

export class Stage12PhysicalReviewError extends Error {
  constructor(public readonly code: string) { super(code); }
}
function requireReview(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Stage12PhysicalReviewError(code);
}
function exactIndex<T>(items: readonly T[], key: (item: T) => string, code: string): Map<string, T> {
  const index = new Map<string, T>();
  for (const item of items) {
    const id = key(item);
    requireReview(revisionText(id) && !index.has(id), code);
    index.set(id, item);
  }
  return index;
}
function scalar(value: unknown): value is ConstantValue {
  return typeof value === 'string' || typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)));
}

/**
 * Projects explicit physical reviews of the existing Target drafts. This does not
 * confirm a Target or create an authoritative Stage12PhysicalSnapshot. The caller
 * must not use it to bypass the existing Target confirmation guard.
 */
export function prepareStage12PhysicalReview(
  drafts: readonly PhysicalReviewTargetDraft[],
  reviews: readonly PhysicalTableReview[],
  tableOrder: readonly string[],
  constants: readonly PhysicalConstantReview[],
): Stage12PhysicalReviewDraft {
  requireReview(drafts.length > 0, 'PHYSICAL_TARGET_REQUIRED');
  const draftIndex = exactIndex(drafts, d => d.workspace.physicalName.trim(), 'PHYSICAL_TARGET_DUPLICATE');
  const reviewIndex = exactIndex(reviews, r => r.tableId, 'PHYSICAL_REVIEW_DUPLICATE');
  requireReview(reviewIndex.size === draftIndex.size, 'PHYSICAL_REVIEW_INCOMPLETE');
  requireReview(new Set([...draftIndex.keys()].map(x => x.toLowerCase())).size === draftIndex.size,
    'PHYSICAL_TARGET_DUPLICATE');
  requireReview(tableOrder.length === draftIndex.size && new Set(tableOrder).size === draftIndex.size &&
    tableOrder.every(id => draftIndex.has(id)), 'PHYSICAL_TARGET_ORDER_INVALID');

  const columns: Stage12PhysicalReviewDraft['columns'] = [];
  const draftReferences: Stage12PhysicalReviewDraft['draftReferences'] = [];
  const newNonPk = new Set<string>();
  const targetKey = (tableId: string, columnId: string) => JSON.stringify([tableId, columnId]);
  for (const tableId of tableOrder) {
    const draft = draftIndex.get(tableId)!;
    const review = reviewIndex.get(tableId);
    requireReview(identifier.test(tableId) && draft.reviewedAll === true &&
      revisionText(draft.preview.previewId) && revisionText(draft.preview.revision), 'PHYSICAL_TARGET_NOT_REVIEWED');
    requireReview(review && review.previewId === draft.preview.previewId &&
      review.previewRevision === draft.preview.revision, 'PHYSICAL_REVIEW_STALE');
    const draftColumns = draft.preview.targetDraft?.columns;
    requireReview(draftColumns && draftColumns.length > 0, 'PHYSICAL_COLUMNS_REQUIRED');
    const byId = exactIndex(draftColumns, c => c.id, 'PHYSICAL_COLUMN_DUPLICATE');
    const byReview = exactIndex(review.columns, c => c.columnId, 'PHYSICAL_COLUMN_REVIEW_DUPLICATE');
    requireReview(byReview.size === byId.size, 'PHYSICAL_COLUMN_REVIEW_INCOMPLETE');
    const pk = draft.workspace.primaryKeyColumnId;
    requireReview(typeof pk === 'string' && byId.has(pk), 'PHYSICAL_PK_REQUIRED');
    const names = new Set<string>();
    for (const column of draftColumns) {
      const edited = byReview.get(column.id);
      requireReview(edited && edited.reviewed === true && typeof edited.dataType === 'string' &&
        edited.dataType.length <= 128 && physicalType.test(edited.dataType) &&
        (edited.nullable === 'Y' || edited.nullable === 'N') && typeof edited.description === 'string' &&
        edited.description.length <= 4096, 'PHYSICAL_COLUMN_REVIEW_INVALID');
      requireReview(identifier.test(column.name) && !names.has(column.name.toLowerCase()), 'PHYSICAL_COLUMN_NAME_INVALID');
      names.add(column.name.toLowerCase());
      const isPk = column.id === pk;
      requireReview(!isPk || edited.nullable === 'N', 'PHYSICAL_PK_NULLABLE');
      if (!isPk && column.sourceId === null) newNonPk.add(targetKey(tableId, column.id));
      columns.push({ tableId, columnId: column.id, tableName: tableId, columnName: column.name,
        dataType: edited.dataType, key: isPk ? 'PK' : '', nullable: edited.nullable, description: edited.description });
    }
    draftReferences.push({ tableId, previewId: review.previewId, previewRevision: review.previewRevision });
  }

  const constantKeys = new Set<string>();
  const covered = new Set<string>();
  const preparedConstants: Stage12PhysicalReviewDraft['constants'] = [];
  for (const c of constants) {
    const target = targetKey(c.targetTableId, c.targetColumnId);
    requireReview(c.reviewed === true && scalar(c.value) && revisionText(c.systemId) && revisionText(c.tableId),
      'PHYSICAL_CONSTANT_UNCONFIRMED');
    requireReview(newNonPk.has(target), 'PHYSICAL_CONSTANT_TARGET_INVALID');
    const scope = JSON.stringify([c.systemId, c.tableId, c.targetTableId, c.targetColumnId]);
    requireReview(!constantKeys.has(scope), 'PHYSICAL_CONSTANT_DUPLICATE');
    constantKeys.add(scope);
    covered.add(target);
    preparedConstants.push({ systemId: c.systemId, tableId: c.tableId, targetTableId: c.targetTableId,
      targetColumnId: c.targetColumnId, value: c.value });
  }
  requireReview([...newNonPk].every(key => covered.has(key)), 'PHYSICAL_CONSTANT_REQUIRED');
  // Source bindings and complete per-file coverage must still be checked against the trusted inventory.
  return { status: 'prepared_not_persisted', executionAllowed: false, draftReferences, columns,
    tableOrder: [...tableOrder], constants: preparedConstants };
}
