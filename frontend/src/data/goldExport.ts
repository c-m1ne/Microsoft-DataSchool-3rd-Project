// 2026-11-29(일) [Gold 테이블을 Azure SQL · MySQL · PostgreSQL로 내보내려고] 대상 연결 · 내보내기 API와 엔진별 열림 판단 추가
type ApiCall = <T>(path: string, init?: RequestInit) => Promise<T>;

export type ExportEngine = 'sqlserver' | 'postgresql' | 'mysql';

export interface ExportTargetInfo {
  id: string;
  name: string;
  service: string;
  engine: ExportEngine;
  databaseName: string;
}

export interface BatchExportInfo {
  id: string;
  targetId: string;
  targetName: string;
  tableName: string;
  status: 'running' | 'succeeded' | 'failed';
  failureCode: string | null;
  startedAt: string;
  completedAt: string | null;
}

export const EXPORT_ENGINES: ReadonlyArray<{ engine: ExportEngine; label: string }> = [
  { engine: 'sqlserver', label: 'Azure SQL' },
  { engine: 'postgresql', label: 'PostgreSQL' },
  { engine: 'mysql', label: 'MySQL' },
];

export interface EngineState {
  engine: ExportEngine;
  label: string;
  targets: ExportTargetInfo[];
  open: boolean;
  locked: boolean;
}

// 2026-11-29(일) [Gold 적재 전에는 내보내기를 못 하게] 적재 전 잠금 추가
// Gold 적재가 끝나기 전에는 모두 잠기고, 끝난 뒤에는 관리자가 등록한 대상 연결(파이프라인)이 있는 엔진만 열린다. 없으면 막는다
export function engineStates(targets: ExportTargetInfo[], goldLoaded: boolean): EngineState[] {
  return EXPORT_ENGINES.map(({ engine, label }) => {
    const mine = targets.filter((t) => t.engine === engine);
    return { engine, label, targets: mine, open: goldLoaded && mine.length > 0, locked: !goldLoaded };
  });
}

export const isValidExportTable = (name: string) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name);

export function exportErrorMessage(err: unknown): string {
  try {
    const body = JSON.parse((err as Error).message) as { message?: string };
    if (body.message) return body.message;
  } catch { /* 본문이 JSON이 아니다 */ }
  return '내보내지 못했어요. 잠시 뒤 다시 시도해 주세요.';
}

export function createGoldExportApi(call: ApiCall) {
  const root = (batchId: string) => `/api/batches/${encodeURIComponent(batchId)}/export`;
  return {
    listTargets: () => call<ExportTargetInfo[]>('/api/export-targets', { cache: 'no-store' }),
    list: (batchId: string) => call<BatchExportInfo[]>(root(batchId), { cache: 'no-store' }),
    start: (batchId: string, targetId: string, tableName: string) =>
      call<{ id: string; status: string }>(root(batchId), { method: 'POST', body: JSON.stringify({ targetId, tableName }) }),
  };
}
