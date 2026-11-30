// 2026-11-29(일) [Gold 테이블을 Azure SQL · MySQL · PostgreSQL로 내보내려고] 대상 연결 · 내보내기 API와 엔진별 열림 판단 추가
type ApiCall = <T>(path: string, init?: RequestInit) => Promise<T>;
// 2026-11-30(월) [Gold 테이블을 CSV로 내려받으려고] 파일 응답을 받는 호출 형식 추가
export type ApiDownload = (path: string) => Promise<{ blob: Blob; filename: string | null }>;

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

// 2026-11-30(월) [대상 DB에 만들 테이블 구조(CREATE TABLE)를 입력하는 요청]으로 스키마 검사 추가. 서버(ExportEndpoints.CheckSchema)와 같은 규칙이다
const DDL_RX = /^CREATE\s+TABLE\s+([A-Za-z_][A-Za-z0-9_]{0,63})\s*\(([\s\S]+)\)$/i;
export const SCHEMA_DDL_MAX = 8000;

export function checkExportSchema(ddl: string, table: string): string | null {
  const text = ddl.trim().replace(/;\s*$/, '');
  if (text === '') return null;
  if (text.length > SCHEMA_DDL_MAX) return `스키마는 ${SCHEMA_DDL_MAX.toLocaleString()}자까지 넣을 수 있어요.`;
  if (text.includes(';') || text.includes('--') || text.includes('/*')) return 'CREATE TABLE 문 하나만 넣어 주세요. 주석과 세미콜론은 쓸 수 없어요.';
  const m = DDL_RX.exec(text);
  if (!m) return 'CREATE TABLE 테이블이름 ( ... ) 형태로 넣어 주세요.';
  if (table !== '' && m[1].toLowerCase() !== table.toLowerCase()) return `스키마의 테이블 이름(${m[1]})이 Gold 테이블 이름(${table})과 달라요.`;
  // 2026-11-30(월) [내보낸 시각 컬럼을 서버가 붙이려고] 같은 이름 컬럼을 직접 넣으면 막는다
  if (/\bEXPORTED_AT\b/i.test(text)) return 'EXPORTED_AT은 내보낸 시각을 넣으려고 서버가 붙이는 컬럼이라 직접 넣을 수 없어요.';
  return null;
}

export function exportErrorMessage(err: unknown): string {
  try {
    const body = JSON.parse((err as Error).message) as { message?: string };
    if (body.message) return body.message;
  } catch { /* 본문이 JSON이 아니다 */ }
  return '내보내지 못했어요. 잠시 뒤 다시 시도해 주세요.';
}

export function createGoldExportApi(call: ApiCall, download?: ApiDownload) {
  const root = (batchId: string) => `/api/batches/${encodeURIComponent(batchId)}/export`;
  return {
    listTargets: () => call<ExportTargetInfo[]>('/api/export-targets', { cache: 'no-store' }),
    list: (batchId: string) => call<BatchExportInfo[]>(root(batchId), { cache: 'no-store' }),
    // 2026-11-30(월) [대상 DB 테이블 구조 입력 요청]으로 schemaDdl 전달 추가(비어 있으면 보내지 않는다)
    start: (batchId: string, targetId: string, tableName: string, schemaDdl?: string) =>
      call<{ id: string; status: string }>(root(batchId), { method: 'POST', body: JSON.stringify({ targetId, tableName, ...(schemaDdl?.trim() ? { schemaDdl: schemaDdl.trim() } : {}) }) }),
    // 2026-11-30(월) [Gold 테이블을 CSV로 내려받으려고] 관리자 전용 CSV 내려받기 추가 (서버에 파일을 남기지 않고 바로 받는다)
    downloadCsv: download ? (batchId: string, tableName: string) => download(`${root(batchId)}/csv?table=${encodeURIComponent(tableName)}`) : undefined,
  };
}
