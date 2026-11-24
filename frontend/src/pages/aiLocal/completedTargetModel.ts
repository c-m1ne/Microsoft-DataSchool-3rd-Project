import { targetPrimaryKeyPreview, type TargetColumn } from './flowModel';
import type { LinkOverrides } from './targetAgentModel';
import type { SourceTable } from './schemaMetadata';
export interface CompletedTarget {
  id: string;
  targetLogical: string;
  targetPhysical: string;
  columns: TargetColumn[];
  sourceIds: string[];
  sources: SourceTable[];
  overrides: LinkOverrides;
}

export function completedTargetsJson(customerName: string, tasks: CompletedTarget[]) {
  return {
    preview: true,
    persisted: false,
    goldIntegration: 'not_connected',
    customer: customerName,
    previewTargetCount: tasks.length,
    targets: tasks.map(task => ({
      logicalName: task.targetLogical,
      physicalName: task.targetPhysical,
      goldBaseName: task.targetPhysical,
      sourceIds: task.sourceIds,
      columns: task.columns.map(column => ({ logicalName: column.logicalName, physicalName: column.physicalName, dataType: column.type, ...targetPrimaryKeyPreview(column) })),
    })),
  };
}
