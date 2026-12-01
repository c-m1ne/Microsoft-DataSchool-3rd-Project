// 2026-11-29(일) [타겟 모델 설계로 바로 가는 안내를 담으려고] 지금 할 일에 이동 경로 추가
// 2026-11-04(수) [화면이 받을 데이터 형태를 데이터 · AI 팀과 맞출 필요]로 데이터 계약 타입 추가
// 2026-11-09(월) [팀 개념 제거]로 회원사 단위 타입으로 수정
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
  /** 7단계에 없는 화면(타겟 모델 설계)으로 갈 경로 */
  targetRoute?: string;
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

// 2026-11-04(수) [SCR-004 회원사 선택 구현]으로 회원사 · 팀 타입 추가
/** 데이터 등록에서 고를 수 있는 회원사 (회원사 관리에서 "활성"인 곳만) */
// 2026-11-09(월) [팀 개념 제거]로 MemberTeam을 SelectableMember로 수정하고 team 제거
export interface SelectableMember {
  id: string;
  company: string;
  industry: string;
}

// 2026-11-18(수) [로그인한 계정의 회원사를 화면이 자동으로 정하려고] 내 회원사 조회 결과 타입 추가 (fixed: 계정에 연결된 회원사 하나, select: 화면에서 고름)
// 2026-11-23(월) [한 계정이 여러 회원사에 속할 수 있어서] 소속이 둘 이상이면 choose(회원사 목록을 주고 화면이 먼저 고르게 함) 추가
export type MyCompany = { mode: 'fixed'; company: SelectableMember } | { mode: 'choose'; companies: SelectableMember[] } | { mode: 'select' };

// 2026-11-04(수) [SCR-005 · SCR-012 구현]으로 Bronze 적재 결과 타입 추가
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

// 2026-11-16(월) [적재 시작 후 진행 상태를 보여주려고] Fabric 적재 진행 상태 타입 추가
export interface IngestStep {
  name: string;
  status: 'running' | 'succeeded' | 'failed' | 'unknown';
}

export interface IngestRun {
  status: 'notStarted' | 'running' | 'succeeded' | 'failed' | 'unknown';
  startedAt?: string;
  endedAt?: string;
  /** 실패 안내 문구. Fabric 오류 원문은 오지 않는다 */
  message?: string | null;
  steps: IngestStep[];
  // 2026-11-28(토) [실행 중인 활동을 협의한 문구로 보여주려고] 지금 하는 일 문구 추가
  stepText?: string | null;
}

/** Bronze 적재 결과 (SCR-005, SCR-012) */
export interface BronzeResult {
  company: string;
  fileCount: number;
  originalRows: number;
  tableCount: number;
  errorCount: number;
  /** 소요 시간 (예: "4분 12초") */
  elapsed: string;
  files: BronzeFile[];
  /** 회원사가 제출한 시각 */
  submittedAt?: string;
  /** 관리자가 적재를 확인한 시각 */
  reviewedAt?: string;
}

// 2026-11-04(수) [SCR-006 처리 중 · 프로파일링 구현]으로 프로파일링 결과 타입 추가
/** 자동 단계(프로파일링 · DQ 검사) 처리 중 화면용 */
export interface ProcessingInfo {
  /** 0~100. 아직 계산 전이면 null (화면에는 "계산 중") */
  percent: number | null;
  /** 남은 시간 문구 (예: "약 35분 남음") */
  etaText: string;
  summaryText: string;
  aiText: string;
  // 2026-11-19(목) [파일이 하나일 때 끝나기 전까지 게이지가 0%라 진행을 알 수 없어서] Fabric 실행 시작 시각과 지금 하는 일 추가
  /** Fabric 실행이 시작된 시각(UTC ISO). 실행 중일 때만 있다 */
  startedAt?: string | null;
  /** 지금 하는 일 문구 (예: "원본 데이터를 분석해 컬럼별 데이터 타입을 추정하고 있어요."). 알 수 없으면 없다 */
  stepText?: string | null;
  files: Array<{
    id: string;
    name: string;
    kindText: string;
    profilingPercent: number;
    dqPercent: number;
    status: '대기 중' | '프로파일링 중' | 'DQ 검사 중' | '끝';
    /** 격리 건수와 사유 (끝난 파일만) */
    quarantineSummary?: string;
  }>;
  // 2026-11-19(목) [프로파일링 · DQ 파이프라인이 실패하면 처리 중 화면에 계속 머물러서] 실패 문구 추가 (있으면 실패한 것이다)
  failedText?: string | null;
}

