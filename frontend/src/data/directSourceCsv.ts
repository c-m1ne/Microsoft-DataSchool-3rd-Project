import { parseAiReviewColumns, parsePublicStandard, type AiPreviewColumn, type PublicStandardMetadata } from './aiPreviewColumns';

export const DIRECT_CSV_MAX_BYTES = 1024 * 1024;

export interface DirectMapping {
  targets: Array<{ id: string; name: string; type: string; status: 'unmapped' | 'ambiguous' | 'candidate' | 'type_review';
    candidates: Array<{ sourceId: string; evidence: 'dictionary_term' | 'exact_column_name' | 'reviewed_source_binding';
      termVersion: string | null; transform: 'identity' | 'integer_to_decimal' | null }> }>;
  unmappedSourceIds: string[];
}

export type CsvReferenceProvider = 'local' | 'azure_search';

export type DirectTargetSelection =
  | { sourceId: string | null; candidateId: string; name: string; type: string; version: string;
      searchPreviewId: string; physicalDataType: string; logicalLabel: string; reviewAcknowledged: true }
  | { sourceId: string; candidateId: string; name: string; type: string; version: string }
  | { sourceId: string; candidateId: null; name: string; type: string; version: null;
      aiTerm: string; reviewAcknowledged: true }
  | { sourceId: null; candidateId: null; name: string; type: string; version: null;
      aiTerm: string; reviewAcknowledged: true };
export type DirectTargetDraftRequest = { sourceRevision: string; selections: DirectTargetSelection[] };

export interface DirectSourceCsvResult {
  previewId: string;
  revision: string;
  rowCount: number | null;
  referenceProvider: CsvReferenceProvider;
  azureSearchUsed: boolean;
  searchedColumns: string[];
  references: { public: string; project: string | null };
  newStandardColumnIds: string[];
  mapping: DirectMapping | null;
  targetDraft: { columns: Array<{ id: string; sourceId: string | null; name: string; type: string;
    logicalName?: string | null; standardVerified?: boolean; searchCandidate?: SearchTargetCandidate }>; confirmed: false } | null;
  standardization: AiPreviewColumn[];
  inferredColumns: Array<{ id: string; type: string; status: string; nullable: boolean }>;
  // 2026-11-23(Mon) [previews built from Fabric Bronze metadata must keep their source identity] added the optional Bronze source identity
  source?: FabricBronzeSourceIdentity;
}

export interface FabricBronzeSourceIdentity {
  kind: 'fabric_bronze';
  batchId: string;
  fileId: string;
  tableName: string | null;
  displayName: string;
  fabricRunId: string | null;
  state: 'ready' | 'type_pending';
  schemaId: string;
  schemaHash: string;
  revisionKind: 'schema_hash';
}

const errors: Record<string, string> = {
  AZURE_SEARCH_DISABLED: '이 환경에서 Azure 공공표준 검색을 켜지 않았어요.',
  AZURE_SEARCH_NOT_CONFIGURED: 'Azure 공공표준 검색 인덱스가 설정되지 않았어요.',
  AZURE_SEARCH_VERSION_MISMATCH: 'Azure 검색 사전의 판본 또는 용어 수가 기준 스냅샷과 달라요.',
  AZURE_SEARCH_FAILED: 'Azure 공공표준 검색에 실패했어요.',
  SEARCH_CANDIDATE_STALE: '공공표준 사전 또는 후보 상태가 바뀌었어요. 다시 추천받고 검토해 주세요.',
  INVALID_DRAFT: '현재 표준 후보와 Target 컬럼 이름·자료형을 확인해 주세요.',
  INVALID_TARGET: 'Target 메타데이터의 CSV/JSON 형식, 컬럼 이름과 자료형을 확인해 주세요.',
  INVALID_SIZE: '1 MiB 이하의 비어 있지 않은 CSV를 선택해 주세요.',
  INVALID_CSV: '쉼표로 구분된 헤더와 데이터 행을 확인해 주세요.',
  INVALID_ENCODING: 'UTF-8로 저장한 CSV를 선택해 주세요.',
  INVALID_HEADER: '비어 있거나 사용할 수 없는 컬럼 이름이 있어요.',
  DUPLICATE_HEADER: '중복된 컬럼 이름이 있어요.',
  CSV_LIMIT: '데이터 행 2,000개, 컬럼 64개, 전체 셀 100,000개 이내의 파일을 사용해 주세요.',
  INVALID_CONTEXT: '업무 설명은 512자 이내로 입력해 주세요.',
  REFERENCE_UNAVAILABLE: '검증용 표준사전 또는 실행기가 준비되지 않았어요.',
  PREVIEW_BUSY: '다른 검증이 실행 중이에요. 잠시 후 다시 시도해 주세요.',
  PREVIEW_TIMEOUT: '검증 시간이 초과됐어요. 더 작은 CSV로 다시 시도해 주세요.',
};

