// 2026-11-04(수) [화면설계서 SCR-010 · SCR-013과의 화면 비교]로 테스트 전용 Gold · 종료 데이터 추가
import type { FinishedSummary, GoldResult } from '../../src/data/types';

export function goldFixture(after: boolean): GoldResult {
  return {
    reflected: after,
    approvedRules: 18,
    expectedPass: 6880,
    expectedQuarantine: 76,
    reflectedCount: 6880,
    quarantinedCount: 76,
    tableName: 'std_complaint',
    totalColumns: 18,
    fileName: 'MAPS_gold_homepage_complaint.csv',
    validation: [
      { title: '건수 대조', detail: '원본 7,667 = Gold 6,880 + Gold 격리 76 + DQ 격리 711', status: '통과' },
      { title: '합계 대조', detail: '숫자 컬럼 합계 · 최솟값 · 최댓값 원본과 일치', status: '통과' },
      { title: '구조 검증', detail: 'ANSWER_DUE_DT 날짜 형식 3종 혼재 → 변환 규칙으로 통일, 변환 실패 76건은 격리', status: '경고' },
      { title: '규칙 검증', detail: 'DQ · 업무 규칙 24개 통과', status: '통과' },
    ],
    rules: [
      { source: 'ANSWER_DUE_DT', target: 'COMPLAINT.ANS_DUE_DTM', kind: 'TRANSFORM', lineage: ['homepage_complaint.xlsx', 'Bronze · homepage', 'Silver · 984건', 'Gold · COMPLAINT.ANS_DUE_DTM'], examples: [{ before: '2026/09/30', after: '20260930000000' }] },
      { source: 'COMPLAINT_CONTENT', target: 'COMPLAINT.CMPL_CNTNT', kind: 'RENAME', lineage: ['homepage_complaint.xlsx', 'Bronze · homepage', 'Silver · 984건', 'Gold · COMPLAINT.CMPL_CNTNT'], examples: [{ before: '카드 결제가 두 번…', after: '카드 결제가 두 번…' }] },
      { source: 'CONTACT_TEL', target: 'COMPLAINT.RCV_CNTC_TEL_NO', kind: 'RENAME', lineage: ['homepage_complaint.xlsx', 'Bronze · homepage', 'Silver · 984건', 'Gold · COMPLAINT.RCV_CNTC_TEL_NO'], examples: [{ before: '010-****-5678', after: '010-****-5678' }] },
      { source: 'CONTACT_EMAIL', target: '제외', kind: 'EXCLUDE', lineage: ['homepage_complaint.xlsx', 'Bronze · homepage'], examples: [] },
    ],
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
  team: '고객센터팀',
  goldCount: 6880,
  quarantinedCount: 76,
  exportedTo: 'PostgreSQL · std_complaint · 6,880건',
  finishedAt: '08:52',
};
