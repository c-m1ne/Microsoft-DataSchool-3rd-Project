// 2026-11-04(수) [화면설계서 SCR-010 · SCR-013과의 화면 비교]로 테스트 전용 Gold · 종료 데이터 추가
import type { FinishedSummary, GoldResult } from '../../src/data/types';

export function goldFixture(after: boolean): GoldResult {
  return {
    loaded: after,
    loadedCount: 6880,
    quarantinedCount: 76,
    tableName: 'std_complaint',
    totalColumns: 18,
    fileName: 'MAPS_gold_homepage_complaint.csv',
    exportTargets: [
      { id: 'pg', name: '신규 상담 시스템', service: 'Azure Database for PostgreSQL', engine: 'PostgreSQL', supported: true },
      { id: 'my', name: '고객 분석 DB', service: 'Azure Database for MySQL', engine: 'MySQL', supported: true },
      { id: 'mongo', name: '문서 저장소', service: 'MongoDB Atlas', engine: 'MongoDB', supported: true },
      { id: 'sql', name: '통합 운영 DB', service: 'Azure SQL Database', engine: 'Azure SQL', supported: true },
      { id: 'maria', name: '레거시 게시판 DB', service: 'MariaDB', engine: 'MariaDB', supported: false },
    ],
  };
}

export const finishedFixture: FinishedSummary = {
  company: '태평양',
  goldCount: 6880,
  quarantinedCount: 76,
  exportedTo: 'PostgreSQL · std_complaint · 6,880건',
  finishedAt: '08:52',
};
