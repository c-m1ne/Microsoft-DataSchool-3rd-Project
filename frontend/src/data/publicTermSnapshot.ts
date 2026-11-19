export type SnapshotTerm = { id: string; label: string; aliases: string[] };
export type SnapshotPage = { source: 'server_snapshot'; catalog: string; version: string; page: number;
  pageSize: number; total: number; terms: SnapshotTerm[] };
export type SnapshotAnswer = { text: string; version: string; modelUsed: false; term: SnapshotTerm };

export function createPublicTermSnapshotApi(base: string, auth: () => Promise<Record<string, string>>) {
  const path = base + '/api/ai/public-standards/snapshot';
  async function request<T>(url: string, signal: AbortSignal, body?: object): Promise<T> {
    const response = await fetch(url, { signal, cache: 'no-store', method: body ? 'POST' : 'GET',
      headers: { ...await auth(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    if (response.status === 404 || response.status === 503) throw new Error('서버 사전 또는 선택한 항목을 사용할 수 없어요.');
    if (response.status === 401 || response.status === 403) throw new Error('표준사전 조회 권한을 확인해 주세요.');
    if (!response.ok) throw new Error('표준사전 요청에 실패했어요.');
    return await response.json() as T;
  }
  return {
    search: (query: string, page: number, signal: AbortSignal) =>
      request<SnapshotPage>(path + '?' + new URLSearchParams({ query, page: String(page) }), signal),
    explain: (referenceId: string, kind: 'overview' | 'scope', signal: AbortSignal) =>
      request<SnapshotAnswer>(path + '/explain', signal, { referenceId, kind })
  };
}
