// 2026-11-23(월) [관리자가 타겟 설계를 서버에 확정하려고] 타겟 확정 · 조회 · 취소 API 호출과 세션 초안 변환 추가 (docs/api/target-confirm.md)
import type { ReviewDraft } from '../pages/ai/DirectCsvSession';

export interface TargetConfirmColumn {
  columnId: string; name: string; dataType: string;
  candidateId: string | null; dictionaryVersion: string | null; reviewed: boolean; isNew: boolean;
  physicalDataType?: string; logicalLabel?: string; reviewedNewTerm?: string; searchPreviewId?: string;
  dictionaryAdditionOrigin?: 'manual' | 'ai_new';
}
export type TargetKeyPolicy = { strategy: 'FROM_SOURCE'; onDuplicateInBatch: 'QUARANTINE_ALL' };
export const sourceQuarantineKeyPolicy: TargetKeyPolicy = {
  strategy: 'FROM_SOURCE', onDuplicateInBatch: 'QUARANTINE_ALL',
};
type KeyPolicyChoices = Readonly<Record<string, TargetKeyPolicy | undefined>>;

export function targetKeyPolicySelectionId({ preview, workspace }: ReviewDraft): string {
  return JSON.stringify([preview.previewId, workspace.physicalName.trim(), workspace.primaryKeyColumnId ?? null]);
}

// The IT reviewer selects the PK. The engine currently supports only this duplicate policy.
export function buildSelectedPkPolicies(drafts: readonly ReviewDraft[]): KeyPolicyChoices {
  return Object.fromEntries(drafts.filter(draft => !!draft.workspace.primaryKeyColumnId)
    .map(draft => [targetKeyPolicySelectionId(draft), sourceQuarantineKeyPolicy]));
}

export interface TargetConfirmBody {
  requestId: string; customerProvided: boolean; additionalDesign?: boolean;
  sourceReferences?: Array<{ fileId: string; schemaRevision: string }>;
  tableSources?: Array<{ targetTableId: string; fileId: string }>;
  designColumnSources?: Array<{ targetTableId: string; targetColumnId: string; fileId: string; sourceColumnName: string; sourceColumnPosition: number }>;
  tables: Array<{ tableId: string; name: string; columns: TargetConfirmColumn[]; primaryKeyColumnId?: string; keyPolicy?: TargetKeyPolicy }>;
}
export type TargetConfirmState =
  | { state: 'none'; supportsDesignSelection?: boolean; supportsDesignMetadata?: boolean; supportsKeyPolicy?: boolean; supportsMultiSourceDesign?: boolean }
  | { state: 'confirmed'; revision: string; structureFingerprint: string; confirmedAt: string; confirmedBy: string; mappingDecisionIds?: string[]; supportsDesignSelection?: boolean; supportsDesignMetadata?: boolean; supportsKeyPolicy?: boolean; supportsMultiSourceDesign?: boolean };

export type CustomerTargetRow = {
  batchId: string; runId: string; tableId: string; name: string; revision: string; confirmedAt: string;
  columnCount: number; status: 'confirmed' | 'completed' | 'rejected';
  sourceFiles: Array<{ fileId: string; name: string }>; sourceScope: 'table' | 'batch' | 'unknown';
  canDelete: boolean; deleteBlocker: string | null; isActive?: boolean;
  mappingMode?: 'single' | 'independent' | 'join' | 'unsupported';
};
export type CustomerTargetInventory = { companyId: string; tables: CustomerTargetRow[]; unavailableBatchCount: number };

export type SourceJoinKey = { name: string; position: number };
export type SourceJoinEdge = { referenceFileId: string; baseKey: SourceJoinKey; referenceKey: SourceJoinKey;
  kind: 'LEFT' | 'INNER'; cardinality: 'N:1' | '1:1' };
export type SourceJoinPlan = { schemaVersion: 'maps.source-join.v1'; baseFileId: string;
  comparison: 'exact'; edges: SourceJoinEdge[] };
export type MultiSourceMappingRule = { targetColumnId: string; fileId: string | null; source: SourceJoinKey | null;
  operation: string; args: Record<string, unknown> };
