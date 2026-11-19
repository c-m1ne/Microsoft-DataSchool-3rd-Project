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

export function parseAiReviewColumns(value: unknown): AiPreviewColumn[] {
  if (!Array.isArray(value) || value.length > 10000) {
    throw new Error('Invalid AI review snapshot');
  }
  const seen = new Set<string>();
  return value.map((raw): AiPreviewColumn => {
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
}

export function measuredScore(value: AiPreviewScore): string {
  if (!value.validated || value.status !== 'measured' || value.value === null) return '미측정';
  return value.value.toFixed(2);
}
