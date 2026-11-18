/** Upload original reference bytes without logging files, credentials or SAS URLs. */
export type MaterialKind = 'customer_metadata' | 'business_concept';
export type MaterialPhase = 'uploading' | 'verifying' | 'stored';
export interface MaterialBatch { id: string; runId: string }
export interface MaterialResult {
  uploadId: string; status: 'pending' | 'completed'; uploadUrl: string | null;
  expiresAt: string | null; processingStarted: boolean;
  notification: { customer_id: string; project_id: string; upload_id: string; receipt_fingerprint: string } | null;
}
export interface MaterialApi {
  listBatches(companyId: string, signal?: AbortSignal): Promise<MaterialBatch[]>;
  upload(batchId: string, requestId: string, kind: MaterialKind, file: File,
    onPhase: (phase: MaterialPhase) => void, signal?: AbortSignal): Promise<MaterialResult>;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const identifier = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
function validId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value) && value !== '00000000-0000-0000-0000-000000000000';
}
function invalid(): never { throw new Error('저장 확인 응답이 올바르지 않아요. 다시 조회해 주세요.'); }
export function materialFormat(file: Pick<File, 'name' | 'size'>): 'csv' | 'json' | 'xlsx' {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext !== 'csv' && ext !== 'json' && ext !== 'xlsx') throw new Error('CSV·JSON·Excel(.xlsx) 파일을 선택해 주세요.');
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 5 * 1024 * 1024) throw new Error('파일은 비어 있지 않은 5 MiB 이하로 선택해 주세요.');
  return ext;
}
function result(value: unknown, expectedId: string): MaterialResult {
  if (!value || typeof value !== 'object') return invalid();
  const r = value as MaterialResult;
  if (typeof r.uploadId !== 'string' || r.uploadId.toLowerCase() !== expectedId.toLowerCase() || !validId(r.uploadId) ||
      !['pending', 'completed'].includes(r.status) || typeof r.processingStarted !== 'boolean') return invalid();
  if (r.status === 'completed') {
    const n = r.notification;
    if (!n || typeof n.customer_id !== 'string' || !identifier.test(n.customer_id) ||
        typeof n.project_id !== 'string' || !identifier.test(n.project_id) ||
        typeof n.upload_id !== 'string' || n.upload_id.toLowerCase() !== expectedId.toLowerCase() ||
        typeof n.receipt_fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(n.receipt_fingerprint) || r.uploadUrl !== null) return invalid();
  } else if (r.notification !== null) return invalid();
  return r;
}
function uploadUrl(value: unknown): string {
  if (typeof value !== 'string') return invalid();
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.blob.core.windows.net') ||
        url.username || url.password || url.hash || url.pathname.split('/').length < 4) return invalid();
    return value;
  } catch { return invalid(); }
}
export function createMaterialApi(baseUrl: string, authHeaders: () => Promise<Record<string, string>>,
  fetcher: typeof fetch = fetch): MaterialApi {
  async function call(path: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
    let response: Response;
    try {
      response = await fetcher(baseUrl + path, { ...init, signal, cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json', ...await authHeaders() } });
    } catch {
      if (signal?.aborted) throw new Error('자료 전송을 중단했어요.');
      throw new Error('서버에 연결하지 못했어요. 연결 상태를 확인해 주세요.');
    }
    if (!response.ok) {
      const messages: Record<number, string> = {
        400: '자료 종류·파일 형식·크기를 확인해 주세요.', 401: '로그인 상태를 확인해 주세요.',
        403: '이 작업에 자료를 등록할 권한이 없어요.', 404: '등록 대상 작업을 찾지 못했어요.',
        409: '파일이나 저장 정보가 달라졌어요. 작업과 파일을 다시 확인해 주세요.',
        503: '고객 자료 저장 설정이 준비되지 않았어요. 관리자에게 확인해 주세요.',
      };
      throw new Error(messages[response.status] ?? '자료의 저장 상태를 확인하지 못했어요. 다시 시도해 주세요.');
    }
    try { return await response.json(); } catch { return invalid(); }
  }
  return {
    async listBatches(companyId, signal) {
      if (!validId(companyId)) throw new Error('회원사를 다시 선택해 주세요.');
      const data = await call('/api/ai-materials/batches?companyId=' + encodeURIComponent(companyId), {}, signal);
      if (!Array.isArray(data) || data.length > 100 || data.some(x => !x || !validId(x.id) || typeof x.runId !== 'string' || x.runId.length > 100)) return invalid();
      return data as MaterialBatch[];
    },
    async upload(batchId, requestId, kind, file, onPhase, signal) {
      if (!validId(batchId) || !validId(requestId) || !['customer_metadata', 'business_concept'].includes(kind)) throw new Error('등록할 작업과 자료 종류를 확인해 주세요.');
      const format = materialFormat(file);
      const path = '/api/batches/' + encodeURIComponent(batchId) + '/ai-materials';
      const registered = result(await call(path, { method: 'POST', body: JSON.stringify({ requestId, materialKind: kind, format, size: file.size }) }, signal), requestId);
      if (registered.status === 'completed') { onPhase('stored'); return registered; }
      const url = uploadUrl(registered.uploadUrl);
      onPhase('uploading');
      let response: Response;
      try {
        response = await fetcher(url, { method: 'PUT', body: file, signal, credentials: 'omit',
          redirect: 'error', referrerPolicy: 'no-referrer',
          headers: { 'x-ms-blob-type': 'BlockBlob', 'If-None-Match': '*', 'Content-Type': 'application/octet-stream' } });
      } catch { throw new Error(signal?.aborted ? '자료 전송을 중단했어요.' : '파일 전송을 확인하지 못했어요. 같은 파일로 다시 시도해 주세요.'); }
      if (!response.ok && response.status !== 409 && response.status !== 412) throw new Error('파일을 저장소에 전송하지 못했어요. 다시 시도해 주세요.');
      onPhase('verifying');
      const completed = result(await call(path + '/' + encodeURIComponent(requestId) + '/complete', { method: 'POST' }, signal), requestId);
      if (completed.status !== 'completed') return invalid();
      onPhase('stored');
      return completed;
    },
  };
}