import type { MappingColumnContext } from '../pages/aiLocal/mappingCustomerContext';

export type JoinAiSuggestion = { targetColumnId: string; fileId: string | null; position: number | null; reason: string };
export type JoinAiResult = { batchId: string; revision: string; modelUsed: true; executionAllowed: false; suggestions: JoinAiSuggestion[] };
export type SourceJoinDesign = { batchId: string; revision: string; join: SourceJoinPlan | null;
  targetColumns: Array<{ id: string; name: string; dataType: string | null; primaryKey: boolean }>;
  provenance: Array<{ targetColumnId: string; fileId: string; sourceColumnPosition: number }>;
  mappings: MultiSourceMappingRule[] | null; mappingCurrent: boolean; silverReady: boolean; isActive: boolean; executionEnabled: boolean;
  sources: Array<{ fileId: string; displayName: string; columns: Array<SourceJoinKey & { sourceDataType: string }> }> };

const messages: Record<string, string> = {
  MAPPING_CONTEXT_INVALID: '고객메타데이터 또는 업무개념이 현재 원본 판본과 일치하지 않거나 유효하지 않아요.',
  TARGET_JOIN_UNAVAILABLE: '선택한 통합 타겟 판본을 확인할 수 없어요.',
  TARGET_JOIN_INVALID: '모든 원본의 JOIN 조건을 확인해 주세요.',
  TARGET_JOIN_KEY_MISMATCH: 'JOIN 키의 이름, 위치 또는 자료형이 달라요. 원본 스키마를 다시 확인해 주세요.',
  TARGET_MULTI_MAPPING_INVALID: '매핑엔진에서 지원하는 타겟 자료형, 원본 컬럼과 변환 규칙을 확인해 주세요.',
  TARGET_MULTI_SILVER_REQUIRED: '선택한 모든 원본의 DQ와 Silver 적재를 확인해 주세요.',
  AZURE_OPENAI_UNAVAILABLE: 'Azure AI 추천에 연결하지 못했어요.',
  MAPPING_AI_SCOPE_LIMIT: 'AI 추천은 원본 및 타겟 컬럼 각각 최대 64개를 지원해요.',
  MAPPING_AI_SCOPE_CHANGED: '현재 타겟 판본 또는 검토 상태를 다시 확인해 주세요.',
  TARGET_SELECTION_EXECUTION_LOCKED: '이 배치에 진행 중이거나 승인된 실행이 있어 타겟을 변경할 수 없어요. 먼저 실행 상태를 확인해 주세요.',
  TARGET_SCOPE_CHANGED: '타겟 판본이 변경됐어요. 목록을 다시 확인해 주세요.',
  TARGET_BATCH_CLOSED: '종료된 배치의 타겟은 삭제할 수 없어요.',
  TARGET_MAPPING_STARTED: '매핑 결과 또는 검토 이력이 있는 타겟은 삭제할 수 없어요.',
  TARGET_EXECUTION_RELEASE_EXISTS: '실행 승인 이력이 있는 배치의 타겟은 삭제할 수 없어요.',
  TARGET_DOCUMENT_UNVERIFIED: '확정 타겟의 저장 판본을 확인할 수 없어요.',
  TARGET_STORE_FAILED: '타겟 저장소 요청을 처리하지 못했어요.',
  SEARCH_CANDIDATE_STALE: '공공표준 후보의 판본이나 미리보기가 달라졌어요. 다시 추천받고 검토해 주세요.',
  INVALID_TARGET: '타겟 이름이나 자료형을 확인해 주세요.',
  INVALID_TARGET_KEY_POLICY: 'PK 컬럼과 중복 처리 정책을 확인해 주세요.',
  TARGET_PHYSICAL_TYPES_REQUIRED: '화면을 새로고침하고 설계에서 선택한 자료형으로 다시 확정해 주세요.',
  TARGET_SOURCE_UNVERIFIED: '현재 배치의 Bronze Source와 스키마 판본을 다시 확인해 주세요.',
  TARGET_SOURCE_LOOKUP_FAILED: 'Source 판본을 조회하지 못했어요.',
  TARGET_UNREVIEWED_COLUMNS: '검토하지 않은 컬럼이 있어요.',
  TARGET_UNREGISTERED_TERM: '표준용어 또는 검토한 신규 용어가 연결되지 않은 컬럼이 있어요. 타겟 초안을 다시 검토해 주세요.',
  TARGET_ALREADY_CONFIRMED: '이미 확정한 타겟이 있어요. 새 타겟으로 추가 저장해 주세요.',
  TARGET_REQUEST_CONFLICT: '같은 요청에 다른 내용이 들어갔어요. 화면을 새로 고친 뒤 다시 시도해 주세요.',
  TARGET_KEY_CONTRACT_NOT_READY: 'PK 저장 기능이 아직 연결되지 않았어요.',
  TARGET_DESIGN_METADATA_NOT_READY: '타겟 설계 정보 저장 기능이 아직 연결되지 않았어요.',
  TARGET_STORE_NOT_CONFIGURED: '서버의 타겟 저장소가 아직 연결되지 않았어요.',
  TARGET_HAS_APPROVALS: '매핑 승인이나 반려가 남아 있어요. 매핑 결정과 함께 확정을 취소해 주세요.',
  TARGET_REVOKE_SCOPE_CHANGED: '타겟 또는 매핑 결정이 변경됐어요. 다시 확인해 주세요.',
};

