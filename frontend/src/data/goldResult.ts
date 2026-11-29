// 2026-11-29(일) [골드 적재 결과 화면의 집계 · 상태 문구를 화면과 따로 확인하려고] 골드 적재 결과 요약 규칙 추가
import type { GoldLoadResult, GoldTableCsvState, GoldTableLoadState, GoldTableResult } from './types';

export const GOLD_PAGE_SIZE = 20;

export type Tone = 'ok' | 'run' | 'wait' | 'err' | 'na';

export const LOAD_LABEL: Record<GoldTableLoadState, [string, Tone]> = {
  done: ['적재 완료', 'ok'], running: ['적재 중', 'run'], waiting: ['대기', 'wait'], failed: ['적재 실패', 'err'],
};

export const CSV_LABEL: Record<GoldTableCsvState, [string, Tone]> = {
  ready: ['다운로드 가능', 'ok'], making: ['파일 생성 중', 'run'], waiting: ['대기', 'wait'], failed: ['생성 실패', 'err'], none: ['생성 대상 아님', 'na'],
};

export interface GoldResultSummary {
  total: number;
  done: number;
  failed: number;
  /** 집계된 값이 하나도 없으면 null */
  rows: number | null;
  quarantined: number | null;
  /** 집계하지 못한 테이블이 있는데 일부는 집계된 상태 */
  partial: boolean;
  /** 아직 끝나지 않은 테이블이 있어 다시 조회해야 한다 */
  active: boolean;
  gold: { kind: 'failed' | 'done' | 'running'; chip: string; caption: string; text: string; tone: Tone };
  csv: { text: string; tone: Tone };
}

export function summarizeGoldResult(tables: readonly GoldTableResult[]): GoldResultSummary {
  const total = tables.length;
  const done = tables.filter((t) => t.load === 'done').length;
  const failed = tables.filter((t) => t.load === 'failed').length;
  const sumOf = (pick: (t: GoldTableResult) => number | null) =>
    tables.some((t) => pick(t) !== null) ? tables.reduce((sum, t) => sum + (pick(t) ?? 0), 0) : null;
  const rows = sumOf((t) => t.goldRows);
  const quarantined = sumOf((t) => t.quarantinedRows);
  const missing = tables.some((t) => t.load !== 'done' && t.goldRows === null);
  const partial = missing && tables.some((t) => t.goldRows !== null);
  const active = tables.some((t) => t.load === 'running' || t.load === 'waiting' || t.csv === 'making');

  const gold: GoldResultSummary['gold'] = failed > 0
    ? { kind: 'failed', chip: '오류', caption: '일부 타깃 적재에 실패했어요', text: `일부 적재 실패 · ${done}/${total}개 완료`, tone: 'err' }
    : total > 0 && done === total
      ? { kind: 'done', chip: '완료', caption: '골드 테이블 적재를 마쳤어요', text: `적재 완료 · ${total}/${total}개`, tone: 'ok' }
      : { kind: 'running', chip: '진행 중', caption: '골드 테이블에 적재하는 중이에요', text: `적재 중 · ${done}/${total}개 완료`, tone: 'run' };

  const targets = tables.filter((t) => t.csv !== 'none');
  const ready = targets.filter((t) => t.csv === 'ready').length;
  const csv: GoldResultSummary['csv'] = targets.length > 0 && ready === targets.length
    ? { text: `다운로드 가능 · ${ready}/${targets.length}개`, tone: 'ok' }
    : targets.length === 0 || targets.every((t) => t.csv === 'waiting')
      ? { text: '생성 대기', tone: 'wait' }
      : targets.some((t) => t.csv === 'failed') && !targets.some((t) => t.csv === 'making')
        ? { text: `일부 생성 실패 · ${ready}/${targets.length}개 가능`, tone: 'err' }
        : { text: `파일 생성 중 · ${ready}/${targets.length}개`, tone: 'run' };

  return { total, done, failed, rows, quarantined, partial, active, gold, csv };
}

export const formatCount = (value: number | null) => (value === null ? '—' : value.toLocaleString('ko-KR'));

// 2026-11-29(일) [Gold 적재가 끝났는데 결과 화면이 안 뜬다는 제보] 서버의 Gold 결과 응답을 화면 타입으로 바꾸고, 결과를 못 읽었을 때 안내 문구를 정하는 규칙 추가
export interface GoldResultResponse {
  mappingRunId: string;
  goldRunId: string | null;
  targetVersion: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  loadState: NonNullable<GoldLoadResult['loadState']>;
  exportReady: boolean;
  readCode: GoldLoadResult['readCode'] | null;
  readDetail: string | null;
  tables: Array<Omit<GoldTableResult, 'failureStage' | 'failureReason'> & { failureStage: string | null; failureReason: string | null }>;
}

// 모르는 값은 0이 아니라 '—'로 둔다
export function toGoldLoadResult(raw: GoldResultResponse, batchLabel: string, formatTime: (value: string) => string): GoldLoadResult {
  return {
    batchLabel,
    goldRunId: raw.goldRunId ?? '—',
    mappingRunId: raw.mappingRunId,
    targetVersion: raw.targetVersion ?? '—',
    startedAt: raw.startedAt ? formatTime(raw.startedAt) : '—',
    finishedAt: raw.finishedAt ? formatTime(raw.finishedAt) : undefined,
    tables: raw.tables.map((t) => ({ ...t, failureStage: t.failureStage ?? undefined, failureReason: t.failureReason ?? undefined })),
    loadState: raw.loadState,
    exportReady: raw.exportReady,
    readCode: raw.readCode ?? undefined,
    readDetail: raw.readDetail ?? undefined,
  };
}

const NOTICE_TITLE: Record<NonNullable<GoldLoadResult['loadState']>, string> = {
  done: '골드 적재는 끝났어요',
  running: '골드 테이블에 적재하는 중이에요',
  failed: '골드 적재에 실패했어요',
};

const NOTICE_REASON: Record<NonNullable<GoldLoadResult['readCode']>, string> = {
  not_configured: '테이블별 결과를 읽는 설정이 아직 없어요.',
  not_found: 'Fabric에 이 실행의 적재 기록이 아직 없어요.',
  read_failed: 'Fabric에서 테이블별 결과를 읽지 못했어요.',
  no_export_rows: '테이블별 결과가 아직 기록되지 않았어요.',
};

export function goldResultNotice(result: GoldLoadResult): { title: string; reason: string; detail?: string } {
  return {
    title: NOTICE_TITLE[result.loadState ?? 'running'],
    reason: NOTICE_REASON[result.readCode ?? 'no_export_rows'],
    detail: result.readCode === 'read_failed' ? result.readDetail : undefined,
  };
}