export interface ProfilingColumn {
  name: string;
  pii: boolean;
  inferredFormat: string;
  /** 형식 일치율 0~100, 해당 없으면 null */
  matchRate: number | null;
  samples: string[];
  unique: number;
  range: string;
  // 2026-11-28(토) [프로파일링 리뷰 화면 목업 반영]으로 컬럼별 집계값 추가 (column_profile 컬럼 이름 그대로, 값이 없으면 없다. 각 뜻은 데이터 팀 확인 전)
  total?: number | null;
  nullCount?: number | null;
  emptyCount?: number | null;
  blankCount?: number | null;
  typeInvalidCount?: number | null;
  standardCount?: number | null;
  normalizableCount?: number | null;
  invalidCount?: number | null;
  semanticType?: string | null;
  semanticStatus?: string | null;
  // 2026-11-29(일) [보련님 답변: URL · URI · 식별자 · 코드 · 범주 후보는 display_type에 있다]으로 값 유형 표시 컬럼 추가
  displayType?: string | null;
  // 2026-11-29(일) [값 분포 컬럼이 column_profile에 생겨서] 값 분포 상태와 풀어 둔 값 분포 추가 (필드 뜻은 데이터 팀 확인 전)
  valueDistributionStatus?: string | null;
  valueDistribution?: ValueDistribution | null;
}

export interface ValueDistribution {
  validCount?: number | null;
  missingCount?: number | null;
  distinctCount?: number | null;
  topLimit?: number | null;
  topValues: Array<{ value: string; count: number; ratio?: number | null }>;
  otherCount?: number | null;
  otherDistinctCount?: number | null;
  otherRatio?: number | null;
}

export interface ProfilingFile {
  id: string;
  label: string;
  kindText: string;
  columns: ProfilingColumn[];
  // 2026-11-19(목) [Fabric 결과에 범주형 컬럼 수가 없어서] 값이 없으면 null로 두고 화면에 "—"로 보여주도록 수정
  /** 범주형 컬럼 수. 아직 읽을 곳이 없으면 null */
  categoricalCount: number | null;
}

export interface DomainDetection {
  recommended: string;
  confidence: number;
  reasons: string[];
}

export interface AgentWork {
  label: string;
  source: string;
  activity: string;
  dictionary: string;
  rules: string[];
  sensitiveItems: string[];
}

// 2026-11-04(수) [POP-004 구현]으로 분야별 에이전트 선택 카드 타입 추가
export interface AgentOption {
  id: string;
  name: string;
  description: string;
  ruleCount: number;
  sensitiveCount: number;
  recommended: boolean;
}

export interface ProfilingResult {
  /** 프로파일링 · DQ 검사가 아직 진행 중이면 채워진다 */
  processing?: ProcessingInfo;
  files: ProfilingFile[];
  piiByFile: Array<{ fileName: string; columns: Array<{ name: string; kind: string }> }>;
  domain?: DomainDetection;
  agent?: AgentWork;
  agentOptions?: AgentOption[];
}

