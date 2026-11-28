import { physicalSqlIdentifier, targetPrimaryKeyPreview, selectedPrimaryKeyDdlColumn, type TargetColumn } from './flowModel';
import { targetOutputNames } from './targetOutputNames';
import type { SourceRef, SourceTable, SourceTableId } from './schemaMetadata';
import type { PublicStandardMetadata } from '../../data/aiPreviewColumns';

export interface ColumnProposal {
  key: string;
  sourceId?: string;
  sourceUnbound?: boolean;
  basis?: 'public' | 'project' | 'unregistered';
  candidateId?: string;
  searchPreviewId?: string;
  searchVersion?: string;
  searchRank?: number;
  registeredProject?: boolean;
  /** Only an independent AI proposal may set this flag. */
  autonomousNew?: boolean;
  fallbackFields?: boolean;
  needsPhysicalNameReview?: boolean;
  standard?: PublicStandardMetadata;
  standardUnavailable?: boolean;
  logicalName: string;
  physicalName: string;
  type: string;
  domain: string;
  definition: string;
  sources: SourceRef[];
  /** 스키마 메타데이터에서 대응 원본 컬럼을 찾았는지 */
  matched: boolean;
}

export function proposeTargetPhysicalName(
  source: { id: string; sourceName: string },
  allColumns: ReadonlyArray<{ id: string; sourceName: string }>,
): { physicalName: string; needsPhysicalNameReview: boolean } | null {
  const existingName = physicalSqlIdentifier(source.sourceName);
  if (existingName) return { physicalName: existingName, needsPhysicalNameReview: false };
  const index = allColumns.findIndex(item => item.id === source.id);
  if (index < 0) return null;
  const reserved = new Set(allColumns.map(item => physicalSqlIdentifier(item.sourceName)).filter(
    (name): name is string => name !== null));
  // Reserve valid Source names and generate a distinct, visibly provisional name.
  for (let suffix = 0; suffix <= allColumns.length; suffix++) {
    const candidate = `PENDING_COLUMN_${index + 1}${suffix ? `_${suffix}` : ''}`;
    if (!reserved.has(candidate)) return { physicalName: candidate, needsPhysicalNameReview: true };
  }
  return null;
}


/** Resolve a requested Target label to its bound Source, never to an unrelated first column. */
export function sourceIdForTargetQuestion(
  question: string,
  targets: ReadonlyArray<{ logicalName: string; sourceId?: string }>,
): string | null {
  const normalized = question.toLocaleLowerCase();
  const found = targets.filter(row => !!row.sourceId && row.logicalName.trim().length > 1 &&
    normalized.includes(row.logicalName.trim().toLocaleLowerCase()));
  if (!found.length) return null;
  const longest = Math.max(...found.map(row => row.logicalName.trim().length));
  const distinct = [...new Set(found.filter(row => row.logicalName.trim().length === longest)
    .map(row => row.sourceId!))];
  return distinct.length === 1 ? distinct[0] : null;
}


/** Example text is generated from the current Source schema, never a fixed domain name. */
export function targetExampleQuestion(sourceNames: readonly string[]): string {
  const first = sourceNames.find(name => name.trim().length > 0);
  return first ? `${first} 컬럼 추천해줘` : '추천해줘';
}

/** Only explicit all-column intent may request a bulk recommendation. */
export function targetQuestionScope(question: string, _hasSourceContext: boolean): 'all' | 'single' {
  const text = question.normalize('NFKC').toLocaleLowerCase();
  const allColumns = /(?:전체|모든|모두|전부|all)\s*(?:(?:source|공통)\s*)?(?:컬럼|열|필드|columns?|fields?)/i.test(text) ||
    /(?:컬럼|열|필드|columns?|fields?)\s*(?:전체|모든|모두|전부|all)/i.test(text);
  if (allColumns && /(추천|찾아|생성|suggest|recommend)/i.test(text)) return 'all';
  // Leave all non-bulk requests to the conversational model instead of keyword routing.
  return 'single';
}

