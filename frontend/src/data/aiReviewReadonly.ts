/** A bounded, read-only projection of the backend's ReviewSnapshot v1. */
export interface AiPreviewScore {
  value: number | null;
  status: string;
  validated: boolean;
}

export interface AiPreviewCandidate {
  id: string;
  basis: 'public' | 'project';
  logicalName: string;
  version: string;
  matchEvidence: string[];
  reviewReasons: string[];
  confidence: {
    publicStandard: AiPreviewScore;
    businessConcept: AiPreviewScore;
  };
}

export interface AiPreviewColumn {
  id: string;
  sourceName: string;
  tableId: string;
  state: string;
  selectedCandidateId: string | null;
  candidates: AiPreviewCandidate[];
}

export interface AiReviewReadonlySnapshot {
  schemaVersion: '1.0';
  batchId: string;
  revision: string;
  mode: 'live' | 'unconfigured';
  capabilities: { recommendations: boolean; decisions: boolean; publish: boolean };
  standardization: AiPreviewColumn[];
  preparation: { silver: string; dq: string };
}

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid AI review snapshot');
  }
  return value as JsonObject;
}

function string(value: unknown, limit = 512): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > limit) {
    throw new Error('Invalid AI review snapshot');
  }
  return value;
}

function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Invalid AI review snapshot');
  return value;
}

function score(value: unknown): AiPreviewScore {
  const entry = object(value);
  const status = string(entry.status, 64);
  const validated = bool(entry.validated);
  const number = entry.value;
  if (number !== null && (typeof number !== 'number' || !Number.isFinite(number) || number < 0 || number > 1)) {
    throw new Error('Invalid AI review snapshot');
  }
  return { status, validated, value: number as number | null };
}

function evidenceCodes(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 256) throw new Error('Invalid AI review snapshot');
  return value.map(code => string(code, 512));
}

export function parseAiReviewSnapshot(value: unknown): AiReviewReadonlySnapshot {
  const payload = object(value);
  if (payload.schemaVersion !== '1.0' || (payload.mode !== 'live' && payload.mode !== 'unconfigured')) {
    throw new Error('Unsupported AI review snapshot');
  }
  const caps = object(payload.capabilities);
  const prep = object(payload.preparation);
  if (!Array.isArray(payload.standardization) || payload.standardization.length > 10000) {
    throw new Error('Invalid AI review snapshot');
  }
  const seen = new Set<string>();
  const rows = payload.standardization.map((raw): AiPreviewColumn => {
    const row = object(raw);
    const id = string(row.id, 256);
    if (seen.has(id) || !Array.isArray(row.candidates) || row.candidates.length > 10000) {
      throw new Error('Invalid AI review snapshot');
    }
    seen.add(id);
    const candidates = row.candidates.map((candidate): AiPreviewCandidate => {
      const c = object(candidate);
      if (c.basis !== 'public' && c.basis !== 'project') throw new Error('Invalid AI review snapshot');
      const confidence = object(c.confidence);
      return {
        id: string(c.id, 256),
        basis: c.basis,
        logicalName: string(c.logicalName),
        version: string(c.version, 256),
        matchEvidence: evidenceCodes(c.matchEvidence),
        reviewReasons: evidenceCodes(c.evidence),
        confidence: {
          publicStandard: score(confidence.publicStandard),
          businessConcept: score(confidence.businessConcept),
        },
      };
    });
    const selectedCandidateId = row.selectedCandidateId == null ? null : string(row.selectedCandidateId, 256);
    if (new Set(candidates.map(candidate => candidate.id)).size !== candidates.length ||
        (selectedCandidateId !== null && !candidates.some(candidate => candidate.id === selectedCandidateId))) {
      throw new Error('Invalid AI review snapshot');
    }
    return {
      id,
      sourceName: string(row.sourceName),
      tableId: string(row.tableId, 256),
      state: string(row.state, 64),
      selectedCandidateId,
      candidates,
    };
  });
  return {
    schemaVersion: '1.0',
    batchId: string(payload.batchId, 128),
    revision: string(payload.revision, 128),
    mode: payload.mode,
    capabilities: {
      recommendations: bool(caps.recommendations),
      decisions: bool(caps.decisions),
      publish: bool(caps.publish),
    },
    preparation: { silver: string(prep.silver, 64), dq: string(prep.dq, 64) },
    standardization: rows,
  };
}

export class AiReviewUnavailable extends Error {
  constructor(readonly reason: 'forbidden' | 'missing' | 'failure', message: string) {
    super(message);
  }
}

/** Never copy response bodies or object paths into frontend API logs. */
export async function fetchAiReviewSnapshot(
  baseUrl: string,
  authHeaders: () => Promise<Record<string, string>>,
  batchId: string,
  fetcher: typeof fetch = fetch,
): Promise<AiReviewReadonlySnapshot> {
  const response = await fetcher(
    `${baseUrl}/api/batches/${encodeURIComponent(batchId)}/ai-review`,
    { method: 'GET', headers: { Accept: 'application/json', ...await authHeaders() }, cache: 'no-store' },
  );
  if (response.status === 401 || response.status === 403) {
    throw new AiReviewUnavailable('forbidden', 'AI review access is not authorized');
  }
  if (response.status === 404) throw new AiReviewUnavailable('missing', 'AI review result is not available');
  if (!response.ok) throw new AiReviewUnavailable('failure', 'AI review result could not be verified');
  const snapshot = parseAiReviewSnapshot(await response.json() as unknown);
  if (snapshot.batchId.toLowerCase() !== batchId.toLowerCase()) throw new Error('AI review result could not be verified');
  return snapshot;
}

export function measuredScore(value: AiPreviewScore): string {
  if (!value.validated || value.status !== 'measured' || value.value === null) return '미측정';
  return value.value.toFixed(2);
}
