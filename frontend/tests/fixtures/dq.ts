// 2026-11-04(수) [화면설계서 SCR-007 · POP-006과의 화면 비교]로 테스트 전용 DQ 검사 · 격리 데이터 추가
import type { DqCheckResult, QuarantineDetail, QuarantineRow } from '../../src/data/types';

const reasons = [
  { id: 'phone', title: '전화번호 형식 오류', code: 'FORMAT_CHECK', count: 248 },
  { id: 'null', title: '필수값 누락', code: 'NOT_NULL', count: 196 },
  { id: 'code', title: '코드값 불일치', code: 'CODE_MASTER_CHECK', count: 143 },
  { id: 'time', title: '시간 순서 오류', code: 'TIME_ORDER', count: 74 },
  { id: 'dup', title: '중복 키', code: 'DUP_KEY', count: 50 },
];

const result: DqCheckResult = {
  total: 7667,
  ok: 6956,
  quarantined: 711,
  excludedBlank: 0,
  rate: 6956 / 7667,
  reasons,
  // 2026-11-29(일) [DQ 결과 화면 2단계] 기술 경고 · 의미 타입 검사 시험용 값 추가
  warnings: [
    { fileId: 'consult', ruleId: 'DQ_INFERRED_TYPE_FORMAT', name: '추론 타입 형식 불일치', affected: 12, evaluated: 900, rate: 12 / 900 },
    { fileId: 'consult', ruleId: 'DQ_REPLACEMENT_CHARACTER', name: '대체 문자(U+FFFD) 포함', affected: 0, evaluated: 900, rate: 0 },
    { fileId: 'consult', ruleId: 'DQ_UNEXPECTED_CONTROL_CHARACTER', name: '탭 · 줄바꿈 이외의 제어 문자', affected: 0, evaluated: 900, rate: 0 },
  ],
  semantic: [
    { fileId: 'consult', position: 2, column: 'CONTACT_EMAIL', semanticType: 'EMAIL', state: 'stored', ruleId: 'SEM_EMAIL', evaluated: 891, nullOrBlank: 109, initialPass: 880, initialFail: 11, cleansedPass: 3, finalFail: 8 },
    { fileId: 'consult', position: 3, column: 'CONTACT_TEL', semanticType: 'PHONE', state: 'not_stored', ruleId: null, evaluated: null, nullOrBlank: null, initialPass: null, initialFail: null, cleansedPass: null, finalFail: null },
  ],
  newerAttemptFiles: 0,
  files: [
    { id: 'consult', label: '상담 이력', total: 1000, ok: 984, quarantined: 16, excludedBlank: 0, rate: 984 / 1000, state: 'completed' },
    { id: 'complaint', label: '민원', total: 1000, ok: 984, quarantined: 16, excludedBlank: 0, rate: 984 / 1000, state: 'completed' },
    { id: 'call', label: '통화 텍스트', total: 1000, ok: 971, quarantined: 29, excludedBlank: 0, rate: 971 / 1000, state: 'completed' },
    { id: 'out', label: '발신 목록', total: 1000, ok: 414, quarantined: 586, excludedBlank: 0, rate: 414 / 1000, state: 'completed' },
    { id: 'chat', label: '챗봇 대화 로그', total: 3667, ok: 3603, quarantined: 64, excludedBlank: 0, rate: 3603 / 3667, state: 'completed' },
  ],
  matrix: [
    { fileId: 'consult', counts: [5, 9, 2, 0, 0] },
    { fileId: 'complaint', counts: [4, 8, 4, 0, 0] },
    { fileId: 'call', counts: [10, 12, 0, 7, 0] },
    { fileId: 'out', counts: [200, 120, 120, 66, 80] },
    { fileId: 'chat', counts: [29, 47, 17, 1, 0] },
  ],
};

const rows: QuarantineRow[] = [
  { recordKey: 'OB-000318', fileName: 'outbound_call_list…', customerName: '김민준', phone: '010-1234-5', column: 'PHONE', value: '010-1234-5' },
  { recordKey: 'SF-000231', fileName: 'salesforce_consul…', customerName: '이서연', phone: '02-555-12', column: 'CONTACT_TEL', value: '02-555-12' },
  { recordKey: 'HP-000077', fileName: 'homepage_compl…', customerName: '박지호', phone: '1010-7781-3321', column: 'TEL_NO', value: '1010-7781-3321' },
];

export const dqFixture = {
  result,
  rows,
  detail: (deleted: boolean): QuarantineDetail => ({
    company: '태평양',
    runId: 'MIG-20261104-001',
    date: '2026-11-04',
    total: 711,
    reasons: reasons.map((r) => ({ id: r.id, title: r.title, count: r.count })),
    sourceDeleted: deleted,
  }),
};
