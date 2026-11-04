/** 7단계 파이프라인의 한 단계 상태 (화면설계서 p.10 단계 상태) */
export type StageState = 'done' | 'now' | 'run' | 'err' | 'next';

export interface StageInfo {
  state: StageState;
  /** 큰 숫자 (예: "7,667"), 값이 없으면 "—" */
  big: string;
  unit: string;
  caption: string;
  /** 완료 시각 (예: "08:02") */
  completedAt?: string;
  /** state가 now일 때 하단에 보이는 문구 (예: "검토 시작") */
  nowCta?: string;
  /** 분야별 에이전트 작동 표시 (예: "금융") */
  agentLabel?: string;
}

export interface KpiItem {
  title: string;
  value: string;
  /** 막대 길이 (예: "90.7%") */
  percent: string;
}

export interface ActivityItem {
  time: string;
  message: string;
}

export interface TodoInfo {
  title: string;
  description: string;
  ctaLabel?: string;
  /** 바로 가기 대상 단계 번호 (0~6) */
  targetStage?: number;
}

export interface ProgressSnapshot {
  /** 길이 7 */
  stages: StageInfo[];
  kpi: KpiItem[];
  activity: ActivityItem[];
  todo: TodoInfo;
  halted?: { title: string; description: string };
  allDone?: { summary: string; requesterNotifiedAt?: string };
}

/** 데이터 등록에서 고를 수 있는 회원사 · 팀 (회원사 관리에서 "활성"이고 팀이 있는 곳만) */
export interface MemberTeam {
  id: string;
  company: string;
  team: string;
  industry: string;
}

export interface BronzeTable {
  label: string;
  /** Bronze 테이블 이름 (예: bronze_homepage_complaint) */
  name: string;
  rowCount: number;
  columns: string[];
}

export interface BronzeFile {
  label: string;
  fileName: string;
  /** 적재 방식 (예: "그대로 적재", "JSON 펼치기") */
  how: string;
  format: string;
  rowCountText: string;
  tables: BronzeTable[];
}

/** Bronze 적재 결과 (SCR-005, SCR-012) */
export interface BronzeResult {
  company: string;
  team: string;
  fileCount: number;
  originalRows: number;
  tableCount: number;
  errorCount: number;
  /** 소요 시간 (예: "4분 12초") */
  elapsed: string;
  files: BronzeFile[];
  /** 요청사가 제출한 시각 */
  submittedAt?: string;
  /** 관리자가 적재를 확인한 시각 */
  reviewedAt?: string;
}
