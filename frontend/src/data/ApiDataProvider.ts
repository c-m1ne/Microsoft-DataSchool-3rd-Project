// 2026-11-04(수) [백엔드 골격이 생겨 회원사 · 회원사 선택을 실제 API로 받을 필요]로 API 데이터 제공자 추가
import { createPublicTermSnapshotApi } from './publicTermSnapshot';
import { emptyProvider, type DataProvider } from './DataProvider';
import { createAiMappingSuggestionsApi, createDirectCsvAssistantApi, createDirectSourceCsvApi, createPublicTargetSearchApi } from './directSourceCsv';
import { createBronzeSourceApi } from './bronzeSource';
import { createTargetConfirmApi, formatKst } from './targetConfirm';
import { createMappingWebPreviewApi } from './mappingWebPreview';
import { createOperationalMappingReviewApi } from './operationalMappingReview';
import { createMappingExecutionApi } from './mappingExecution';
// 2026-11-29(일) [Gold 테이블을 대상 DB로 내보내려고] 내보내기 API 연결 추가
import { createGoldExportApi } from './goldExport';
// 2026-11-29(일) [Gold 적재가 끝났는데 결과 화면이 안 뜬다는 제보] Gold 적재 결과 변환 함수 연결 추가
import { toGoldLoadResult, type GoldResultResponse } from './goldResult';
import { createRagWebReviewApi } from './ragWebReview';
import { entraEnabled } from '../session/entra';
import type { BatchQueue, BatchSummary, BronzeResult, CancelledBatch, Company, CompanyRun, DataDeleteState, DqCheckResult, DqReviewResult, HistoryEntry, ImportRun, ImportStarted, IngestRun, MemberBatch, MyCompany, ProfilingResult, QuarantinePage, RejectResult, SelectableMember, UploadSummary, SecurityStatus } from './types';
// 2026-11-18(수) [관리자가 고른 회원사의 제출만 보여주려고] 선택한 제출 저장소와 처리 중 제출 오류 연결 추가
import { BatchCancelledError, BatchInProgressError, NoUploadedFilesError } from './batchErrors';
import { buildProgress } from './progressFromBatch';
import { applyLaterStages } from './laterStages.mjs';
import { readLaterInput } from './laterProgress';
import { createLaterReader } from './laterReader.mjs';
import { ROUTES } from '../routes';
// 2026-11-18(수) [회원사 계정 연결]로 회원사 접근 · 저장 오류 연결 추가
import { CompanySaveError, MemberAccessError } from './memberErrors';
import { getSelectedBatch } from '../session/selectedBatch';
import { getSelectedCompanyId } from '../session/selectedCompany';
import type { Role } from '../session/types';
// 2026-11-09(월) [백엔드 응답 확인 팝업]을 위해 호출 기록 연결
import { apiLog, isRequestCancelled, redact } from './apiLog';

/** 서버 응답(날짜는 null 가능)을 화면 타입으로 맞춘다 */
function toCompany(r: Record<string, unknown>): Company {
  return {
    ...(r as unknown as Company),
    bizNo: (r.bizNo as string | null) ?? '',
    contractStart: (r.contractStart as string | null) ?? '',
    contractEnd: (r.contractEnd as string | null) ?? '',
    passwordSetAt: (r.passwordSetAt as string | null) ?? undefined,
    lastUpload: (r.lastUpload as string | null) ?? undefined,
    // 2026-11-23(월) [한 회원사에 계정이 여러 개일 수 있어서] 계정 목록으로 수정
    entraAccounts: Array.isArray(r.entraAccounts) ? (r.entraAccounts as string[]) : [],
    entraLinked: r.entraLinked === true,
    // 2026-11-24(화) [시스템 연동 회원사 유형을 화면에 보여주려고] 유형과 파이프라인 이름을 매핑
    systemLinked: r.systemLinked === true,
    pipelineName: (r.pipelineName as string | null) ?? '',
  };
}

/**
 * 백엔드에 실제로 있는 것(회원사 관리 · 회원사 선택)만 API로 받는다.
 * Fabric · AI에 기대는 화면은 연동 전이라 빈 값 그대로 둔다 (emptyProvider).
 */