// 2026-11-04(수) [SCR-007 · POP-006 구현]으로 DQ 검사 결과 · 격리 데이터 타입 추가
export interface DqFile {
  id: string;
  label: string;
  // 2026-11-29(일) [DQ 요약 카드에 실제 행 수를 보여주려고] 행 수를 저장하지 않은 실행은 0이 아니라 null이고, 빈 행 제외 · 후보 비율(0~1) · 행 수 저장 여부 추가
  total: number | null;
  // 2026-11-19(목) [격리 방식을 2026-11-20 회의에서 정해서 값이 아직 없어] 정상 · 격리 건수는 없으면 null로 두고 "데이터 없음"으로 보여주도록 수정
  ok: number | null;
  quarantined: number | null;
  excludedBlank?: number | null;
  rate?: number | null;
  // 2026-11-29(일) [Silver 격리 행 수 대조] 격리 행이 아직 Silver에 다 반영되지 않은 파일은 detail_not_ready
  state?: 'completed' | 'counts_not_recorded' | 'detail_not_ready';
  // 2026-11-29(일) [DQ 결과 화면 2단계] 보여 주는 완료 결과보다 늦게 시작한 시도가 아직 끝나지 않았는지
  newerAttempt?: boolean;
}

// 2026-11-29(일) [DQ 결과 화면 2단계: 기술 경고 · 의미 타입 검사 탭을 dq_check_result 집계로 채우려고] 파일별 기술 경고 · 의미 타입 검사 행 추가. 건수가 null이면 값을 알 수 없다(0과 다름)
export interface DqWarning {
  fileId: string;
  ruleId: string;
  name: string;
  affected: number | null;
  evaluated: number | null;
  rate: number | null;
}

export interface DqSemanticRow {
  fileId: string;
  position: number;
  column: string;
  semanticType: string | null;
  /** stored: 집계가 저장됨, not_stored: 자동 판정 확정이지만 집계가 저장되지 않음 */
  state: 'stored' | 'not_stored';
  ruleId: string | null;
  evaluated: number | null;
  nullOrBlank: number | null;
  initialPass: number | null;
  initialFail: number | null;
  cleansedPass: number | null;
  finalFail: number | null;
}

export interface DqReason {
  id: string;
  title: string;
  /** 규칙 코드 (예: FORMAT_CHECK) */
  code: string;
  count: number;
}

export interface DqCheckResult {
  total: number | null;
  ok: number | null;
  quarantined: number | null;
  // 2026-11-29(일) [전체 합계는 모든 파일이 끝나고 행 수가 있을 때만 보이려고] 빈 행 제외 · 후보 비율 · 끝나지 않은 파일 수 · 행 수가 없는 파일 수 추가
  excludedBlank?: number | null;
  rate?: number | null;
  pendingFiles?: number;
  countsMissingFiles?: number;
  warnings?: DqWarning[];
  semantic?: DqSemanticRow[];
  newerAttemptFiles?: number;
  detailNotReadyFiles?: number;
  files: DqFile[];
  reasons: DqReason[];
  /** 파일 × 규칙 격리 분포. counts는 reasons 순서와 같다 */
  matrix: Array<{ fileId: string; counts: number[] }>;
}

export interface QuarantineDetail {
  company: string;
  runId: string;
  date: string;
  total: number;
  reasons: Array<{ id: string; title: string; count: number }>;
  /** 회원사 보관 정책으로 원천 데이터를 삭제한 회차 */
  sourceDeleted: boolean;
  sourceDeletedNote?: string;
}

// 2026-11-29(일) [DQ 결과 화면 3단계: 격리 상세] 격리 행 한 페이지. 사용자 결정(2026-11-29): 관리자만, 원본 값 그대로, 한 번에 30행. fields가 null이면 원본 값을 읽지 못한 것, failures가 비면 사유가 저장되지 않은 실행
export interface QuarantineField {
  name: string;
  value: string | null;
}
export interface QuarantineFailure {
  column: string | null;
  semanticType: string | null;
  ruleId: string | null;
  value: string | null;
}
export interface QuarantinePageRow {
  fileId: string;
  fileName: string;
  recordId: string;
  quarantinedAt: string | null;
  failures: QuarantineFailure[];
  fields: QuarantineField[] | null;
}
export interface QuarantinePage {
  total: number;
  offset: number;
  pageSize: number;
  rows: QuarantinePageRow[];
}

