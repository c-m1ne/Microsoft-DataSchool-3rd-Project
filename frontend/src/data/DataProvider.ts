// 2026-11-04(수) [백엔드 · AI 미구현 단계에서 데이터를 한 통로로만 받을 필요]로 데이터 제공 인터페이스 추가
import type { BatchOverview, BatchQueue, ImportRun, ImportStarted, BatchSummary, BronzeResult, CancelledBatch, DataDeleteState, IngestRun, RejectResult, UploadSummary, TaskProgress, Company, CompanyRun, HistoryEntry, DownloadAttempt, FinishedSummary, MemberBatch, GoldResult, GoldLoadResult, GoldTableRows, GoldQuarantineRows, HelperReply, MappingEvidence, MappingResult, DqCheckResult, DqReviewResult, MyCompany, SelectableMember, ProfilingResult, ProgressSnapshot, QuarantineDetail, QuarantinePage, QuarantineRow, SecurityStatus } from './types';
import type { UploadFilesFn } from './upload';

/**
 * 화면이 데이터를 받는 유일한 통로.
 * 백엔드 · AI 미구현 단계에서는 빈 값을 돌려준다.
 * 연동 시 구현체만 교체한다 (화면 코드는 수정하지 않는다).
 */
export interface DataProvider {
  readonly kind: 'empty' | 'api';
  publicTermSnapshot?: ReturnType<typeof import('./publicTermSnapshot').createPublicTermSnapshotApi>;
  getMappingWebPreview?: ReturnType<typeof import('./mappingWebPreview').createMappingWebPreviewApi>;
  operationalMappingReview?: ReturnType<typeof import('./operationalMappingReview').createOperationalMappingReviewApi>;
  mappingExecution?: ReturnType<typeof import('./mappingExecution').createMappingExecutionApi>;
  // 2026-11-29(일) [Gold 테이블을 대상 DB로 내보내려고] 대상 연결 · 내보내기 API 추가 (요청사는 없음)
  goldExport?: ReturnType<typeof import('./goldExport').createGoldExportApi>;
  getRagWebReview?: ReturnType<typeof import('./ragWebReview').createRagWebReviewApi>;
  getMappingReadiness?: (batchId: string, signal: AbortSignal, targetVersion?: string) => Promise<import('../pages/mapping/MappingReadinessPanel').MappingReadiness>;
  publicTargetSearch?: ReturnType<typeof import('./directSourceCsv').createPublicTargetSearchApi>;
  directCsvAssistant?: ReturnType<typeof import('./directSourceCsv').createDirectCsvAssistantApi>;
  directSourceCsv?: ReturnType<typeof import('./directSourceCsv').createDirectSourceCsvApi>;
  // 2026-11-23(Mon) [AI Target design accepts Fabric Bronze sources] added the optional Bronze source client
  bronzeSources?: ReturnType<typeof import('./bronzeSource').createBronzeSourceApi>;
  getAiMappingSuggestions?: ReturnType<typeof import('./directSourceCsv').createAiMappingSuggestionsApi>;
  // 2026-11-23(월) [관리자가 타겟 설계를 서버에 확정하려고] 타겟 확정 · 조회 · 취소 호출 자리 추가. 관리자만 쓴다
  targetConfirm?: ReturnType<typeof import('./targetConfirm').createTargetConfirmApi>;
  // 2026-11-26(목) [타겟 설계가 끝나기 전에는 AI 매핑을 잠그려고] 관리자 · 조회자가 타겟 확정 여부만 읽는 함수 추가
  /** 이 건의 타겟 설계가 서버에 확정됐는지 */
  readTargetConfirmed?: (batchId: string, signal?: AbortSignal) => Promise<boolean>;
  /** 진행 현황 (SCR-003). 데이터가 아직 없으면 null */
  getProgress(): Promise<ProgressSnapshot | null>;
  // 2026-11-04(수) [SCR-004 구현]으로 회원사 선택 목록 조회 추가
  /** 데이터 등록(SCR-004)의 회원사 선택 목록. 없으면 빈 배열 */
  getSelectableMembers(): Promise<SelectableMember[]>;
  // 2026-11-18(수) [회원사 계정으로 로그인하면 회원사를 자동으로 정하려고] 로그인한 계정의 회원사 조회 함수 추가 (없으면 화면에서 고른다)
  /** 계정에 연결된 회원사. 연결이 없거나 사용할 수 없으면 MemberAccessError */
  getMyCompany?(): Promise<MyCompany>;
  // 2026-11-04(수) [SCR-005 구현]으로 Bronze 결과 · 제출 · 확인 · Teams 알림 함수 자리 추가
  /** Bronze 적재 결과. 아직 적재 전이면 null */
  getBronzeResult(signal?: AbortSignal): Promise<BronzeResult | null>;
  // 2026-11-04(수) [SCR-006 구현]으로 프로파일링 결과 · 에이전트 선택 함수 자리 추가
  /** 프로파일링 결과. 아직 없으면 null */
  getProfiling(): Promise<ProfilingResult | null>;
  // 2026-11-19(목) [프로파일링 · DQ 파이프라인이 실패했을 때 다시 시작할 수 있게] 재시도 함수 추가. 연동 전에는 없다
  /** 실패한 프로파일링 · DQ 검사를 다시 시작한다 */
  retryProfiling?(): Promise<void>;
  // 2026-11-23(월) [프로파일링을 프로파일링 화면의 시작 버튼으로 시작하게 바뀌어서] 시작 함수 추가. 연동 전에는 없다
  /** 적재 확인을 마친 건의 프로파일링 · DQ 검사를 시작한다 */
  startProfiling?(): Promise<void>;
  /** 분야별 에이전트 선택 (AI 연동 전에는 없다) */
  chooseAgent?(domain: string): Promise<void>;
  // 2026-11-04(수) [SCR-007 · POP-006 구현]으로 DQ 검사 결과 · 격리 데이터 조회 · 내려받기 함수 자리 추가
  /** DQ 검사 결과. 아직 없으면 null */
  getDqCheck(): Promise<DqCheckResult | null>;
  /** 격리 데이터 요약 (팝업). 없으면 null */
  getQuarantineDetail(): Promise<QuarantineDetail | null>;
  /** 사유별 격리 행 미리보기 */
  getQuarantineRows(reasonId: string): Promise<QuarantineRow[]>;
  // 2026-11-29(일) [DQ 결과 화면 3단계] 실제 제공자의 관리자만 가진다. fileId는 all 또는 파일 ID, offset은 0부터 격리 행 단위(한 번에 30행)
  getQuarantinePage?(fileId: string, offset: number): Promise<QuarantinePage | null>;
  /** 격리 데이터 내려받기 (비밀번호 · 방식 미정, 연동 전에는 없다) */
  downloadQuarantine?(format: 'csv' | 'xlsx', maskPii: boolean): Promise<void>;
  // 2026-11-04(수) [SCR-008 구현]으로 DQ 리뷰 조회 · 결정 · 되돌리기 함수 자리 추가
  /** DQ 리뷰 대상. 아직 없으면 null */
  getDqReview(): Promise<DqReviewResult | null>;
  /** 승인(silver) 또는 반려(reject) 기록 (연동 전에는 없다) */
  decideDqReview?(fileIds: string[], decision: 'silver' | 'reject'): Promise<void>;
  /** 직전 DQ 리뷰 결정 되돌리기. Silver 반영을 시작한 파일은 서버가 거절한다 (연동 전에는 없다) */
  undoDqReview?(fileIds: string[]): Promise<void>;
  // 2026-11-20(금) [승인한 파일만 Silver에 반영하려고] 승인한 파일의 Silver 적재 시작 함수 자리 추가
  /** 승인한 파일의 Silver 적재 시작. 시작하면 되돌릴 수 없다 (연동 전에는 없다) */
  startSilverLoad?(fileIds: string[]): Promise<void>;
  /** 조회자의 권한 요청 (방식 미정, 연동 전에는 없다) */
  requestApproverRole?(): Promise<void>;
  // 2026-11-04(수) [SCR-009 · POP-001 구현]으로 AI 매핑 조회 · 결정 · 근거 · 매핑 도우미 함수 자리 추가
  /** AI 매핑 결과. 아직 없으면 null */
  getMapping(): Promise<MappingResult | null>;
  /** 매핑 한 건 승인 · 반려 (연동 전에는 없다) */
  decideMapping?(targetId: string, decision: 'approve' | 'reject'): Promise<void>;
  /** 확실한 컬럼 모두 승인 (범위: 이 표 또는 전체, 연동 전에는 없다) */
  approveSureMappings?(scope: 'table' | 'all', tableId: string): Promise<void>;
  /** 매핑 근거 (신뢰도 구성 · 값 분포 · 다른 후보) */
  getMappingEvidence?(targetId: string): Promise<MappingEvidence>;
  /** 매핑 도우미(RAG)에게 질문 (AI 연동 전에는 없다) */
  askMappingHelper?(question: string, targetId: string | null): Promise<HelperReply>;
  // 2026-11-04(수) [SCR-010 · POP-002 · POP-003 · POP-007 · SCR-013 구현]으로 Gold 조회 · 반영 · 내보내기 · 내려받기 · 종료 요약 함수 자리 추가
  /** 골드 적재 완료 여부와 내보내기 정보. 아직 없으면 null */
  getGold(): Promise<GoldResult | null>;
  // 2026-11-25(수) [내보낼 범위를 조건으로 고를 수 있어서] 내보내기 · 내려받기에 범위 매개 변수와 건수 미리보기 함수 추가
  /** 대상 DB로 내보내기. scope는 그룹 ID → 선택지 ID (연동 전에는 없다) */
  exportGold?(targetId: string, scope?: Record<string, string>): Promise<void>;
  /** 고른 범위의 Gold 건수 (연동 전에는 없다) */
  countGoldScope?(scope: Record<string, string>): Promise<number>;
  // 2026-11-10(화) [파일을 저장소로 올려야 해서] 배치 생성 · 업로드 주소 요청 · 저장소 올리기를 한 번에 하는 함수 추가. 연동 전에는 없다
  uploadFiles?: UploadFilesFn;
  // 2026-11-16(월) [적재 시작을 Fabric 파이프라인 실행으로 연결]하려고 적재 시작 · 진행 상태 조회 함수 추가. 연동 전에는 없다
  /** 업로드를 마친 배치의 Bronze 적재를 시작한다. fabricRunId가 없으면 Fabric 연결이 설정되지 않은 것이다 */
  startIngest?(batchId: string): Promise<{ fabricRunId: string | null }>;
  /** 적재 진행 상태와 단계 목록 */
  getIngestRun?(batchId: string): Promise<IngestRun>;
  /** 회원사 비밀번호로 암호 건 파일 내려받기 (방식 미정, 연동 전에는 없다) */
  downloadGold?(format: 'csv' | 'xlsx', includeQuarantine: boolean, password: string, scope?: Record<string, string>): Promise<DownloadAttempt>;
  // 2026-11-29(일) [골드 적재 결과를 테이블별로 보여 주려고] 적재 결과 · 테이블 행 · 격리 행 · CSV 받기 · 다시 만들기 함수 자리 추가. 연동 전에는 없다
  /** 골드 적재 결과(테이블별). 아직 없으면 null */
  getGoldLoadResult?(): Promise<GoldLoadResult | null>;
  /** 골드 테이블의 현재 데이터를 쪽 단위로 본다 */
  getGoldTableRows?(table: string, page: number): Promise<GoldTableRows>;
  /** 이번 실행에서 격리된 행을 쪽 단위로 본다 */
  getGoldQuarantineRows?(table: string, page: number): Promise<GoldQuarantineRows>;
  /** 테이블 CSV 받기 (서버가 소유 여부를 확인한 뒤 내려 준다) */
  downloadGoldTableCsv?(table: string): Promise<void>;
  /** 골드 적재는 그대로 두고 테이블 CSV만 다시 만든다 */
  retryGoldTableCsv?(table: string): Promise<void>;
  /** 마이그레이션 종료 요약 (SCR-013). 없으면 null */
  getFinishedSummary(): Promise<FinishedSummary | null>;
  // 2026-11-04(수) [SCR-011 구현]으로 결정 이력 조회 함수 추가
  /** 결정 이력 (최신순). 없으면 빈 배열 */
  getHistory(): Promise<HistoryEntry[]>;
  // 2026-11-04(수) [ADM-001 · POP-005 구현]으로 회원사 조회 · 저장 · 보관 · 삭제 · 이력 함수 자리 추가
  /** 회원사 전체 (보관함 포함) */
  getCompanies(): Promise<Company[]>;
  /** 회원사 저장. 새 회원사는 id가 빈 문자열, 비밀번호는 서버에서 해시로 저장한다 (연동 전에는 없다) */
  saveCompany?(company: Company, newPassword?: string): Promise<Company>;
  /** 보관 · 복원 (연동 전에는 없다) */
  setCompanyArchived?(id: string, archived: boolean): Promise<void>;
  /** 삭제 (되돌릴 수 없다, 연동 전에는 없다) */
  deleteCompany?(id: string): Promise<void>;
  /** 회원사의 데이터 · 파일 이력 */
  getCompanyRuns?(id: string): Promise<CompanyRun[]>;
  // 2026-11-04(수) [CMN-007 구현]으로 처리 중 작업 진행률 조회 함수 자리 추가 (진행률은 SignalR로 받을 예정)
  /** 진행 중인 긴 작업. 없으면 null (연동 전에는 없다) */
  getTaskProgress?(): Promise<TaskProgress | null>;
  // 2026-11-23(월) [회원사는 업로드까지만 하고 적재는 관리자가 시작하게 바뀌어서] 업로드 완료 알림과 업로드 요약 조회 추가
  /** 회원사가 업로드를 마쳤다고 알린다. 연동 전에는 없다 */
  completeUpload?(batchId: string): Promise<{ submittedAt: string }>;
  /** 업로드 완료 화면에 보여줄 요약. 없으면 null */
  getUploadSummary?(): Promise<UploadSummary | null>;
  /** 관리자 적재 확인 · 다음 단계로. 연동 전에는 없다 */
  confirmBronze?(): Promise<{ reviewedAt: string }>;
  /** Teams 알림 전송 (방식 미정). 연동 전에는 없다 */
  sendTeamsNotice?(target: 'admin' | 'requester'): Promise<{ sentAt: string }>;
  // 2026-11-18(수) [관리자가 처리할 회원사를 고르게] 제출 목록 · 선택한 제출 요약 · 반려 · 반려 알림 · 종료 · 회원사 취소 안내 함수 추가. 연동 전에는 없다
  /** 아직 끝나지 않은 제출 목록 (업로드 완료 · 업로드 중) */
  getBatchQueue?(): Promise<BatchQueue>;
  // 2026-12-01(화) [관리자가 회원사를 고르기 전에도 모든 건이 어느 단계인지 보려고] 열려 있는 모든 건의 현재 단계 읽기 함수 추가. 연동 전에는 없다
  getBatchOverview?(): Promise<BatchOverview>;
  // 2026-11-24(화) [시스템 연동 회원사의 데이터를 파이프라인으로 가져오려고] 연동 데이터 가져오기 시작 · 상태 읽기 함수 추가. 연동 전에는 없다
  /** 시스템 연동 회원사의 파이프라인을 실행한다. 진행 중이거나 실패한 건이 있으면 같은 제출로 이어서 한다 */
  startLinkedImport?(companyId: string): Promise<ImportStarted>;
  /** 가져오기 진행 상태. 끝나면 서버가 파일을 등록하고 업로드 완료로 표시한다 */
  getImportRun?(batchId: string): Promise<ImportRun>;
  /** 선택한 제출의 현재 상태. 없으면 null */
  getBatchSummary?(batchId: string): Promise<BatchSummary | null>;
  /** 관리자 반려. 사유는 필수이고 저장소 파일을 함께 지운다 */
  rejectBatch?(batchId: string, reason: string): Promise<RejectResult>;
  /** 반려한 건을 회원사에 Teams로 알린다 (건당 한 번) */
  sendRejectionNotice?(batchId: string): Promise<{ sentAt: string }>;
  /** 관리자 종료 (SCR-013). 목록에서 빠진다 */
  finishBatch?(batchId: string): Promise<{ finishedAt: string }>;
  // 2026-11-25(수) [적재 후 프로파일링 전 종료 때 Bronze 데이터까지 지우려고] 종료 후 데이터 삭제 시작(다시 누르면 못 끝낸 부분만 이어서)과 진행 읽기 함수 추가. 연동 전에는 없다
  /** 종료하고 Landing과 Bronze 데이터를 지운다. 프로파일링을 시작하기 전까지만 된다. 이미 시작한 건에 다시 부르면 못 끝낸 부분만 이어서 한다 */
  finishAndDeleteBatch?(batchId: string): Promise<DataDeleteState>;
  /** 종료 후 데이터 삭제의 진행 상태 */
  getDataDeleteState?(batchId: string): Promise<DataDeleteState>;
  // 2026-11-26(목) [회원사가 올린 업로드가 어디까지 진행됐는지 보게 하려고] 내 회원사의 제출 목록 조회 함수 추가. 연동 전에는 없다
  /** 업로드를 마친 내 제출 목록 (최신순, 최근 20건) */
  getMyBatches?(): Promise<MemberBatch[]>;
  /** 회원사의 가장 최근 제출을 관리자가 취소했다면 그 건. 아니면 null */
  getCancelledBatch?(): Promise<CancelledBatch | null>;
  // 2026-11-18(수) [상태 줄이 브라우저 인터넷 상태만 보고 "연결됨"이라고 해서] 서버에 실제로 닿는지 확인하는 함수 추가
  /** 서버에 닿으면 true. 없으면 상태 줄은 브라우저의 인터넷 상태만 쓴다 */
  checkConnection?(): Promise<boolean>;
  // 2026-11-30(월) [보안 상태 팝업이 목업 값이 아니라 서버가 읽은 값을 보이게] 보안 상태 조회 추가
  /** 서버가 실제 값을 읽어 확인한 보안 항목. 확인하지 못한 항목은 오지 않는다 */
  getSecurityStatus?(): Promise<SecurityStatus>;
}

export const emptyProvider: DataProvider = {
  kind: 'empty',
  getProgress: async () => null,
  getSelectableMembers: async () => [],
  getBronzeResult: async () => null,
  getProfiling: async () => null,
  getDqCheck: async () => null,
  getDqReview: async () => null,
  getMapping: async () => null,
  getGold: async () => null,
  getHistory: async () => [],
  getCompanies: async () => [],
  getFinishedSummary: async () => null,
  getQuarantineDetail: async () => null,
  getQuarantineRows: async () => [],
};
