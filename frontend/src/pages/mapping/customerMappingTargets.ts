import type { CustomerTargetRow } from '../../data/targetConfirm';

export const customerMappingTargetKey = (row: CustomerTargetRow) =>
  JSON.stringify([row.batchId, row.tableId, row.revision]);

export function activeCustomerMappingTargets(rows: readonly CustomerTargetRow[]): CustomerTargetRow[] {
  return rows.filter(row => row.status === 'confirmed');
}

export function chooseCustomerMappingTarget(rows: readonly CustomerTargetRow[], batchId: string | undefined,
  selectedKey: string | undefined): CustomerTargetRow | undefined {
  const active = activeCustomerMappingTargets(rows);
  if (selectedKey !== undefined)
    return active.find(row => row.batchId === batchId && customerMappingTargetKey(row) === selectedKey);
  return active.find(row => row.batchId === batchId && row.isActive) ?? active.find(row => row.batchId === batchId);
}

export function mappingSourceLabel(row: CustomerTargetRow): string {
  if (row.sourceScope === 'unknown' || row.sourceFiles.length === 0) return 'Source 연결 미확인';
  const names = row.sourceFiles.map(file => file.name).join(', ');
  return row.sourceScope === 'batch' ? names + ' · 배치 연결' : names;
}

export function verifiedMappingSourceName(rows: readonly CustomerTargetRow[], batchId: string, revision: string,
  tableId: string, fileId: string): string | undefined {
  const row = rows.find(item => item.status === 'confirmed' && item.batchId === batchId &&
    item.revision === revision && item.tableId === tableId && item.sourceScope !== 'unknown');
  return row?.sourceFiles.find(file => file.fileId === fileId)?.name;
}