export interface QuarantineRow {
  recordKey: string;
  fileName: string;
  customerName: string;
  phone: string;
  column: string;
  value: string;
}

// 2026-11-04(수) [SCR-008 구현]으로 DQ 리뷰 데이터 타입 추가
// 2026-11-19(목) [DQ 실행이 실패한 파일을 구분하려고] '검사 실패' 상태 추가
// 2026-11-20(금) [승인과 Silver 반영을 나눠서] '승인됨' · 'Silver 반영 중' · 'Silver 반영 실패' 상태 추가
export type DqReviewStatus = '승인 대기' | '검사 중' | '검사 실패' | '승인됨' | 'Silver 반영 중' | 'Silver 반영 실패' | 'Silver 반영 완료' | '반려';

export interface DqReviewFile {
  id: string;
  label: string;
  fileName: string;
  runId: string;
  status: DqReviewStatus;
  ok: number | null;
  quarantined: number | null;
  /** 요약 탭의 행 (파일 · DQ 실행 ID · Silver 후보 · 격리) */
  summary: Array<{ key: string; value: string }>;
  /** 규칙 결과 탭: 규칙별 격리 건수 (많은 순) */
  ruleBars: Array<{ title: string; count: number }>;
  /** 격리 데이터 탭: 문제가 된 값 강조 */
  quarantineColumns: string[];
  quarantineRows: Array<{ cells: Array<{ value: string; bad: boolean }>; reason: string }>;
}

export interface DqReviewResult {
  files: DqReviewFile[];
  /** 다른 파일이 검사 중일 때 보이는 안내 (예: "검사가 끝난 파일부터 리뷰하고 있어요 · 남은 파일 2개 · 약 35분 남음") */
  waitingText?: string;
}

// 2026-11-04(수) [SCR-009 · POP-001 구현]으로 AI 매핑 데이터 타입 추가
export type MappingDecision = 'pending' | 'approved' | 'rejected';

export interface MappingTarget {
  id: string;
  koName: string;
  code: string;
  /** 바뀌는 방식 · 예시 값 */
  subtitle: string;
  confidence: number;
  /** 연결된 원본 컬럼. 원본에 맞는 컬럼이 없으면 null */
  sourceColumn: string | null;
  decision: MappingDecision;
  /** 사람 확인이 필요한 컬럼(기준 미달) */
  needsReview: boolean;
  /** 확인이 필요한 이유 한 줄 */
  reviewReason?: string;
}

export interface MappingTable {
  id: string;
  name: string;
  bronzeName: string;
  standardName: string;
  sourceColumns: Array<{ name: string; sampleValue: string }>;
  /** 신뢰도 높은 순으로 정렬해서 준다 */
  targets: MappingTarget[];
}

export interface MappingResult {
  tables: MappingTable[];
}

export interface MappingEvidence {
  targetId: string;
  confidence: number;
  tableName: string;
  koName: string;
  sourceColumn: string;
  targetCode: string;
  /** 신뢰도 구성: 값 일치 · 표준 사전 · 이름 유사도 */
  components: Array<{ label: string; weightPercent: number; score: number; note: string }>;
  /** 샘플 20행 값 분포 */
  valueDistribution: Array<{ source: string; count: number; mappedTo: string | null }>;
  otherCandidates: Array<{ column: string; score: number }>;
}

export interface HelperReply {
  text: string;
  sources: Array<{ title: string; origin: string }>;
  proposals: Array<{ label: string; kind: 'apply-code' | 'approve' }>;
}

// 2026-11-04(수) [SCR-010 · POP-002 · POP-003 · POP-007 · SCR-013 구현]으로 Gold 반영 · 내보내기 데이터 타입 추가
export interface ExportTarget {
  id: string;
  name: string;
  service: string;
  engine: string;
  /** Fabric 복사 작업이 지원하지 않는 엔진은 false (예: MariaDB) */
  supported: boolean;
}