// 2026-11-10(화) [저장소로 직접 업로드할 때 진행률이 필요해서] XMLHttpRequest로 업로드하는 함수 추가. 덮어쓰지 않도록 If-None-Match를 붙인다
function putBlob(url: string, file: File, onRatio: (r: number) => void): Promise<number> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('x-ms-blob-type', 'BlockBlob');
    xhr.setRequestHeader('If-None-Match', '*');
    xhr.upload.onprogress = (e) => e.lengthComputable && onRatio(e.loaded / e.total);
    xhr.onload = () => resolve(xhr.status);
    xhr.onerror = () => reject(new Error('저장소에 연결하지 못했어요'));
    xhr.send(file);
  });
}

function parseBody(err: unknown): { code?: string; message?: string; errors?: Record<string, string[]>; files?: string[]; batch?: { id: string; runId: string; startedAt?: string | null; submittedAt?: string | null } } {
  try {
    return JSON.parse((err as Error).message);
  } catch {
    return {};
  }
}

// 2026-11-11(수) [개발계에서 Entra ID 로그인 사용]으로 인증 헤더를 바깥에서 받도록 수정 (없으면 개발용 역할 헤더)
const readLater = createLaterReader();

export function createApiProvider(
  baseUrl: string,
  role: Role,
  authHeaders: () => Promise<Record<string, string>> = async () => ({ 'X-Dev-Role': role }),
): DataProvider {
  // 2026-11-04(수) [Entra ID 연결 전]이라 개발용 역할 헤더로 인증
  // 2026-11-09(월) [백엔드 응답 확인 팝업]을 위해 호출 결과(성공 · 실패 · 연결 오류)를 기록하도록 수정
  const call = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const method = init?.method ?? 'GET';
    const started = performance.now();
    const request = redact(typeof init?.body === 'string' ? init.body : undefined);
    let res: Response;
    let text: string;
    try {
      res = await fetch(baseUrl + path, {
        ...init,
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()), ...init?.headers },
      });
      text = await res.text();
    } catch (err) {
      const cancelled = isRequestCancelled(err, init?.signal);
      apiLog.add({ method, path, status: null, cancelled, ms: Math.round(performance.now() - started), request,
        response: cancelled ? '클라이언트에서 요청을 취소했어요. 서버의 처리 결과는 확인되지 않았어요.'
          : `서버에 연결하지 못했어요 (${String(err)}). 주소 · CORS · 서버 상태를 확인해 주세요.` });
      throw err;
    }
    apiLog.add({ method, path, status: res.status, ms: Math.round(performance.now() - started), request, response: text || '(본문 없음)' });
    // 2026-11-16(월) [적재 결과가 아직 없을 때(404)를 빈 상태로 구분하려고] 오류에 응답 상태 코드를 붙이도록 수정
    if (!res.ok) throw Object.assign(new Error(text), { status: res.status });
    return (res.status === 204 || !text ? undefined : JSON.parse(text)) as T;
  };

  // 2026-11-05(목) [결정 저장 API 연결]로 현재 진행 중인 배치를 서버에서 찾는 함수 추가 (없으면 null)
  // 2026-11-18(수) [관리자가 고른 회원사의 제출만 보여주려고] 관리자 · 조회자는 서버가 정해 주는 가장 최근 건이 아니라 직접 선택한 제출을 쓰도록 수정
  const activeBatchId = async (): Promise<string | null> => {
    if (role !== 'requester') return getSelectedBatch()?.id ?? null;
    // 2026-11-23(월) [여러 회원사에 속한 계정이 고른 회원사의 제출만 보려고] 고른 회원사를 쿼리로 보내도록 수정
    const picked = getSelectedCompanyId();
    const res = await fetch(baseUrl + '/api/batches/active' + (picked ? `?companyId=${encodeURIComponent(picked)}` : ''), { headers: await authHeaders() });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(await res.text());
    return ((await res.json()) as { id: string }).id;
  };
  const withBatch = async <T>(fn: (id: string) => Promise<T>): Promise<T> => {
    const id = await activeBatchId();
    if (!id) throw new Error(role === 'requester' ? '진행 중인 작업이 없어요' : '처리할 회원사를 먼저 선택해 주세요');
    return fn(id);
  };
  // 2026-11-18(수) [회원사당 처리 중인 제출은 1건]이라 서버의 처리 중 응답(409)을 화면이 구분할 오류로 바꾸는 함수 추가
  // 2026-11-18(수) [업로드 뒤 관리자가 취소한 제출을 화면이 알아차리도록] 409(BATCH_FINISHED)도 취소 오류로 바꾸도록 수정
  const busyError = (err: unknown): unknown => {
    const body = parseBody(err);
    if ((err as { status?: number }).status !== 409) return err;
    if (body.code === 'BATCH_IN_PROGRESS' && body.batch) return new BatchInProgressError(body.batch);
    if (body.code === 'BATCH_FINISHED') return new BatchCancelledError(body.message);
    // 2026-11-19(목) [파일이 올라가지 않은 채 제출을 시작하면 적재가 실패해서] 서버의 NO_UPLOADED_FILES(409)를 안내 문구가 있는 오류로 바꾸도록 추가
    if (body.code === 'NO_UPLOADED_FILES') return new NoUploadedFilesError(body.message);
    return err;
  };
  const messageOf = (err: unknown, fallback: string): string => parseBody(err).message ?? fallback;
  // 2026-11-19(목) [프로파일링 · DQ 결과 조회]를 위해 결과가 아직 없을 때(404)만 null로 돌려주는 읽기 함수 추가
  const readResult = async <T>(path: string): Promise<T | null> => {
    try {
      const id = await activeBatchId();
      return id ? await call<T>(`/api/batches/${id}${path}`) : null;
    } catch (err) {
      if ((err as { status?: number }).status === 404) return null;
      throw err;
    }
  };

  const post = (path: string, body?: unknown) => call<void>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

  const allowDirectCsv = role === 'admin' && (entraEnabled || (import.meta.env.MODE === 'development' &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname)));
  return {
    ...emptyProvider,
    kind: 'api',
    getMappingWebPreview: role === 'requester' ? undefined : createMappingWebPreviewApi(baseUrl, authHeaders),
    operationalMappingReview: role === 'admin' ? createOperationalMappingReviewApi(baseUrl, authHeaders) : undefined,
    mappingExecution: role === 'admin' ? createMappingExecutionApi(call) : undefined,
    // 2026-11-29(일) [Gold 테이블을 대상 DB로 내보내려고] 관리자 · 조회자에게 내보내기 API 연결 추가
    // 2026-11-30(월) [Gold 테이블을 CSV로 내려받으려고] 파일 응답을 받는 호출 전달
    goldExport: role === 'requester' ? undefined : createGoldExportApi(call, async (path) => {
      const res = await fetch(baseUrl + path, { cache: 'no-store', headers: await authHeaders() });
      if (!res.ok) throw Object.assign(new Error(await res.text()), { status: res.status });
      const name = /filename="?([^";]+)"?/i.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? null;
      return { blob: await res.blob(), filename: name };
    }),
    // 2026-11-29(일) [Gold 적재가 끝났는데 결과 화면이 안 뜬다는 제보] 실제 환경에서도 Gold 적재 결과를 읽도록 연결 추가 (적재를 시작하기 전이면 404라 null)
    getGoldLoadResult: role === 'requester' ? undefined : async () => {
      const batch = getSelectedBatch();
      if (!batch) return null;
      try {
        const raw = await call<GoldResultResponse>(`/api/batches/${encodeURIComponent(batch.id)}/gold-result`, { cache: 'no-store' });
        return toGoldLoadResult(raw, batch.company, formatKst);
      } catch (err) {
        if ((err as { status?: number }).status === 404) return null;
        throw err;
      }
    },
    getRagWebReview: role === 'requester' ? undefined : createRagWebReviewApi(baseUrl, authHeaders),
    getMappingReadiness: role === 'requester' ? undefined : async (batchId, signal, targetVersion) => {
      const result = await call<import('../pages/mapping/MappingReadinessPanel').MappingReadiness>(
        `/api/batches/${encodeURIComponent(batchId)}/ai-mapping-readiness` + (targetVersion ? '?targetVersion=' + encodeURIComponent(targetVersion) : ''), { signal, cache: 'no-store' });
      if (result.batchId !== batchId) throw new Error('다른 배치의 상태가 반환됐어요.');
      return result;
    },
    publicTargetSearch: allowDirectCsv ? createPublicTargetSearchApi(baseUrl, authHeaders) : undefined,
    directCsvAssistant: allowDirectCsv ? createDirectCsvAssistantApi(baseUrl, authHeaders) : undefined,
    directSourceCsv: allowDirectCsv ? createDirectSourceCsvApi(baseUrl, authHeaders) : undefined,
    bronzeSources: allowDirectCsv ? createBronzeSourceApi(baseUrl, authHeaders) : undefined,
    getAiMappingSuggestions: allowDirectCsv ? createAiMappingSuggestionsApi(baseUrl, authHeaders) : undefined,
    // 2026-11-23(월) [관리자가 타겟 설계를 서버에 확정하려고] 타겟 확정 · 조회 · 취소 연결 추가
    targetConfirm: role === 'admin' ? createTargetConfirmApi(baseUrl, authHeaders) : undefined,
    // 2026-11-26(목) [타겟 설계가 끝나기 전에는 AI 매핑을 잠그려고] 조회자도 읽을 수 있는 타겟 확정 여부 조회 추가
    readTargetConfirmed: role === 'requester' ? undefined : async (batchId, signal) => {
      try {
        const r = await call<{ state: string }>(`/api/batches/${encodeURIComponent(batchId)}/target`, { signal, cache: 'no-store' });
        return r.state === 'confirmed';
      } catch (err) {
        if ((err as { status?: number }).status === 404) return false;
        throw err;
      }
    },
    publicTermSnapshot: role === 'requester' ? undefined : createPublicTermSnapshotApi(baseUrl, authHeaders),
    getSelectableMembers: () => call<SelectableMember[]>('/api/members/selectable'),
    // 2026-11-18(수) [회원사 계정으로 로그인하면 회원사를 자동으로 정하려고] 로그인한 계정의 회원사 조회 추가
    getMyCompany: () =>
      call<MyCompany>('/api/members/me').catch((err) => {
        const body = parseBody(err);
        if ((err as { status?: number }).status === 403 && (body.code === 'NO_COMPANY' || body.code === 'COMPANY_INACTIVE')) throw new MemberAccessError(body.code, body.message);
        throw err;
      }),
    getCompanies: async () => (await call<Record<string, unknown>[]>('/api/companies')).map(toCompany),
    saveCompany: async (c, newPassword) => {
      const body = JSON.stringify({
        ...c,
        bizNo: c.bizNo || null,
        contractStart: c.contractStart || null,
        contractEnd: c.contractEnd || null,
        newPassword: newPassword ?? null,
      });
      // 2026-11-18(수) [Entra 계정 확인 실패나 입력 오류를 저장 실패 문구로 뭉치지 않으려고] 서버의 항목별 오류와 안내를 오류로 넘기도록 수정
      try {
        const saved = c.id
          ? await call<Record<string, unknown>>(`/api/companies/${c.id}`, { method: 'PUT', body })
          : await call<Record<string, unknown>>('/api/companies', { method: 'POST', body });
        return toCompany(saved);
      } catch (err) {
        const b = parseBody(err);
        const status = (err as { status?: number }).status;
        const fields: Record<string, string> = {};
        if (status === 400 && b.errors) for (const [k, v] of Object.entries(b.errors)) if (v[0]) fields[k] = v[0];
        if (Object.keys(fields).length > 0 || (status === 502 && b.message)) throw new CompanySaveError(fields, b.message);
        throw err;
      }
    },
    setCompanyArchived: (id, archived) =>
      call<void>(`/api/companies/${id}/${archived ? 'archive' : 'restore'}`, { method: 'POST' }),
    deleteCompany: (id) => call<void>(`/api/companies/${id}`, { method: 'DELETE' }),
    // 2026-11-05(목) [결정 이력 · DQ 리뷰 · 매핑 결정을 서버 DB에 저장]하려고 확인 · 결정 · 되돌리기 · 이력 연결 추가
    // 2026-11-18(수) [서버가 확인을 거절한 이유(적재 미완료 · 이미 취소 등)를 화면에 보여주려고] 확인 실패 시 서버 안내 문구를 오류 메시지로 쓰도록 수정
    // 2026-11-23(월) [회원사는 업로드까지만 하게 바뀌어서] 회원사 제출 호출을 없애고 업로드 완료 알림 · 요약 조회를 추가 (서버 안내 문구를 그대로 보여준다)
    completeUpload: (batchId) =>
      call<{ submittedAt: string }>(`/api/batches/${batchId}/upload/complete`, { method: 'POST' }).catch((err) => {
        const known = busyError(err);
        if (known !== err) throw known;
        throw new Error(messageOf(err, '업로드를 마치지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
      }),
    getUploadSummary: async () => {
      const id = await activeBatchId();
      if (!id) return null;
      try {
        return await call<UploadSummary>(`/api/batches/${id}/upload`);
      } catch (err) {
        if ((err as { status?: number }).status === 404) return null;
        throw err;
      }
    },
    confirmBronze: () =>
      withBatch((id) => call<{ reviewedAt: string }>(`/api/batches/${id}/bronze/confirm`, { method: 'POST' })).catch((err) => {
        throw new Error(messageOf(err, '확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
      }),
    getHistory: async () => {
      const id = await activeBatchId();
      return id ? call<HistoryEntry[]>(`/api/batches/${id}/history`) : [];
    },
    decideDqReview: (fileIds, decision) => withBatch((id) => post(`/api/batches/${id}/dq-review/decisions`, { fileIds, decision })),
    undoDqReview: (fileIds) =>
      withBatch((id) => post(`/api/batches/${id}/dq-review/decisions/undo`, { fileIds })).catch((err) => {
        throw new Error(messageOf(err, '되돌리지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
      }),
    // 2026-11-20(금) [승인한 파일만 Silver에 반영하려고] Silver 적재 시작 호출 추가 (서버 안내 문구를 그대로 보여준다)
    startSilverLoad: (fileIds) =>
      withBatch((id) => post(`/api/batches/${id}/dq-review/silver-load`, { fileIds })).catch((err) => {
        throw new Error(messageOf(err, 'Silver 반영을 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
      }),
    decideMapping: (targetId, decision) => withBatch((id) => post(`/api/batches/${id}/mapping/${encodeURIComponent(targetId)}/decision`, { decision })),
    approveSureMappings: (scope, tableId) => withBatch((id) => post(`/api/batches/${id}/mapping/approve-sure`, { scope, tableId })),
    // 2026-11-16(월) [적재 시작을 Fabric 파이프라인 실행으로 연결]하려고 적재 시작 · 진행 상태 조회 연결
    startIngest: async (batchId) => {
      try {
        const res = await call<{ fabricRunId?: string | null }>(`/api/batches/${batchId}/start`, { method: 'POST' });
        return { fabricRunId: res?.fabricRunId ?? null };
      } catch (err) {
        throw busyError(err);
      }
    },
    getIngestRun: (batchId) => call<IngestRun>(`/api/batches/${batchId}/run`),
    // 2026-11-16(월) [제출 완료 화면(SCR-012)의 Teams 알림]을 보내려고 알림 API 연결 (서버가 준 안내 문구를 오류 메시지로 쓴다)
    sendTeamsNotice: (target) =>
      withBatch(async (id) => {
        try {
          return await call<{ sentAt: string }>('/api/notifications/teams', { method: 'POST', body: JSON.stringify({ target, batchId: id }) });
        } catch (err) {
          let message = 'Teams로 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.';
          try {
            message = (JSON.parse((err as Error).message) as { message?: string }).message ?? message;
          } catch {
            /* 서버가 JSON이 아닌 본문을 준 경우 기본 문구를 쓴다 */
          }
          throw new Error(message);
        }
      }),
    // 2026-11-18(수) [관리자가 처리할 회원사를 고르게] 제출 목록 · 요약 · 반려 · 반려 알림 · 종료 · 회원사 취소 안내 연결 추가
    getBatchQueue: () => call<BatchQueue>('/api/batches/queue'),
    // 2026-11-24(화) [시스템 연동 회원사의 연동 데이터 가져오기]를 서버 호출로 연결
    startLinkedImport: async (companyId) => {
      try {
        return await call<ImportStarted>('/api/batches/import', { method: 'POST', body: JSON.stringify({ companyId }) });
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status === undefined) throw new Error('서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
        const body = parseBody(err);
        // 2026-11-24(화) [이미 가져오는 중이면 같은 제출을 이어서 보여주려고] IMPORT_RUNNING(409)은 오류가 아니라 진행 중인 제출로 돌려주도록 추가
        if (status === 409 && body.code === 'IMPORT_RUNNING' && body.batch) return { id: body.batch.id, runId: body.batch.runId, company: '', registered: false };
        const busy = busyError(err);
        if (busy !== err) throw busy;
        throw new Error(messageOf(err, '연동 데이터를 가져오지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
      }
    },
    getImportRun: (batchId) => call<ImportRun>(`/api/batches/${batchId}/import/run`),
    // 2026-11-19(목) [진행 현황이 선택한 회원사의 현재 단계를 색으로 보여주려고] 제출 요약 · 프로파일링 · DQ 리뷰 결과로 단계 상태 계산을 연결 (회원사 계정에는 진행 현황이 없어 null)
    getProgress: async () => {
      const batchId = role === 'requester' ? null : getSelectedBatch()?.id;
      if (!batchId) return null;
      const summary = await call<BatchSummary>(`/api/batches/${batchId}/summary`).catch(() => null);
      if (!summary) return null;
      const [profiling, review] = summary.reviewedAt
        ? await Promise.all([readResult<ProfilingResult>('/profiling').catch(() => null), readResult<DqReviewResult>('/dq-review').catch(() => null)])
        : [null, null];
      // 2026-11-23(월) [적재를 관리자가 시작하게 바뀌어서] 적재 중 · 실패 · 끝남을 단계에 보여주려고 확인 전에는 적재 실행 상태도 함께 읽도록 추가
      const run = summary.startedAt && !summary.reviewedAt ? await call<IngestRun>(`/api/batches/${batchId}/run`).catch(() => null) : null;
      const snapshot = buildProgress(summary, profiling, review, run);
      // 2026-11-29(일) [하단바가 타겟 모델 설계 · AI 매핑 · 골드 적재 단계의 할 일을 보이게 해 달라는 요청]으로 실버 적재가 끝난 건은 뒤 단계 상태도 읽어 채우도록 추가
      if (snapshot.stages[4].state === 'done' && !summary.finishedAt && !summary.rejectedAt) {
        // 2026-11-29(일) [뒤 단계 읽기가 느려 하단바와 AI 매핑 잠금이 계속 확인 중으로 남던 문제]로 기다리는 시간을 제한하고 늦게 끝난 값은 다음 읽기에 쓰도록 수정
        const later = await readLater(batchId, () => readLaterInput(call, batchId, role, getSelectedBatch()?.companyId));
        snapshot.todo = applyLaterStages(snapshot.stages, later, ROUTES.aiTargetPreview) ?? snapshot.todo;
      }
      return snapshot;
    },
    getBatchSummary: async (batchId) => {
      try {
        return await call<BatchSummary>(`/api/batches/${batchId}/summary`);
      } catch (err) {
        if ((err as { status?: number }).status === 404) return null;
        throw err;
      }
    },
    rejectBatch: async (batchId, reason) => {
      try {
        return await call<RejectResult>(`/api/batches/${batchId}/reject`, { method: 'POST', body: JSON.stringify({ reason }) });
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status === undefined) throw new Error('서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
        throw new Error(messageOf(err, '반려하지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
      }
    },
    sendRejectionNotice: async (batchId) => {
      try {
        return await call<{ sentAt: string }>('/api/notifications/teams/rejection', { method: 'POST', body: JSON.stringify({ batchId }) });
      } catch (err) {
        throw new Error(messageOf(err, 'Teams로 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
      }
    },
    finishBatch: async (batchId) => {
      try {
        return await call<{ finishedAt: string }>(`/api/batches/${batchId}/finish`, { method: 'POST' });
      } catch (err) {
        throw new Error(messageOf(err, '종료하지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
      }
    },
    // 2026-11-25(수) [적재 후 프로파일링 전 종료 때 Bronze 데이터까지 지우려고] 종료 후 데이터 삭제 시작 · 진행 읽기 연결
    finishAndDeleteBatch: async (batchId) => {
      try {
        return await call<DataDeleteState>(`/api/batches/${batchId}/finish-delete`, { method: 'POST' });
      } catch (err) {
        if ((err as { status?: number }).status === undefined) throw new Error('서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
        throw new Error(messageOf(err, '종료하지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
      }
    },
    getDataDeleteState: async (batchId) => call<DataDeleteState>(`/api/batches/${batchId}/data-delete`),
    // 2026-11-18(수) [상태 줄이 서버 연결을 실제로 보여주도록] 인증 없이 열리는 /api/health를 5초 안에 부르는 확인 추가 (호출 기록에는 남기지 않는다)
    checkConnection: async () => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 5000);
      try {
        return (await fetch(baseUrl + '/api/health', { cache: 'no-store', signal: ctl.signal })).ok;
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
      }
    },
    // 2026-11-30(월) [보안 상태 팝업이 목업 값이 아니라 서버가 읽은 값을 보이게] 보안 상태 조회 추가
    getSecurityStatus: () => call<SecurityStatus>('/api/security/status'),
    // 2026-11-26(목) [회원사가 올린 업로드가 어디까지 진행됐는지 보게 하려고] 고른 회원사의 제출 목록을 서버에서 읽도록 추가
    getMyBatches: () => {
      const picked = getSelectedCompanyId();
      return call<MemberBatch[]>('/api/batches/mine' + (picked ? `?companyId=${encodeURIComponent(picked)}` : ''));
    },
    getCancelledBatch: async () => {
      try {
        // 2026-11-23(월) [여러 회원사에 속한 계정이 고른 회원사의 제출만 보려고] 고른 회원사를 쿼리로 보내도록 수정
        const picked = getSelectedCompanyId();
        return await call<CancelledBatch>('/api/batches/mine/latest' + (picked ? `?companyId=${encodeURIComponent(picked)}` : ''));
      } catch (err) {
        if ((err as { status?: number }).status === 404) return null;
        throw err;
      }
    },
    // 2026-11-16(월) [적재 직후 SQL 엔드포인트 동기화가 늦어 결과가 잠시 안 보이는 경우]를 기다리려고 서버가 retry를 알리면 4초 간격으로 다시 조회하도록 수정
    // 2026-11-17(화) [DB가 깨어나는 동안 결과 조회가 실패하는 경우]를 넘기려고 502 · 503 · 연결 실패도 다시 조회하고, 기다리는 시간을 2분에서 5분으로 늘리도록 수정
    // 2026-11-17(화) [시간이 지나도 못 읽었을 때 "등록된 데이터 없음"으로 보이지 않도록] 끝내 못 읽으면 null이 아니라 오류를 던지도록 수정
    getBronzeResult: async (signal) => {
      const deadline = Date.now() + 300_000;
      for (;;) {
        let retry = false;
        try {
          const id = await activeBatchId();
          if (!id) return null;
          return await call<BronzeResult>(`/api/batches/${id}/bronze`);
        } catch (err) {
          const status = (err as { status?: number }).status;
          if (status === 404) {
            try {
              retry = (JSON.parse((err as Error).message) as { retry?: boolean }).retry === true;
            } catch {
              /* 본문이 JSON이 아니면 기다리지 않는다 */
            }
            if (!retry) return null;
          } else if (status === undefined || status === 502 || status === 503 || status === 504) {
            retry = true;
          } else {
            throw err;
          }
          if (signal?.aborted) return null;
          if (Date.now() >= deadline) throw err;
        }
        await new Promise((r) => setTimeout(r, 4000));
        if (signal?.aborted) return null;
      }
    },
    // 2026-11-19(목) [프로파일링 · DQ 검사 · DQ 리뷰를 Fabric 결과로 보여주려고] 결과 조회 연결. 404는 아직 결과가 없는 것이라 빈 상태(null)로 두고 그 밖의 오류는 던진다
    getProfiling: () => readResult<ProfilingResult>('/profiling'),
    getDqCheck: () => readResult<DqCheckResult>('/dq'),
    getDqReview: () => readResult<DqReviewResult>('/dq-review'),
    // 2026-11-29(일) [DQ 결과 화면 3단계: 사용자 결정 — 관리자만] 격리 상세 한 페이지 조회 연결
    getQuarantinePage: role === 'admin' ? (fileId, offset) => readResult<QuarantinePage>(`/quarantine?file=${encodeURIComponent(fileId)}&offset=${offset}`) : undefined,
    // 2026-11-23(월) [프로파일링을 프로파일링 화면의 시작 버튼으로 시작하게 바뀌어서] 프로파일링 시작 호출 추가
    startProfiling: () =>
      withBatch((id) => post(`/api/batches/${id}/profiling/start`)).catch((err) => {
        throw new Error(messageOf(err, '프로파일링을 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
      }),
    retryProfiling: () =>
      withBatch((id) => post(`/api/batches/${id}/profiling/retry`)).catch((err) => {
        throw new Error(messageOf(err, '다시 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
      }),
    getCompanyRuns: (id) => call<CompanyRun[]>(`/api/companies/${id}/runs`),
    // 2026-11-12(목) [원본 파일명 그대로 저장]하도록 업로드 주소 요청에서 데이터 종류를 제거
    // 2026-11-10(화) [업로드를 저장소로 연결]하려고 배치 생성 → 업로드 주소 요청 → 저장소 업로드 추가
    uploadFiles: async (companyId, items, onEvent, existingBatchId) => {
      // 2026-11-18(수) [회원사당 처리 중인 제출은 1건]이라 새 업로드를 시작할 때 처리 중 제출이 있으면 화면에 알리도록 수정
      let batchId: string;
      try {
        batchId = existingBatchId ?? (await call<{ id: string }>('/api/batches', { method: 'POST', body: JSON.stringify({ companyId }) })).id;
      } catch (err) {
        throw busyError(err);
      }
      const failAll = (message: string) => items.forEach((i) => onEvent({ key: i.key, state: 'failed', message }));
      let issued: Array<{ uploadUrl: string | null; blobPath: string }>;
      try {
        issued = await call(`/api/batches/${batchId}/files/sas`, {
          method: 'POST',
          body: JSON.stringify(items.map((i) => ({ name: i.file.name, size: i.file.size }))),
        });
      } catch (err) {
        const body = parseBody(err);
        // 2026-11-18(수) [관리자가 취소한 제출에 이어서 올리려는 경우]를 실패 표시 대신 취소 안내로 처리하도록 수정
        if (body.code === 'BATCH_FINISHED') throw new BatchCancelledError(body.message);
        if (body.code === 'ALREADY_EXISTS') {
          items.filter((i) => body.files?.includes(i.file.name)).forEach((i) => onEvent({ key: i.key, state: 'exists' }));
          items.filter((i) => !body.files?.includes(i.file.name)).forEach((i) => onEvent({ key: i.key, state: 'failed', message: '같이 업로드하려던 파일 때문에 멈췄어요. 다시 눌러 주세요' }));
        } else {
          failAll(body.message ?? '업로드 주소를 받지 못했어요');
        }
        return { batchId };
      }
      if (issued.some((x) => !x.uploadUrl)) {
        failAll('저장소가 아직 준비되지 않았어요. 관리자에게 알려 주세요');
        return { batchId };
      }
      await Promise.all(
        items.map(async (item, n) => {
          const target = issued[n];
          const started = performance.now();
          try {
            const status = await putBlob(target.uploadUrl!, item.file, (ratio) => onEvent({ key: item.key, state: 'uploading', ratio }));
            apiLog.add({ method: 'PUT', path: target.blobPath, status, ms: Math.round(performance.now() - started), response: `저장소 응답 ${status}` });
            if (status === 201 || status === 200) onEvent({ key: item.key, state: 'done' });
            else if (status === 409 || status === 412) onEvent({ key: item.key, state: 'exists' });
            else onEvent({ key: item.key, state: 'failed', message: `저장소가 업로드를 거절했어요 (${status})` });
          } catch (err) {
            apiLog.add({ method: 'PUT', path: target.blobPath, status: null, ms: Math.round(performance.now() - started), response: `${String(err)}. 저장소 CORS 설정과 연결을 확인해 주세요.` });
            onEvent({ key: item.key, state: 'failed', message: '저장소에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요' });
          }
        }),
      );
      return { batchId };
    },
  };
}
