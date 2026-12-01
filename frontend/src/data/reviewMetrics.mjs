const canonical = v => typeof v === 'string' ? v.trim().toUpperCase().replace(/\s+/g, '') : '';
const equal = (a, b) => canonical(a) !== '' && canonical(a) === canonical(b);
const ratio = (matched, total) => ({ matched, total, percent: total ? Math.round(1000 * matched / total) / 10 : null });
const key = (table, column) => JSON.stringify([table, column]);

/** Public-reference field agreement, not a calibrated probability. */
export function publicStandardAgreement(rows, preview) {
  const active = rows.filter(row => !row.excluded);
  let matched = 0, referenced = 0;
  for (const row of active) {
    if (!preview || row.dictionary !== 'public' || !row.candidateId) continue;
    const standard = row.searchPreviewId === preview.previewId && row.searchVersion && row.candidateId.startsWith('search-public-')
      ? row.standard
      : !row.searchPreviewId && row.sourceId
        ? preview.standardization.find(s => s.id === row.sourceId)?.candidates.find(c => c.id === row.candidateId && c.basis === 'public')?.standard
        : undefined;
    if (!standard?.physicalName || !standard.sqlType) continue;
    referenced++;
    if (equal(row.physicalName, standard.physicalName) && equal(row.type, standard.sqlType)) matched++;
  }
  return { ...ratio(matched, active.length), referenced };
}

/** Agreement with reviewer decisions, not independent ground truth. */
export function mappingReviewAgreement(snapshot, tableId) {
  const targets = new Set(snapshot.scope.targets.filter(t => t.tableId === tableId).map(t => key(t.tableId, t.columnId)));
  const sources = new Set(snapshot.scope.sources.map(s => s.columnId));
  const candidates = new Set(snapshot.scope.candidates.filter(c => sources.has(c.sourceColumnId) && targets.has(key(c.targetTableId, c.targetColumnId))).map(c => JSON.stringify([c.sourceColumnId, c.targetTableId, c.targetColumnId])));
  const approved = snapshot.decisions.filter(d => !d.stale && d.status === 'approved' && sources.has(d.sourceColumnId) && targets.has(key(d.targetTableId, d.targetColumnId)));
  const matched = approved.filter(d => candidates.has(JSON.stringify([d.sourceColumnId, d.targetTableId, d.targetColumnId]))).length;
  return { ...ratio(matched, approved.length), targetCount: targets.size, localCount: approved.filter(d => d.local === true).length };
}
