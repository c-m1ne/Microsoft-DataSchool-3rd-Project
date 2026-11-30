import type { MappingExecutionRelease } from './mappingExecution';

export declare function createMappingDisplayReader(options: {
  readCurrent: (batchId: string, targetVersion: string, fileId?: string) => Promise<MappingExecutionRelease | undefined>;
  readRelease: (batchId: string, releaseId: string, fileId?: string) => Promise<MappingExecutionRelease>;
  isActive: (release?: MappingExecutionRelease) => boolean;
  ttlMs?: number;
  discoveryMs?: number;
  now?: () => number;
}): {
  current: (batchId: string, targetVersion: string, fileId?: string) => Promise<MappingExecutionRelease | undefined>;
  read: (batchId: string, releaseId: string, fileId?: string) => Promise<MappingExecutionRelease>;
};