/** Detect a follow-up asking for the next not-yet-suggested Source candidate. */
export function isNextTargetSuggestionQuestion(question: string): boolean {
  return /(?:다른|다음|또\s*하나|남은|나머지|remaining|another|next)/i.test(
    question.normalize('NFKC'));
}

/** Compute untried Source identities without inventing or duplicating a Source ID. */
export function availableTargetSourceIds(
  sourceIds: ReadonlyArray<string>, excluded: Iterable<string>,
): string[] {
  const seen = new Set(excluded);
  const remaining: string[] = [];
  for (const id of sourceIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    remaining.push(id);
  }
  return remaining;
}

/** Constrain the next model call to one Source in original CSV column order. */
export function orderedNextTargetContext(
  sourceIds: ReadonlyArray<string>,
  excluded: Iterable<string>,
): { preferredSourceId: string; excludedSourceIds: string[] } | null {
  const all = [...new Set(sourceIds.filter(id => id.length > 0))];
  const preferredSourceId = availableTargetSourceIds(all, excluded)[0];
  if (!preferredSourceId) return null;
  return { preferredSourceId, excludedSourceIds: all.filter(id => id !== preferredSourceId) };
}

/** Held suggestions count as attempts, preventing an endless retry of an ambiguous Source. */
export function recordTargetSuggestionAttempt(
  previous: ReadonlyArray<string>,
  attemptedId: string,
  sourceIds: ReadonlyArray<string>,
): string[] {
  return sourceIds.includes(attemptedId)
    ? [...new Set([...previous, attemptedId])]
    : [...previous];
}

/** Shared user intent for an unbound, one-at-a-time Target candidate. */
export const targetPriorityPrompt = 'Target 컬럼 1개 추천해줘';

/** Keep Source suggestions sequential without treating an individual request as bulk. */
export function isSequentialTargetSuggestionQuestion(question: string): boolean {
  const text = question.normalize('NFKC').toLocaleLowerCase();
  return isNextTargetSuggestionQuestion(text) ||
    /공통\s*(?:컬럼|열|필드)/i.test(text) ||
    /(?:target\s*)?(?:컬럼|열|필드)\s*(?:1개|한\s*개|하나)\s*추천/i.test(text);
}

/** Extract an explicit Target-only request without guessing a Source identifier. */
export function requestedUnboundTargetConcept(question: string): string | null {
  const match = /^([\p{L}\p{N} _·()\-]{2,40}?)\s*(?:컬럼|필드|항목)?\s*(?:추천해줘|제안해줘|추가해줘)$/iu.exec(question.normalize('NFKC').trim());
  if (!match) return null;
  const concept = match[1].trim();
  return concept.length >= 2 && concept.length <= 40 ? concept : null;
}

/** Produce a distinct provisional physical name; the human must edit it. */
export function provisionalUnboundPhysicalName(existing: ReadonlyArray<{ physicalName: string }>): string | null {
  const names = new Set(existing.map(row => row.physicalName.toUpperCase()));
  for (let index = 1; index <= 64; index++) {
    const candidate = `PENDING_COLUMN_${index}`;
    if (!names.has(candidate)) return candidate;
  }
  return null;
}

/** A single request must never expand into a list of dictionary candidates. */
export function selectSingleDictionaryProposal<T extends { sourceId?: string; candidateId?: string }>(
  proposals: readonly T[], sourceId: string, candidateId: string | null,
): T[] {
  const scoped = proposals.filter(item => item.sourceId === sourceId);
  if (candidateId) return scoped.filter(item => item.candidateId === candidateId).slice(0, 1);
  return scoped.length === 1 ? scoped : [];
}

/** Keep independent recommendations separate while binding both to the same Source. */
export function selectTargetRecommendationPair(
  dictionary: readonly ColumnProposal[], ai: readonly ColumnProposal[],
  sourceId: string, candidateId: string | null,
): ColumnProposal[] {
  const standards = dictionary.filter(item => item.basis === 'public');
  const standard = selectSingleDictionaryProposal(standards, sourceId, candidateId);
  const independent = ai.filter(item => item.sourceId === sourceId && item.basis === 'unregistered').slice(0, 1);
  return [...standard, ...independent];
}

