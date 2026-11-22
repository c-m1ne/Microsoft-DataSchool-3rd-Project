// 2026-11-22(일) [프로파일링과 DQ 검사를 한 단계로 합치고 실버 적재 단계를 나눠서] 소개 화면의 단계 이름과 아이콘 수정
// 2026-11-04(수) [랜딩 · 로그인 소개용 예시 내용을 한 곳에 모을 필요]로 소개 내용 추가
/**
 * 랜딩 · 로그인 소개용 예시 내용 (화면설계서 SCR-001 · SCR-002).
 * 서비스 소개 그림에 쓰는 고정 내용이며 실제 데이터가 아니다.
 */
export const ICON = {
  reg: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M17 8l-5-5-5 5 M12 3v12',
  bronze: 'M3 5a9 3 0 1 0 18 0a9 3 0 1 0 -18 0 M3 5V19A9 3 0 0 0 21 19V5 M3 12A9 3 0 0 0 21 12',
  prof: 'M3 3v18h18 M18 17V9 M13 17V5 M8 17v-3',
  silver: 'M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z M22 17.65l-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65 M22 12.65l-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65',
  dq: 'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z M9 12l2 2 4-4',
  dqr: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M5 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0 M16 11l2 2 4-4',
  ai: 'M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.13-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5A2 2 0 0 0 15.5 9.94l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.13a.5.5 0 0 1-.96 0z M20 3v4 M22 5h-4 M4 17v2 M5 18H3',
  gold: 'M15.48 12.89l1.51 8.53a.5.5 0 0 1-.81.47l-3.58-2.69a1 1 0 0 0-1.2 0l-3.59 2.69a.5.5 0 0 1-.81-.47l1.51-8.53 M6 8a6 6 0 1 0 12 0a6 6 0 1 0 -12 0',
  table: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M3 9h18 M3 15h18 M12 3v18',
  json: 'M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1 M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1',
} as const;

type IconKey = keyof typeof ICON;

export const STEPS: ReadonlyArray<{ key: IconKey; title: string; kind: '수동' | '자동' }> = [
  { key: 'reg', title: '데이터 등록', kind: '수동' },
  { key: 'bronze', title: '브론즈 테이블 적재', kind: '자동' },
  { key: 'prof', title: '프로파일링', kind: '자동' },
  { key: 'dqr', title: '프로파일링 리뷰', kind: '수동' },
  // 2026-11-23(월) [화면 단계 이름을 맞추려고] 실버 적재를 실버 테이블 적재로, Gold를 골드 테이블 적재로 수정
  { key: 'silver', title: '실버 테이블 적재', kind: '자동' },
  { key: 'ai', title: 'AI 매핑', kind: '수동' },
  { key: 'gold', title: '골드 테이블 적재', kind: '수동' },
];

export type TileState = 'done' | 'now' | 'next';

/** 제품 화면 미리보기 타일 (소개용 예시 숫자) */
export const TILES: ReadonlyArray<{ step: number; n: string; unit: string }> = [
  { step: 0, n: '7,667', unit: '건' },
  { step: 1, n: '7,667', unit: '건' },
  { step: 2, n: '142', unit: '컬럼' },
  { step: 3, n: '5', unit: '파일' },
  { step: 4, n: '6,956', unit: '건' },
  { step: 5, n: '37', unit: '컬럼' },
  { step: 6, n: '18', unit: '규칙' },
];

// 2026-11-23(월) [화면 단계 이름을 맞추려고] Gold를 골드 테이블 적재로 수정
export const SHOT_NAV = ['진행 현황', '데이터 등록', '프로파일링 리뷰', 'AI 매핑', '골드 테이블 적재', '결정 이력'] as const;

export interface FeatureFile { name: string; kind: string; icon: IconKey }
export interface FeatureRow {
  kind: string;
  title: string;
  desc: string;
  caption: string;
  files?: FeatureFile[];
  bars?: Array<{ key: string; value: string; strong: boolean }>;
  maps?: Array<{ from: string; to: string; score: number }>;
  gold?: boolean;
}

export const FEATURE_ROWS: FeatureRow[] = [
  {
    kind: '데이터 등록',
    // 2026-11-18(수) [올리기 용어를 업로드로 통일]하려고 소개 문구 수정
    title: '어떤 형식이든,\n업로드만 하면',
    desc: '상담 기록 표, 통화 텍스트, 챗봇 로그까지\n파일을 끌어다 놓으면 형식을 알아보고 그대로 적재합니다',
    caption: '등록한 파일',
    files: [
      { name: 'homepage_complaint.xlsx', kind: '표', icon: 'table' },
      { name: 'salesforce_consult_20260928.csv', kind: '표', icon: 'table' },
      { name: 'inbound_call_text_20260928.csv', kind: '텍스트', icon: 'table' },
      { name: 'chatbot_log_20260928.json', kind: 'JSON', icon: 'json' },
    ],
  },
  {
    kind: '프로파일링 리뷰',
    title: '버리지 않고,\n가려냅니다',
    desc: '품질 규칙에 맞지 않는 데이터는 지우지 않고 격리하고\n실버 테이블 적재 여부는 담당자가 결정합니다',
    caption: '파일별 정상 비율',
    bars: [
      { key: 'salesforce', value: '98.4%', strong: true },
      { key: 'inbound', value: '97.1%', strong: true },
      { key: 'outbound', value: '41.4%', strong: false },
    ],
  },
  {
    kind: 'AI 매핑',
    title: '추천은 AI가,\n결정은 담당자가',
    desc: '표준 사전과 과거 결정을 근거로 매핑을 추천하고\n신뢰도와 판단 이유를 함께 보여줍니다',
    caption: '추천 매핑 · 신뢰도',
    maps: [
      { from: 'LANG_CD', to: 'LANG_CD', score: 0.92 },
      { from: 'COMPLAINT_TP', to: 'CMPL_TYPE_CD', score: 0.88 },
      { from: 'CONTACT_TEL', to: 'RCV_CNTC_TEL_NO', score: 0.75 },
    ],
  },
  {
    // 2026-11-23(월) [화면 단계 이름을 맞추려고] Gold를 골드 테이블 적재로 수정
    kind: '골드 테이블 적재',
    title: '승인된 것만\n남깁니다',
    desc: '승인된 규칙으로 변환한 뒤 한 번 더 검증하고\n실패한 레코드는 위반 규칙과 함께 보관합니다',
    caption: '검증 결과',
    gold: true,
  },
];

/** 로그인 왼쪽 "오늘의 흐름" 예시 */
export const FLOW: ReadonlyArray<{ title: string; value: string; state: TileState }> = [
  { title: '데이터 등록', value: '7,667건', state: 'done' },
  { title: '브론즈 테이블 적재', value: '완료', state: 'done' },
  { title: '프로파일링', value: '격리 711건', state: 'done' },
  { title: '프로파일링 리뷰', value: '파일 5개 대기', state: 'now' },
  { title: '실버 테이블 적재', value: '대기', state: 'next' },
  { title: 'AI 매핑', value: '대기', state: 'next' },
  { title: '골드 테이블 적재', value: '대기', state: 'next' },
];