// 2026-11-25(수) [Gold 내보내기 사진 기준으로 조건 지정 범위를 추가해서] 내보낼 범위 선택지 타입 추가
export interface ExportScopeOption {
  id: string;
  label: string;
}

/** 첫 번째 선택지가 "전체"다 */
export interface ExportScopeGroup {
  id: string;
  label: string;
  options: ExportScopeOption[];
}

export interface ExportScope {
  groups: ExportScopeGroup[];
  columnCount: number;
}

// 2026-11-29(일) [검증 보고서 · Gold 반영을 골드 적재 결과로 합쳐서] 반영 전 검증 · 규칙 필드를 없애고 반영 표현을 적재로 수정
export interface GoldResult {
  /** 골드 적재를 마쳤는지. 마친 뒤에만 내보내기 · 내려받기가 열린다 */
  loaded: boolean;
  exportTargets: ExportTarget[];
  /** 없으면 조건 지정 없이 전체만 내보낸다 */
  exportScope?: ExportScope;
  tableName: string;
  totalColumns: number;
  /** 적재 후: Gold 건수와 격리 건수 */
  loadedCount?: number;
  quarantinedCount?: number;
  fileName?: string;
}

export interface DownloadAttempt {
  ok: boolean;
  /** 회원사에 비밀번호가 없으면 true (회원사 관리로 안내) */
  noPassword?: boolean;
  remaining?: number;
  locked?: boolean;
}

// 2026-11-29(일) [골드 적재 결과를 테이블별로 보여 주려고] 골드 적재 결과 · 테이블 상세 타입 추가
export type GoldTableLoadState = 'done' | 'running' | 'waiting' | 'failed';
export type GoldTableCsvState = 'ready' | 'making' | 'waiting' | 'failed' | 'none';

export interface GoldColumn {
  name: string;
  type: string;
  primaryKey: boolean;
  nullable: boolean;
}

export interface GoldTableResult {
  name: string;
  load: GoldTableLoadState;
  /** null이면 아직 집계하지 못한 값이다 (0은 확인된 0건) */
  goldRows: number | null;
  quarantinedRows: number | null;
  csv: GoldTableCsvState;
  failureStage?: string;
  failureReason?: string;
  schema: GoldColumn[];
}

export interface GoldLoadResult {
  batchLabel: string;
  goldRunId: string;
  mappingRunId: string;
  targetVersion: string;
  startedAt: string;
  finishedAt?: string;
  tables: GoldTableResult[];
  // 2026-11-29(일) [Gold 적재 결과를 못 읽어도 적재 상태는 보여 주려고] 서버가 아는 적재 상태와 결과를 읽지 못한 이유 추가
  loadState?: 'done' | 'running' | 'failed';
  // 2026-11-29(일) [Gold 적재가 끝난 뒤에만 내보내기를 열려고] 내보내기 가능 여부 추가
  exportReady?: boolean;
  readCode?: 'not_configured' | 'not_found' | 'read_failed' | 'no_export_rows';
  readDetail?: string;
}

export interface GoldTableRows {
  columns: string[];
  rows: string[][];
  total: number;
}

export interface GoldQuarantineRow {
  rowId: string;
  column: string;
  rule: string;
  reason: string;
}

export interface GoldQuarantineRows {
  rows: GoldQuarantineRow[];
  total: number;
}

export interface FinishedSummary {
  company: string;
  goldCount: number;
  quarantinedCount: number;
  exportedTo: string;
  finishedAt: string;
  adminNotifiedAt?: string;
  requesterNotifiedAt?: string;
}

// 2026-11-04(수) [SCR-011 구현]으로 결정 이력 타입 추가
export interface HistoryEntry {
  time: string;
  /** 단계 이름 (데이터 등록 · Bronze 적재 · DQ 리뷰 · AI 매핑 · Gold 등) */
  stage: string;
  /** 결정 이름 (예: 일괄 승인, Gold 반영) */
  action: string;
  target: string;
  who: string;
  note?: string;
  /** 되돌린 결정 (지워지지 않고 점선으로 표시) */
  reverted?: boolean;
}

