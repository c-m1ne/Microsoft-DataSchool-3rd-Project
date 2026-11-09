// 2026-11-04(수) [백엔드 골격이 생겨 회원사 · 회원사 선택을 실제 API로 받을 필요]로 API 데이터 제공자 추가
import { emptyProvider, type DataProvider } from './DataProvider';
import type { Company, CompanyRun, HistoryEntry, SelectableMember } from './types';
import type { Role } from '../session/types';
// 2026-11-09(월) [백엔드 응답 확인 팝업]을 위해 호출 기록 연결
import { apiLog, redact } from './apiLog';

/** 서버 응답(날짜는 null 가능)을 화면 타입으로 맞춘다 */
function toCompany(r: Record<string, unknown>): Company {
  return {
    ...(r as unknown as Company),
    bizNo: (r.bizNo as string | null) ?? '',
    contractStart: (r.contractStart as string | null) ?? '',
    contractEnd: (r.contractEnd as string | null) ?? '',
    passwordSetAt: (r.passwordSetAt as string | null) ?? undefined,
    lastUpload: (r.lastUpload as string | null) ?? undefined,
  };
}

/**
 * 백엔드에 실제로 있는 것(회원사 관리 · 회원사 선택)만 API로 받는다.
 * Fabric · AI에 기대는 화면은 연동 전이라 빈 값 그대로 둔다 (emptyProvider).
 */
export function createApiProvider(baseUrl: string, role: Role): DataProvider {
  // 2026-11-04(수) [Entra ID 연결 전]이라 개발용 역할 헤더로 인증
  // 2026-11-09(월) [백엔드 응답 확인 팝업]을 위해 호출 결과(성공 · 실패 · 연결 오류)를 기록하도록 수정
  const call = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const method = init?.method ?? 'GET';
    const started = performance.now();
    const request = redact(typeof init?.body === 'string' ? init.body : undefined);
    let res: Response;
    try {
      res = await fetch(baseUrl + path, {
        ...init,
        headers: { 'Content-Type': 'application/json', 'X-Dev-Role': role, ...init?.headers },
      });
    } catch (err) {
      apiLog.add({ method, path, status: null, ms: Math.round(performance.now() - started), request, response: `서버에 연결하지 못했어요 (${String(err)}). 주소 · CORS · 서버 상태를 확인해 주세요.` });
      throw err;
    }
    const text = await res.text();
    apiLog.add({ method, path, status: res.status, ms: Math.round(performance.now() - started), request, response: text || '(본문 없음)' });
    if (!res.ok) throw new Error(text);
    return (res.status === 204 || !text ? undefined : JSON.parse(text)) as T;
  };

  // 2026-11-05(목) [결정 저장 API 연결]로 현재 진행 중인 배치를 서버에서 찾는 함수 추가 (없으면 null)
  const activeBatchId = async (): Promise<string | null> => {
    const res = await fetch(baseUrl + '/api/batches/active', { headers: { 'X-Dev-Role': role } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(await res.text());
    return ((await res.json()) as { id: string }).id;
  };
  const withBatch = async <T>(fn: (id: string) => Promise<T>): Promise<T> => {
    const id = await activeBatchId();
    if (!id) throw new Error('진행 중인 작업이 없어요');
    return fn(id);
  };
  const post = (path: string, body?: unknown) => call<void>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

  return {
    ...emptyProvider,
    kind: 'api',
    getSelectableMembers: () => call<SelectableMember[]>('/api/members/selectable'),
    getCompanies: async () => (await call<Record<string, unknown>[]>('/api/companies')).map(toCompany),
    saveCompany: async (c, newPassword) => {
      const body = JSON.stringify({
        ...c,
        bizNo: c.bizNo || null,
        contractStart: c.contractStart || null,
        contractEnd: c.contractEnd || null,
        newPassword: newPassword ?? null,
      });
      const saved = c.id
        ? await call<Record<string, unknown>>(`/api/companies/${c.id}`, { method: 'PUT', body })
        : await call<Record<string, unknown>>('/api/companies', { method: 'POST', body });
      return toCompany(saved);
    },
    setCompanyArchived: (id, archived) =>
      call<void>(`/api/companies/${id}/${archived ? 'archive' : 'restore'}`, { method: 'POST' }),
    deleteCompany: (id) => call<void>(`/api/companies/${id}`, { method: 'DELETE' }),
    // 2026-11-05(목) [결정 이력 · DQ 리뷰 · 매핑 결정을 서버 DB에 저장]하려고 제출 · 확인 · 결정 · 되돌리기 · 이력 연결 추가
    submitBronzeReview: () => withBatch((id) => call<{ submittedAt: string }>(`/api/batches/${id}/bronze/submit`, { method: 'POST' })),
    confirmBronze: () => withBatch((id) => call<{ reviewedAt: string }>(`/api/batches/${id}/bronze/confirm`, { method: 'POST' })),
    getHistory: async () => {
      const id = await activeBatchId();
      return id ? call<HistoryEntry[]>(`/api/batches/${id}/history`) : [];
    },
    decideDqReview: (fileIds, decision) => withBatch((id) => post(`/api/batches/${id}/dq-review/decisions`, { fileIds, decision })),
    undoDqReview: (fileIds) => withBatch((id) => post(`/api/batches/${id}/dq-review/decisions/undo`, { fileIds })),
    decideMapping: (targetId, decision) => withBatch((id) => post(`/api/batches/${id}/mapping/${encodeURIComponent(targetId)}/decision`, { decision })),
    approveSureMappings: (scope, tableId) => withBatch((id) => post(`/api/batches/${id}/mapping/approve-sure`, { scope, tableId })),
    getCompanyRuns: (id) => call<CompanyRun[]>(`/api/companies/${id}/runs`),
  };
}