export function createDirectSourceCsvApi(base: string, auth: () => Promise<Record<string, string>>) {
  async function encode(file: File) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let raw = '';
    for (let index = 0; index < bytes.length; index += 8192)
      raw += String.fromCharCode(...bytes.subarray(index, index + 8192));
    return btoa(raw);
  }
  return async (file: File, businessContext: string, signal: AbortSignal, target?: File, referenceProvider: CsvReferenceProvider = 'local', draft?: DirectTargetDraftRequest): Promise<DirectSourceCsvResult> => {
    if (!file.name.toLowerCase().endsWith('.csv')) throw new Error(errors.INVALID_CSV);
    if (file.size === 0 || file.size > DIRECT_CSV_MAX_BYTES) throw new Error(errors.INVALID_SIZE);
    const targetFormat = target?.name.toLowerCase().split('.').pop();
    if (target && (target.size === 0 || target.size > 64 * 1024 ||
        (targetFormat !== 'csv' && targetFormat !== 'json'))) throw new Error(errors.INVALID_TARGET);
    const csv = await encode(file);
    const body = { csv, businessContext, referenceProvider, ...(target ? { target: await encode(target), targetFormat } : draft ? { draft } : {}) };
    const response = await fetch(base + '/api/ai-validation/source-csv', {
      method: 'POST', signal, cache: 'no-store',
      headers: { ...await auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (response.status === 404) throw new Error('이 환경에서 CSV 직접 검증을 켜지 않았어요.');
    if ([401, 403].includes(response.status)) throw new Error('CSV 직접 검증 권한이 없어요.');
    const value = await response.json().catch(() => null);
    if (!response.ok) throw new Error(Object.prototype.hasOwnProperty.call(errors, value?.code)
      ? errors[value.code] : 'CSV 검증을 완료하지 못했어요.');
    return validateSourceAnalysis(value, { mode: 'direct_csv', referenceProvider, hasTarget: !!target, draft });
  };
}

// 2026-11-23(Mon) [Fabric Bronze previews share the direct CSV result contract] extracted response validation so both sources use the same checks
export type SourceAnalysisCheck = {
  mode: 'direct_csv' | 'fabric_bronze'; referenceProvider: CsvReferenceProvider; hasTarget: boolean; draft?: DirectTargetDraftRequest;
};

const analysisLimits = {
  direct_csv: { minRows: 1, maxRows: 2000, statuses: ['empty', 'mixed', 'inferred'] },
  fabric_bronze: { minRows: 0, maxRows: Number.MAX_SAFE_INTEGER, statuses: ['empty', 'inferred', 'unresolved', 'type_pending'] },
} as const;

export function validateSourceAnalysis(value: any, check: SourceAnalysisCheck): DirectSourceCsvResult {
    const { referenceProvider, draft } = check;
    const target = check.hasTarget;
    const limits = analysisLimits[check.mode];
    if (value?.mode !== check.mode || value.approvalEligible !== false || value.executionAllowed !== false ||
        typeof value.previewId !== 'string' || !/^[a-f0-9]{64}$/.test(value.previewId) ||
        value.referenceProvider !== referenceProvider || typeof value.azureSearchUsed !== 'boolean' ||
        (referenceProvider === 'local' && value.azureSearchUsed) || value.modelUsed !== false || typeof value.revision !== 'string' ||
        !/^[a-f0-9]{64}$/.test(value.revision) || !(check.mode === 'fabric_bronze' && value.rowCount === null) &&
        (!Number.isInteger(value.rowCount) || value.rowCount < limits.minRows || value.rowCount > limits.maxRows) || !Array.isArray(value.inferredColumns) || value.inferredColumns.length > 64)
      throw new Error('CSV 검증 결과를 확인하지 못했어요.');
    const standardization = parseAiReviewColumns(value.standardization);
    const inferredColumns = value.inferredColumns as DirectSourceCsvResult['inferredColumns'];
    if (!standardization.length || standardization.length !== inferredColumns.length ||
        inferredColumns.some((item, index) => !item || item.id !== standardization[index].id ||
          !(limits.statuses as readonly string[]).includes(item.status) ||
          !['integer', 'decimal', 'string', 'boolean', 'date', 'datetime', 'unknown'].includes(item.type) ||
          typeof item.nullable !== 'boolean'))
      throw new Error('CSV 컬럼 검증 결과를 확인하지 못했어요.');
    if (!Array.isArray(value.searchedColumns) ||
        !value.searchedColumns.every((name: string) => standardization.some(col => col.sourceName === name)) ||
        (referenceProvider === 'azure_search' && value.azureSearchUsed !== (value.searchedColumns.length > 0)))
      throw new Error('검색 범위를 확인하지 못했어요.');
    const ids = new Set(standardization.map(col => col.id));
    const references = value.references;
    if (typeof references?.public !== 'string' || !references.public ||
        (references.project !== null && (typeof references.project !== 'string' || !references.project)) ||
        !Array.isArray(value.newStandardColumnIds) || !value.newStandardColumnIds.every((id: string) => ids.has(id)))
      throw new Error('사전 판본 또는 신규 검토 결과를 확인하지 못했어요.');
    const mapping = value.mapping as DirectMapping | null;
    if (((target || draft) && !mapping) || (!target && !draft && mapping !== null) ||
        (mapping && !validMapping(mapping, ids)))
      throw new Error('Target 매핑 후보를 확인하지 못했어요.');
    const targetDraft = value.targetDraft;
    if ((draft && (!targetDraft || targetDraft.confirmed !== false || !Array.isArray(targetDraft.columns) ||
        targetDraft.columns.length !== draft.selections.length ||
        new Set(targetDraft.columns.map((column: { id: string }) => column?.id)).size !== targetDraft.columns.length ||
        !draft.selections.every(selection => targetDraft.columns.some((column: { sourceId: string | null; id: string; name: string; type: string }) =>
          column && typeof column.id === 'string' && column.sourceId === selection.sourceId &&
          column.name === selection.name && column.type === selection.type)))) || (!draft && targetDraft !== null))
      throw new Error('Target 초안이 일치하지 않아요.');
    if (targetDraft) {
      targetDraft.columns = targetDraft.columns.map((column: NonNullable<DirectSourceCsvResult['targetDraft']>['columns'][number]) => {
        const selection = draft?.selections.find(item => item.name === column.name && item.sourceId === column.sourceId);
        if (selection && 'searchPreviewId' in selection) {
          const candidate = parseSearchCandidate(column.searchCandidate, ids, references.public);
          if (candidate.candidateId !== selection.candidateId || candidate.sourceId !== selection.sourceId ||
              candidate.standard.physicalName !== selection.name || candidate.standard.sqlType !== selection.physicalDataType ||
              candidate.logicalName !== selection.logicalLabel || column.standardVerified !== true ||
              column.logicalName !== candidate.logicalName)
            throw new Error('검증한 공공표준 후보가 Target 초안과 일치하지 않아요.');
          return { ...column, searchCandidate: candidate };
        }
        if (column.searchCandidate !== undefined) throw new Error('선택하지 않은 검색 후보가 Target 초안에 포함되었어요.');
        return column;
      });
    }
    return { previewId: value.previewId, revision: value.revision, rowCount: value.rowCount, standardization, inferredColumns,
      references, referenceProvider, azureSearchUsed: value.azureSearchUsed, searchedColumns: value.searchedColumns,
      newStandardColumnIds: value.newStandardColumnIds, mapping, targetDraft };
}


function validMapping(mapping: DirectMapping, ids: Set<string>): boolean {
  if (!Array.isArray(mapping.targets) || !mapping.targets.length || mapping.targets.length > 64 ||
      !Array.isArray(mapping.unmappedSourceIds) || !mapping.unmappedSourceIds.every(id => ids.has(id))) return false;
  return mapping.targets.every(row => row && typeof row.id === 'string' && typeof row.name === 'string' &&
    typeof row.type === 'string' && ['unmapped', 'ambiguous', 'candidate', 'type_review'].includes(row.status) &&
    Array.isArray(row.candidates) && (row.status !== 'candidate' || row.candidates.length === 1) &&
    row.candidates.every(hit => ids.has(hit?.sourceId) &&
      ['dictionary_term', 'exact_column_name', 'reviewed_source_binding'].includes(hit.evidence) &&
      (hit.termVersion === null || typeof hit.termVersion === 'string') &&
      (hit.transform === null || ['identity', 'integer_to_decimal'].includes(hit.transform))));
}

export type DirectCsvQuestionContext = { customerMetadata?: string; businessDefinition?: string; mappingChat?: boolean;
  columnContexts?: Array<{ sourceId: string; customerMetadata?: string; businessDefinition?: string }>;
  preferredSourceId?: string;
  excludedSourceIds?: string[];
  recentTurns?: Array<{ role: 'user' | 'assistant'; text: string }>;
};
export type IndependentTargetFields = { physicalName: string; dataType: string };
export type SearchTargetCandidate = {
  sourceId: string | null; candidateId: string; version: string; logicalName: string;
  standard: PublicStandardMetadata; rank: number;
};
const searchStatuses = ['suggested', 'held', 'no_match', 'disabled', 'permission_denied', 'version_mismatch', 'unavailable'] as const;
export type PublicTargetSearchOutcome = {
  sourceId: string | null;
  status: typeof searchStatuses[number];
  candidates: SearchTargetCandidate[];
  searched: boolean;
};
export type PublicTargetSearchAnswer = { azureSearchUsed: boolean; outcomes: PublicTargetSearchOutcome[] };

function parseSearchCandidate(value: any, ids: Set<string>, version: string): SearchTargetCandidate {
  const standard = parsePublicStandard(value?.standard);
  if (!standard || typeof value.candidateId !== 'string' || !/^search-public-term-[0-9]+$/.test(value.candidateId) ||
      value.version !== version || typeof value.logicalName !== 'string' || !value.logicalName ||
      value.logicalName.length > 128 || (value.sourceId !== null && !ids.has(value.sourceId)) ||
      !Number.isInteger(value.rank) || value.rank < 1 || value.rank > 8)
    throw new Error('Azure AI Search 공공표준 후보를 확인하지 못했어요.');
  return { sourceId: value.sourceId, candidateId: value.candidateId, version, logicalName: value.logicalName, standard, rank: value.rank };
}

export function createPublicTargetSearchApi(base: string, auth: () => Promise<Record<string, string>>) {
  return async (result: DirectSourceCsvResult, scope: '__single__' | '__all__' | '__target__', text: string,
    signal: AbortSignal, context: DirectCsvQuestionContext = {}): Promise<PublicTargetSearchAnswer> => {
    const response = await fetch(base + '/api/ai-validation/source-csv/assistant', {
      method: 'POST', cache: 'no-store', signal,
      headers: { ...await auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: result.previewId, sourceId: scope, text, searchPublic: true,
        preferredSourceId: context.preferredSourceId, excludedSourceIds: context.excludedSourceIds,
        columnContexts: context.columnContexts }),
    });
    if (!response.ok) throw new Error('Azure AI Search 공공표준 응답을 확인하지 못했어요.');
    const value = await response.json();
    if (value?.mode !== 'public_target_search' || value.previewId !== result.previewId || value.revision !== result.revision ||
        typeof value.azureSearchUsed !== 'boolean' || !Array.isArray(value.outcomes) ||
        value.outcomes.length > (scope === '__all__' ? result.standardization.length : 1))
      throw new Error('선택한 Source의 공공표준 검색 응답과 일치하지 않아요.');
    const ids = new Set(result.standardization.map(row => row.id));
    const sources = new Set<string | null>();
    const outcomes = value.outcomes.map((entry: any): PublicTargetSearchOutcome => {
      if (!entry || (entry.sourceId !== null && !ids.has(entry.sourceId)) || sources.has(entry.sourceId) ||
          !searchStatuses.includes(entry.status) || typeof entry.searched !== 'boolean' ||
          !Array.isArray(entry.candidates) || entry.candidates.length !== (entry.status === 'suggested' ? 1 : 0))
        throw new Error('공공표준 검색 상태를 확인하지 못했어요.');
      sources.add(entry.sourceId);
      const candidates: SearchTargetCandidate[] = entry.candidates.map((candidate: unknown) =>
        parseSearchCandidate(candidate, ids, result.references.public));
      if (candidates.some(candidate => !entry.searched || candidate.candidateId !== entry.selectedCandidateId ||
          (candidate.sourceId !== null && (candidate.sourceId !== entry.sourceId || scope === '__target__' ||
            context.excludedSourceIds?.includes(candidate.sourceId)))))
        throw new Error('공공표준 후보의 Source 연결을 확인하지 못했어요.');
      return { sourceId: entry.sourceId, status: entry.status, candidates, searched: entry.searched };
    });
    if (value.azureSearchUsed !== outcomes.some((entry: PublicTargetSearchOutcome) => entry.searched))
      throw new Error('공공표준 검색 실행 여부가 일치하지 않아요.');
    return { azureSearchUsed: value.azureSearchUsed, outcomes };
  };
}

function validIndependentTarget(value: any): boolean {
  return value == null || (typeof value.physicalName === 'string' && /^[A-Z][A-Z0-9_]{0,59}$/.test(value.physicalName) &&
    typeof value.dataType === 'string' && /^(?:VARCHAR|CHAR)\([1-9][0-9]{0,3}\)$|^DECIMAL\([1-9][0-9]?(?:,[0-9]{1,2})?\)$|^(?:INTEGER|BIGINT|DATE|DATETIME|BOOLEAN)$/.test(value.dataType));
}

export type BulkReviewRecommendation = {
  sourceId: string; sourceName: string; status: 'suggested' | 'held';
  term: string | null; reason: string; independentTarget?: IndependentTargetFields | null;
};

export type DirectCsvRecommendationSource = 'not_applicable' | 'existing_standard' | 'ai_new' | 'held';

export type DirectCsvAnswer = {
  answer: string;
  modelUsed: boolean;
  recommendationSource: DirectCsvRecommendationSource;
  suggestedTerm: string | null;
  bulkRecommendations?: BulkReviewRecommendation[];
  independentTarget?: IndependentTargetFields | null;
  independentReason?: string;
  singleSourceId?: string | null;
  singleSourceName?: string | null;
  referenceVersion: string;
  evidence: { detail: string; version: string | null }[];
};

export function createDirectCsvAssistantApi(base: string, auth: () => Promise<Record<string, string>>) {
  return async (result: DirectSourceCsvResult, sourceId: string, candidateId: string | null,
    text: string, signal: AbortSignal, context?: DirectCsvQuestionContext): Promise<DirectCsvAnswer> => {
    const response = await fetch(base + '/api/ai-validation/source-csv/assistant', {
      method: 'POST', cache: 'no-store', signal,
      headers: { ...await auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: result.previewId, sourceId, candidateId, text,
        ...(context?.customerMetadata ? { customerMetadata: context.customerMetadata } : {}),
        ...(context?.businessDefinition ? { businessDefinition: context.businessDefinition } : {}),
        ...(context?.columnContexts?.length ? { columnContexts: context.columnContexts } : {}),
        ...(context?.preferredSourceId ? { preferredSourceId: context.preferredSourceId } : {}),
        ...(context?.excludedSourceIds?.length ? { excludedSourceIds: context.excludedSourceIds } : {}),
        ...(context?.recentTurns?.length ? { recentTurns: context.recentTurns } : {}),
        ...(context?.mappingChat ? { mappingChat: true } : {}) }),
    });
    if (response.status === 404) throw new Error('질문할 분석 근거가 없거나 만료됐어요. CSV를 다시 분석해 주세요.');
    if (response.status === 401 || response.status === 403) throw new Error('질문 API를 사용할 권한이 없어요.');
    if (response.status === 503) throw new Error('Azure OpenAI 연결이 일시적으로 불가능해요. 서버 설정과 권한을 확인해 주세요.');
    if (!response.ok) throw new Error('답변을 받지 못했어요. 질문과 연결 상태를 확인해 주세요.');
    const value = await response.json().catch(() => null);
    if (value?.mode !== 'evidence_assistant' || typeof value.modelUsed !== 'boolean' || value.azureSearchUsed !== false ||
        value.previewId !== result.previewId || value.revision !== result.revision ||
        value.referenceVersion !== result.references.public || value.referenceProvider !== result.referenceProvider ||
        typeof value.answer !== 'string' || !value.answer || !validIndependentTarget(value.independentTarget) ||
        (value.independentTarget != null && value.recommendationSource !== 'ai_new') ||
        (value.independentReason !== undefined && (typeof value.independentReason !== 'string' || value.independentReason.length > 160)) ||
        !['not_applicable', 'existing_standard', 'ai_new', 'held'].includes(value.recommendationSource) ||
        (value.suggestedTerm !== null && (typeof value.suggestedTerm !== 'string' || value.suggestedTerm.length > 40)) ||
        (value.recommendationSource === 'ai_new' && (!value.modelUsed || !value.suggestedTerm)) ||
        !Array.isArray(value.evidence) ||
        !value.evidence.every((item: DirectCsvAnswer['evidence'][number]) =>
          item && typeof item.detail === 'string' && (item.version === null || typeof item.version === 'string')))
      throw new Error('선택한 분석의 답변과 근거를 확인하지 못했어요.');
    const bulk = value.bulkRecommendations;
    if (sourceId === '__all__') {
      if (!value.modelUsed || !Array.isArray(bulk) || !Array.isArray(result.standardization) ||
          bulk.length !== result.standardization.length ||
          !bulk.every((item: BulkReviewRecommendation, index: number) =>
            item && item.sourceId === result.standardization[index].id &&
            item.sourceName === result.standardization[index].sourceName &&
            ['suggested', 'held'].includes(item.status) &&
            (item.status === 'held' ? item.term === null :
              typeof item.term === 'string' && item.term.length >= 2 && item.term.length <= 40) &&
            typeof item.reason === 'string' && item.reason.length > 0 && item.reason.length <= 160 &&
            validIndependentTarget(item.independentTarget) && (item.status !== 'held' || item.independentTarget == null)))
        throw new Error('전체 컬럼 추천 근거를 검증하지 못했어요.');
    } else if (bulk !== undefined) {
      throw new Error('전체 컬럼 응답이 단일 컬럼 결과와 혼합되었습니다.');
    }
    if (sourceId === '__single__') {
      const source = result.standardization.find(col => col.id === value.singleSourceId);
      const validSingle = value.modelUsed === true &&
        (value.recommendationSource === 'ai_new'
          ? source && source.sourceName === value.singleSourceName &&
            typeof value.suggestedTerm === 'string' &&
            value.suggestedTerm.length >= 2 && value.suggestedTerm.length <= 40
          : ['held', 'not_applicable'].includes(value.recommendationSource) &&
            value.singleSourceId === null && value.singleSourceName === null &&
            value.suggestedTerm === null);
      if (!validSingle) throw new Error('단일 컬럼 추천의 Source 연결 근거를 확인하지 못했습니다.');
    } else if (value.singleSourceId !== undefined || value.singleSourceName !== undefined) {
      throw new Error('단일 추천 응답이 다른 컬럼 질의와 혼합되었습니다.');
    }
    return { answer: value.answer, modelUsed: value.modelUsed, recommendationSource: value.recommendationSource,
      suggestedTerm: value.suggestedTerm, bulkRecommendations: bulk,
      independentTarget: value.independentTarget, independentReason: value.independentReason,
      singleSourceId: value.singleSourceId, singleSourceName: value.singleSourceName,
      referenceVersion: value.referenceVersion, evidence: value.evidence };
  };
}