// 2026-11-04(수) [ADM-001 · POP-005 구현]으로 회원사 관리 타입 추가
export type CompanyStatus = '활성' | '계약 대기' | '중지' | '종료';
export type Retention = '마이그레이션 직후 삭제' | '완료 후 30일' | '완료 후 90일' | '계약 종료 시';

export interface CompanyContact {
  name: string;
  role: string;
  email: string;
  tel: string;
}

export interface Company {
  id: string;
  name: string;
  bizNo: string;
  industry: string;
  status: CompanyStatus;
  memo: string;
  /** 보관함에 있는 회원사 (읽기 전용) */
  archived: boolean;
  contacts: CompanyContact[];
  contractStart: string;
  contractEnd: string;
  retention: Retention;
  /** 개인정보 처리 위탁 동의 */
  consent: boolean;
  updatedAt: string;
  /** 내려받기 비밀번호 설정일 (원문은 저장하지 않는다). 없으면 미설정 */
  passwordSetAt?: string;
  inProgressCount: number;
  lastUpload?: string;
  // 2026-11-18(수) [회원사 계정으로 로그인하면 회원사를 자동으로 정하려고] 연결할 Entra 로그인 계정과 연결 여부 추가 (object id는 서버만 가진다)
  // 2026-11-23(월) [한 회원사에 계정이 여러 개일 수 있어서] 로그인 계정 하나(entraUpn)를 목록(entraAccounts)으로 수정
  entraAccounts?: string[];
  entraLinked?: boolean;
  // 2026-11-24(화) [팀장님 지시: 시스템 연동 회원사는 파이프라인으로 데이터를 가져오게 해서] 회원사 유형과 실행할 파이프라인 이름 추가
  systemLinked?: boolean;
  pipelineName?: string;
}

export interface CompanyRun {
  date: string;
  runId: string;
  fileCount: number;
  // 2026-11-12(목) [건수와 격리 수는 Fabric 적재 후에만 알 수 있어서] null을 허용
  rows: number | null;
  quarantined: number | null;
  status: '등록 중' | '진행 중' | '완료';
  /** 원천 데이터 보관 · 삭제 상태 (예: "보관 중 · 11-19 삭제") */
  sourceState: string;
  files: Array<{ name: string; kind: string; rows: number | null }>;
}

// 2026-11-04(수) [CMN-007 구현]으로 3초 넘는 작업의 처리 중 화면 타입 추가
export interface TaskProgress {
  /** 작업 대상 (예: "신규 상담 시스템 · Azure Database for PostgreSQL") */
  subject: string;
  /** 하는 일 (예: "PostgreSQL로 내보내고 있어요") */
  title: string;
  /** 0~99 (끝나기 전까지 최대 99%) */
  percent: number;
  etaText: string;
  items: Array<{ title: string; detail: string; percent: number; status: '대기 중' | '진행 중' | '완료' }>;
  /** 끝난 뒤 이동할 화면 경로 */
  doneRoute?: string;
}

// 2026-11-18(수) [관리자가 처리할 회원사를 고르게] 제출 목록 · 선택한 제출 요약 · 반려 결과 · 회원사 취소 안내 타입 추가
interface QueueBase {
  id: string;
  runId: string;
  companyId: string;
  company: string;
  fileCount: number;
  // 2026-11-18(수) [같은 이름의 테스트 파일을 저장소와 대조하도록] 파일 이름 목록과 저장소 폴더 경로(컨테이너 기준) 추가
  files: string[];
  folder: string;
  canReject: boolean;
}

