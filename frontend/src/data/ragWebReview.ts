/** Strict read-only RAG evidence contract; it never represents a confirmed mapping. */
export type RagReference = {
  origin: 'public_standard' | 'project_standard' | 'licensed_industry_reference';
  referenceId: string;
  referenceVersion: string;
  catalogVersion: string;
  referenceType: 'standard_word' | 'standard_term';
  selectionMethod: 'retrieved_reference_review';
};

export type RagWebReview = {
  schemaVersion: 'maps-rag-web-review-1';
  status: 'review_only';
  scope: { customerId: string; projectId: string; batchId: string; requestId: string };
  source: { systemId: string; tableId: string; columnId: string; columnName: string; dataType: string };
  versions: { snapshot: string; metadata: string; business: string };
  retrieval: { method: 'not_executed' | 'keyword_only' | 'hybrid_keyword_vector';
    embeddingUsed: boolean; modelUsed: boolean; azureSearchUsed: boolean };
  reviewRequired: true;
  approvalEligible: false;
  executionAllowed: false;
  accuracyMeasured: false;
  candidates: RagReference[];
  holdReasons: string[];
};

function object(value: unknown, fields: string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid RAG review');
  const data = value as Record<string, unknown>;
  if (Object.keys(data).length !== fields.length || fields.some(key => !Object.prototype.hasOwnProperty.call(data, key))) {
    throw new Error('Unexpected RAG review fields');
  }
  return data;
}

function text(value: unknown, length = 128): string {
  if (typeof value !== 'string' || !value.trim() || value.length > length || /[\u0000-\u001f]/.test(value)) {
    throw new Error('Invalid RAG review text');
  }
  return value;
}

function exact(value: unknown, expected: unknown): void {
  if (value !== expected) throw new Error('Unverified RAG review');
}

export function parseRagWebReview(value: unknown): RagWebReview {
  const item = object(value, [
    'schemaVersion', 'status', 'scope', 'source', 'versions', 'retrieval',
    'reviewRequired', 'approvalEligible', 'executionAllowed', 'accuracyMeasured',
    'candidates', 'holdReasons',
  ]);
  exact(item.schemaVersion, 'maps-rag-web-review-1');
  exact(item.status, 'review_only');
  exact(item.reviewRequired, true);
  exact(item.approvalEligible, false);
  exact(item.executionAllowed, false);
  exact(item.accuracyMeasured, false);
  const scope = object(item.scope, ['customerId', 'projectId', 'batchId', 'requestId']);
  const source = object(item.source, ['systemId', 'tableId', 'columnId', 'columnName', 'dataType']);
  const versions = object(item.versions, ['snapshot', 'metadata', 'business']);
  const retrieval = object(item.retrieval, ['method', 'embeddingUsed', 'modelUsed', 'azureSearchUsed']);
  const method = retrieval.method;
  if (!['not_executed', 'keyword_only', 'hybrid_keyword_vector'].includes(String(method)) ||
      typeof retrieval.embeddingUsed !== 'boolean' || typeof retrieval.modelUsed !== 'boolean' ||
      typeof retrieval.azureSearchUsed !== 'boolean' ||
      (method === 'not_executed' && (retrieval.embeddingUsed || retrieval.modelUsed || retrieval.azureSearchUsed)) ||
      (method === 'keyword_only' && (retrieval.embeddingUsed || !retrieval.azureSearchUsed)) ||
      (method === 'hybrid_keyword_vector' && (!retrieval.embeddingUsed || !retrieval.azureSearchUsed))) {
    throw new Error('Inconsistent RAG execution evidence');
  }
  if (!Array.isArray(item.candidates) || item.candidates.length > 3 ||
      !Array.isArray(item.holdReasons) || item.holdReasons.length > 16) throw new Error('Invalid RAG candidates');
  const candidates = item.candidates.map(value => {
    const row = object(value, ['origin', 'referenceId', 'referenceVersion', 'catalogVersion',
      'referenceType', 'selectionMethod']);
    if (!['public_standard', 'project_standard', 'licensed_industry_reference'].includes(String(row.origin)) ||
        !['standard_word', 'standard_term'].includes(String(row.referenceType))) {
      throw new Error('Invalid RAG reference');
    }
    exact(row.selectionMethod, 'retrieved_reference_review');
    return {
      origin: row.origin as RagReference['origin'], referenceId: text(row.referenceId),
      referenceVersion: text(row.referenceVersion), catalogVersion: text(row.catalogVersion),
      referenceType: row.referenceType as RagReference['referenceType'],
      selectionMethod: 'retrieved_reference_review' as const,
    };
  });
  const reasons = item.holdReasons.map(reason => {
    const value = text(reason);
    if (!/^[a-z0-9_]+$/.test(value)) throw new Error('Invalid RAG hold reason');
    return value;
  });
  const keys = new Set(candidates.map(row => `${row.origin}\u001f${row.referenceId}`));
  if (keys.size !== candidates.length ||
      (candidates.length > 0 && (!retrieval.modelUsed || reasons.length !== 1 ||
         reasons[0] !== 'independent_business_review_required')) ||
      (candidates.length === 0 && reasons.length === 0)) throw new Error('Unverified RAG candidate state');
  return {
    schemaVersion: 'maps-rag-web-review-1', status: 'review_only',
    scope: { customerId: text(scope.customerId), projectId: text(scope.projectId),
      batchId: text(scope.batchId), requestId: text(scope.requestId) },
    source: { systemId: text(source.systemId), tableId: text(source.tableId),
      columnId: text(source.columnId), columnName: text(source.columnName, 256),
      dataType: text(source.dataType) },
    versions: { snapshot: text(versions.snapshot), metadata: text(versions.metadata),
      business: text(versions.business) },
    retrieval: { method: method as RagWebReview['retrieval']['method'],
      embeddingUsed: retrieval.embeddingUsed as boolean,
      modelUsed: retrieval.modelUsed as boolean, azureSearchUsed: retrieval.azureSearchUsed as boolean },
    reviewRequired: true, approvalEligible: false, executionAllowed: false, accuracyMeasured: false,
    candidates, holdReasons: reasons,
  };
}

/** Direct, authenticated request: do not copy source metadata into the generic API log. */
export function createRagWebReviewApi(baseUrl: string, auth: () => Promise<Record<string, string>>) {
  return async (batchId: string, signal: AbortSignal): Promise<RagWebReview | null> => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(batchId)) {
      throw new Error('Invalid batch');
    }
    const response = await fetch(`${baseUrl}/api/batches/${encodeURIComponent(batchId)}/ai-rag-review`, {
      method: 'GET', headers: await auth(), signal, cache: 'no-store',
    });
    if ([204, 404, 503].includes(response.status)) return null;
    if ([401, 403].includes(response.status)) throw new Error('RAG 결과 조회 권한이 없습니다.');
    if (response.status === 409) throw new Error('RAG 결과의 Source 판본이 변경됐습니다.');
    if (!response.ok) throw new Error('RAG 결과를 조회하지 못했습니다.');
    const body = await response.text();
    if (body.length > 32768) throw new Error('RAG 결과의 크기 제한을 초과했습니다.');
    let json: unknown;
    try { json = JSON.parse(body); } catch { throw new Error('RAG 결과 형식이 올바르지 않습니다.'); }
    return parseRagWebReview(json);
  };
}