/** Selecting an alternative replaces the previous choice for that Source only. */
export function toggleTargetProposalSelection(
  proposals: readonly ColumnProposal[], picked: readonly string[], key: string,
): string[] {
  if (picked.includes(key)) return picked.filter(item => item !== key);
  const next = proposals.find(item => item.key === key);
  if (!next) return [...picked];
  return [...picked.filter(item => !next.sourceId || !proposals.some(proposal =>
    proposal.key === item && proposal.sourceId === next.sourceId)), key];
}

/** Public candidates never substitute Source-based names or inferred SQL types. */
export function publicStandardProposalFields(standard?: PublicStandardMetadata) {
  return {
    standard, standardUnavailable: !standard,
    physicalName: standard?.physicalName ?? '', type: standard?.sqlType ?? '',
    domain: standard?.domainName ?? '—', definition: standard?.definition ?? '공공표준 상세정보 조회 필요',
    needsPhysicalNameReview: !standard || !physicalSqlIdentifier(standard.physicalName),
  };
}

export function selectApplicableTargetProposals(
  selected: ReadonlyArray<ColumnProposal>,
  existingSourceIds: Iterable<string>,
  dictionary: ReadonlyArray<ColumnProposal>,
  scopedAi: ReadonlyArray<ColumnProposal>,
): ColumnProposal[] {
  const seen = new Set(existingSourceIds);
  const allowed = [...dictionary, ...scopedAi];
  return selected.filter(proposal => {
    if (!proposal.sourceId || seen.has(proposal.sourceId)) return false;
    const current = allowed.some(item => item.key === proposal.key &&
      item.sourceId === proposal.sourceId && item.logicalName === proposal.logicalName &&
      item.basis === proposal.basis && !item.standardUnavailable &&
      (!item.standard || (item.physicalName === proposal.physicalName && item.type === proposal.type &&
        item.domain === proposal.domain)));
    if (!current) return false;
    seen.add(proposal.sourceId);
    return true;
  });
}

export type LinkDecision = 'pending' | 'approved' | 'rejected';
export interface LinkOverride { source?: string | null; decision?: LinkDecision }
export type LinkOverrides = Record<string, LinkOverride>;

export function updateLinkOverrides(current: LinkOverrides, key: string, update: LinkOverride): LinkOverrides {
  return { ...current, [key]: { ...current[key], ...update } };
}

export interface MappingLink {
  tableId: SourceTableId;
  targetId: string;
  source: string | null;
  decision: LinkDecision;
  confidence: number;
  basis: 'schema-term' | 'same-name' | 'reviewed-source' | 'manual' | 'none';
}

export const linkKey = (tableId: string, targetId: string) => `${tableId}::${targetId}`;

export function mappingProgress(tables: SourceTable[], columns: TargetColumn[], overrides: LinkOverrides) {
  const links = tables.flatMap(table => buildLinks(table, columns, overrides));
  const real = links.filter(link => link.source !== null);
  const pending = real.filter(link => link.decision === 'pending').length;
  const approved = real.filter(link => link.decision === 'approved').length;
  return { links, total: real.length, pending, approved, rejected: real.length - pending - approved,
    complete: tables.length > 0 && columns.length > 0 && real.length > 0 && pending === 0 && approved > 0 };
}

