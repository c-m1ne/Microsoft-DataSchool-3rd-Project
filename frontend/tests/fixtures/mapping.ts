// 2026-11-04(수) [화면설계서 SCR-009 · POP-001과의 화면 비교]로 테스트 전용 AI 매핑 데이터 추가
import type { MappingEvidence, MappingResult, MappingTarget } from '../../src/data/types';

const t = (id: string, ko: string, code: string, sub: string, c: number, src: string | null, review?: string): MappingTarget => ({
  id,
  koName: ko,
  code,
  subtitle: sub,
  confidence: c,
  sourceColumn: src,
  decision: 'pending',
  needsReview: !!review,
  reviewReason: review,
});

export const mappingFixture: MappingResult = {
  tables: [
    {
      id: 'complaint',
      name: '민원',
      bronzeName: 'bronze_homepage_complaint',
      standardName: 'COMPLAINT',
      sourceColumns: [
        { name: 'COMPLAINT_NO', sampleValue: 'HP-000077' },
        { name: 'CUST_ID', sampleValue: 'CU-10021' },
        { name: 'CATEGORY', sampleValue: '배송' },
        { name: 'CHANNEL', sampleValue: 'WEB' },
        { name: 'RECEIVED_AT', sampleValue: '2026-09-27 …' },
        { name: 'CONTENT', sampleValue: '배송이 예정대로 …' },
      ],
      targets: [
        t('t1', '고객 번호', 'CUST_ID', '그대로 · 예: CU-10021', 0.97, 'CUST_ID'),
        t('t2', '민원 번호', 'CMPL_ID', '이름만 바꿈 · 예: HP-000077', 0.96, 'COMPLAINT_NO'),
        t('t3', '민원 유형', 'CMPL_TYPE_CD', '코드로 바꿈 · 예: D01', 0.91, 'CATEGORY'),
        t('t4', '접수 일시', 'RCPT_DTM', '형식을 바꿈 · 예: 20260927182000', 0.88, 'RECEIVED_AT'),
        t('t5', '접수 채널', 'CHNL_CD', '코드로 바꿈 · 예: W', 0.7, 'CHANNEL', '코드표에 없는 값이 있어요'),
        t('t6', '민원 내용', 'CMPL_CNTNT', '이름만 바꿈 · 예: 배송이 예정대로…', 0.55, 'CONTENT', '자유 텍스트라 근거가 약해요'),
      ],
    },
  ],
};

export const mappingEvidenceFixture: MappingEvidence = {
  targetId: 't3',
  confidence: 0.91,
  tableName: '민원',
  koName: '민원 유형',
  sourceColumn: 'CATEGORY',
  targetCode: 'CMPL_TYPE_CD',
  components: [
    { label: '값 일치', weightPercent: 50, score: 86, note: '값 7종 중 6종이 코드표에 있어요' },
    { label: '표준 사전', weightPercent: 30, score: 92, note: '' },
    { label: '이름 유사도', weightPercent: 20, score: 0, note: '' },
  ],
  valueDistribution: [
    { source: '배송', count: 4, mappedTo: 'D01' },
    { source: '환불', count: 3, mappedTo: 'R01' },
    { source: '기타', count: 1, mappedTo: null },
  ],
  otherCandidates: [{ column: 'CHANNEL', score: 0.31 }],
};
