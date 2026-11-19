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

export type PublicFollowUp = 'summarize' | 'compare';

export function createPublicStandardsApi(base: string, auth: () => Promise<Record<string, string>>) {
  async function request<T>(path: string, signal: AbortSignal, payload?: object): Promise<T> {
    const response = await fetch(base + '/api/ai/public-standards' + path, {
      method: payload ? 'POST' : 'GET',
      headers: { ...await auth(), ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      body: payload ? JSON.stringify(payload) : undefined,
      cache: 'no-store',
      signal,
    });
    if (response.status === 401 || response.status === 403) throw new Error('표준사전 조회 권한을 확인해 주세요.');
    if (response.status === 404 || response.status === 503) {
      throw new Error(payload ? 'AI 설명 연결을 준비 중이에요.' : '표준사전 연결을 준비 중이에요.');
    }
    if (response.status === 504) throw new Error('응답 시간이 초과됐어요. 다시 시도해 주세요.');
    if (payload && response.status === 502) {
      const problem = await response.json().catch(() => null) as { code?: string } | null;
      if (problem?.code === 'AI_EMPTY_ANSWER') throw new Error('AI가 표시할 답변을 반환하지 않았어요.');
    }
    if (!response.ok) throw new Error(payload ? 'AI 답변을 불러오지 못했어요.' : '표준사전 검색에 실패했어요.');
    return await response.json() as T;
  }
  return {
    search: (query: string, signal: AbortSignal) =>
      request<PublicReference[]>('?' + new URLSearchParams({ query }), signal),
    explain: (query: string, signal: AbortSignal) => request<PublicAnswer>('/explain', signal, { query }),
    followUp: (kind: PublicFollowUp, refs: PublicReference[], signal: AbortSignal) =>
      request<PublicAnswer>('/follow-up', signal, {
        kind,
        sources: refs.map(({ id, version }) => ({ id, version })),
      }),
  };
}