/** A DEV navigation gate, not a mapping approval or Fabric execution authorization. */
export function allMappingDraftsReviewed(
  tasks: ReadonlyArray<{ id: string; columns: TargetColumn[]; sources: SourceTable[]; sourceIds: string[] }>,
  storedOverrides: Readonly<Record<string, LinkOverrides>>,
  activePreviewId: string | undefined,
  activeOverrides: LinkOverrides,
): boolean {
  if (tasks.length === 0) return false;
  return tasks.every(task => {
    const tables = task.sources.filter(table => task.sourceIds.includes(table.id));
    if (task.columns.length === 0 || tables.length === 0 || tables.length !== task.sourceIds.length) return false;
    const overrides = task.id === activePreviewId ? activeOverrides : storedOverrides[task.id] ?? {};
    const links = tables.flatMap(table => buildLinks(table, task.columns, overrides));
    const connected = links.filter(link => link.source !== null);
    return links.length === tables.length * task.columns.length && links.length > 0 &&
      connected.length === links.length && connected.every(link => link.decision !== 'pending') &&
      connected.some(link => link.decision === 'approved');
  });
}

/** 원본 컬럼 후보 정렬: 이름이 비슷한 순. */
export interface MappingSpecInput {
  customerName: string;
  targetLogical: string;
  targetPhysical: string;
  columns: TargetColumn[];
  tables: SourceTable[];
  overrides: LinkOverrides;
}

/** Include every selected Source column, regardless of its mapping decision. */
export function sourceColumnInventory(table: SourceTable, columns: TargetColumn[], overrides: LinkOverrides) {
  const links = buildLinks(table, columns, overrides);
  return table.columns.map(column => {
    const candidates = links.filter(link => link.source === column.name);
    const targets = (decision: MappingLink['decision']) => candidates.filter(link => link.decision === decision).map(link => columns.find(target => target.id === link.targetId)?.physicalName ?? link.targetId);
    const targetColumns = targets('approved');
    const pendingTargetColumns = targets('pending');
    const rejectedTargetColumns = targets('rejected');
    return { name: column.name, dataType: column.sourceType, status: targetColumns.length ? 'mapped' : pendingTargetColumns.length ? 'pending' : rejectedTargetColumns.length ? 'rejected' : 'unmapped', targetColumns, pendingTargetColumns, rejectedTargetColumns };
  });
}

export function mappingSpec({ customerName, targetLogical, targetPhysical, columns, tables, overrides }: MappingSpecInput) {
  return {
    preview: true,
    persisted: false,
    generatedFrom: 'dev-csv-server',
    customer: customerName,
    outputNames: targetOutputNames(targetPhysical),
    goldIntegration: 'not_connected',
    target: {
      logicalName: targetLogical, physicalName: targetPhysical,
      columns: columns.map(column => ({ logicalName: column.logicalName, physicalName: column.physicalName, dataType: column.type, confirmed: false, ...targetPrimaryKeyPreview(column) })),
    },
    sources: tables.map(table => ({
      id: table.id, label: table.label, table: table.table, sourceRevision: table.id, origin: table.origin,
      columns: sourceColumnInventory(table, columns, overrides),
      unmappedSourceColumns: sourceColumnInventory(table, columns, overrides).filter(column => column.status === 'unmapped'),
      mappings: buildLinks(table, columns, overrides).filter(link => link.source !== null).map(link => ({
        sourceColumn: link.source, targetColumn: columns.find(column => column.id === link.targetId)?.physicalName ?? link.targetId,
        basis: link.basis, confidence: null, confidenceValidated: false,
      })),
      unmappedTargetColumns: buildLinks(table, columns, overrides).filter(link => link.source === null || link.decision === 'rejected')
        .map(link => columns.find(column => column.id === link.targetId)?.physicalName ?? link.targetId),
    })),
  };
}

const SAFE_TYPE = /^(?:VARCHAR2?|CHAR)\([1-9]\d{0,4}\)$|^(?:NUMBER|NUMERIC|DECIMAL)\([1-9]\d{0,2}(?:,\d{1,2})?\)$|^(?:TEXT|DATE|DATETIME|TIMESTAMP|INT|INTEGER|BIGINT|BOOLEAN)$/;