// 2026-11-23(월) [회원사는 업로드까지만 하고 적재는 관리자가 시작하게 바뀌어서] 한 건의 단계를 하나로 합치고 업로드 완료 · 업로드 중 탭으로 수정
/** uploading = 업로드 중, uploaded = 적재 대기, loading = 적재 중, failed = 적재 실패, review = 적재 확인 대기, working = 진행 중, unknown = 확인 필요 */
// 2026-11-24(화) [시스템 연동 회원사는 파이프라인이 가져오는 중이라서] importing(가져오는 중) · importFailed(가져오기 실패) 추가
export type QueueStage = 'uploading' | 'uploaded' | 'loading' | 'failed' | 'review' | 'working' | 'unknown' | 'importing' | 'importFailed';

/** 업로드 완료 탭 (회원사가 업로드를 마친 건) */
export interface SubmittedQueueItem extends QueueBase {
  submittedAt: string;
  stage: QueueStage;
  // 2026-11-30(월) [목록에는 있는데 gen2에는 없는 건이 있어서] 적재 시작 전 건의 등록 파일이 저장소에 하나도 없으면 true. 확인하지 못했거나 적재를 시작한 건이면 없다
  storageMissing?: boolean | null;
}

/** 업로드 중 탭 (아직 업로드를 마치지 않은 건) */
export interface PreSubmitQueueItem extends QueueBase {
  uploadedAt: string;
  stage: QueueStage;
}

/** 진행 현황에서 고를 수 있는 시스템 연동 회원사 (제출이 없어도 나온다) */
export interface LinkedCompany {
  companyId: string;
  company: string;
  pipelineName: string;
}

// 2026-11-25(수) [종료 후 데이터 삭제가 끝나기 전에 창을 닫아도 다시 볼 수 있게] 삭제가 끝나지 않은 건(deleting) 타입 추가
/** 삭제 중 탭 (종료 후 데이터 삭제를 시작했지만 Bronze 삭제가 끝나지 않은 건). running = 지우는 중, failed = 일부 실패해 다시 시도해야 함 */
export interface DeletingQueueItem {
  id: string;
  runId: string;
  companyId: string;
  company: string;
  fileCount: number;
  files: string[];
  deleteState: 'running' | 'failed';
  deletedAt: string;
}

// 2026-12-01(화) [관리자가 회원사를 고르기 전에도 모든 건이 어느 단계인지 보려고] 전체 회원사 현황(건별 현재 단계) 타입 추가
/** 단계 상태: run = 진행 중, now = 지금 관리자가 할 일, err = 오류, next = 대기, done = 끝남 */
export type OverviewState = 'run' | 'now' | 'err' | 'next' | 'done';

/** 열려 있는 건 하나. stage는 진행 현황 카드 순서(0 데이터 등록 ~ 6 골드 테이블 적재) */
export interface BatchOverviewItem {
  id: string;
  runId: string;
  companyId: string;
  company: string;
  fileCount: number;
  files: string[];
  stage: number;
  state: OverviewState;
}

export interface BatchOverview {
  items: BatchOverviewItem[];
}

export interface BatchQueue {
  submitted: SubmittedQueueItem[];
  notSubmitted: PreSubmitQueueItem[];
  linked?: LinkedCompany[];
  deleting?: DeletingQueueItem[];
}

/** 연동 데이터 가져오기 시작 결과. registered가 true이면 이미 파일 등록까지 끝난 건이다 */
export interface ImportStarted {
  id: string;
  runId: string;
  company: string;
  registered: boolean;
}

/** 연동 데이터 가져오기 진행 상태 (running 중에는 화면이 다시 읽는다) */
export interface ImportRun {
  status: 'notStarted' | 'running' | 'succeeded' | 'failed' | 'unknown';
  registered: boolean;
  fileCount?: number;
  message?: string;
}

// 2026-11-23(월) [업로드 완료 화면에 업로드한 내용을 보여주려고] 업로드 요약 타입 추가
export interface UploadSummary {
  runId: string;
  company: string;
  fileCount: number;
  files: string[];
  submittedAt?: string | null;
}

