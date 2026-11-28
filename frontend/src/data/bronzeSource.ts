// 2026-11-23(Mon) [AI Target design accepts Fabric Bronze sources next to direct CSV] added the Bronze source list and analysis client
import { validateSourceAnalysis, type DirectSourceCsvResult, type DirectTargetDraftRequest, type FabricBronzeSourceIdentity } from './directSourceCsv';

export type BronzeSourceState = 'ready' | 'type_pending' | 'schema_pending' | 'mismatch' | 'unavailable';

export interface BronzeSourceSummary {
  batchId: string;
  fileId: string;
  tableName: string | null;
  displayName: string;
  rowCount: number | null;
  columnCount: number | null;
  state: BronzeSourceState;
  reason: string | null;
  schemaId: string | null;
  schemaHash: string | null;
  revision: string | null;
  typeInferenceAvailable: boolean;
}

export interface BronzeSourceList { batchId: string; truncated: boolean; sources: BronzeSourceSummary[] }

export type BronzeSourceRef = { batchId: string; fileId: string; displayName: string; revision: string | null };

const errors: Record<string, string> = {
  FABRIC_NOT_CONFIGURED: '이 환경에는 Fabric META 조회 설정이 없어요.',
  BATCH_NOT_FOUND: '선택한 배치를 찾을 수 없어요.',
  BRONZE_NOT_STARTED: '이 배치는 아직 Bronze 적재를 시작하지 않았어요.',
  BRONZE_NOT_READY: 'Bronze 적재가 아직 끝나지 않았어요. 잠시 뒤 다시 확인해 주세요.',
  BRONZE_NOT_VISIBLE: 'Bronze 테이블이 아직 조회되지 않아요. 잠시 뒤 다시 확인해 주세요.',
  FABRIC_LOOKUP_FAILED: 'Fabric 적재 상태를 읽지 못했어요.',
  METADATA_LOOKUP_FAILED: 'Fabric 스키마 메타데이터를 읽지 못했어요.',
  SOURCE_FILE_NOT_IN_BATCH: '선택한 배치에 등록된 Source가 아니에요.',
  SOURCE_FILE_NOT_IN_BRONZE: '이 배치의 Bronze에 없는 Source예요.',
  DUPLICATE_BRONZE_SOURCE: '같은 File ID의 Bronze 테이블이 여러 개예요.',
  INVALID_FILE_ID: 'Source File ID 형식이 올바르지 않아요.',
  SCHEMA_NOT_READY: '이 파일의 Schema Registry 메타데이터가 아직 없어요. Fabric 스키마 생성 후 다시 확인해 주세요.',
  SCHEMA_REVISION_MISMATCH: 'Schema Registry 메타데이터의 판본이 서로 맞지 않아 사용할 수 없어요.',
  SOURCE_REVISION_CHANGED: 'Source 스키마 판본이 바뀌었어요. Source를 다시 불러와 주세요.',
  SOURCE_TOO_WIDE: '컬럼이 64개를 넘는 Source는 아직 Target 설계에 쓸 수 없어요.',
  INVALID_DRAFT: '자료형 추론이 끝난 컬럼과 표준 후보로만 Target 초안을 만들 수 있어요.',
  INVALID_CONTEXT: '업무 설명은 512자 이내로 입력해 주세요.',
  REFERENCE_UNAVAILABLE: '검증용 표준사전이 준비되지 않았어요.',
};

export const bronzeStateLabels: Record<BronzeSourceState, string> = {
  ready: 'Schema Registry·자료형 추론 확인됨',
  type_pending: 'Schema Registry 확인 · 자료형 추론 대기',
  schema_pending: 'Schema Registry 메타데이터 없음 · 준비 대기',
  mismatch: '메타데이터 판본 불일치',
  unavailable: '메타데이터 조회 실패',
};

const hex64 = /^[a-f0-9]{64}$/;
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function failure(response: Response, fallback: string): Promise<never> {
  if (response.status === 404 && !(await response.clone().json().catch(() => null))?.code)
    throw new Error('이 환경에서 Fabric Source 조회를 켜지 않았어요.');
  if ([401, 403].includes(response.status)) throw new Error('Fabric Source 조회 권한이 없어요.');
  const body = await response.json().catch(() => null);
  throw new Error(Object.prototype.hasOwnProperty.call(errors, body?.code) ? errors[body.code] : fallback);
}

