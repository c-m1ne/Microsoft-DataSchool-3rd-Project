/** Strict client contract for a server-pinned, read-only rule-based mapping preview. */
export interface MappingWebPreviewCandidate {
  target: { tableId: string; tableName: string; columnId: string; columnName: string; dataType: string };
  termId: string;
  method: string;
  ruleVersion: string;
  confidence: null;
  verifiedByReviewer: false;
}

export interface MappingWebPreviewRow {
  source: { systemId: string; tableId: string; columnId: string; columnName: string; dataType: string };
  status: 'candidate' | 'held';
  candidates: MappingWebPreviewCandidate[];
  holdReasons: string[];
  reviewStatus: 'not_reviewed';
  confidence: null;
}

export interface MappingWebPreview {
  schemaVersion: 'maps-mapping-web-preview-1';
  status: 'read_only_review';
  scope: { customerId: string; projectId: string; batchId: string; requestId: string };
  inputFingerprint: string;
  resultFingerprint: string;
  resultVersion: string;
  metadataVersion: string;
  targetVersion: string | null;
  dictionaryVersion: string;
  rulesVersion: string;
  modelUsed: false;
  azureSearchUsed: false;
  sourceAuthorityVerified: false;
  targetAuthorityVerified: false;
  reviewRequired: true;
  approvalEligible: false;
  executionAllowed: false;
  rows: MappingWebPreviewRow[];
}

type JsonRecord = Record<string, unknown>;

function record(value: unknown, fields: readonly string[]): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid mapping preview');
  const item = value as JsonRecord;
  const keys = Object.keys(item);
  if (keys.length !== fields.length || keys.some(key => !fields.includes(key))) {
    throw new Error('Unexpected mapping preview fields');
  }
  return item;
}

function string(value: unknown, limit = 128): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error('Invalid mapping preview identifier');
  }
  return value;
}

function digest(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) throw new Error('Invalid mapping preview revision');
  return value;
}

function value(value: unknown, expected: string | boolean | null): void {
  if (value !== expected) throw new Error('Unverified mapping preview');
}

function scope(valueIn: unknown): MappingWebPreview['scope'] {
  const item = record(valueIn, ['customerId', 'projectId', 'batchId', 'requestId']);
  return {
    customerId: string(item.customerId), projectId: string(item.projectId),
    batchId: string(item.batchId), requestId: string(item.requestId),
  };
}

function parseRow(valueIn: unknown): MappingWebPreviewRow {
  const item = record(valueIn, ['source', 'status', 'candidates', 'holdReasons', 'reviewStatus', 'confidence']);
  const source = record(item.source, ['systemId', 'tableId', 'columnId', 'columnName', 'dataType']);
  const namedSource = {
    systemId: string(source.systemId), tableId: string(source.tableId), columnId: string(source.columnId),
    columnName: string(source.columnName), dataType: string(source.dataType),
  };
  value(item.reviewStatus, 'not_reviewed');
  value(item.confidence, null);
  if (item.status !== 'candidate' && item.status !== 'held') throw new Error('Invalid mapping status');
  if (!Array.isArray(item.candidates) || item.candidates.length > 1 || !Array.isArray(item.holdReasons) ||
      item.holdReasons.length > 32) throw new Error('Invalid mapping candidate count');
  const holdReasons = item.holdReasons.map(reason => string(reason));
  const candidates = item.candidates.map(candidateValue => {
    const candidate = record(candidateValue, ['target', 'termId', 'method', 'ruleVersion', 'confidence', 'verifiedByReviewer']);
    const target = record(candidate.target, ['tableId', 'tableName', 'columnId', 'columnName', 'dataType']);
    value(candidate.confidence, null);
    value(candidate.verifiedByReviewer, false);
    return {
      target: {
        tableId: string(target.tableId), tableName: string(target.tableName),
        columnId: string(target.columnId), columnName: string(target.columnName), dataType: string(target.dataType),
      },
      termId: string(candidate.termId), method: string(candidate.method),
      ruleVersion: string(candidate.ruleVersion), confidence: null, verifiedByReviewer: false,
    } satisfies MappingWebPreviewCandidate;
  });
  if ((item.status === 'candidate' && (candidates.length !== 1 || holdReasons.length !== 0)) ||
      (item.status === 'held' && (candidates.length !== 0 || holdReasons.length === 0))) {
    throw new Error('Mapping candidate and hold status conflict');
  }
  return { source: namedSource, status: item.status, candidates, holdReasons, reviewStatus: 'not_reviewed', confidence: null };
}

