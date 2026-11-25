// 2026-11-25(수) [Gold 파이프라인이 만들어지기 전에 화면 구성을 확인하려고] 데이터 없이 UI만 보여 주는 워크플로 미리보기용 제공자 추가
import type { DataProvider } from './DataProvider';
import type { DownloadAttempt, FinishedSummary, GoldResult } from './types';

export interface GoldPreviewControl {
  /** 회원사에 내려받기 비밀번호가 있는지 (없으면 회원사 관리로 안내하는 창이 보인다) */
  hasPassword: boolean;
}

const MAX_TRIES = 5;

function goldBase(reflected: boolean): GoldResult {
  return {
    reflected,
    approvedRules: 0,
    expectedPass: 0,
    expectedQuarantine: 0,
    validation: [
      { title: '건수 대조', detail: '원본과 Gold의 건수를 맞춰 봐요', status: '통과' },
      { title: '합계 대조', detail: '숫자 컬럼의 합계와 최솟값, 최댓값을 비교해요', status: '통과' },
      { title: '해시 대조', detail: '행마다 핵심 값의 해시를 비교해요', status: '통과' },
      { title: '구조 검증', detail: '컬럼 형식이 규칙과 같은지 확인해요', status: '경고' },
      { title: '규칙 검증', detail: 'DQ와 업무 규칙을 확인해요', status: '통과' },
      { title: '관계 검증', detail: '테이블 사이의 관계를 확인해요', status: '통과' },
      { title: '표본 비교', detail: '무작위 표본의 원본과 변환 결과를 비교해요', status: '통과' },
      { title: '개인정보', detail: '개인정보 컬럼의 처리를 확인해요', status: '통과' },
    ],
    rules: [
      { source: '원본 컬럼 A', target: 'Gold 컬럼 A', kind: 'RENAME', lineage: ['원본', 'Silver', 'Gold'], examples: [{ before: '변환 전', after: '변환 후' }] },
      { source: '원본 컬럼 B', target: 'Gold 컬럼 B', kind: 'TRANSFORM', lineage: ['원본', '변환 규칙', 'Gold'], examples: [{ before: '변환 전', after: '변환 후' }] },
    ],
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
    reflectedCount: reflected ? 0 : undefined,
    quarantinedCount: reflected ? 0 : undefined,
    fileName: 'MAPS_gold_preview.csv',
  };
}

const summary: FinishedSummary = { company: '회원사', goldCount: 0, quarantinedCount: 0, exportedTo: '대상 DB', finishedAt: '—' };

/** 서버를 부르지 않고 화면 구성만 돌려주는 제공자. 만들 때마다 처음 상태(반영 전)로 시작한다 */
export function createGoldPreview(base: DataProvider): { provider: DataProvider; control: GoldPreviewControl } {
  const control: GoldPreviewControl = { hasPassword: true };
  let reflected = false;
  let tries = 0;
  const provider: DataProvider = {
    ...base,
    getGold: async () => goldBase(reflected),
    reflectGold: async () => { reflected = true; },
    exportGold: async () => undefined,
    downloadGold: async (): Promise<DownloadAttempt> => {
      if (!control.hasPassword) return { ok: false, noPassword: true };
      tries += 1;
      return tries >= MAX_TRIES ? { ok: false, locked: true } : { ok: false, remaining: MAX_TRIES - tries };
    },
    getFinishedSummary: async () => summary,
    sendTeamsNotice: async () => ({ sentAt: '미리보기' }),
    getTaskProgress: undefined,
  };
  return { provider, control };
}
