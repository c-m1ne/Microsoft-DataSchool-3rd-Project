export interface PublicReference {
  id: string;
  type: string;
  label: string;
  definition: string;
  version: string;
  aliases: string[];
}

export interface PublicAnswer {
  text: string | null;
  sources: PublicReference[];
}

export function createPublicStandardsApi(base: string, auth: () => Promise<Record<string, string>>) {
  async function request<T>(query: string, signal: AbortSignal, explain: boolean): Promise<T> {
    const path = '/api/ai/public-standards';
    const response = await fetch(base + (explain ? path + '/explain' : path + '?' + new URLSearchParams({ query })), {
      method: explain ? 'POST' : 'GET',
      headers: { ...await auth(), ...(explain ? { 'Content-Type': 'application/json' } : {}) },
      body: explain ? JSON.stringify({ query }) : undefined,
      cache: 'no-store',
      signal,
    });
    if (response.status === 401 || response.status === 403) throw new Error('표준사전 조회 권한을 확인해 주세요.');
    if (response.status === 404 || response.status === 503) throw new Error('표준사전 연결을 준비 중이에요.');
    if (response.status === 504) throw new Error('응답 시간이 초과됐어요. 다시 시도해 주세요.');
    if (!response.ok) throw new Error(explain ? 'AI 설명을 불러오지 못했어요.' : '표준사전 검색에 실패했어요.');
    return await response.json() as T;
  }
  return {
    search: (query: string, signal: AbortSignal) => request<PublicReference[]>(query, signal, false),
    explain: (query: string, signal: AbortSignal) => request<PublicAnswer>(query, signal, true),
  };
}
