// 2026-11-26(목) [골드 테이블 적재 화면에서 적재를 시작하려고] 골드 적재 시작 · 상태 조회와 안내 문구 추가
import { createMappingDisplayReader } from './mappingDisplayReader.mjs';

type ApiCall = <T>(path: string, init?: RequestInit) => Promise<T>;

export interface MappingExecutionRelease {
  releaseId: string;
  fileId?: string;
  preparedAt: string | null;
  preparationCode: string | null;
  preparationPending: boolean;
  preparationJobRegistered: boolean;
  preparationRetryAllowed?: boolean;
  executionRetryAllowed?: boolean;
  preparationFailureAwaitingFabric?: boolean;
  fabricJobId?: string | null;
  approvedAt: string | null;
  activatedAt: string | null;
  revokedAt: string | null;
  dispatchedAt: string | null;
  executionStatus: string | null;
  executionCode: string | null;
  completedAt: string | null;
  joinBaseRows?: number | null;
  joinOutputRows?: number | null;
  mappingRunId?: string | null;
  fabricStatus: string | null;
}

export interface MappingExecutionBlocker {
  releaseId: string;
  fileId: string;
  version: string;
  fabricJobId: string | null;
  fabricStatus: string | null;
  executionStatus: string | null;
  goldStatus: string | null;
  sameSource: boolean;
  retirementAllowed: boolean;
}

export interface GoldLoadStatus {
  fabricJobId?: string | null;
  status: string | null;
  fabricStatus?: string | null;
  code?: string | null;
  retryAllowed?: boolean;
}

export function createMappingExecutionApi(call: ApiCall, displayCall: ApiCall = call) {
  const root = (batchId: string) => `/api/batches/${encodeURIComponent(batchId)}/mapping-execution/releases`;
  const release = (batchId: string, releaseId: string) => `${root(batchId)}/${encodeURIComponent(releaseId)}`;
  const targetQuery = (targetVersion: string, fileId?: string) =>
    `?targetVersion=${encodeURIComponent(targetVersion)}` + (fileId ? `&fileId=${encodeURIComponent(fileId)}` : '');
  function verifyFile<T extends MappingExecutionRelease | undefined>(value: T, fileId?: string): T {
    if (fileId && value && value.fileId !== fileId) throw new Error('Execution release file scope mismatch.');
    return value;
  }
  const display = createMappingDisplayReader({
    readCurrent: async (batchId, targetVersion, fileId) =>
      verifyFile(await displayCall<MappingExecutionRelease | undefined>(`${root(batchId)}/current${targetQuery(targetVersion, fileId)}`), fileId),
    readRelease: async (batchId, releaseId, fileId) =>
      verifyFile(await displayCall<MappingExecutionRelease>(release(batchId, releaseId)), fileId),
    isActive: value => executionDisplay(value).polling === true,
  });
  return {
    currentForDisplay: display.current,
    readForDisplay: display.read,
    current: async (batchId: string, targetVersion: string, signal?: AbortSignal, fileId?: string) =>
      verifyFile(await call<MappingExecutionRelease | undefined>(`${root(batchId)}/current${targetQuery(targetVersion, fileId)}`, { signal }), fileId),
    read: async (batchId: string, releaseId: string, signal?: AbortSignal, fileId?: string) =>
      verifyFile(await call<MappingExecutionRelease>(release(batchId, releaseId), { signal }), fileId),
    prepare: (batchId: string, targetVersion: string, expectedReleaseId: string, fileId?: string) =>
      call<{ releaseId: string }>(`${root(batchId)}/prepare${targetQuery(targetVersion, fileId)}&expectedReleaseId=${encodeURIComponent(expectedReleaseId)}`, { method: 'POST' }),
    transition: (batchId: string, releaseId: string, action: 'approve' | 'activate' | 'start') =>
      call(`${release(batchId, releaseId)}/${action}`, { method: 'POST' }),
    retryExecution: (batchId: string, releaseId: string, expectedJobId: string) =>
      call(`${release(batchId, releaseId)}/retry-execution?expectedJobId=${encodeURIComponent(expectedJobId)}`, { method: 'POST' }),
    blocker: (batchId: string, releaseId: string) =>
      call<MappingExecutionBlocker | undefined>(`${release(batchId, releaseId)}/blocker`),
    retireBlocker: (batchId: string, releaseId: string, blocker: MappingExecutionBlocker) =>
      call(`${release(batchId, releaseId)}/retire-blocker?expectedBlockerId=${encodeURIComponent(blocker.releaseId)}&expectedBlockerVersion=${encodeURIComponent(blocker.version)}` +
        (blocker.fabricJobId ? `&expectedJobId=${encodeURIComponent(blocker.fabricJobId)}` : ''), { method: 'POST' }),
    goldLoad: {
      start: (batchId: string, releaseId: string) =>
        call<GoldLoadStatus>(`${release(batchId, releaseId)}/gold-load`, { method: 'POST' }),
      current: (batchId: string, releaseId: string, signal?: AbortSignal) =>
        call<GoldLoadStatus | undefined>(`${release(batchId, releaseId)}/gold-load`, { signal }),
      read: (batchId: string, releaseId: string, jobId: string, signal?: AbortSignal) =>
        call<{ fabricStatus: string }>(`${release(batchId, releaseId)}/gold-load/${encodeURIComponent(jobId)}`, { signal }),
    },
  };
}

