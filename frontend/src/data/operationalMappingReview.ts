import type { MappingColumnContext } from '../pages/aiLocal/mappingCustomerContext';

export type ReviewSource = { columnId: string; name: string; sourceDataType: string; inferredType: string | null };
export type ReviewTarget = { tableId: string; columnId: string; name: string; dataType: string; isPrimaryKey: boolean };
export type ReviewDecision = { sourceColumnId: string; decisionId: string; status: 'approved' | 'excluded' | 'rejected';
  targetTableId: string | null; targetColumnId: string | null; processType: string | null; stale: boolean; local?: true };
export type OperationalReview = {
  batchId: string; executionAllowed: false;
  binding: { resultVersion: string; resultFingerprint: string; targetVersion: string; targetFingerprint: string };
  scope: { systemId: string; tableId: string; sourceTable: string; sources: ReviewSource[]; targets: ReviewTarget[];
    candidates: { sourceColumnId: string; targetTableId: string; targetColumnId: string; kind: 'rule' | 'ai'; reason?: string | null }[];
    recommendationKind?: 'rule_preview' | 'ai_mapping_suggestions'; modelUsed?: boolean };
  decisions: ReviewDecision[];
};
export type ReviewChoice = { action: 'approve' | 'exclude' | 'reject'; sourceColumnId: string; target?: ReviewTarget;
  operation: 'COPY' | 'parse_date' | 'parse_timestamp' | 'parse_date_unresolved' | 'parse_timestamp_unresolved' | 'unresolved';
  format: string; reason: string; requestId: string };

const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash = /^[0-9a-f]{64}$/;
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const key = (table: string, column: string) => JSON.stringify([table, column]);

export function allowsIdentity(targetType: string): boolean {
  const type = targetType.trim().toUpperCase();
  if (type === 'STRING' || type === 'TEXT') return true;
  const bounded = /^(VARCHAR|VARCHAR2|NVARCHAR)\(([1-9][0-9]{0,3})\)$/.exec(type);
  return bounded !== null && Number(bounded[2]) <= (bounded[1] === 'VARCHAR' ? 8000 : 4000);
}

export function dateParser(targetType: string): 'parse_date' | 'parse_timestamp' | undefined {
  const type = targetType.trim().toUpperCase();
  if (type === 'DATE') return 'parse_date';
  if (type === 'TIMESTAMP' || type === 'DATETIME') return 'parse_timestamp';
}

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
      !targets.has(key(c.targetTableId, c.targetColumnId)) || !['rule', 'ai'].includes(c.kind) ||
      (c.reason != null && (typeof c.reason !== 'string' || c.reason.length > 160))))
    throw new Error('서버 후보 연결을 확인할 수 없어요.');
  if ((v.scope.recommendationKind !== undefined && !['rule_preview', 'ai_mapping_suggestions'].includes(v.scope.recommendationKind)) ||
      (v.scope.modelUsed !== undefined && typeof v.scope.modelUsed !== 'boolean') ||
      (v.scope.modelUsed === true && v.scope.recommendationKind !== 'ai_mapping_suggestions'))
    throw new Error('서버 추천 종류를 확인할 수 없어요.');
  const decided = new Set<string>();
  for (const d of v.decisions) {
    if (!d || !sources.has(d.sourceColumnId) || !guid.test(d.decisionId) ||
        !['approved', 'excluded', 'rejected'].includes(d.status) || typeof d.stale !== 'boolean' || d.local !== undefined ||
        decided.has(d.sourceColumnId)) throw new Error('서버 승인 장부를 확인할 수 없어요.');
    if (d.status === 'approved' && !d.stale &&
        (!d.targetTableId || !d.targetColumnId || !targets.has(key(d.targetTableId, d.targetColumnId))))
      throw new Error('승인된 타겟을 확인할 수 없어요.');
    decided.add(d.sourceColumnId);
  }
  return v;
}

// Preserve the server audit contract without inventing a reviewer rationale.
export function reviewReason(reason: string): string {
  return reason.trim() || 'Reviewer did not provide a written reason.';
}

