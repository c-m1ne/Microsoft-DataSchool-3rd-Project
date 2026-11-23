import type { CompletedTarget } from '../aiLocal/completedTargetModel';

export interface TargetPreviewSummary {
  id: string;
  candidateTargets: number;
  heldTargets: number;
  unmappedTargets: string[];
  unassessedTargets: number;
  unusedSources: string[];
}

/** Summarize one server preview only; no approval, mutation, or cross-target aggregation. */
export function summarizeTargetPreview(task: CompletedTarget): TargetPreviewSummary {
  const linked = new Set<string>();
  let candidateTargets = 0;
  let heldTargets = 0;
  let unassessedTargets = 0;
  const unmappedTargets: string[] = [];
  for (const column of task.columns) {
    switch (column.mappingStatus) {
      case 'candidate': {
        candidateTargets += 1;
        for (const ref of column.sources ?? []) {
          if (!ref.mapping) continue;
          const source = task.sources.find(table => table.id === ref.tableId);
          if (source?.columns.some(item => item.name === ref.column)) {
            linked.add(`${ref.tableId}\u0000${ref.column}`);
          }
        }
        break;
      }
      case 'ambiguous':
      case 'type_review':
        heldTargets += 1;
        break;
      case 'unmapped':
        unmappedTargets.push(column.physicalName);
        break;
      default:
        unassessedTargets += 1;
    }
  }
  const unusedSources = task.sources.flatMap(table => table.columns
    .filter(column => !linked.has(`${table.id}\u0000${column.name}`))
    .map(column => column.name));
  return { id: task.id, candidateTargets, heldTargets, unmappedTargets, unassessedTargets, unusedSources };
}
