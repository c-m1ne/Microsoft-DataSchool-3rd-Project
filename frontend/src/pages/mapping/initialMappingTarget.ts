import { canEnterDevE2eMapping, type DevE2eReviewedTarget } from '../ai/devE2eTargetGate';

/** Pick the first saved eligible Target only when entering the DEV mapping screen. */
export function initialMappingTargetId(
  drafts: readonly DevE2eReviewedTarget[],
  tasks: readonly { id: string; columns: readonly unknown[] }[],
  batchId: string | undefined,
  demoEnabled: boolean,
): string | undefined {
  if (!batchId) return undefined;
  return drafts.find(draft => {
    const preview = draft.preview;
    return !!preview.mapping && tasks.some(task => task.id === preview.previewId && task.columns.length > 0) &&
      (demoEnabled || canEnterDevE2eMapping(draft, preview, batchId));
  })?.preview.previewId;
}