export function isPrepared(release?: MappingExecutionRelease) {
  return Boolean(release?.preparedAt && release.preparationCode === 'package.content.verified.v1' && !release.revokedAt);
}

// Input verification permits dispatch; it is not proof of a prepared package or Gold candidate.
export function isExecutionReady(release?: MappingExecutionRelease) {
  return isPrepared(release) || Boolean(release && !release.revokedAt && !release.preparedAt &&
    !release.preparationPending && release.preparationCode === 'preparation.deferred.v1');
}

function finishedFabric(status: string | null) {
  return status === 'Completed' || status === 'Succeeded';
}

function failedFabric(status: string | null) {
  return status === 'Failed' || status === 'Cancelled' || status === 'Deduped';
}

export function executionDisplay(release?: MappingExecutionRelease): { text: string; polling?: boolean } {
  if (!release) return { text: '타겟모델을 저장하고 현재 판본의 서버 저장 이력을 확인해 주세요.' };
  if (release.preparationRetryAllowed && !release.revokedAt && !release.dispatchedAt)
    return { text: release.fabricStatus === 'Cancelled' ? '실행 준비 취소 · 재시도 가능' : '실행 준비 실패 · 재시도 가능' };
  if (release.executionStatus === 'RETIRED_UNCLAIMED')
    return { text: '이전 미실행 릴리스 종료 · 실행 잠금 해제' };
  if (release.executionRetryAllowed === true && release.dispatchedAt && !release.revokedAt &&
      (!release.completedAt || (release.executionStatus === 'FAILED' && !release.preparedAt &&
        ['preparation.deferred.v1', 'preparation.claim_failed.v1'].includes(release.preparationCode ?? ''))))
    return { text: '매핑엔진 실행 실패 · 재시도 가능' };
  if (release.preparationFailureAwaitingFabric && !release.revokedAt)
    return { text: '실행 준비 실패 · Fabric 종료 확인 중', polling: true };
  if (release.executionStatus === 'FAILED' || failedFabric(release.fabricStatus))
    return { text: release.dispatchedAt ? '매핑엔진 실행 실패' : '실행 준비 실패' };
  if (release.revokedAt) return { text: '실행 승인이 철회됐어요.' };
  if (release.completedAt) {
    if (release.executionStatus === 'CANDIDATE_READY' || release.executionStatus === 'CANDIDATE_READY_WITH_QUARANTINE')
      return { text: release.executionStatus === 'CANDIDATE_READY_WITH_QUARANTINE'
        ? '매핑엔진 완료 · Gold 후보 적재 완료 · 격리 행 있음'
        : '매핑엔진 완료 · Gold 후보 적재 완료' };
    if (release.executionStatus === 'SUCCEEDED' || release.executionStatus === 'COMPLETED_WITH_QUARANTINE')
      return { text: '매핑엔진 완료 · Gold 적재 결과는 별도 조회가 필요해요.' };
    return { text: '매핑엔진 처리 결과 확인이 필요해요.' };
  }
  if (release.dispatchedAt) {
    if (finishedFabric(release.fabricStatus))
      return { text: 'Fabric 작업 종료 · 변환 결과 보고 대기 중', polling: true };
    return { text: release.fabricStatus === 'Unavailable'
      ? '매핑엔진 실행 상태를 확인하는 중'
      : '매핑엔진 실행 중', polling: true };
  }
  if (release.approvedAt) return { text: '실행 승인 완료' };
  if (isPrepared(release)) return { text: '실행 준비 완료' };
  if (isExecutionReady(release)) return { text: '실행 입력 확인 완료 · 실행 시 패키지 검증' };
  if (release.preparationPending) {
    if (finishedFabric(release.fabricStatus))
      return { text: 'Fabric 준비 작업 종료 · 실행 패키지 검증 결과 대기 중', polling: true };
    return { text: release.preparationJobRegistered ? '실행 준비 중' : 'Fabric 작업 접수 여부가 불명확해요. 중복 요청을 차단했으니 모니터링과 서버 기록을 확인해 주세요.', polling: true };
  }
  if (release.preparationCode) return { text: '실행 준비가 차단됐어요.' };
  return { text: '실행 릴리스가 등록됐어요. Fabric에 진행 중인 작업이 없는지 확인한 후 실행 패키지를 준비할 수 있어요.' };
}

