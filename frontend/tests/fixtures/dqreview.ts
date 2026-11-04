// 2026-11-04(수) [화면설계서 SCR-008 · CMN-004와의 화면 비교]로 테스트 전용 DQ 리뷰 데이터 추가
import type { DqReviewFile, DqReviewResult } from '../../src/data/types';

const mk = (id: string, label: string, fileName: string, ok: number, q: number, status: DqReviewFile['status'] = '승인 대기'): DqReviewFile => ({
  id,
  label,
  fileName,
  runId: `DQ-20260928072533-${id}-e8064d`,
  status,
  ok,
  quarantined: q,
  summary: [
    { key: '파일', value: fileName },
    { key: 'DQ 실행 ID', value: `DQ-20260928072533-${id}-e8064d` },
    { key: 'Silver 후보', value: `${ok}건` },
    { key: '격리', value: `${q}건` },
  ],
  ruleBars: [
    { title: '전화번호 형식 오류', count: Math.round(q * 0.5) },
    { title: '필수값 누락', count: Math.round(q * 0.3) },
    { title: '코드값 불일치', count: Math.round(q * 0.2) },
  ],
  quarantineColumns: ['레코드', 'CUST_ID', 'CONTACT_TEL', 'STATUS_CD'],
  quarantineRows: [
    { cells: [{ value: 'SF-000231', bad: false }, { value: 'C11002', bad: false }, { value: '010-55-12', bad: true }, { value: 'OPEN', bad: false }], reason: 'CONTACT_TEL 형식 오류' },
    { cells: [{ value: 'SF-000488', bad: false }, { value: '', bad: true }, { value: '010-****-0098', bad: false }, { value: 'DONE', bad: false }], reason: 'CUST_ID 누락' },
    { cells: [{ value: 'SF-000902', bad: false }, { value: 'C12210', bad: false }, { value: '010-****-4410', bad: false }, { value: 'X9', bad: true }], reason: 'STATUS 코드 없음' },
  ],
});

export const dqReviewFixture: DqReviewResult = {
  files: [
    mk('salesforce', '상담 이력', 'salesforce_consult_20260928.csv', 984, 16),
    mk('homepage', '민원', 'homepage_complaint.xlsx', 984, 16),
    mk('inbound', '통화 텍스트', 'inbound_call_text_20260928.csv', 971, 29),
    mk('outbound', '발신 목록', 'outbound_call_list.csv', 414, 586),
    mk('chatbot', '챗봇 대화 로그', 'chatbot_log_20260928.json', 3603, 64),
  ],
};