export class TargetConfirmError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

// 2026-11-24(화) [서버가 Z 없는 UTC 시각을 보내 화면에 UTC로 보이던 문제로] 확정 시각을 한국 시간으로 표시하는 함수 추가
export function formatKst(value: string): string {
  const date = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false });
}

function completePhysicalMetadata(draft: ReviewDraft): boolean {
  const metadata = draft.workspace.physicalColumns;
  const columns = draft.preview.targetDraft?.columns;
  return !metadata || (!!columns?.length && Object.keys(metadata).length === columns.length &&
    columns.every(column => !!metadata[column.id]?.dataType && !!metadata[column.id]?.logicalLabel));
}

export function canConfirmAllDrafts(drafts: ReviewDraft[], supportsDesignSelection = false, supportsDesignMetadata = false): boolean {
  return drafts.length > 0 && drafts.every(draft => (!draft.workspace.primaryKeyColumnId ||
    (supportsDesignSelection && draft.preview.targetDraft?.columns.some(column => column.id === draft.workspace.primaryKeyColumnId))) &&
    (!draft.workspace.physicalColumns || supportsDesignMetadata) && completePhysicalMetadata(draft) &&
    draft.reviewedAll === true && !!draft.preview.targetDraft?.columns.length && !!draft.workspace.physicalName.trim());
}

