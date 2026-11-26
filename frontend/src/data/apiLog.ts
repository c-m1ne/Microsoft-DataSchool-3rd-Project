// 2026-11-09(월) [백엔드 응답이 화면에 안 보여 원인 파악이 어려워서] API 호출 기록 저장소 추가
export interface ApiLogEntry {
  id: number;
  at: string;
  page: string;
  method: string;
  path: string;
  status: number | null;
  cancelled?: boolean;
  ms: number;
  request?: string;
  response: string;
}

const MAX = 50;
let seq = 0;
let entries: ApiLogEntry[] = [];
const listeners = new Set<() => void>();

export const apiLog = {
  get: () => entries,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  clear() {
    entries = [];
    listeners.forEach((f) => f());
  },
  add(e: Omit<ApiLogEntry, 'id' | 'at' | 'page'>) {
    const at = new Date().toLocaleTimeString('ko-KR', { hour12: false });
    entries = [{ ...e, id: ++seq, at, page: window.location.pathname }, ...entries].slice(0, MAX);
    listeners.forEach((f) => f());
  },
};

/** Distinguish client cancellation from a connectivity failure. */
export function isRequestCancelled(error: unknown, signal?: AbortSignal | null): boolean {
  return signal?.aborted === true || (error instanceof Error && error.name === 'AbortError');
}

/** 비밀번호 값은 기록하지 않는다 */
export function redact(body?: string): string | undefined {
  return body?.replace(/("newPassword"\s*:\s*)"[^"]*"/g, '$1"***"');
}