export function buildReviewDecision(snapshot: OperationalReview, choice: ReviewChoice) {
  const source = snapshot.scope.sources.find(s => s.columnId === choice.sourceColumnId);
  const reason = reviewReason(choice.reason);
  if (!source || reason.length > 500 || !guid.test(choice.requestId) ||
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
  const identityAllowed = allowsIdentity(target.dataType);
  if (copy && !identityAllowed)
    throw new Error('이 타겟 자료형에는 COPY를 사용할 수 없어요. 변환 방식을 확인해 주세요.');
  const parser = dateParser(target.dataType);
  const pending = parser ? choice.operation === `${parser}_unresolved` :
    !identityAllowed && choice.operation === 'unresolved';
  if (!copy && !pending && (!parser || choice.operation !== parser ||
      !choice.format.trim() || !/^[yMdHhmsSaZXxz'\-/:.\s]{1,40}$/.test(choice.format)))
    throw new Error('타겟 자료형과 날짜 변환 형식을 확인해 주세요.');
  return { targetId: target.columnId, body: { ...base, targetTableId: target.tableId,
    mappingType: copy ? (source.name === target.name ? 'DIRECT' : 'RENAME') : 'TRANSFORM',
    processType: copy ? 'COPY' : 'FORMAT',
    transformationRule: copy ? 'COPY' : JSON.stringify({ op: parser ?? 'unresolved', args: pending ? {} : { format: choice.format } }) } };
}

// A completed review is not an execution release. The server still verifies every
// active decision and all delivery bytes when the reviewer requests publication.
// Present only unambiguous suggestions. Name matches are local hints, not registered
// AI candidates; all writes still require an explicit reviewer decision and reason.
// Registration date/time aliases are manual review hints, not measured AI matches.
function registrationDateAlias(name: string): boolean {
  return /^REG[ _]?(?:DT|DTM)$/.test(name.trim().toUpperCase());
}

export function reviewTargetLinks(snapshot: OperationalReview, tableId: string) {
  const pending = snapshot.scope.sources.filter(s => !snapshot.decisions.some(d => d.sourceColumnId === s.columnId));
  return snapshot.scope.targets.filter(t => t.tableId === tableId).map(target => {
    const approved = snapshot.decisions.find(d => !d.stale && d.status === 'approved' &&
      d.targetTableId === target.tableId && d.targetColumnId === target.columnId);
    if (approved) return { target, source: snapshot.scope.sources.find(s => s.columnId === approved.sourceColumnId),
      basis: 'approved' as const, decision: approved };
    const candidates = pending.filter(s => snapshot.scope.candidates.some(c => c.sourceColumnId === s.columnId &&
      c.targetTableId === target.tableId && c.targetColumnId === target.columnId));
    if (candidates.length === 1 && snapshot.scope.candidates.filter(c => c.sourceColumnId === candidates[0].columnId)
        .every(c => c.targetTableId === target.tableId && c.targetColumnId === target.columnId))
      return { target, source: candidates[0], basis: snapshot.scope.candidates.some(c =>
        c.sourceColumnId === candidates[0].columnId && c.targetTableId === target.tableId &&
        c.targetColumnId === target.columnId && c.kind === 'ai') ? 'ai' as const : 'candidate' as const, decision: undefined };
    const names = pending.filter(s => s.name === target.name);
    if (candidates.length === 0 && names.length === 1 &&
        snapshot.scope.targets.filter(t => t.name === target.name).length === 1 &&
        !snapshot.scope.candidates.some(c => c.sourceColumnId === names[0].columnId))
      return { target, source: names[0], basis: 'same-name' as const, decision: undefined };
    const aliases = pending.filter(s => registrationDateAlias(s.name));
    if (candidates.length === 0 && names.length === 0 &&
        registrationDateAlias(target.name) && aliases.length === 1 &&
        snapshot.scope.targets.filter(t => registrationDateAlias(t.name)).length === 1 &&
        !snapshot.scope.candidates.some(c => c.sourceColumnId === aliases[0].columnId))
      return { target, source: aliases[0], basis: 'date-alias' as const, decision: undefined };
    return { target, source: undefined, basis: 'none' as const, decision: undefined };
  });
}

/** Read-only presentation of server-registered AI candidates for the selected Target. */
export function registeredAiRecommendations(snapshot: OperationalReview, tableId: string) {
  return snapshot.scope.candidates.filter(candidate => candidate.kind === 'ai' && candidate.targetTableId === tableId)
    .flatMap(candidate => {
      const source = snapshot.scope.sources.find(row => row.columnId === candidate.sourceColumnId);
      const target = snapshot.scope.targets.find(row => row.tableId === tableId && row.columnId === candidate.targetColumnId);
      return source && target ? [{ source, target, reason: candidate.reason ?? null }] : [];
    });
}

/** Only unique server-registered links can be confirmed without opening the manual editor. */
export function confirmableRecommendationLinks(snapshot: OperationalReview, tableId: string) {
  if (snapshot.decisions.some(d => d.stale)) return [];
  return reviewTargetLinks(snapshot, tableId).flatMap(link =>
    !link.decision && link.source && (link.basis === 'ai' || link.basis === 'candidate')
      ? [{ source: link.source, target: link.target }] : []);
}

/** Explicit reviewer action; unresolved transformations remain non-executable. */
export function buildRecommendedChoices(snapshot: OperationalReview, tableId: string,
  requestId: () => string, selectedColumnId?: string): ReviewChoice[] {
  const choices = confirmableRecommendationLinks(snapshot, tableId)
    .filter(link => selectedColumnId === undefined || link.target.columnId === selectedColumnId)
    .map(({ source, target }): ReviewChoice => {
      const parser = dateParser(target.dataType);
      const operation = allowsIdentity(target.dataType) ? 'COPY'
        : parser === 'parse_date' ? 'parse_date_unresolved'
        : parser === 'parse_timestamp' ? 'parse_timestamp_unresolved' : 'unresolved';
      return { action: 'approve', sourceColumnId: source.columnId, target, operation,
        format: '', reason: 'Reviewer explicitly confirmed the registered mapping recommendation.',
        requestId: requestId() };
    });
  overlayReviewDrafts(snapshot, choices);
  return choices;
}

export function reviewComplete(snapshot: OperationalReview): boolean {
  return snapshot.scope.sources.length > 0 &&
    snapshot.decisions.length === snapshot.scope.sources.length &&
    snapshot.scope.sources.every(s => snapshot.decisions.some(d => d.sourceColumnId === s.columnId && !d.stale));
}

export function canPublishMapping(snapshot: OperationalReview): boolean {
  return reviewComplete(snapshot) && snapshot.decisions.every(d => !d.local);
}

/** In-memory review projection only; never used as the server ledger or publication scope. */
export function overlayReviewDrafts(base: OperationalReview, drafts: readonly ReviewChoice[]): OperationalReview {
  const snapshot = { ...base, decisions: [...base.decisions] };
  for (const choice of drafts) {
    buildReviewDecision(snapshot, choice);
    snapshot.decisions.push({
      sourceColumnId: choice.sourceColumnId, decisionId: choice.requestId, local: true, stale: false,
      status: choice.action === 'approve' ? 'approved' : choice.action === 'exclude' ? 'excluded' : 'rejected',
      targetTableId: choice.action === 'approve' ? choice.target!.tableId : null,
      targetColumnId: choice.action === 'approve' ? choice.target!.columnId : null,
      processType: choice.action === 'approve' ? choice.operation === 'COPY' ? 'COPY' : 'FORMAT' : choice.action === 'exclude' ? 'NONE' : null,
    });
  }
  return snapshot;
}

export function buildCompleteReview(base: OperationalReview, drafts: readonly ReviewChoice[]) {
  if (!drafts.length || base.decisions.some(d => d.local || d.stale) || !reviewComplete(overlayReviewDrafts(base, drafts)))
    throw new Error('모든 컬럼 검토를 완료하고 현재 판본을 확인해 주세요.');
  return { ...base.binding, expectedDecisionIds: base.decisions.map(d => d.decisionId),
    items: drafts.map(choice => buildReviewDecision(base, choice)) };
}

export function remainingExclusion(snapshot: OperationalReview): ReviewSource[] {
  if (snapshot.decisions.some(d => d.stale)) return [];
  if (!snapshot.scope.targets.filter(t => t.isPrimaryKey).every(t => snapshot.decisions.some(d =>
    d.status === 'approved' && d.targetTableId === t.tableId && d.targetColumnId === t.columnId))) return [];
  return snapshot.scope.sources.filter(s => !snapshot.decisions.some(d => d.sourceColumnId === s.columnId));
}

/** Keep candidates for other Targets and ambiguous name hints out of bulk exclusion. */
export function remainingUnlinkedExclusion(snapshot: OperationalReview): ReviewSource[] {
  const tables = [...new Set(snapshot.scope.targets.map(t => t.tableId))];
  const linked = new Set(tables.flatMap(table => reviewTargetLinks(snapshot, table))
    .flatMap(link => link.source ? [link.source.columnId] : []));
  return remainingExclusion(snapshot).filter(source => !linked.has(source.columnId) &&
    !snapshot.scope.candidates.some(candidate => candidate.sourceColumnId === source.columnId) &&
    !snapshot.scope.targets.some(target => target.name === source.name ||
      (registrationDateAlias(source.name) && registrationDateAlias(target.name))));
}

export function buildRemainingExclusion(snapshot: OperationalReview, reason: string) {
  const pending = remainingExclusion(snapshot);
  if (!pending.length || reason.trim().length > 500)
    throw new Error('필수 타겟 매핑과 검토 내용을 확인해 주세요.');
  return { ...snapshot.binding, sourceColumnIds: pending.map(s => s.columnId),
    expectedDecisionIds: snapshot.decisions.map(d => d.decisionId), reason: reviewReason(reason) };
}

export function reviewDeliveryKey(snapshot: OperationalReview): string {
  return JSON.stringify([snapshot.batchId, snapshot.binding.resultVersion, snapshot.binding.resultFingerprint,
    snapshot.binding.targetVersion, snapshot.binding.targetFingerprint,
    snapshot.decisions.map(d => [d.sourceColumnId, d.decisionId, d.status, d.stale, !!d.local]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))]);
}

const startErrors: Record<string, string> = {
  target_delivery_batch_not_open: '현재 배치가 종료되었거나 전달할 수 없는 상태입니다.',
  target_delivery_not_confirmed: '타겟 설계를 먼저 확정해 주세요.',
  target_delivery_document_unverified: '확정된 타겟 모델 문서를 검증하지 못했어요.',
  target_delivery_invalid_physical_names: '타겟 테이블 또는 컬럼의 물리명을 확인해 주세요.',
  target_delivery_evidence_invalid: '타겟 또는 매핑 전달 근거를 검증하지 못했어요.',
  target_delivery_too_large: '타겟 모델 전달 문서가 허용 크기를 초과했어요.',
  column_mapping_delivery_too_large: '컬럼 매핑 전달 문서가 허용 크기를 초과했어요.',
  target_delivery_mapping_not_ready: '서버에서 현재 매핑 결정 또는 전달 판본을 확인하지 못했어요.',
  target_delivery_design_metadata_required: '타겟의 물리 자료형과 PK 설계를 확인해 주세요.',
  target_delivery_writes_disabled: '서버의 전달 저장 기능이 비활성화되어 있어요.',
  target_delivery_store_unavailable: '데이터팀 전달 저장소에 연결되지 않았어요.',
  target_delivery_store_failed: '데이터팀 전달 저장 또는 읽기 검증에 실패했어요.',
  target_delivery_confirmation_changed: '전달 중 현재 타겟 또는 매핑 판본이 변경됐어요.',
  target_delivery_revision_conflict: '같은 판본에 내용이 다른 파일이 이미 있어요. 담당자에게 저장된 판본을 확인해 주세요.',
  target_delivery_readback_failed: '타겟 모델 저장 후 읽기 검증에 실패했어요.',
  target_delivery_receipt_failed: '타겟 모델 전달 Receipt를 검증하지 못했어요.',
  column_mapping_delivery_readback_failed: '컬럼 매핑 저장 후 읽기 검증에 실패했어요.',
  column_mapping_delivery_receipt_failed: '컬럼 매핑 전달 Receipt를 검증하지 못했어요.',
  AI_MAPPING_STALE_VERSION: '현재 추천 결과와 타겟 판본을 다시 조회해 주세요.',
  AI_MAPPING_REVIEW_INVALID: '원본·타겟 선택, 변환 방식과 검토 사유를 확인해 주세요.',
  AI_MAPPING_TARGET_OCCUPIED: '이미 다른 원본이 승인한 타겟이에요.',
  AZURE_OPENAI_UNAVAILABLE: 'Azure AI 추천에 연결하지 못했어요.',
  MAPPING_AI_SCOPE_LIMIT: 'AI 추천은 남은 원본과 타겟 각각 최대 64개를 지원해요.',
  MAPPING_AI_SCOPE_CHANGED: '추천 중 현재 판본이 변경됐어요. 다시 확인해 주세요.',
  MAPPING_START_TARGET_NOT_CONFIRMED: '현재 배치의 타겟 설계를 먼저 확정해 주세요.',
  MAPPING_START_TARGET_UNVERIFIED: '저장된 타겟 확정 문서와 현재 판본을 확인하지 못했어요.',
  MAPPING_START_TARGET_CHANGED: '매핑 준비 중 타겟 판본이 변경됐어요. 다시 시작해 주세요.',
  MAPPING_START_DQ_SILVER_REQUIRED: '현재 배치의 DQ·Silver 완료 상태를 다시 확인해 주세요.',
  MAPPING_START_DQ_SILVER_UNVERIFIED: 'DQ 승인과 Silver 스냅샷의 Source·실행 판본을 검증하지 못했어요.',
  MAPPING_START_SOURCE_BINDING_REQUIRED: '확정 타겟에 단일 Fabric Source 연결이 필요해요. 현재 승인 저장은 단일 Source만 지원합니다.',
  MAPPING_START_SOURCE_CHANGED: '현재 Source 스키마와 확정 타겟의 Source 판본이 일치하지 않아요.',
  MAPPING_CONTEXT_INVALID: '고객메타데이터 또는 업무개념이 현재 원본 판본과 일치하지 않거나 유효하지 않아요.',
  MAPPING_START_PHYSICAL_TARGET_REQUIRED: '확정 타겟의 PK와 물리 자료형 설계 정보가 필요해요.',
  MAPPING_START_EXISTING_DECISIONS: '이전 판본의 결정이 남아 있어 새 결과를 등록하지 않았어요.',
  MAPPING_START_RESULT_STORE_UNAVAILABLE: '서버 매핑 결과 저장소가 연결되지 않았어요.',
  MAPPING_START_RESULT_REGISTRATION_FAILED: '현재 타겟의 규칙 기반 매핑 후보를 서버에 등록하지 못했어요.',
  MAPPING_START_RESULT_UNVERIFIED: '등록한 결과의 현재 승인 판본을 검증하지 못했어요.',
  MAPPING_START_LOOKUP_FAILED: '서버 매핑 준비에 필요한 상태를 조회하지 못했어요.',
  AI_MAPPING_AUTHORITY_REQUIRED: '현재 매핑 승인 판본이 준비되지 않았어요. 매핑 후보를 다시 준비해 주세요.',
  AI_MAPPING_LEDGER_SCOPE_MISMATCH: '이전 매핑 결정과 현재 검토 범위가 일치하지 않아요.',
};

/** Exact batch and result scope, without generic API payload logging. */
export function createOperationalMappingReviewApi(baseUrl: string, auth: () => Promise<Record<string, string>>) {
  const scoped = (path: string, fileId?: string) =>
    fileId ? path + (path.includes('?') ? '&' : '?') + 'fileId=' + encodeURIComponent(fileId) : path;
  const root = (batchId: string) => {
    if (!guid.test(batchId)) throw new Error('배치 식별자가 올바르지 않아요.');
    return `${baseUrl}/api/batches/${encodeURIComponent(batchId)}`;
  };
  async function request(url: string, init: RequestInit) {
    const response = await fetch(url, { ...init, cache: 'no-store', headers: { ...(await auth()), 'Content-Type': 'application/json' } });
    if (!response.ok) {
      const failure = await response.json().catch(() => null) as { code?: string } | null;
      const code = failure?.code;
      const known = typeof code === 'string' && Object.prototype.hasOwnProperty.call(startErrors, code);
      const message = known ? startErrors[code!]
        : response.status === 409 ? '현재 매핑 준비 또는 승인 판본을 다시 확인해 주세요.'
        : response.status === 403 || response.status === 401 ? '매핑 검토 권한이 없어요.'
        : response.status === 504 || response.status === 502 ? '서버 전달 응답을 확인하지 못했어요. 저장 여부를 단정할 수 없으므로 다시 확인해 주세요.'
        : '서버 매핑 검토 요청에 실패했어요.';
      throw new Error(`${message} (${known ? code : 'HTTP ' + response.status})`);
    }
    return response;
  }
  return {
    start: async (batchId: string, signal?: AbortSignal, expectedTargetVersion?: string, fileId?: string) => {
      await request(scoped(root(batchId) + '/mapping/start' + (expectedTargetVersion ? '?expectedTargetVersion=' + encodeURIComponent(expectedTargetVersion) : ''), fileId), { method: 'POST', signal });
    },
    recommend: async (batchId: string, signal?: AbortSignal, expectedTargetVersion?: string, fileId?: string,
      columnContexts?: MappingColumnContext[]) => {
      await request(scoped(root(batchId) + '/mapping/start?recommend=true' + (expectedTargetVersion ? '&expectedTargetVersion=' + encodeURIComponent(expectedTargetVersion) : ''), fileId), { method: 'POST', signal,
        ...(columnContexts?.length ? { body: JSON.stringify({ columnContexts }) } : {}) });
    },
    ask: async (snapshot: OperationalReview, tableId: string, question: string, recentTurns: {role: 'user' | 'assistant'; text: string}[], fileId?: string) => {
      const response = await request(scoped(root(snapshot.batchId) + '/mapping/ask', fileId), { method: 'POST',
        body: JSON.stringify({ ...snapshot.binding, tableId, question, recentTurns }) });
      const answer = await response.json() as { answer?: unknown };
      if (!text(answer.answer) || answer.answer.length > 2400) throw new Error('AI 답변을 확인하지 못했어요.');
      return answer.answer;
    },
    read: async (batchId: string, signal?: AbortSignal, fileId?: string) => {
      const response = await request(scoped(root(batchId) + '/mapping/review', fileId), { method: 'GET', signal });
      const raw = await response.text();
      if (raw.length > 2_000_000) throw new Error('매핑 검토 응답이 너무 커요.');
      const snapshot = validateOperationalReview(JSON.parse(raw), batchId);
      if (fileId && snapshot.scope.tableId !== fileId) throw new Error('선택한 원본 파일의 매핑 판본을 확인하지 못했어요.');
      return snapshot;
    },
    decide: async (snapshot: OperationalReview, choice: ReviewChoice) => {
      const { targetId, body } = buildReviewDecision(snapshot, choice);
      await request(root(snapshot.batchId) + '/mapping/' + encodeURIComponent(targetId) + '/decision',
        { method: 'POST', body: JSON.stringify(body) });
    },
    completeReview: async (base: OperationalReview, drafts: readonly ReviewChoice[], fileId?: string) => {
      const body = buildCompleteReview(base, drafts);
      const response = await request(scoped(root(base.batchId) + '/mapping/complete-review', fileId), { method: 'POST', body: JSON.stringify(body) });
      if (response.status !== 204) throw new Error('전체 검토 저장 응답을 확인하지 못했어요.');
    },
    excludeRemaining: async (snapshot: OperationalReview, reason: string) => {
      const body = buildRemainingExclusion(snapshot, reason);
      await request(root(snapshot.batchId) + '/mapping/exclude-remaining', { method: 'POST', body: JSON.stringify(body) });
    },
    publish: async (snapshot: OperationalReview, fileId?: string) => {
      if (!canPublishMapping(snapshot)) throw new Error('현재 판본의 원본 컬럼을 모두 결정해 주세요.');
      const response = await request(scoped(root(snapshot.batchId) + '/target/publish-model-with-mapping?expectedTargetVersion=' + encodeURIComponent(snapshot.binding.targetVersion), fileId), { method: 'POST' });
      if (response.status !== 204) throw new Error('서버 전달 완료 응답을 검증하지 못했어요.');
    },
    undo: async (snapshot: OperationalReview, decisionId: string, fileId?: string) => {
      if (!guid.test(decisionId) || !snapshot.decisions.some(d => d.decisionId === decisionId))
        throw new Error('되돌릴 결정이 올바르지 않아요.');
      await request(scoped(root(snapshot.batchId) + '/decisions/' + encodeURIComponent(decisionId) + '/undo', fileId), { method: 'POST' });
    },
  };
}