function parseSummary(item: any, batchId: string): BronzeSourceSummary {
  if (!item || item.batchId !== batchId || typeof item.fileId !== 'string' || !guid.test(item.fileId) ||
      (item.tableName !== null && typeof item.tableName !== 'string') || typeof item.displayName !== 'string' ||
      (item.rowCount !== null && (!Number.isSafeInteger(item.rowCount) || item.rowCount < 0)) || (item.columnCount !== null && !Number.isInteger(item.columnCount)) ||
      !['ready', 'type_pending', 'schema_pending', 'mismatch', 'unavailable'].includes(item.state) ||
      (item.revision !== null && !hex64.test(item.revision)) || typeof item.typeInferenceAvailable !== 'boolean')
    throw new Error('Fabric Source 목록을 확인하지 못했어요.');
  return { batchId, fileId: item.fileId, tableName: item.tableName, displayName: item.displayName, rowCount: item.rowCount,
    columnCount: item.columnCount, state: item.state, reason: item.reason ?? null, schemaId: item.schemaId ?? null,
    schemaHash: item.schemaHash ?? null, revision: item.revision ?? null, typeInferenceAvailable: item.typeInferenceAvailable };
}

function parseIdentity(value: any, ref: BronzeSourceRef, revision: string): FabricBronzeSourceIdentity {
  if (value?.kind !== 'fabric_bronze' || value.batchId !== ref.batchId || value.fileId !== ref.fileId ||
      !['ready', 'type_pending'].includes(value.state) ||
      value.revisionKind !== 'schema_hash' || value.schemaHash !== revision || typeof value.schemaId !== 'string' ||
      (value.tableName !== null && typeof value.tableName !== 'string') || typeof value.displayName !== 'string')
    throw new Error('Fabric Source 식별 정보가 요청과 달라요.');
  return { kind: 'fabric_bronze', batchId: value.batchId, fileId: value.fileId, tableName: value.tableName,
    displayName: value.displayName, fabricRunId: value.fabricRunId ?? null, state: value.state,
    schemaId: value.schemaId, schemaHash: value.schemaHash, revisionKind: 'schema_hash' };
}

export function createBronzeSourceApi(base: string, auth: () => Promise<Record<string, string>>) {
  return {
    list: async (batchId: string, signal: AbortSignal): Promise<BronzeSourceList> => {
      const response = await fetch(`${base}/api/ai-validation/bronze-sources?batchId=${encodeURIComponent(batchId)}`,
        { signal, cache: 'no-store', headers: await auth() });
      if (!response.ok) return failure(response, 'Fabric Source 목록을 불러오지 못했어요.');
      const value = await response.json().catch(() => null);
      if (value?.batchId !== batchId || !Array.isArray(value.sources) || value.sources.length > 32 || typeof value.truncated !== 'boolean')
        throw new Error('Fabric Source 목록을 확인하지 못했어요.');
      return { batchId, truncated: value.truncated, sources: value.sources.map((item: unknown) => parseSummary(item, batchId)) };
    },
    analyze: async (ref: BronzeSourceRef, signal: AbortSignal, draft?: DirectTargetDraftRequest, designOnly = false): Promise<DirectSourceCsvResult> => {
      const body = { batchId: ref.batchId, fileId: ref.fileId, ...(ref.revision ? { expectedRevision: ref.revision } : {}), ...(draft ? { draft } : {}), ...(designOnly ? { designOnly: true } : {}) };
      const response = await fetch(`${base}/api/ai-validation/bronze-sources/analysis`, {
        method: 'POST', signal, cache: 'no-store',
        headers: { ...await auth(), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!response.ok) return failure(response, 'Fabric Source를 분석하지 못했어요.');
      const value = await response.json().catch(() => null);
      if (designOnly && (value?.registration?.state !== 'skipped' || value.registration.reason !== 'design_only'))
        throw new Error('통합 설계 전용 분석 계약을 확인하지 못했어요.');
      const result = validateSourceAnalysis(value, { mode: 'fabric_bronze', referenceProvider: 'local', hasTarget: false, draft });
      if (ref.revision && result.revision !== ref.revision) throw new Error(errors.SOURCE_REVISION_CHANGED);
      return { ...result, source: parseIdentity(value.source, ref, result.revision) };
    },
  };
}
