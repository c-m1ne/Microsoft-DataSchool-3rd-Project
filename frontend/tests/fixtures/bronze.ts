// 2026-11-04(수) [화면설계서 SCR-005 · SCR-012와의 화면 비교]로 테스트 전용 Bronze 데이터 추가
import type { BronzeResult } from '../../src/data/types';

/** 테스트 전용 고정 데이터 — 화면설계서 v0.9 p.24 · 26 · 25(SCR-005, SCR-012)와 비교하기 위한 값 (앱에는 포함되지 않음) */
export function bronzeFixture(kind: string): BronzeResult {
  const cols = (n: number) => Array.from({ length: n }, (_, i) => `COL_${i + 1}`);
  const base: BronzeResult = {
    company: '태평양',
    team: '고객센터팀',
    fileCount: 5,
    originalRows: 7667,
    tableCount: 6,
    errorCount: 0,
    elapsed: '4분 12초',
    files: [
      { label: '민원', fileName: 'homepage_complaint.xlsx', how: '그대로 적재', format: 'XLSX', rowCountText: '1,000행', tables: [{ label: '민원', name: 'bronze_homepage_complaint', rowCount: 1000, columns: cols(6) }] },
      { label: '상담 이력', fileName: 'salesforce_consult_20260928.csv', how: '그대로 적재', format: 'CSV', rowCountText: '1,000행', tables: [{ label: '상담 이력', name: 'bronze_salesforce_consult', rowCount: 1000, columns: cols(7) }] },
      { label: '챗봇 대화 로그', fileName: 'chatbot_log_20260928.json', how: 'JSON 펼치기', format: 'JSON', rowCountText: '대화 3,667건', tables: [
        { label: '챗봇 대화', name: 'bronze_chatbot_session', rowCount: 3667, columns: cols(5) },
        { label: '챗봇 메시지', name: 'bronze_chatbot_message', rowCount: 21406, columns: cols(6) },
      ] },
    ],
  };
  if (kind === 'submitted') return { ...base, submittedAt: '08:07' };
  return base;
}