export type MappingAiSuggestion = {
  targetId: string; targetColumn: string; targetType: string;
  sourceId: string | null; sourceColumn: string | null; sourceType: string | null;
  status: 'suggested' | 'held'; typeReviewRequired: boolean; reason: string;
};

export type MappingAiSuggestions = {
  previewId: string; revision: string; modelUsed: boolean;
  existingRuleTargets: number; unmatchedTargetCount: number; suggestedCount: number;
  suggestions: MappingAiSuggestion[];
};

/** Separate explicit AI call; returns review-only suggestions, not mapping decisions. */
export function createAiMappingSuggestionsApi(base: string, auth: () => Promise<Record<string, string>>) {
  return async (preview: DirectSourceCsvResult, signal: AbortSignal): Promise<MappingAiSuggestions> => {
    if (!preview.mapping) throw new Error('Target 매핑 분석 결과를 먼저 생성해 주세요.');
    const response = await fetch(base + '/api/ai-validation/source-csv/mapping-suggestions', {
      method: 'POST', cache: 'no-store', signal,
      headers: { ...await auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ previewId: preview.previewId }),
    });
    if (response.status === 404) throw new Error('분석 세션이 만료됐어요. Target 초안을 다시 분석해 주세요.');
    if (response.status === 401 || response.status === 403) throw new Error('AI 추가 매핑 조회 권한이 없습니다.');
    if (response.status === 409) throw new Error('Source–Target 매핑 미리보기를 먼저 생성해 주세요.');
    if (response.status === 503) throw new Error('Azure OpenAI 추가 매핑 추천을 받을 수 없습니다. 서버 인증·배포를 확인해 주세요.');
    if (!response.ok) throw new Error('추가 매핑 후보 조회에 실패했습니다.');
    const value = await response.json().catch(() => null);
    const targets = preview.mapping.targets.filter(row => row.status === 'unmapped' && row.candidates.length === 0);
    const linked = new Set(preview.mapping.targets.flatMap(row => row.candidates.map(hit => hit.sourceId)));
    const remaining = new Map(preview.standardization.filter(row => !linked.has(row.id)).map(row => [row.id, row]));
    const targetById = new Map(targets.map(row => [row.id, row]));
    const inferredById = new Map(preview.inferredColumns.map(row => [row.id, row.type]));
    const usedSources = new Set<string>();
    if (value?.mode !== 'mapping_ai_suggestions' || value.previewId !== preview.previewId ||
        value.revision !== preview.revision || typeof value.modelUsed !== 'boolean' ||
        value.approvalEligible !== false || value.executionAllowed !== false ||
        value.existingRuleTargets !== preview.mapping.targets.filter(row => row.status === 'candidate').length ||
        value.unmatchedTargetCount !== targets.length || !Number.isInteger(value.suggestedCount) ||
        !Array.isArray(value.suggestions) || value.suggestions.length !== targets.length ||
        !value.suggestions.every((item: MappingAiSuggestion) => {
          const target = targetById.get(item?.targetId);
          if (!target || target.name !== item.targetColumn || target.type !== item.targetType ||
              !['suggested', 'held'].includes(item.status) || typeof item.reason !== 'string' ||
              item.reason.length < 1 || item.reason.length > 160 || typeof item.typeReviewRequired !== 'boolean') return false;
          if (item.status === 'held') {
            return item.sourceId === null && item.sourceColumn === null &&
              item.sourceType === null && !item.typeReviewRequired;
          }
          if (!value.modelUsed || typeof item.sourceId !== 'string' || usedSources.has(item.sourceId)) return false;
          const source = remaining.get(item.sourceId);
          if (!source || source.sourceName !== item.sourceColumn ||
              inferredById.get(item.sourceId) !== item.sourceType) return false;
          usedSources.add(item.sourceId);
          return true;
        }) || new Set(value.suggestions.map((item: MappingAiSuggestion) => item.targetId)).size !== targets.length ||
        value.suggestedCount !== value.suggestions.filter((item: MappingAiSuggestion) => item.status === 'suggested').length)
      throw new Error('서버에서 받은 AI 추가 후보의 Source–Target 식별자를 검증하지 못했습니다.');
    return { previewId: value.previewId, revision: value.revision, modelUsed: value.modelUsed,
      existingRuleTargets: value.existingRuleTargets, unmatchedTargetCount: value.unmatchedTargetCount,
      suggestedCount: value.suggestedCount, suggestions: value.suggestions };
  };
}
