export type SnapshotTerm = { id: string; label: string; aliases: string[] };
export type SnapshotPage = { source: 'server_snapshot'; catalog: string; version: string; page: number;
  pageSize: number; total: number; terms: SnapshotTerm[] };
export type SnapshotAnswer = { text: string; version: string; modelUsed: false; term: SnapshotTerm };

export type DictionaryKind = 'standard_term' | 'standard_word';
export type DictionaryReferenceKind = 'standard_domain' | 'standard_code';
export type DictionaryCategory = DictionaryKind | DictionaryReferenceKind | 'project';
export type DictionaryRow = SnapshotTerm & {
  kind: DictionaryKind | DictionaryReferenceKind; source: 'public_standard' | 'project_standard' | 'reference_standard';
  definition: string | null; physicalName: string | null; dataType: string | null;
  companyId: string | null; companyName: string | null; revision: string | null; registeredAt: string | null;
};
export type DictionaryCompany = { id: string; name: string };
export type DictionaryPage = Omit<SnapshotPage, 'source' | 'terms'> & {
  source: 'maps_dictionary'; terms: DictionaryRow[]; companies: DictionaryCompany[];
  projectTotal: number; publicTotal: number;
  publicStatus: 'ok' | 'not_requested' | 'disabled' | 'permission_denied' | 'version_mismatch' | 'unavailable';
};
export type DictionaryCandidate = { columnId: string; label: string; physicalName: string; dataType: string; origin: 'manual' | 'ai_new' };
export type DictionarySelection = { columnId: string; kind: DictionaryKind };
export type DictionaryRegistration = { columnId: string; label: string; status: 'registered' | 'existing_public' | 'existing_project' | 'conflict'; searchStatus?: 'indexed' | 'pending' | 'disabled' | null };
export type DictionaryMatch = { query: string; terms: DictionaryRow[]; searchStatus?: 'ok' | 'pending' | 'partial' | 'disabled' | 'unavailable' };
export type DictionarySearchSync = { status: 'ok' | 'partial' | 'disabled' | 'unavailable'; total: number; indexed: number };

export function createPublicTermSnapshotApi(base: string, auth: () => Promise<Record<string, string>>) {
  const path = base + '/api/ai/public-standards/snapshot';
  const dictionaryPath = base + '/api/ai/maps-dictionary';
  const registrationPath = (batchId: string) => base + '/api/batches/' + encodeURIComponent(batchId) + '/maps-dictionary';
  async function request<T>(url: string, signal: AbortSignal, body?: object): Promise<T> {
    const response = await fetch(url, { signal, cache: 'no-store', method: body ? 'POST' : 'GET',
      headers: { ...await auth(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    if (!response.ok) {
      const value = await response.json().catch(() => null) as { code?: string } | null;
      if (value?.code === 'REFERENCE_CATALOG_UNAVAILABLE') throw new Error('기준 사전 저장소 연결을 확인해 주세요.');
    if (value?.code === 'PUBLIC_DICTIONARY_CHECK_UNAVAILABLE') throw new Error('공공표준 중복 확인을 할 수 없어요. Azure AI Search 연결을 확인한 뒤 다시 시도해 주세요.');
      if (value?.code === 'TARGET_DICTIONARY_METADATA_UNAVAILABLE') throw new Error('확정된 타겟의 논리명과 물리 자료형을 검증하지 못했어요.');
      if (value?.code === 'TARGET_DICTIONARY_SELECTION_CHANGED') throw new Error('타겟 판본이 변경됐어요. 후보를 다시 조회해 주세요.');
    }
    if (response.status === 404 || response.status === 503) throw new Error('서버 사전 또는 선택한 항목을 사용할 수 없어요.');
    if (response.status === 401 || response.status === 403) throw new Error('맵스사전 조회 권한을 확인해 주세요.');
    if (!response.ok) throw new Error('맵스사전 요청에 실패했어요.');
    return await response.json() as T;
  }
  return {
    browse: (category: DictionaryCategory, query: string, page: number, companyId: string, signal: AbortSignal) => {
      const params = new URLSearchParams({ category, query, page: String(page) });
      if (companyId) params.set('companyId', companyId);
      return request<DictionaryPage>(dictionaryPath + '?' + params, signal);
    },
    matches: (queries: string[], signal: AbortSignal) =>
      request<DictionaryMatch[]>(dictionaryPath + '/matches', signal, { queries }),
    syncProjectSearch: (signal: AbortSignal) =>
      request<DictionarySearchSync>(dictionaryPath + '/sync-search', signal, {}),
    registrationCandidates: (batchId: string, revision: string, tableId: string, signal: AbortSignal) =>
      request<DictionaryCandidate[]>(registrationPath(batchId) + '/candidates?' + new URLSearchParams({ revision, tableId }), signal),
    register: (batchId: string, revision: string, tableId: string, selections: DictionarySelection[], signal: AbortSignal) =>
      request<DictionaryRegistration[]>(registrationPath(batchId) + '/register', signal, { revision, tableId, selections }),
    search: (query: string, page: number, signal: AbortSignal) =>
      request<SnapshotPage>(path + '?' + new URLSearchParams({ query, page: String(page) }), signal),
    explain: (referenceId: string, kind: 'overview' | 'scope', signal: AbortSignal) =>
      request<SnapshotAnswer>(path + '/explain', signal, { referenceId, kind })
  };
}
