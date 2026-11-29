// 2026-11-25(수) [Gold 파이프라인이 만들어지기 전에 화면 구성을 확인하려고] 데이터 없이 UI만 보여 주는 워크플로 미리보기용 제공자 추가
import type { DataProvider } from './DataProvider';
import { GOLD_PAGE_SIZE } from './goldResult';
import type { DownloadAttempt, FinishedSummary, GoldLoadResult, GoldResult, GoldTableCsvState, GoldTableLoadState } from './types';

export interface GoldPreviewControl {
  /** 회원사에 내려받기 비밀번호가 있는지 (없으면 회원사 관리로 안내하는 창이 보인다) */
  hasPassword: boolean;
  // 2026-11-29(일) [골드 적재 결과 화면의 상태별 모습을 확인하려고] 적재 결과 상태(일부 실패 · 완료 · 진행 중) 선택 추가
  scenario: PreviewScenario;
}

export type PreviewScenario = 'partial' | 'done' | 'running';
type Row = [GoldTableLoadState, number | null, number | null, GoldTableCsvState];
const SCENARIOS: Record<PreviewScenario, Row[]> = {
  partial: [['done', 3, 1, 'ready'], ['done', 2, 0, 'making'], ['failed', null, null, 'none']],
  done: [['done', 3, 1, 'ready'], ['done', 2, 0, 'ready'], ['done', 2, 0, 'ready']],
  running: [['done', 3, 1, 'making'], ['running', null, null, 'waiting'], ['waiting', null, null, 'waiting']],
};
const NAMES = ['TABLE_A', 'TABLE_B', 'TABLE_C'];
const COLUMNS = ['COLUMN_1', 'COLUMN_2', 'COLUMN_3'];

function goldLoadResult(scenario: PreviewScenario): GoldLoadResult {
  const finished = scenario !== 'running';
  return {
    batchLabel: '미리보기',
    goldRunId: '미리보기',
    mappingRunId: '미리보기',
    targetVersion: '미리보기',
    startedAt: '—',
    finishedAt: finished ? '—' : undefined,
    tables: SCENARIOS[scenario].map(([load, goldRows, quarantinedRows, csv], i) => ({
      name: NAMES[i], load, goldRows, quarantinedRows, csv,
      failureStage: load === 'failed' ? 'Gold_Load' : undefined,
      failureReason: load === 'failed' ? '미리보기용 실패 사유' : undefined,
      schema: COLUMNS.map((name, c) => ({ name, type: c === 0 ? 'VARCHAR(20)' : 'VARCHAR(100)', primaryKey: c === 0, nullable: c !== 0 })),
    })),
  };
}

const MAX_TRIES = 5;

function goldBase(loaded: boolean): GoldResult {
  return {
    loaded,
    exportTargets: [
      { id: 'preview-1', name: '대상 DB 1', service: 'Azure Database for PostgreSQL', engine: 'PostgreSQL', supported: true },
      { id: 'preview-2', name: '대상 DB 2', service: 'Azure Database for MySQL', engine: 'MySQL', supported: true },
      { id: 'preview-3', name: '대상 DB 3', service: 'MongoDB Atlas', engine: 'MongoDB', supported: true },
      { id: 'preview-4', name: '대상 DB 4', service: 'Azure SQL Database', engine: 'Azure SQL', supported: true },
      { id: 'preview-5', name: '대상 DB 5', service: '', engine: 'MariaDB', supported: false },
    ],
    exportScope: {
      columnCount: 0,
      groups: [
        { id: 'period', label: '접수 기간', options: [{ id: 'all', label: '전체 기간' }, { id: 'p1', label: '기간 1' }, { id: 'p2', label: '기간 2' }] },
        { id: 'kind', label: '민원 유형', options: [{ id: 'all', label: '전체' }, { id: 'k1', label: '유형 1' }, { id: 'k2', label: '유형 2' }, { id: 'etc', label: '기타' }] },
        { id: 'columns', label: '컬럼', options: [{ id: 'all', label: '전체' }, { id: 'some', label: '일부' }] },
      ],
    },
    tableName: 'table_name',
    totalColumns: 0,
    loadedCount: loaded ? 0 : undefined,
    quarantinedCount: loaded ? 0 : undefined,
    fileName: 'MAPS_gold_preview.csv',
  };
}

const summary: FinishedSummary = { company: '회원사', goldCount: 0, quarantinedCount: 0, exportedTo: '대상 DB', finishedAt: '—' };

/** 서버를 부르지 않고 화면 구성만 돌려주는 제공자. 만들 때마다 처음 상태(일부 실패)로 시작한다 */
export function createGoldPreview(base: DataProvider): { provider: DataProvider; control: GoldPreviewControl } {
  const control: GoldPreviewControl = { hasPassword: true, scenario: 'partial' };
  let tries = 0;
  const provider: DataProvider = {
    ...base,
    getGold: async () => goldBase(control.scenario === 'done'),
    exportGold: async () => undefined,
    downloadGold: async (): Promise<DownloadAttempt> => {
      if (!control.hasPassword) return { ok: false, noPassword: true };
      tries += 1;
      return tries >= MAX_TRIES ? { ok: false, locked: true } : { ok: false, remaining: MAX_TRIES - tries };
    },
    getGoldLoadResult: async () => goldLoadResult(control.scenario),
    getGoldTableRows: async (table, page) => {
      const total = goldLoadResult(control.scenario).tables.find((t) => t.name === table)?.goldRows ?? 0;
      const rows = Array.from({ length: Math.max(0, Math.min(GOLD_PAGE_SIZE, total - page * GOLD_PAGE_SIZE)) }, (_, r) => COLUMNS.map((c) => `${c} 값 ${page * GOLD_PAGE_SIZE + r + 1}`));
      return { columns: COLUMNS, rows, total };
    },
    getGoldQuarantineRows: async (table, page) => {
      const total = goldLoadResult(control.scenario).tables.find((t) => t.name === table)?.quarantinedRows ?? 0;
      return { rows: page === 0 && total > 0 ? [{ rowId: '행 식별자', column: COLUMNS[0], rule: 'RULE_CODE', reason: '미리보기용 사유' }] : [], total };
    },
    downloadGoldTableCsv: async () => undefined,
    retryGoldTableCsv: async () => undefined,
    getFinishedSummary: async () => summary,
    sendTeamsNotice: async () => ({ sentAt: '미리보기' }),
    getTaskProgress: undefined,
  };
  return { provider, control };
}
