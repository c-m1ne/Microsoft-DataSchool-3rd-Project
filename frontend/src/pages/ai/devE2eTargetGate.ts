/** Narrow, in-memory gate for a DEV-only Source CSV -> reviewed Target -> mapping preview. */
import type { DirectSourceCsvResult } from '../../data/directSourceCsv';

export interface DevE2eReviewedTarget {
  reviewedAll?: boolean;
  e2eConfirmed?: boolean;
  preview: DirectSourceCsvResult;
  workspace: { physicalName: string; logicalName: string };
}

const digest = (text: unknown): text is string =>
  typeof text === 'string' && /^[a-f0-9]{64}$/.test(text);

/** This is not operational Target approval or persistence. */
export function canMarkDevE2eTarget(draft: DevE2eReviewedTarget | undefined, batchId: string | undefined): boolean {
  if (!batchId || !draft || draft.reviewedAll !== true || !digest(draft.preview?.previewId) ||
      !digest(draft.preview?.revision) || !draft.workspace.physicalName.trim() ||
      !draft.workspace.logicalName.trim()) return false;
  const { targetDraft, mapping, standardization } = draft.preview;
  if (targetDraft?.confirmed !== false || !Array.isArray(targetDraft.columns) ||
      !Array.isArray(mapping?.targets) || !Array.isArray(standardization) ||
      !targetDraft.columns.length || targetDraft.columns.length !== mapping.targets.length ||
      targetDraft.columns.length > 64) return false;
  const sourceIds = new Set(standardization.map(row => row.id));
  const targetIds = new Set<string>();
  const sourceUsed = new Set<string>();
  const physicalNames = new Set<string>();
  for (const col of targetDraft.columns) {
    const unbound = col?.sourceId === null;
    if (!col || !col.id || (!unbound && (!col.sourceId || !sourceIds.has(col.sourceId))) ||
        !col.name || !col.type || targetIds.has(col.id) ||
        (!unbound && sourceUsed.has(col.sourceId!)) ||
        physicalNames.has(col.name.toUpperCase())) return false;
    const mapped = mapping.targets.find(target => target.id === col.id);
    if (!mapped || mapped.name !== col.name || mapped.type !== col.type ||
        !['unmapped', 'candidate', 'ambiguous', 'type_review'].includes(mapped.status)) return false;
    if (unbound && (mapped.status !== 'unmapped' || mapped.candidates.length !== 0)) return false;
    if (!unbound && !mapped.candidates.some(link => link.sourceId === col.sourceId)) return false;
    targetIds.add(col.id);
    if (!unbound) sourceUsed.add(col.sourceId!);
    physicalNames.add(col.name.toUpperCase());
  }
  return true;
}

/** Requires the exact previously reviewed snapshot currently open in the same scoped session. */
export function canEnterDevE2eMapping(
  draft: DevE2eReviewedTarget | undefined,
  active: DirectSourceCsvResult | undefined,
  batchId: string | undefined,
): boolean {
  return draft?.e2eConfirmed === true && canMarkDevE2eTarget(draft, batchId) &&
    !!active && active.previewId === draft.preview.previewId &&
    active.revision === draft.preview.revision && active.mapping === draft.preview.mapping;
}
/** DEV-only aggregate review gate, never an operational Target or standardization approval. */
export function canMarkAllDevE2eTargets(
  drafts: ReadonlyArray<DevE2eReviewedTarget>,
  active: DirectSourceCsvResult | undefined,
  batchId: string | undefined,
): boolean {
  if (!batchId || !active || drafts.length === 0 || drafts.length > 8 ||
      !drafts.every(draft => canMarkDevE2eTarget(draft, batchId))) return false;
  const previewIds = new Set(drafts.map(draft => draft.preview.previewId));
  if (previewIds.size !== drafts.length) return false;
  return drafts.some(draft => draft.preview.previewId === active.previewId &&
    draft.preview.revision === active.revision && draft.preview.mapping === active.mapping);
}

/** Requires all saved Targets to be marked and the selected snapshot still in scope. */
export function canEnterAllDevE2eMapping(
  drafts: ReadonlyArray<DevE2eReviewedTarget>,
  active: DirectSourceCsvResult | undefined,
  batchId: string | undefined,
): boolean {
  if (!canMarkAllDevE2eTargets(drafts, active, batchId)) return false;
  return drafts.every(draft => draft.e2eConfirmed === true);
}