export function buildTargetConfirmBody(drafts: ReviewDraft[], requestId: string, supportsDesignSelection = false,
  supportsDesignMetadata = false, keyPolicies: KeyPolicyChoices = {}): TargetConfirmBody {
  if (!supportsDesignMetadata && drafts.some(draft => !!draft.workspace.physicalColumns))
    throw new TargetConfirmError('TARGET_DESIGN_METADATA_NOT_READY', '타겟 설계 정보 저장 기능이 아직 연결되지 않았어요.');
  if (!drafts.every(completePhysicalMetadata)) throw new TargetConfirmError('INVALID_TARGET', '타겟 설계 정보를 다시 검토해 주세요.');
  if (!supportsDesignSelection && drafts.some(draft => !!draft.workspace.primaryKeyColumnId))
    throw new TargetConfirmError('TARGET_KEY_CONTRACT_NOT_READY', 'PK 지정은 세션 초안에만 저장됩니다. 서버 적재 계약을 먼저 연결해 주세요.');
  if (drafts.some(draft => !!draft.workspace.primaryKeyColumnId &&
    !draft.preview.targetDraft?.columns.some(column => column.id === draft.workspace.primaryKeyColumnId)))
    throw new TargetConfirmError('INVALID_TARGET', '지정한 PK 컬럼을 확인해 주세요.');
  if (drafts.some(draft => keyPolicies[targetKeyPolicySelectionId(draft)] && !draft.workspace.primaryKeyColumnId))
    throw new TargetConfirmError('INVALID_TARGET_KEY_POLICY', messages.INVALID_TARGET_KEY_POLICY);
  // Direct CSV remains a design-only input. Never infer a Fabric file identity from its name.
  const references = new Map<string, string>();
  if (drafts.length > 0 && drafts.every(draft => !!draft.workspace.bronze && !draft.workspace.source)) {
    for (const draft of drafts) {
      const source = draft.workspace.bronze!;
      const revision = source.revision;
      if (!revision || revision !== draft.preview.revision ||
          (references.has(source.fileId) && references.get(source.fileId) !== revision))
        throw new TargetConfirmError('TARGET_SOURCE_UNVERIFIED', 'Source 스키마 판본이 달라요. Source를 다시 불러와 주세요.');
      references.set(source.fileId, revision);
    }
  }
  return {
    ...(references.size ? { sourceReferences: [...references].sort(([a], [b]) => a.localeCompare(b))
      .map(([fileId, schemaRevision]) => ({ fileId, schemaRevision })),
      tableSources: drafts.map(draft => ({ targetTableId: draft.workspace.physicalName.trim(),
        fileId: draft.workspace.bronze!.fileId })) } : {}),
    requestId, customerProvided: drafts.some(draft => !!draft.workspace.suppliedTarget),
    tables: drafts.map(draft => {
      const { preview, workspace, reviewedAll } = draft;
      const keyPolicy = keyPolicies[targetKeyPolicySelectionId(draft)];
      return {
        tableId: workspace.physicalName.trim(),
        name: workspace.logicalName.trim() || workspace.physicalName.trim(),
        ...(workspace.primaryKeyColumnId ? { primaryKeyColumnId: workspace.primaryKeyColumnId } : {}),
        ...(keyPolicy ? { keyPolicy } : {}),
        columns: (preview.targetDraft?.columns ?? []).map(column => {
          // 2026-11-24(화) [소스에도 표준사전에도 없는 새 컬럼도 확정할 수 있어서] Source 없는 컬럼은 isNew로 보내도록 수정
          // 2026-11-23(월) [Source 없는 컬럼은 sourceId가 null이라 타입 검사가 실패해서] null이거나 빈 후보는 후보 없음으로 보내도록 수정
          const search = column.searchCandidate;
          const candidateId = search?.candidateId ?? (column.sourceId ? workspace.fields[column.sourceId]?.candidateId : undefined) ?? null;
          const version = search?.version ?? (candidateId === null ? null : preview.standardization.find(item => item.id === column.sourceId)
            ?.candidates.find(item => item.id === candidateId)?.version ?? null);
          // The native draft explicitly distinguishes a reviewed, Source-bound new term
          // from a dictionary candidate and a genuinely Source-free Target column.
          const reviewedNewTerm = reviewedAll === true && typeof column.sourceId === 'string' &&
            candidateId === null && column.standardVerified === false &&
            typeof column.logicalName === 'string' && column.logicalName.trim().length >= 2 &&
            preview.standardization.some(item => item.id === column.sourceId) &&
            preview.mapping?.targets.some(target => target.id === column.id &&
              target.candidates.length === 1 && target.candidates[0].sourceId === column.sourceId &&
              target.candidates[0].evidence === 'reviewed_source_binding')
            ? column.logicalName.trim() : undefined;
          const physical = workspace.physicalColumns?.[column.id];
          return { columnId: column.id, name: column.name, dataType: column.type,
            candidateId, dictionaryVersion: version, reviewed: reviewedAll === true, isNew: !column.sourceId && !search,
            ...(search ? { searchPreviewId: preview.previewId } : {}),
            ...(reviewedNewTerm ? { reviewedNewTerm } : {}),
            ...(physical ? { physicalDataType: physical.dataType, logicalLabel: physical.logicalLabel } : {}),
            ...(physical?.dictionaryAdditionOrigin && reviewedAll === true && !workspace.suppliedTarget && !candidateId && !search &&
              (column.sourceId == null || reviewedNewTerm) ? { dictionaryAdditionOrigin: physical.dictionaryAdditionOrigin } : {}) };
        }),
      };
    }),
  };
}