/** Target 1개 DDL + 원본 계보 주석. 실행하지 않는 텍스트. */
export function mappingDdl({ targetPhysical, columns, tables, overrides }: MappingSpecInput): string {
  const tableName = physicalSqlIdentifier(targetPhysical);
  if (!tableName) return '-- Target 물리명을 A-Z, 숫자, _ 로 입력하세요.';
  if (!columns.length) return '-- Target 컬럼이 없습니다.';
  const lineage = new Map<string, string[]>();
  for (const table of tables) for (const link of buildLinks(table, columns, overrides))
    if (link.source) lineage.set(link.targetId, [...(lineage.get(link.targetId) ?? []), `${table.table}.${link.source.replace(/[\r\n]/g, ' ')}`]);
  const seen = new Set<string>();
  const primaryKey = selectedPrimaryKeyDdlColumn(columns);
  let emittedKey = false;
  const lines = columns.map((column, index) => {
    let name = physicalSqlIdentifier(column.physicalName) ?? `PENDING_COLUMN_${index + 1}`;
    if (seen.has(name)) name = `PENDING_COLUMN_${index + 1}`;
    seen.add(name);
    const type = column.type.trim().toUpperCase();
    const from = lineage.get(column.id);
    const key = primaryKey === column && SAFE_TYPE.test(type) && name === physicalSqlIdentifier(column.physicalName);
    if (key) emittedKey = true;
    return `    ${name} ${SAFE_TYPE.test(type) ? type : 'VARCHAR(100)'}${key ? ' NOT NULL PRIMARY KEY' : ''}${index < columns.length - 1 ? ',' : ''}${from?.length ? `  -- ${from.join(', ')}` : '  -- 원본 없음'}`;
  });
  const unused = tables.flatMap(table => sourceColumnInventory(table, columns, overrides)
    .filter(column => column.status !== 'mapped')
    .map(column => {
      const label = column.status === 'pending' ? 'Pending Source' :
        column.status === 'rejected' ? 'Rejected Source' : 'Unmapped Source';
      return `-- ${label}: ${table.table}.${column.name.replace(/[\r\n]/g, ' ')} (${column.dataType}) [${column.status}]`;
    }));
  const policy = emittedKey ? '-- PK policy: GENERATE_ID (preview only; engine not connected).\n'
    : columns.some(column => column.primaryKey === true) ? '-- Review invalid PK selection before use; no PK constraint emitted.\n' : '';
  return `${unused.join('\n')}\n-- MAPS DEV 미리보기 · 실행·배포하지 않음\n-- 원본 ${tables.length}개 → Target 1개\n${policy}CREATE TABLE ${tableName} (\n${lines.join('\n')}\n);`;
}


export function buildLinks(table: SourceTable, columns: TargetColumn[], overrides: LinkOverrides): MappingLink[] {
  const available = new Set(table.columns.map(item => item.name));
  return columns.map(column => {
    const candidate = column.sources?.find(ref => ref.tableId === table.id && ref.mapping &&
      available.has(ref.column));
    const override = overrides[linkKey(table.id, column.id)];
    const manual = override && Object.prototype.hasOwnProperty.call(override, 'source') &&
      (override.source === null || available.has(override.source ?? ''));
    const source = manual ? override?.source ?? null : candidate?.column ?? null;
    const basis: MappingLink['basis'] = manual ? source === null ? 'none' : 'manual'
      : candidate?.mapping === 'dictionary_term' ? 'schema-term'
      : candidate?.mapping === 'reviewed_source_binding' ? 'reviewed-source'
      : candidate ? 'same-name' : 'none';
    return { tableId: table.id, targetId: column.id, source,
      decision: override?.decision ?? 'pending', confidence: 0, basis };
  });
}

export function rankSourceCandidates(table: SourceTable, column: TargetColumn): string[] {
  const valid = new Set(table.columns.map(item => item.name));
  const preferred = (column.sources ?? []).filter(ref => ref.tableId === table.id &&
    ref.mapping && valid.has(ref.column)).map(ref => ref.column);
  return [...new Set([...preferred, ...table.columns.map(item => item.name)])];
}