// 2026-11-27(금) [저장 및 실행 상태를 진행 현황처럼 한 줄 단계로 보여 달라는 요청]으로 실행 상태의 단계 색을 정하는 함수 추가
export type StatusTone = 'done' | 'run' | 'now' | 'err' | 'next';

export function executionTone(release?: MappingExecutionRelease): StatusTone {
  if (!release) return 'next';
  if (release.executionStatus === 'RETIRED_UNCLAIMED') return 'err';
  if (release.executionStatus === 'FAILED' || failedFabric(release.fabricStatus)) return 'err';
  if (release.preparationRetryAllowed && !release.revokedAt && !release.dispatchedAt) return 'err';
  if (release.completedAt) return 'done';
  if (executionDisplay(release).polling) return 'run';
  if (release.approvedAt || isExecutionReady(release)) return 'now';
  return 'next';
}

const blockers: Record<string, string> = {
  // 2026-11-27(금) [매핑엔진 테스트에서 REQUIRED_TARGET_UNMAPPED가 영어 코드 그대로 보인다는 제보]로 한국어 안내 추가
  REQUIRED_TARGET_UNMAPPED: '필수 타겟 컬럼에 연결된 원본이 없어서 실행을 막았어요. 대응 원본이 없는 필수(PK 등) 타겟 컬럼에 원본을 연결하거나 타겟 설계에서 필수 여부를 확인해 주세요. 어느 컬럼인지는 Fabric이 알려주지 않아 화면의 "대응 원본 없음" 표시로 찾아야 해요.',
  target_delivery_design_metadata_required: '타겟의 기본 키와 물리 자료형을 확정해 주세요.',
  TRANSFORM_ARGUMENTS_UNRESOLVED: '변환 연산자와 필요한 인자를 확정해 주세요. 날짜 변환에는 원본 날짜 형식이 필요할 수 있어요.',
  mapping_execution_delivery_required: '현재 타겟·매핑 판본의 OneLake 저장 이력을 확인하지 못했어요. 타겟모델저장을 먼저 진행해 주세요.',
  mapping_execution_delivery_unavailable: 'OneLake 저장 증거를 읽지 못했어요. 저장소 연결 상태를 확인해 주세요.',
  mapping_execution_evidence_changed: '타겟, 매핑 결정 또는 Silver 입력이 변경됐어요. 확정 상태를 다시 확인해 주세요.',
  mapping_execution_configuration_required: '이 환경에서 매핑엔진 실행 설정을 확인해 주세요.',
  mapping_execution_concurrent_change: '다른 요청이 실행 상태를 변경했어요. 현재 상태를 다시 확인해 주세요.',
  mapping_execution_blocker_changed: '배치 잠금 또는 현재 실행 릴리스가 변경됐어요. 실행 상태를 새로고침해 주세요.',
  mapping_execution_blocker_not_allowed: '이전 실행의 안전한 종료 조건을 충족하지 못했어요. 원본별 실행 및 Gold 처리 상태를 확인해 주세요.',
  mapping_execution_unclaimed_failed_retired: '실행 권한 획득 전 실패한 이전 릴리스를 종료했어요.',
  mapping_execution_unclaimed_cancelled_retired: '실행 권한 획득 전 취소된 이전 릴리스를 종료했어요.',
  mapping_execution_undispatched_retired: '실행을 접수하지 않은 이전 릴리스를 종료했어요.',
  mapping_execution_batch_active: '이 배치의 다른 매핑 실행 릴리스가 활성 상태예요. 후속 처리 및 잠금 해제 여부를 담당자와 확인한 뒤 다시 실행해 주세요.',
  mapping_preparation_dispatch_failed: 'Fabric 준비 요청의 결과가 불명확해요. 중복 실행을 차단했으니 Fabric 작업과 서버 기록을 확인해 주세요.',
  mapping_preparation_fabric_bad_request: 'Fabric이 준비 요청 형식을 거부했어요. Notebook 설정과 요청 계약을 확인해 주세요.',
  mapping_preparation_fabric_permission_required: 'Fabric이 준비 요청을 거부했어요. 백엔드 관리 ID의 실행 권한을 확인해 주세요.',
  mapping_preparation_fabric_item_not_found: 'Fabric 준비 Notebook을 찾지 못했어요. 작업 영역과 Notebook 설정을 확인해 주세요.',
  mapping_preparation_fabric_rate_limited: 'Fabric 요청 한도에 도달했어요. 제한이 해제된 후 다시 시도해 주세요.',
  mapping_preparation_fabric_authentication_failed: '백엔드의 Fabric 인증에 실패했어요. 관리 ID 설정을 확인해 주세요.',
  mapping_execution_retry_not_allowed: '실행 재시도 조건이 변경됐어요. 현재 실행 상태를 다시 확인해 주세요.',
  mapping_execution_retry_status_unavailable: '이전 Fabric 작업의 종료를 확인할 수 없어 재시도를 막았어요.',
  mapping_execution_retry_archive_unavailable: '이전 실행 이력을 보존하지 못했거나 저장소 검증에 실패해 재시도를 막았어요.',
  mapping_execution_dispatch_outcome_unknown: 'Fabric 실행 요청의 결과가 불명확해요. 작업 상태를 확인해 주세요.',
  mapping_execution_revoked: '실행 승인이 철회됐어요.',
  mapping_execution_approval_required: '관리자 실행 승인이 필요해요.',
  mapping_execution_activation_required: '승인된 릴리스를 먼저 활성화해 주세요.',
  mapping_execution_package_or_approval_unavailable: '검증된 실행 패키지가 필요해요.',
  gold_load_configuration_required: '골드 적재 파이프라인 설정이 아직 없어요. 서버 설정(Fabric:GoldPipelineId)을 확인해 주세요.',
  // 2026-11-27(금) [연결됐는데 왜 안 되는지 알 수 없다는 제보]로 옛 문구를 고치고 못 찾은 이유별 문구 추가
  gold_load_mapping_run_unconfirmed: '서버에 매핑 실행 ID를 읽을 Fabric 연결 설정(Fabric:MetaSqlEndpoint, Fabric:MetaDatabase)이 없어요. 서버 설정을 확인해 주세요.',
  gold_load_mapping_run_not_found: '이 릴리스로 Gold 후보가 만들어진 매핑 실행 기록(mapping.mapping_run)을 찾지 못했어요. 매핑엔진 실행이 끝났는지, 기록의 릴리스 ID와 상태가 맞는지 데이터 팀과 확인해 주세요.',
  gold_load_mapping_run_read_failed: 'Fabric에서 매핑 실행 기록을 읽지 못했어요. 서버의 Fabric 접속 권한과 테이블 이름(mapping.mapping_run)을 확인해 주세요.',
  gold_load_mapping_not_ready: '매핑엔진 실행이 끝나고 Gold 후보가 준비돼야 적재할 수 있어요.',
  gold_load_dispatch_outcome_unknown: '골드 적재 요청의 결과가 불명확해요. Fabric에서 작업 상태를 먼저 확인해 주세요.',
  SOURCE_JOIN_INVALID: '승인한 원본 목록, JOIN 키 또는 비교 자료형을 다시 확인해 주세요.',
  SOURCE_JOIN_CARDINALITY: 'JOIN 키가 승인한 관계의 유일성 조건을 충족하지 않아요.',
  multi_source_delivery_evidence_required: '확정한 JOIN, 매핑과 각 원본의 Silver 판본을 다시 확인해 주세요.',
};