export function createTargetConfirmApi(base: string, auth: () => Promise<Record<string, string>>) {
  const path = (batchId: string) => `${base}/api/batches/${encodeURIComponent(batchId)}/target`;
  async function send(url: string, init: RequestInit): Promise<unknown> {
    const response = await fetch(url, { ...init, cache: 'no-store',
      headers: { ...await auth(), 'Content-Type': 'application/json' } });
    if (response.ok) return response.status === 204 ? null : response.json();
    const value = await response.json().catch(() => null) as { code?: string } | null;
    const code = value?.code ?? `HTTP_${response.status}`;
    if (response.status === 404) throw new TargetConfirmError(code, '진행 중인 배치를 찾지 못했어요.');
    if ([401, 403].includes(response.status)) throw new TargetConfirmError(code, '타겟을 확정할 권한이 없어요.');
    throw new TargetConfirmError(code, Object.prototype.hasOwnProperty.call(messages, code)
      ? messages[code] : '타겟 확정 요청을 처리하지 못했어요.');
  }
  const inventoryPath = (companyId: string) => `${base}/api/companies/${encodeURIComponent(companyId)}/target-tables`;
  return {
    getSourceJoin: (batchId: string, revision: string, signal: AbortSignal) =>
      send(`${path(batchId)}/source-join/${encodeURIComponent(revision)}`, { signal }) as Promise<SourceJoinDesign>,
    recommendSourceJoin: (batchId: string, revision: string, signal: AbortSignal, columnContexts?: MappingColumnContext[]) =>
      send(`${path(batchId)}/source-join/${encodeURIComponent(revision)}/recommend`, { method: 'POST', signal,
        ...(columnContexts?.length ? { body: JSON.stringify({ columnContexts }) } : {}) }) as Promise<JoinAiResult>,
    saveSourceJoin: (batchId: string, revision: string, requestId: string, join: SourceJoinPlan, signal: AbortSignal,
      mappings?: MultiSourceMappingRule[]) =>
      send(`${path(batchId)}/source-join`, { method: 'POST', signal,
        body: JSON.stringify({ expectedRevision: revision, requestId, join, mappings }) }) as Promise<{ revision: string }>,
    publishSourceMapping: (batchId: string, revision: string, signal: AbortSignal) =>
      send(`${path(batchId)}/publish-model-with-mapping?expectedTargetVersion=${encodeURIComponent(revision)}`,
        { method: 'POST', signal }) as Promise<null>,
    listCustomerTables: (companyId: string, signal?: AbortSignal) =>
      send(inventoryPath(companyId), { signal }) as Promise<CustomerTargetInventory>,
    deleteCustomerTable: (companyId: string, row: CustomerTargetRow) =>
      send(`${inventoryPath(companyId)}/${encodeURIComponent(row.batchId)}/${encodeURIComponent(row.tableId)}?expectedRevision=${encodeURIComponent(row.revision)}`,
        { method: 'DELETE' }) as Promise<null>,
    get: (batchId: string, signal?: AbortSignal) => send(path(batchId), { signal }) as Promise<TargetConfirmState>,
    confirm: (batchId: string, body: TargetConfirmBody) => send(`${path(batchId)}/confirm`,
      { method: 'POST', body: JSON.stringify(body) }) as Promise<{ revision: string; structureFingerprint: string; decisionId: string }>,
    selectRevision: (batchId: string, revision: string, signal?: AbortSignal) =>
      send(`${path(batchId)}/select/${encodeURIComponent(revision)}`, { method: 'POST', signal }) as Promise<null>,
    revoke: (batchId: string) => send(`${path(batchId)}/revoke`, { method: 'POST' }) as Promise<null>,
    revokeWithMapping: (batchId: string, state: Extract<TargetConfirmState, { state: 'confirmed' }>) => {
      if (!Array.isArray(state.mappingDecisionIds)) throw new TargetConfirmError('TARGET_REVOKE_SCOPE_CHANGED', messages.TARGET_REVOKE_SCOPE_CHANGED);
      return send(`${path(batchId)}/revoke-with-mapping`, { method: 'POST',
        body: JSON.stringify({ expectedRevision: state.revision, mappingDecisionIds: state.mappingDecisionIds }) }) as Promise<null>;
    },
  };
}
