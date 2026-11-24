export type ReviewSource = { columnId: string; name: string; sourceDataType: string; inferredType: string | null };
export type ReviewTarget = { tableId: string; columnId: string; name: string; dataType: string; isPrimaryKey: boolean };
export type ReviewDecision = { sourceColumnId: string; decisionId: string; status: 'approved' | 'excluded' | 'rejected';
  targetTableId: string | null; targetColumnId: string | null; processType: string | null; stale: boolean };
export type OperationalReview = {
  batchId: string; executionAllowed: false;
  binding: { resultVersion: string; resultFingerprint: string; targetVersion: string; targetFingerprint: string };
  scope: { systemId: string; tableId: string; sourceTable: string; sources: ReviewSource[]; targets: ReviewTarget[];
    candidates: { sourceColumnId: string; targetTableId: string; targetColumnId: string; kind: 'rule' | 'ai' }[] };
  decisions: ReviewDecision[];
};
export type ReviewChoice = { action: 'approve' | 'exclude' | 'reject'; sourceColumnId: string; target?: ReviewTarget;
  operation: 'COPY' | 'parse_date' | 'parse_timestamp'; format: string; reason: string; requestId: string };

const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash = /^[0-9a-f]{64}$/;
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const key = (table: string, column: string) => JSON.stringify([table, column]);

export function validateOperationalReview(value: unknown, batchId: string): OperationalReview {
  const v = value as OperationalReview;
  if (!v || v.batchId !== batchId || v.executionAllowed !== false ||
      !v.binding || !text(v.binding.resultVersion) || !text(v.binding.targetVersion) ||
      !hash.test(v.binding.resultFingerprint) || !hash.test(v.binding.targetFingerprint) ||
      !v.scope || !text(v.scope.systemId) || !text(v.scope.tableId) || !text(v.scope.sourceTable) ||
      !Array.isArray(v.scope.sources) || !v.scope.sources.length || !Array.isArray(v.scope.targets) ||
      !v.scope.targets.length || !Array.isArray(v.scope.candidates) || !Array.isArray(v.decisions))
    throw new Error('서버 검토 응답의 범위 또는 판본을 확인할 수 없어요.');
  const sources = new Set<string>();
  for (const s of v.scope.sources) {
    if (!s || !text(s.columnId) || !text(s.name) || !text(s.sourceDataType) || sources.has(s.columnId))
      throw new Error('서버 Source 식별자가 올바르지 않아요.');
    sources.add(s.columnId);
  }
  const targets = new Set<string>();
  for (const t of v.scope.targets) {
    if (!t || !text(t.tableId) || !text(t.columnId) || !text(t.name) || !text(t.dataType) ||
        typeof t.isPrimaryKey !== 'boolean' || targets.has(key(t.tableId, t.columnId)))
      throw new Error('서버 Target 식별자가 올바르지 않아요.');
    targets.add(key(t.tableId, t.columnId));
  }
  if (v.scope.candidates.some(c => !c || !sources.has(c.sourceColumnId) ||
      !targets.has(key(c.targetTableId, c.targetColumnId)) || !['rule', 'ai'].includes(c.kind)))
    throw new Error('서버 후보 연결을 확인할 수 없어요.');
  const decided = new Set<string>();
  for (const d of v.decisions) {
    if (!d || !sources.has(d.sourceColumnId) || !guid.test(d.decisionId) ||
        !['approved', 'excluded', 'rejected'].includes(d.status) || typeof d.stale !== 'boolean' ||
        decided.has(d.sourceColumnId)) throw new Error('서버 승인 장부를 확인할 수 없어요.');
    if (d.status === 'approved' && !d.stale &&
        (!d.targetTableId || !d.targetColumnId || !targets.has(key(d.targetTableId, d.targetColumnId))))
      throw new Error('승인된 타겟을 확인할 수 없어요.');
    decided.add(d.sourceColumnId);
  }
  return v;
}