export function isCandidateReady(release?: MappingExecutionRelease) {
  return Boolean(release?.completedAt && !release.revokedAt &&
    (release.executionStatus === 'CANDIDATE_READY' || release.executionStatus === 'CANDIDATE_READY_WITH_QUARANTINE'));
}

export function goldLoadDisplay(status: string | null, fabricStatus?: string | null): { text: string; polling: boolean; failed: boolean } {
  if (status === null) return { text: '아직 적재를 시작하지 않았어요.', polling: false, failed: false };
  if (status === 'GOLD_LOADED') return { text: '골드 테이블 적재가 끝났어요.', polling: false, failed: false };
  if (status === 'NOTHING_TO_LOAD') return { text: '적재할 Gold 후보 행이 없어요.', polling: false, failed: false };
  if (status === 'FAILED' || failedFabric(fabricStatus ?? status))
    return { text: '골드 테이블 적재가 실패했어요. Fabric에서 실행 기록을 확인해 주세요.', polling: false, failed: true };
  if (finishedFabric(fabricStatus ?? status))
    return { text: 'Fabric 작업이 끝났어요. 서버에서 실제 적재 결과를 확인하는 중이에요.', polling: true, failed: false };
  return { text: status === 'Unavailable' ? '골드 적재 상태를 확인하는 중이에요.' : '골드 테이블에 적재하는 중이에요.', polling: true, failed: false };
}

export function describeExecutionCode(code: string): string {
  return /^[a-zA-Z0-9_]{1,96}$/.test(code) ? (blockers[code] ?? `실행 상태 코드 ${code}`) : '실행 상태를 다시 확인해 주세요.';
}

export function executionError(error: unknown): string {
  const result = error as { status?: number; message?: string };
  if (result?.status === 401) return '관리자로 다시 로그인해 주세요.';
  if (result?.status === 403) return '관리자 권한과 고객사 실행 허용 여부를 확인해 주세요.';
  if (result?.status === 404) return '현재 배치의 매핑 실행 정보를 찾을 수 없어요.';
  try {
    const response = JSON.parse(result?.message ?? '') as { code?: string; detail?: string };
    if (typeof response?.code === 'string') return describeExecutionCode(response.code) + (response.detail ? ` (${response.detail})` : '');
  } catch {
    // HTTP errors can have an empty response body.
  }
  return '매핑 실행 상태를 확인하지 못했어요. 잠시 후 상태를 다시 확인해 주세요.';
}
