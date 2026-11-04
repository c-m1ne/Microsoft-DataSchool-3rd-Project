// 2026-11-04(수) [화면설계서 SCR-006과의 화면 비교]로 테스트 전용 프로파일링 데이터 추가
import type { ProfilingResult } from '../../src/data/types';

/** 테스트 전용 고정 데이터 — 화면설계서 v0.9 p.28 · 29 · 30 · 32 · 33 (SCR-006)와 비교하기 위한 값 (앱에는 포함되지 않음) */
export function profilingFixture(kind: string): ProfilingResult {
  const complaint = {
    id: 'complaint',
    label: '민원',
    kindText: '표',
    categoricalCount: 5,
    columns: [
      { name: 'COMPLAINT_ID', pii: false, inferredFormat: '식별자', matchRate: 100, samples: ['HP-2026-00012', 'HP-2026-00013', 'HP-2026-00014'], unique: 1000, range: '13자' },
      { name: 'COMPLAINT_TP', pii: false, inferredFormat: '코드', matchRate: 100, samples: ['A01', 'B03', 'C02'], unique: 6, range: '—' },
      { name: 'COMPLAINT_CONTENT', pii: false, inferredFormat: '자유 텍스트', matchRate: null, samples: ['카드 결제가 두 번 됐…', '환불 일정 알려 주…'], unique: 640, range: '2 ~ 1,840자' },
      { name: 'CUST_NM', pii: true, inferredFormat: '이름', matchRate: 100, samples: ['이*옥', '김*수', '박*연'], unique: 820, range: '2 ~ 4자' },
      { name: 'CONTACT_TEL', pii: true, inferredFormat: '전화번호', matchRate: 88.4, samples: ['010-****-5678', '010-****-5432'], unique: 950, range: '10 ~ 13자' },
      { name: 'ANSWER_DUE_DT', pii: false, inferredFormat: '날짜', matchRate: 74, samples: ['2026/09/30', '20261002', '2026-10-01'], unique: 210, range: '2026-09-29 ~ 10-31' },
    ],
  };
  const files = [
    { ...complaint, id: 'consult', label: '상담 이력', categoricalCount: 6 },
    complaint,
    { ...complaint, id: 'call', label: '통화 텍스트', kindText: '텍스트(변환 완료)', categoricalCount: 8 },
    { ...complaint, id: 'out', label: '발신 목록', categoricalCount: 7 },
    { ...complaint, id: 'chat', label: '챗봇 대화 로그', kindText: 'JSON', categoricalCount: 9 },
  ];
  const base: ProfilingResult = {
    files,
    piiByFile: [{ fileName: 'salesforce_consult_20260928.csv', columns: [{ name: 'CUST_NM', kind: '이름' }, { name: 'CONTACT_TEL', kind: '전화번호' }] }],
  };
  if (kind === 'running') {
    return {
      files: [],
      piiByFile: [],
      processing: {
        percent: 53,
        etaText: '약 35분 남음',
        summaryText: '5개 중 3개 완료',
        aiText: 'AI 매핑 추천 준비 중 60%',
        files: [
          { id: 'a', name: '상담 이력', kindText: '표 · 1,000행', profilingPercent: 100, dqPercent: 100, status: '끝', quarantineSummary: '16건 · 필수값 누락 9건' },
          { id: 'b', name: '민원', kindText: '표 · 1,000행', profilingPercent: 100, dqPercent: 100, status: '끝' },
          { id: 'c', name: '통화 텍스트', kindText: '텍스트 · 1,000행', profilingPercent: 100, dqPercent: 80, status: 'DQ 검사 중' },
          { id: 'd', name: '챗봇 대화 로그', kindText: 'JSON · 3,667행', profilingPercent: 30, dqPercent: 0, status: '프로파일링 중' },
        ],
      },
    };
  }
  const options = [['fin', '금융', '계좌 · 거래 · 금융 상품', 4, 3, true], ['edu', '교육', '학적 · 성적 · 수강', 4, 3, false], ['med', '의료', '진료 · 처방 · 환자', 4, 2, false], ['pub', '공공', '민원 · 행정', 3, 2, false], ['gen', '일반', '기타 데이터', 3, 1, false]].map(([id, name, description, ruleCount, sensitiveCount, recommended]) => ({ id: id as string, name: name as string, description: description as string, ruleCount: ruleCount as number, sensitiveCount: sensitiveCount as number, recommended: recommended as boolean }));
  if (kind === 'domain') return { ...base, agentOptions: options, domain: { recommended: '금융', confidence: 0.89, reasons: ['컬럼 이름: 카드번호, 계좌', '값 패턴: 금액 표기', '출처: 상담 시스템'] } };
  return base;
}