// 2026-11-26(목) [회원사가 올린 업로드의 진행 상태를 보게 하려고] 내 제출 목록 항목 타입 추가
/** waiting = 관리자가 적재를 시작하기 전, bronze = 적재 중이거나 적재 확인 대기, prep = 적재 확인 뒤 프로파일링 시작 전, profiling = 프로파일링 이후, finished = 종료, rejected = 반려 */
export type MemberBatchPhase = 'waiting' | 'bronze' | 'prep' | 'profiling' | 'finished' | 'rejected';

// 2026-11-27(금) [회원사 진행 상황이 관리자 진행 현황과 같은 단계를 보이게 하려고] 프로파일링 · 실버 테이블 적재 단계 상태 타입 추가
export interface MemberStages {
  profiling: StageState;
  silver: StageState;
  // 2026-11-27(금) [관리자가 AI 매핑 중인데 회원사 화면은 실버 적재로 보이던 문제]로 타겟 설계 · AI 매핑 단계 추가 (구버전 서버는 보내지 않는다)
  target?: StageState;
  mapping?: StageState;
}

export interface MemberBatch {
  id: string;
  runId: string;
  phase: MemberBatchPhase;
  // 2026-11-27(금) [회원사 진행 상황이 관리자 진행 현황과 같은 단계를 보이게 하려고] 프로파일링 이후 단계 상태 추가. 서버가 읽지 못하면 null
  stages?: MemberStages | null;
  fileCount: number;
  files: string[];
  submittedAt: string | null;
  startedAt: string | null;
  reviewedAt: string | null;
  finishedAt: string | null;
  rejectedAt: string | null;
}

export interface BatchSummary {
  id: string;
  runId: string;
  companyId: string;
  company: string;
  // 2026-11-23(월) [브론즈 적재를 관리자가 시작하게 바뀌어서] 적재를 시작한 시각 추가
  startedAt?: string | null;
  submittedAt?: string | null;
  reviewedAt?: string | null;
  finishedAt?: string | null;
  rejectedAt?: string | null;
  // 2026-11-23(월) [프로파일링 화면이 시작 버튼을 보일지 정하려고] 프로파일링 · DQ 파이프라인을 시작했는지 추가
  profilingStarted?: boolean;
}

/** files: deleted = 저장소 파일 삭제함, none = 지울 파일 없음, failed = 반려는 됐지만 파일 삭제 실패 */
export interface RejectResult {
  rejectedAt: string;
  files: 'deleted' | 'none' | 'failed';
}

// 2026-11-25(수) [적재 후 프로파일링 전 종료 때 Bronze 데이터까지 지우려고] 종료 후 데이터 삭제 상태 타입 추가
/** mode: bronze = Landing과 Bronze를 지움, landing_only_load_failed = 적재가 실패한 건이라 Landing만, landing_only_not_configured = 삭제 설정이 없어 Landing만.
 *  state: done = 끝남, running = 지우는 중, failed = 실패했거나 아직 시작하지 못해 다시 눌러야 함 */
export interface DataDeleteState {
  mode: 'bronze' | 'landing_only_load_failed' | 'landing_only_not_configured';
  state: 'done' | 'running' | 'failed';
  landing: 'deleted' | 'none' | 'failed' | null;
  bronze: { total: number; succeeded: number; running: number; failed: number };
}

/** 관리자가 취소한 회원사 자신의 최근 제출 */
export interface CancelledBatch {
  id: string;
  runId: string;
  rejectedAt: string;
  /** 관리자가 사유를 Teams로 알렸는지 */
  noticeSent: boolean;
}

// 2026-11-30(월) [보안 상태 팝업이 서버가 읽은 값만 보이게] 보안 상태 응답 형식 추가
export interface SecurityStatusRow {
  id: string;
  title: string;
  summary: string;
  /** 설정값 읽기 · 실행 중 검사 · 서버 코드 값 읽기 */
  method: string;
  evidence: string[];
}
export interface SecurityStatus { rows: SecurityStatusRow[]; checkedAt: string }