export function parseMappingWebPreview(valueIn: unknown): MappingWebPreview {
  const item = record(valueIn, [
    'schemaVersion', 'status', 'scope', 'inputFingerprint', 'resultFingerprint', 'resultVersion',
    'metadataVersion', 'targetVersion', 'dictionaryVersion', 'rulesVersion', 'modelUsed',
    'azureSearchUsed', 'sourceAuthorityVerified', 'targetAuthorityVerified',
    'reviewRequired', 'approvalEligible', 'executionAllowed', 'rows',
  ]);
  value(item.schemaVersion, 'maps-mapping-web-preview-1');
  value(item.status, 'read_only_review');
  value(item.modelUsed, false);
  value(item.azureSearchUsed, false);
  value(item.sourceAuthorityVerified, false);
  value(item.targetAuthorityVerified, false);
  value(item.reviewRequired, true);
  value(item.approvalEligible, false);
  value(item.executionAllowed, false);
  if (!Array.isArray(item.rows) || item.rows.length < 1 || item.rows.length > 512) {
    throw new Error('Invalid mapping preview rows');
  }
  const rows = item.rows.map(parseRow);
  const seen = new Set<string>();
  for (const row of rows) {
    const key = JSON.stringify([row.source.systemId, row.source.tableId, row.source.columnId]);
    if (seen.has(key)) throw new Error('Duplicate mapping source');
    seen.add(key);
  }
  const targetVersion = item.targetVersion === null ? null : string(item.targetVersion);
  if (targetVersion === null && rows.some(row => row.status === 'candidate')) {
    throw new Error('Unconfirmed mapping target');
  }
  const rulesVersion = string(item.rulesVersion);
  for (const row of rows) {
    for (const candidate of row.candidates) {
      if (candidate.ruleVersion !== rulesVersion) throw new Error('Mapping rule revision conflict');
    }
  }
  return {
    schemaVersion: 'maps-mapping-web-preview-1', status: 'read_only_review', scope: scope(item.scope),
    inputFingerprint: digest(item.inputFingerprint), resultFingerprint: digest(item.resultFingerprint),
    resultVersion: string(item.resultVersion), metadataVersion: string(item.metadataVersion),
    targetVersion, dictionaryVersion: string(item.dictionaryVersion), rulesVersion,
    modelUsed: false, azureSearchUsed: false, sourceAuthorityVerified: false,
    targetAuthorityVerified: false, reviewRequired: true, approvalEligible: false,
    executionAllowed: false, rows,
  };
}

/** Bypasses generic API-response logging: even schema-only metadata can be sensitive. */
export function createMappingWebPreviewApi(baseUrl: string, auth: () => Promise<Record<string, string>>) {
  return async (batchId: string, signal: AbortSignal): Promise<MappingWebPreview | null> => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(batchId)) throw new Error('Invalid batch identifier');
    const response = await fetch(`${baseUrl}/api/batches/${encodeURIComponent(batchId)}/ai-mapping-preview`, {
      method: 'GET', headers: await auth(), signal, cache: 'no-store',
    });
    if (response.status === 204 || response.status === 404 || response.status === 503) return null;
    if (response.status === 401 || response.status === 403) throw new Error('매핑 결과 조회 권한이 없습니다.');
    if (response.status === 409) throw new Error('매핑 결과의 Source·Target 판본이 변경되어 조회할 수 없습니다.');
    if (!response.ok) throw new Error('매핑 결과 조회에 실패했습니다.');
    const text = await response.text();
    if (text.length > 262_144) throw new Error('매핑 결과 크기 제한을 초과했습니다.');
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { throw new Error('매핑 응답 형식을 확인할 수 없습니다.'); }
    return parseMappingWebPreview(parsed);
  };
}