export function buildReviewDecision(snapshot: OperationalReview, choice: ReviewChoice) {
  const source = snapshot.scope.sources.find(s => s.columnId === choice.sourceColumnId);
  const reason = choice.reason.trim();
  if (!source || !reason || reason.length > 500 || !guid.test(choice.requestId) ||
      snapshot.decisions.some(d => d.sourceColumnId === source.columnId))
    throw new Error('원본 컬럼 및 검토 사유를 확인해 주세요.');
  const base = { decision: choice.action === 'reject' ? 'reject' : 'approve',
    requestId: choice.requestId, source: { systemId: snapshot.scope.systemId, tableId: snapshot.scope.tableId, columnId: source.columnId },
    selectionKind: 'reviewer_override', overrideReason: reason,
    resultVersion: snapshot.binding.resultVersion, targetVersion: snapshot.binding.targetVersion };
  if (choice.action !== 'approve') return { targetId: source.columnId,
    body: choice.action === 'exclude' ? { ...base, mappingType: 'EXCLUDE', processType: 'NONE' } : base };
  const target = snapshot.scope.targets.find(t => t.tableId === choice.target?.tableId && t.columnId === choice.target?.columnId);
  if (!target || snapshot.decisions.some(d => d.status === 'approved' &&
      d.targetTableId === target.tableId && d.targetColumnId === target.columnId))
    throw new Error('아직 매핑되지 않은 타겟을 선택해 주세요.');
  const copy = choice.operation === 'COPY';
  if (!copy && (!/^[yMdHhmsSaZXxz'\-/:.\s]{1,40}$/.test(choice.format) ||
      (choice.operation === 'parse_date' ? target.dataType !== 'DATE' :
        choice.operation !== 'parse_timestamp' || !['TIMESTAMP', 'DATETIME'].includes(target.dataType))))
    throw new Error('타겟 자료형과 날짜 변환 형식을 확인해 주세요.');
  return { targetId: target.columnId, body: { ...base, targetTableId: target.tableId,
    mappingType: copy ? (source.name === target.name ? 'DIRECT' : 'RENAME') : 'TRANSFORM',
    processType: copy ? 'COPY' : 'FORMAT',
    transformationRule: copy ? 'COPY' : JSON.stringify({ op: choice.operation, args: { format: choice.format } }) } };
}

/** Exact batch and result scope, without generic API payload logging. */
export function createOperationalMappingReviewApi(baseUrl: string, auth: () => Promise<Record<string, string>>) {
  const root = (batchId: string) => {
    if (!guid.test(batchId)) throw new Error('배치 식별자가 올바르지 않아요.');
    return `${baseUrl}/api/batches/${encodeURIComponent(batchId)}`;
  };
  async function request(url: string, init: RequestInit) {
    const response = await fetch(url, { ...init, cache: 'no-store', headers: { ...(await auth()), 'Content-Type': 'application/json' } });
    if (!response.ok) throw new Error(response.status === 409
      ? '현재 DQ·Silver·Target·추천 판본 또는 승인 상태를 다시 확인해 주세요.'
      : response.status === 403 || response.status === 401 ? '매핑 검토 권한이 없어요.' : '서버 매핑 검토 요청에 실패했어요.');
    return response;
  }
  return {
    read: async (batchId: string, signal?: AbortSignal) => {
      const response = await request(root(batchId) + '/mapping/review', { method: 'GET', signal });
      const raw = await response.text();
      if (raw.length > 2_000_000) throw new Error('매핑 검토 응답이 너무 커요.');
      return validateOperationalReview(JSON.parse(raw), batchId);
    },
    decide: async (snapshot: OperationalReview, choice: ReviewChoice) => {
      const { targetId, body } = buildReviewDecision(snapshot, choice);
      await request(root(snapshot.batchId) + '/mapping/' + encodeURIComponent(targetId) + '/decision',
        { method: 'POST', body: JSON.stringify(body) });
    },
    undo: async (snapshot: OperationalReview, decisionId: string) => {
      if (!guid.test(decisionId) || !snapshot.decisions.some(d => d.decisionId === decisionId))
        throw new Error('되돌릴 결정이 올바르지 않아요.');
      await request(root(snapshot.batchId) + '/decisions/' + encodeURIComponent(decisionId) + '/undo', { method: 'POST' });
    },
  };
}
