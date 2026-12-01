import { prepareAgentQuestion, sanitizeAgentHistory } from './agentPrivacy.mjs';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DictionaryMatch } from '../../data/publicTermSnapshot';
import type { DirectSourceCsvResult, DirectTargetSelection, DirectCsvRecommendationSource, DirectCsvQuestionContext, PublicTargetSearchAnswer } from '../../data/directSourceCsv';
import { useSession } from '../../session/SessionContext';
import { useSelectedBatch } from '../../session/selectedBatch';
import { useDirectCsvSession, type ReviewDraft } from '../ai/DirectCsvSession';
import { codePhysicalName, recommendTargetPhysicalType, physicalSqlIdentifier, canSelectTargetPrimaryKey, toggleTargetPrimaryKey, removePreviewColumn, restorePreviewColumn, type RemovedTargetColumn, type TargetColumn } from './flowModel';
import type { CompletedTarget } from './completedTargetModel';
import type { SourceTable } from './schemaMetadata';
import { allMappingDraftsReviewed, availableTargetSourceIds, isNextTargetSuggestionQuestion, isSequentialTargetSuggestionQuestion, orderedNextTargetContext, recordTargetSuggestionAttempt, provisionalUnboundPhysicalName, requestedUnboundTargetConcept, proposeTargetPhysicalName, publicStandardProposalFields, selectApplicableTargetProposals, selectTargetRecommendationPair, sourceIdForTargetQuestion, targetQuestionScope, updateLinkOverrides, type ColumnProposal, type LinkOverrides } from './targetAgentModel';
import { normalizeContextColumn, parseCustomerContext, type CustomerContextKind, type CustomerContextUpload } from './customerContext';
import { validateTargetDraft } from './targetDraftValidation';
import { MappingCustomerContextCache } from './mappingCustomerContext';
import type { BronzeSourceRef } from '../../data/bronzeSource';
import { moveRow, moveRowBy } from './columnOrder';

type Scope = 'target' | 'mapping';
export interface ChatTurn {
  id: string; role: 'user' | 'assistant'; text: string; pending?: boolean; steps?: string[]; modelUsed?: boolean;
  recommendationMode?: 'single' | 'all';
  proposals?: ColumnProposal[]; code?: string; appliedKeys?: string[]; recommendationSource?: DirectCsvRecommendationSource;
}
type Chat = { id: string; scope: Scope; title: string; createdAt: string; previewId: string; turns: ChatTurn[] };
const types: Record<string, string> = { string: 'VARCHAR(100)', integer: 'INTEGER', decimal: 'DECIMAL(18,2)', date: 'DATE', datetime: 'DATETIME', boolean: 'BOOLEAN' };
function sourceFor(result: DirectSourceCsvResult, name: string): SourceTable {
  const bronze = result.source?.kind === 'fabric_bronze' ? result.source : undefined;
  return { id: result.revision, table: bronze ? 'Fabric META' : 'Source CSV', label: bronze?.displayName ?? name,
    origin: bronze ? 'fabric_bronze' : 'csv', fileName: bronze?.displayName ?? name, physicalTableName: bronze?.tableName ?? null,
    columns: result.standardization.map((col, position) => ({ name: col.sourceName, position, sourceType: result.inferredColumns[position].type })) };
}

function targetFor(draft: ReviewDraft): CompletedTarget {
  const { preview, workspace } = draft;
  const source = sourceFor(preview, workspace.source?.name ?? workspace.bronze?.displayName ?? 'Source');
  const columns: TargetColumn[] = (preview.mapping?.targets ?? []).map(target => {
    const original = preview.targetDraft?.columns.find(col => col.id === target.id);
    const currentSource = typeof original?.sourceId === 'string'
      ? preview.standardization.find(col => col.id === original.sourceId) : undefined;
    const verifiedSource = !!currentSource && target.candidates.some(hit => hit.sourceId === currentSource.id);
    const sourceId = verifiedSource ? currentSource!.id : undefined;
    const sourceUnbound = original?.sourceId === null &&
      target.status === 'unmapped' && target.candidates.length === 0;
    const search = original?.searchCandidate;
    const chosen = sourceId
      ? currentSource?.candidates.find(candidate => candidate.id === workspace.fields[sourceId]?.candidateId)
      : undefined;
    const sources = (target.status === 'candidate' || target.status === 'type_review') &&
      target.candidates.length === 1 ? target.candidates.flatMap(hit => {
      const col = preview.standardization.find(item => item.id === hit.sourceId);
      return col ? [{ tableId: source.id, column: col.sourceName, mapping: hit.evidence }] : [];
    }) : [];
    return { id: target.id, sourceId, sourceUnbound, primaryKey: !!original && workspace.primaryKeyColumnId === original.id && canSelectTargetPrimaryKey({ physicalName: original.name }), candidateId: search?.candidateId ?? chosen?.id,
      ...(search ? { searchPreviewId: preview.previewId, searchVersion: search.version } : {}),
      logicalName: workspace.physicalColumns?.[target.id]?.logicalLabel ?? (chosen?.logicalName || original?.logicalName || target.name),
      dictionaryAdditionOrigin: workspace.physicalColumns?.[target.id]?.dictionaryAdditionOrigin,
      physicalName: target.name,
      type: workspace.physicalColumns?.[target.id]?.dataType ?? search?.standard.sqlType ?? (types[target.type] ?? target.type), domain: search?.standard.domainName ?? chosen?.standard?.domainName ?? '—', standard: search?.standard ?? chosen?.standard, score: null, dictionary: search ? 'public' : chosen?.basis ?? 'unregistered', words: [],
      definition: search?.standard.definition ?? chosen?.standard?.definition ?? (target.candidates.map(hit => {
        const col = preview.standardization.find(item => item.id === hit.sourceId);
        return [col?.sourceName, hit.evidence === 'dictionary_term' ? '표준 용어 일치'
            : hit.evidence === 'reviewed_source_binding' ? 'Target 설계에서 검토한 원본' : '컬럼 이름 일치',
          hit.transform === 'integer_to_decimal' ? '정수 → 소수 변환 후보' : hit.transform === 'identity' ? '같은 자료형' : '자료형 검토',
          hit.termVersion].filter(Boolean).join(' · ');
      }).join('\n') || '연결 후보 없음'),
      decision: draft.reviewedAll && (verifiedSource || sourceUnbound) ? 'approved-preview' : 'pending',
      excluded: false, requiresRevalidation: true, required: true, sources, mappingStatus: target.status };
  });
  return { id: preview.previewId, targetLogical: workspace.logicalName || 'Target 초안',
    targetPhysical: workspace.physicalName, columns, sourceIds: [source.id], sources: [source], overrides: {} };
}

function useFlowState() {
  const provider = useDataProvider();
  const { session } = useSession();
  const batch = useSelectedBatch();
  const state = useDirectCsvSession();
  const [file, setFile] = useState<File>();
  const [bronze, setBronze] = useState<BronzeSourceRef>();
  const [targetFile, setTargetFile] = useState<File>();
  const [contextUploads, setContextUploads] = useState<Partial<Record<CustomerContextKind, CustomerContextUpload>>>({});
  const [contextBusy, setContextBusy] = useState(false);
  const contextEpoch = useRef(0);
  const mappingContexts = useRef(new MappingCustomerContextCache());
  const [tableName, setTableName] = useState('');
  const [physicalName, setPhysicalName] = useState('');
  const [columns, setColumns] = useState<TargetColumn[]>([]);
  const [lastRemoved, setLastRemoved] = useState<RemovedTargetColumn | null>(null);
  const [designError, setDesignError] = useState('');
  const [busy, setBusy] = useState(false);
  const [chats, setChats] = useState<Chat[]>([]);
  const [active, setActive] = useState<Partial<Record<Scope, string>>>({});
  const [hiddenSources, setHiddenSources] = useState<string[]>([]);
  const [linkOverrides, setOverrides] = useState<LinkOverrides>({});
  const reviewsByPreview = useRef<Record<string, LinkOverrides>>({});
  const [activeDesignId, setActiveDesign] = useState('');
  const lastQuestion = useRef<Partial<Record<Scope, { preview: string; sourceId: string; candidateId: string | null }>>>({});
  const suggestedSourceIds = useRef<Record<string, string[]>>({});
  const controller = useRef<AbortController>();
  const scopedAiProposals = useRef<{ previewId: string; proposals: ColumnProposal[] }>();
  const admin = session?.role === 'admin' && !!provider.directSourceCsv;
  const result = state.preview;
  const workspace = state.workspace;
  const selected = result?.mapping && workspace ? { preview: result, workspace } : undefined;
  const saved = state.drafts.map(targetFor);
  const current = selected && targetFor(selected);
  const mappingTasks = (current && !saved.some(task => task.id === current.id) ? [...saved, current] : saved).map(task => ({ ...task, overrides: task.id === result?.previewId ? linkOverrides : reviewsByPreview.current[task.id] ?? {} }));
  const allMappingReviewsComplete = allMappingDraftsReviewed(mappingTasks, reviewsByPreview.current,
    result?.previewId, linkOverrides);
  const sources = Array.from(new Map(mappingTasks.flatMap(task => task.sources).map(table => [table.id, table])).values());
  const source = result && sourceFor(result, file?.name ?? 'Source CSV');
  const availableColumns = source?.columns.length ?? 0;
  const recommended = result?.standardization.flatMap(col => col.candidates.map(candidate => {
    const inferred = result.inferredColumns.find(item => item.id === col.id);
    const key = [col.id, candidate.id].join('|');
    return { key, sourceId: col.id, candidateId: candidate.id, term: candidate.logicalName, logicalName: candidate.logicalName,
      aliases: [col.sourceName], basis: candidate.basis,
      ...(candidate.basis === 'public' ? publicStandardProposalFields(candidate.standard) : {
        physicalName: codePhysicalName(candidate.logicalName, physicalSqlIdentifier(col.sourceName) ?? ''),
        type: recommendTargetPhysicalType(candidate.logicalName, inferred?.type), domain: '—', definition: candidate.matchEvidence.join(' · '),
      }),
      sources: [{ tableId: result.revision, column: col.sourceName }], matched: true };
  })) ?? [];
  const activeChat = (scope: Scope) => chats.find(chat => chat.scope === scope && chat.id === active[scope] && chat.previewId === result?.previewId) ?? null;

  function reset(preserveMappingReviews = false) {
    controller.current?.abort();
    scopedAiProposals.current = undefined;
    if (!preserveMappingReviews) { reviewsByPreview.current = {}; suggestedSourceIds.current = {}; }
    contextEpoch.current++; setContextUploads({}); setContextBusy(false);
    setBusy(false); setFile(undefined); setBronze(undefined); setTargetFile(undefined); setTableName(''); setPhysicalName('');
    setColumns([]); setLastRemoved(null); setDesignError(''); setActiveDesign(''); setHiddenSources([]); setOverrides({});
    state.setPreview(undefined);
  }
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    mappingContexts.current.clear();
    reset(); setChats([]); setActive({}); lastQuestion.current = {};
    // Session and selected batch are the preview boundary.
  }, [session, batch?.id]);

  async function analyze(input: File, suppliedTarget: File | null | undefined = targetFile) {
    if (!admin || !provider.directSourceCsv) return;
    if (input !== file || bronze) { contextEpoch.current++; setContextUploads({}); setContextBusy(false);
      reviewsByPreview.current = {}; state.invalidateE2eTargets(); }
    controller.current?.abort();
    scopedAiProposals.current = undefined;
    suggestedSourceIds.current = {};
    const request = new AbortController();
    controller.current = request;
    state.setPreview(undefined);
    setOverrides({}); setHiddenSources([]); setActiveDesign('');
    setFile(input); setBronze(undefined); setTargetFile(suppliedTarget ?? undefined); setColumns([]); setLastRemoved(null); setBusy(true); setDesignError('');
    try {
      const preview = await provider.directSourceCsv(input, '', request.signal, suppliedTarget ?? undefined);
      if (request.signal.aborted) return;
      const draft = { preview, workspace: { source: input, suppliedTarget: suppliedTarget ?? undefined, context: '', logicalName: tableName, physicalName, fields: {} } };
      state.setPreview(preview, draft.workspace);
      if (suppliedTarget) {
        setColumns(targetFor(draft).columns);
        setActiveDesign(preview.previewId);
      }
    } catch (e) {
      if (!request.signal.aborted) setDesignError(e instanceof Error ? e.message : 'CSV 분석에 실패했습니다.');
    } finally { if (controller.current === request && !request.signal.aborted) setBusy(false); }
  }

  async function analyzeBronze(ref: BronzeSourceRef) {
    if (!admin || !provider.bronzeSources || !batch?.id || ref.batchId !== batch.id) return;
    if (!bronze || bronze.fileId !== ref.fileId || bronze.batchId !== ref.batchId || bronze.revision !== ref.revision || file) {
      contextEpoch.current++; setContextUploads({}); setContextBusy(false);
      reviewsByPreview.current = {}; state.invalidateE2eTargets();
    }
    controller.current?.abort();
    scopedAiProposals.current = undefined;
    suggestedSourceIds.current = {};
    const request = new AbortController();
    controller.current = request;
    state.setPreview(undefined);
    setOverrides({}); setHiddenSources([]); setActiveDesign('');
    setFile(undefined); setBronze(ref); setTargetFile(undefined); setColumns([]); setLastRemoved(null); setBusy(true); setDesignError('');
    try {
      const preview = await provider.bronzeSources.analyze(ref, request.signal);
      if (request.signal.aborted) return;
      const pinned = { ...ref, revision: preview.revision };
      setBronze(pinned);
      mappingContexts.current.observe(session, pinned);
      setContextUploads(mappingContexts.current.getUploads(session, pinned));
      state.setPreview(preview, { bronze: pinned, context: '', logicalName: tableName, physicalName, fields: {} });
    } catch (e) {
      if (!request.signal.aborted) setDesignError(e instanceof Error ? e.message : 'Fabric Source를 분석하지 못했어요.');
    } finally { if (controller.current === request && !request.signal.aborted) setBusy(false); }
  }

  async function uploadContext(kind: CustomerContextKind, input: File) {
    if (!admin || !result || busy || contextBusy) throw new Error('Source preview is required before reference upload.');
    const epoch = contextEpoch.current;
    setContextBusy(true);
    try {
      const columns = result.standardization.map(item => item.sourceName);
      const parsed = await parseCustomerContext(input, kind, columns);
      if (contextEpoch.current !== epoch) return;
      if (bronze && batch?.id === bronze.batchId && bronze.revision === result.revision)
        mappingContexts.current.remember(session, bronze, columns, kind, parsed);
      setContextUploads(current => ({ ...current, [kind]: parsed }));
    } finally { if (contextEpoch.current === epoch) setContextBusy(false); }
  }

  function addManualColumn(): boolean {
    if (!admin || busy || !result || targetFile || columns.length >= 64) return false;
    const next: TargetColumn = {
      id: `target-only-${crypto.randomUUID()}`, sourceUnbound: true, dictionaryAdditionOrigin: 'manual',
      logicalName: '', physicalName: '', type: 'VARCHAR(100)', domain: '—',
      score: null, dictionary: 'unregistered', words: [],
      definition: '사용자 직접 추가 · Source 매핑 미지정',
      decision: 'pending', excluded: false, requiresRevalidation: true,
      required: true, sources: [], mappingStatus: 'unmapped',
    };
    setColumns(current => [...current, next]); setDesignError('');
    return true;
  }

  function addProposals(proposals: ColumnProposal[]): string[] {
    if (!admin || busy || targetFile || columns.length >= 64) return [];
    const scoped = scopedAiProposals.current;
    const ai = scoped && result && scoped.previewId === result.previewId ? scoped.proposals : [];
    const bound = selectApplicableTargetProposals(
      proposals, columns.flatMap(row => row.sourceId ? [row.sourceId] : []), recommended, ai);
    const unbound = proposals.filter(proposal => proposal.sourceUnbound && !proposal.sourceId &&
      ai.some(current => current.sourceUnbound && current.key === proposal.key &&
        current.logicalName === proposal.logicalName && current.basis === proposal.basis) &&
      !columns.some(row => row.logicalName === proposal.logicalName && row.sourceUnbound));
    const physicalNames = new Set(columns.map(row => physicalSqlIdentifier(row.physicalName)));
    const accepted = [...bound, ...unbound].filter(proposal => {
      const name = physicalSqlIdentifier(proposal.physicalName);
      if (!name || physicalNames.has(name)) return false;
      physicalNames.add(name);
      return true;
    }).slice(0, 64 - columns.length);
    if (accepted.length) setColumns(rows => [...rows, ...accepted.map((proposal): TargetColumn => ({
      ...proposal, physicalName: proposal.basis === 'public' && proposal.standard ? proposal.standard.physicalName : codePhysicalName(proposal.logicalName, proposal.physicalName), id: proposal.sourceId ?? `target-only-${crypto.randomUUID()}`,
      sourceUnbound: proposal.sourceUnbound === true,
      dictionaryAdditionOrigin: proposal.basis === 'unregistered' && !proposal.candidateId &&
        ai.some(item => item.key === proposal.key && item.autonomousNew === true && item.logicalName === proposal.logicalName && item.sourceId === proposal.sourceId)
        ? 'ai_new' : undefined,
      score: null, dictionary: proposal.basis ?? 'unregistered', words: [],
      decision: 'pending', excluded: false, requiresRevalidation: true, required: true,
      candidateId: proposal.candidateId, sourceId: proposal.sourceId,
    }))]);
    return accepted.map(proposal => proposal.key);
  }

  async function saveTargetDesign() {
    if (!admin || !result || !(file || bronze) || !provider.directSourceCsv || busy) return false;
    if (bronze && !provider.bronzeSources) return false;
    const checked = targetFile ? null : validateTargetDraft({
      tableName, physicalName, columns, standardization: result.standardization,
    });
    if (checked?.issues.length) {
      setDesignError(checked.issues.slice(0, 8).map(item =>
        `${item.label}: ${item.reason}`).join(' '));
      return false;
    }
    const selections: DirectTargetSelection[] = checked?.selections ?? [];
    const fields: ReviewDraft['workspace']['fields'] = {};
    for (const selection of selections) {
      if (selection.candidateId !== null && selection.sourceId !== null && !('searchPreviewId' in selection)) {
        fields[selection.sourceId] = {
          candidateId: selection.candidateId, name: selection.name, type: selection.type,
        };
      }
    }
    if (!physicalSqlIdentifier(physicalName) || !tableName.trim() || !columns.length ||
        (targetFile ? !result.mapping : selections.length !== columns.length)) {
      setDesignError('Target 컬럼과 서버 검증 상태가 일치하지 않습니다. 컬럼을 다시 검토해 주세요.');
      return false;
    }
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setDesignError('');
    try {
      const draftRequest = { sourceRevision: result.revision, selections };
      const preview = targetFile ? result : bronze
        ? await provider.bronzeSources!.analyze({ ...bronze, revision: result.revision }, request.signal, draftRequest)
        : await provider.directSourceCsv(file!, '', request.signal, undefined, 'local', draftRequest);
      if (request.signal.aborted) return false;
      const selectedKeys = columns.filter(row => row.primaryKey);
      const primaryKeyColumnId = selectedKeys.length === 1 && canSelectTargetPrimaryKey(selectedKeys[0])
        ? preview.targetDraft?.columns.find(row => row.name === physicalSqlIdentifier(selectedKeys[0].physicalName))?.id
        : undefined;
      if (selectedKeys.length > 0 && (!primaryKeyColumnId || selectedKeys.length !== 1)) {
        setDesignError('PK 지정과 서버 초안 컬럼이 일치하지 않습니다. 다시 확인해 주세요.');
        return false;
      }
      const physicalColumns: NonNullable<ReviewDraft['workspace']['physicalColumns']> = {};
      for (const column of preview.targetDraft?.columns ?? []) {
        const matching = columns.filter(row => physicalSqlIdentifier(row.physicalName) === column.name);
        const row = matching.length === 1 ? matching[0] : undefined;
        if (!row || row.decision !== 'approved-preview' || !row.logicalName.trim()) continue;
        physicalColumns[column.id] = { dataType: row.type.trim().toUpperCase(), logicalLabel: row.logicalName.trim(),
          ...(row.dictionaryAdditionOrigin && row.dictionary === 'unregistered' && !row.candidateId && !row.searchPreviewId && !targetFile
            ? { dictionaryAdditionOrigin: row.dictionaryAdditionOrigin } : {}) };
      }
      const completePhysical = !!preview.targetDraft?.columns.length &&
        Object.keys(physicalColumns).length === preview.targetDraft.columns.length;
      if (preview.targetDraft?.columns.length && !completePhysical && columns.every(row => row.decision === 'approved-preview')) {
        setDesignError('검토한 타겟 컬럼의 자료형과 논리명을 다시 확인해 주세요.');
        return false;
      }
      const savedDraft = { preview, workspace: { source: file, bronze, suppliedTarget: targetFile, context: '', logicalName: tableName,
        physicalName, fields, primaryKeyColumnId, physicalColumns: completePhysical ? physicalColumns : undefined } };
      state.setPreview(preview, savedDraft.workspace);
      setOverrides(reviewsByPreview.current[preview.previewId] ?? {});
      state.rememberDraft({ ...savedDraft, reviewedAll: columns.length > 0 &&
        columns.every(row => row.decision === 'approved-preview') });
      if (preview.targetDraft?.columns.some(column => column.searchCandidate))
        setColumns(targetFor({ ...savedDraft, reviewedAll: true }).columns);
      setActiveDesign(preview.previewId);
      return true;
    } catch (e) {
      if (!request.signal.aborted) setDesignError(e instanceof Error ? e.message : 'Target 미리보기를 만들지 못했습니다.');
      return false;
    } finally { if (!request.signal.aborted) setBusy(false); }
  }
  function selectTargetDesign(id: string) {
    const draft = state.drafts.find(item => item.preview.previewId === id);
    if (!draft) return;
    state.openDraft(draft);
    contextEpoch.current++;
    setContextUploads(draft.workspace.bronze ? mappingContexts.current.getUploads(session, draft.workspace.bronze) : {});
    setContextBusy(false);
    setFile(draft.workspace.source); setBronze(draft.workspace.bronze); setTargetFile(draft.workspace.suppliedTarget); setTableName(draft.workspace.logicalName);
    setPhysicalName(draft.workspace.physicalName); setColumns(targetFor(draft).columns);
    setActiveDesign(id); setHiddenSources([]);
    setOverrides(reviewsByPreview.current[id] ?? {});
    setLastRemoved(null); setDesignError('');
  }
  function publicProposals(result: DirectSourceCsvResult, response: PublicTargetSearchAnswer | null): ColumnProposal[] {
    return (response?.outcomes ?? []).flatMap(outcome => outcome.candidates.map((candidate): ColumnProposal => {
      const source = result.standardization.find(row => row.id === candidate.sourceId);
      return { key: `search-${result.previewId}-${candidate.sourceId ?? 'target'}-${candidate.candidateId}`,
        sourceId: source?.id, sourceUnbound: !source, basis: 'public', candidateId: candidate.candidateId,
        searchPreviewId: result.previewId, searchVersion: candidate.version, searchRank: candidate.rank,
        logicalName: candidate.logicalName, ...publicStandardProposalFields(candidate.standard),
        sources: source ? [{ tableId: result.revision, column: source.sourceName }] : [],
        matched: !!source,
      };
    })).filter((proposal, index, all) => all.findIndex(item => item.key === proposal.key) === index);
  }

  function rememberProposals(previewId: string, proposals: ColumnProposal[]) {
    if (proposals.length === 0) return;
    const prior = scopedAiProposals.current?.previewId === previewId ? scopedAiProposals.current.proposals : [];
    const refreshed = new Set(proposals.map(proposal => proposal.key));
    scopedAiProposals.current = { previewId, proposals: [...prior.filter(proposal => !refreshed.has(proposal.key)), ...proposals].slice(-256) };
  }

  async function askRecommendations(result: DirectSourceCsvResult, scope: '__target__' | '__single__' | '__all__',
    text: string, signal: AbortSignal, details: DirectCsvQuestionContext = {}) {
    const preferred = result.standardization.find(row => row.id === details.preferredSourceId);
    const concept = requestedUnboundTargetConcept(text);
    const queries = [...new Set((scope === '__all__' ? result.standardization.map(row => row.sourceName) :
      [concept, preferred?.sourceName].filter((value): value is string => !!value))
      .map(value => value.trim()).filter(value => value.length > 0 && value.length <= 120))].slice(0, 64);
    const [publicReply, independentReply, projectReply] = await Promise.allSettled([
      provider.publicTargetSearch?.(result, scope, text, signal, details),
      provider.directCsvAssistant!(result, scope, null, text, signal, details),
      queries.length ? provider.publicTermSnapshot?.matches(queries, signal) : Promise.resolve([] as DictionaryMatch[]),
    ]);
    const projectMatches = projectReply.status === 'fulfilled' ? projectReply.value ?? [] : [];
    const normalize = (value: string) => value.trim().normalize('NFKC').toUpperCase();
    const projectProposals: ColumnProposal[] = projectMatches.flatMap(match => match.terms.flatMap(term => {
      if (!term.physicalName || !term.dataType || !term.companyName) return [];
      // A registered project standard is review evidence, not a public term_id or an automatic mapping.
      const matches = result.standardization.filter(row => normalize(row.sourceName) === normalize(match.query) &&
        [term.label, term.physicalName!].some(value => normalize(value) === normalize(row.sourceName)));
      const source = scope === '__target__' ? undefined : scope === '__all__'
        ? matches.length === 1 ? matches[0] : undefined
        : preferred && matches.some(row => row.id === preferred.id) ? preferred : undefined;
      if (scope === '__all__' && !source) return [];
      return [{
        key: 'project-' + result.previewId + '-' + term.id + '-' + (source?.id ?? 'target'),
        sourceId: source?.id, sourceUnbound: !source, basis: 'unregistered' as const,
        registeredProject: true, logicalName: term.label, physicalName: term.physicalName,
        type: term.dataType, domain: '—',
        definition: '맵스사전 등록 ' + (term.kind === 'standard_word' ? '표준단어' : '표준용어') + ' · ' + term.companyName + ' · 업무 적합성 재검토 필요',
        sources: source ? [{ tableId: result.revision, column: source.sourceName }] : [],
        matched: !!source,
      }];
    })).filter((proposal, index, all) => all.findIndex(item => item.key === proposal.key) === index);
    const projectFallback = projectMatches.some(match => !!match.searchStatus && match.searchStatus !== 'ok');
    const projectText = projectProposals.length ? '맵스사전 프로젝트표준 추천 · ' + projectProposals.map(item =>
      item.logicalName + ' (' + item.physicalName + ')').join(', ') +
      (projectFallback ? ' · AI Search 미동기화 항목은 등록 사전에서 확인' : '') : projectReply.status === 'rejected'
      ? '등록 프로젝트표준 조회를 완료하지 못했습니다.' : projectFallback
      ? '프로젝트표준 AI Search 상태를 확인해 주세요.' : '';

    const search = publicReply.status === 'fulfilled' ? publicReply.value ?? null : null;
    const fallbackIds = new Set(search?.outcomes.filter(item =>
      ['disabled', 'permission_denied', 'version_mismatch', 'unavailable'].includes(item.status)).map(item => item.sourceId));
    const searchText = !search ? 'Azure AI Search 공공표준 응답을 확인하지 못했습니다.'
      : search.outcomes.map(outcome => {
        const name = result.standardization.find(row => row.id === outcome.sourceId)?.sourceName;
        const candidate = outcome.candidates[0];
        const messages = {
          suggested: candidate ? `${candidate.logicalName} · ${candidate.standard.physicalName} · ${candidate.standard.sqlType}` +
            (candidate.sourceId === null ? ' · Source 미연결' : '') : '',
          held: '업무 의미를 특정할 수 없어 추천을 보류했습니다.',
          no_match: '해당 판본에서 일치하는 공개 용어를 찾지 못했습니다.',
          disabled: '공공표준 검색이 비활성 상태입니다.',
          permission_denied: 'DEV API의 Azure AI Search 읽기 권한을 확인해 주세요.',
          version_mismatch: 'Azure AI Search와 공개 사전의 판본 또는 용어 정보가 일치하지 않습니다.',
          unavailable: 'Azure AI Search가 일시적으로 응답하지 않습니다.',
        };
        return `공공표준 추천${name ? ` · ${name}` : ''} · ${messages[outcome.status]}`;
      }).join('\n');
    return { answer: independentReply.status === 'fulfilled' ? independentReply.value : null,
      search, searchText: [searchText, projectText].filter(Boolean).join('\n'), fallbackIds,
      searchProposals: [...publicProposals(result, search), ...projectProposals] };
  }

  async function ask(scope: Scope, text: string, signal: AbortSignal, columnName?: string) {
    const privacy = prepareAgentQuestion(text, scope);
    if (privacy.mixed) throw new Error('개인정보 관련 컬럼은 하나씩 질문해 주세요.');
    text = privacy.prompt;
    if (!result || !admin || !provider.directCsvAssistant) throw new Error('Source 스키마를 연결한 뒤 서버에 질문할 수 있어요.');
    const normalized = text.toLocaleLowerCase();
    const named = recommended.find(item => item.term.length > 1 && normalized.includes(item.term.toLocaleLowerCase()));
    const col = result.standardization.find(item => item.sourceName === columnName) ??
      result.standardization.find(item => normalized.includes(item.sourceName.toLocaleLowerCase()));
    const scoped = scopedAiProposals.current?.previewId === result.previewId
      ? scopedAiProposals.current.proposals : [];
    const boundSourceId = scope === 'target'
      ? sourceIdForTargetQuestion(text, [...columns, ...scoped]) : null;
    const last = lastQuestion.current[scope];
    const questionMode = scope === 'target'
      ? targetQuestionScope(text, !!(col || boundSourceId || named)) : 'context';
    const unboundConcept = scope === 'target' ? requestedUnboundTargetConcept(text) : null;
    const columnContexts = result.standardization.flatMap(item => {
      const key = normalizeContextColumn(item.sourceName);
      const customerMetadata = contextUploads.customer_metadata?.notes[key];
      const businessDefinition = contextUploads.business_concept?.notes[key];
      return customerMetadata || businessDefinition
        ? [{ sourceId: item.id, customerMetadata, businessDefinition }] : [];
    });
    const modelUnavailable = 'Azure OpenAI 자율 추천을 현재 사용할 수 없습니다.';
    if (scope === 'target' && questionMode === 'single' && unboundConcept &&
        !isSequentialTargetSuggestionQuestion(text) && !col && !boundSourceId && !named) {
      const { answer, searchText, searchProposals } = await askRecommendations(result, '__target__', text.slice(0, 240), signal);
      if (signal.aborted) return;
      const fallbackName = provisionalUnboundPhysicalName([...columns, ...scoped]);
      const name = answer?.independentTarget?.physicalName ?? fallbackName;
      const proposal: ColumnProposal | null = answer?.recommendationSource === 'ai_new' && answer.suggestedTerm && name ? {
        key: `target-only-${result.revision}-${crypto.randomUUID()}`,
        sourceUnbound: true, basis: 'unregistered', autonomousNew: true, logicalName: answer.suggestedTerm,
        physicalName: codePhysicalName(answer.suggestedTerm, name),
        needsPhysicalNameReview: !answer.independentTarget,
        type: answer.independentTarget?.dataType ?? recommendTargetPhysicalType(answer.suggestedTerm),
        fallbackFields: !answer.independentTarget,
        domain: '—', definition: answer.independentReason ?? 'Source 미연결 · 자료형과 업무 의미를 검토하세요.',
        sources: [], matched: false,
      } : null;
      const proposals = proposal ? [...searchProposals, proposal] : searchProposals;
      rememberProposals(result.previewId, proposals);
      return { text: [searchText, answer?.answer ?? modelUnavailable].filter(Boolean).join('\n\n'),
        modelUsed: answer?.modelUsed ?? false,
        recommendationSource: answer?.recommendationSource ?? 'held' as const, recommendationMode: 'single' as const,
        steps: ['요청 Target 의미 검토', 'Source 미연결 초안 검토'], proposals };
    }
    if (scope === 'target' && questionMode === 'all') {
      const { answer, search, searchText, searchProposals, fallbackIds } = await askRecommendations(result, '__all__',
        '전체 Source 컬럼의 Target 명칭 후보 추천해줘', signal, { columnContexts });
      if (signal.aborted) return;
      const aiProposals = (answer?.bulkRecommendations ?? []).flatMap(item => {
        if (item.status !== 'suggested' || !item.term) return [];
        const source = result.standardization.find(col => col.id === item.sourceId);
        const inferred = result.inferredColumns.find(col => col.id === item.sourceId);
        const physical = source && proposeTargetPhysicalName(source, result.standardization);
        if (!source || !inferred || !physical) return [];
        const proposal: ColumnProposal = { key: `ai-${result.revision}-${item.sourceId}`,
          sourceId: source.id, basis: 'unregistered', autonomousNew: true, logicalName: item.term,
          physicalName: item.independentTarget?.physicalName ?? codePhysicalName(item.term, physical.physicalName),
          needsPhysicalNameReview: !item.independentTarget && physical.needsPhysicalNameReview,
          type: item.independentTarget?.dataType ?? recommendTargetPhysicalType(item.term, inferred.type),
          fallbackFields: !item.independentTarget, domain: '—', definition: item.reason,
          sources: [{ tableId: result.revision, column: source.sourceName }], matched: true };
        return [proposal];
      });
      rememberProposals(result.previewId, [...searchProposals, ...aiProposals]);
      const local = recommended.filter(item => !search || fallbackIds.has(item.sourceId));
      const modelText = answer?.bulkRecommendations?.map(item =>
        `AI 자율 추천 · ${item.sourceName} · ${item.term ?? '보류'} · ${item.reason}`).join('\n') ?? modelUnavailable;
      return { text: [searchText, modelText].filter(Boolean).join('\n\n'), modelUsed: answer?.modelUsed ?? false,
        recommendationSource: answer?.recommendationSource ?? 'held' as const, recommendationMode: 'all' as const,
        steps: [`Source 전체 ${result.standardization.length}개 컬럼 검토`],
        proposals: [...searchProposals, ...local, ...aiProposals] };
    }
    if (scope === 'target' && questionMode === 'single') {
      const activeTurns = chats.find(chat => chat.scope === 'target' &&
        chat.id === active.target && chat.previewId === result.previewId)?.turns ?? [];
      const recentTurns = activeTurns.filter(turn => !turn.pending && turn.text.trim())
        .slice(-6).map(turn => ({
          role: turn.role,
          text: sanitizeAgentHistory(turn.text).replace(/\s+/g, ' ').trim().slice(0, 240),
        }));
      const lastSource = last?.preview === result.previewId ? last.sourceId : null;
      const sequentialRequest = isSequentialTargetSuggestionQuestion(text);
      const excluded = new Set(columns.flatMap(row => row.sourceId ? [row.sourceId] : []));
      if (sequentialRequest) {
        for (const id of suggestedSourceIds.current[result.previewId] ?? []) excluded.add(id);
      }
      const remaining = availableTargetSourceIds(result.standardization.map(row => row.id), excluded);
      if (sequentialRequest && remaining.length === 0) {
        return { text: '현재 Source에서 아직 제안하지 않은 컬럼이 없습니다. 이전 제안이 모두 업무적으로 적합하다는 뜻은 아니며, 전체 컬럼 추천에서 보류 항목을 확인할 수 있습니다.',
          modelUsed: false, recommendationSource: 'held' as const, recommendationMode: 'single' as const,
          steps: ['현재 Target 연결과 이전 제안 확인', '새로운 Source 후보 없음'], proposals: [] };
      }
      const mentionedSource = col?.id ?? boundSourceId ?? named?.sourceId ??
        (sequentialRequest ? null : lastSource);
      const preferredSourceId = mentionedSource && !excluded.has(mentionedSource)
        ? mentionedSource : null;
      const sourceIds = result.standardization.map(row => row.id);
      const orderedNext = isNextTargetSuggestionQuestion(text) && !preferredSourceId
        ? orderedNextTargetContext(sourceIds, excluded) : null;
      // Use the conversational model for every single-column follow-up. Limiting
      // eligible Source IDs preserves upload order without losing AI reasoning.
      const { answer, search, searchText, searchProposals, fallbackIds } = await askRecommendations(result, '__single__',
        text.slice(0, 240), signal, {
          ...(orderedNext ? { preferredSourceId: orderedNext.preferredSourceId }
            : preferredSourceId ? { preferredSourceId } : {}),
          excludedSourceIds: orderedNext?.excludedSourceIds ?? [...excluded],
          recentTurns, columnContexts,
        });
      if (signal.aborted) return;
      // A successful "held" response is still an attempted Source. Advance after
      // ambiguity, but do not consume an ID for failed or aborted HTTP requests.
      if (orderedNext && (answer || search?.azureSearchUsed)) {
        suggestedSourceIds.current[result.previewId] = recordTargetSuggestionAttempt(
          suggestedSourceIds.current[result.previewId] ?? [],
          orderedNext.preferredSourceId, sourceIds);
      }
      const source = result.standardization.find(item =>
        item.id === answer?.singleSourceId && !excluded.has(item.id));
      if (answer?.singleSourceId && (!source ||
          (orderedNext && answer.singleSourceId !== orderedNext.preferredSourceId))) {
        return { text: '서버가 허용되지 않은 Source 컬럼을 반환하여 이번 추천을 보류했습니다.',
          modelUsed: answer.modelUsed, recommendationSource: 'held' as const, recommendationMode: 'single' as const,
          steps: ['Source 식별자와 후보 순서 검증', '잘못된 Source 연결 차단'], proposals: [] };
      }
      const inferred = source && result.inferredColumns.find(item => item.id === source.id);
      const physical = source && proposeTargetPhysicalName(source, result.standardization);
      if (source && answer && answer.recommendationSource !== 'held') {
        lastQuestion.current[scope] = { preview: result.previewId, sourceId: source.id, candidateId: null };
        const previous = suggestedSourceIds.current[result.previewId] ?? [];
        suggestedSourceIds.current[result.previewId] = recordTargetSuggestionAttempt(
          previous, source.id, sourceIds);
      }
      const aiProposals: ColumnProposal[] = source && inferred && physical && answer?.suggestedTerm &&
        answer.recommendationSource === 'ai_new' ? [{
          key: `ai-${result.revision}-${source.id}`, sourceId: source.id,
          basis: 'unregistered', autonomousNew: true, logicalName: answer.suggestedTerm,
          physicalName: answer.independentTarget?.physicalName ?? codePhysicalName(answer.suggestedTerm, physical.physicalName),
          needsPhysicalNameReview: !answer.independentTarget && physical.needsPhysicalNameReview,
          type: answer.independentTarget?.dataType ?? recommendTargetPhysicalType(answer.suggestedTerm, inferred.type),
          fallbackFields: !answer.independentTarget, domain: '—',
          definition: answer.independentReason ?? 'Azure OpenAI 단일 추천 · 미검증',
          sources: [{ tableId: result.revision, column: source.sourceName }], matched: true,
        }] : [];
      rememberProposals(result.previewId, [...searchProposals, ...aiProposals]);
      const comparisonSourceId = preferredSourceId ?? orderedNext?.preferredSourceId ?? source?.id;
      const explicitCandidateId = named?.sourceId === comparisonSourceId ? named?.candidateId ?? null : null;
      const fallback = comparisonSourceId && (!search || fallbackIds.has(comparisonSourceId))
        ? selectTargetRecommendationPair(recommended, [], comparisonSourceId, explicitCandidateId) : [];
      const proposals = [...searchProposals, ...fallback, ...aiProposals];
      const modelText = answer?.answer ?? modelUnavailable;
      const responseText = orderedNext && answer?.recommendationSource === 'held'
        ? modelText + '\n\n이번 Source는 추천 보류로 기록했습니다. 다음 요청에서는 원본의 다음 컬럼을 검토합니다.'
        : modelText;
      return { text: [searchText, responseText].filter(Boolean).join('\n\n'),
        modelUsed: answer?.modelUsed ?? false, recommendationSource: answer?.recommendationSource ?? 'held' as const,
        recommendationMode: 'single' as const, steps: ['공공표준과 AI 자율 후보 검토'], proposals };
    }
    const sourceId = col?.id ?? boundSourceId ?? named?.sourceId ??
      (last?.preview === result.previewId ? last.sourceId : result.standardization[0]?.id);
    if (!sourceId) throw new Error('이 질문에 연결할 Source 컬럼이 없습니다.');
    const candidateId = named?.sourceId === sourceId ? named.candidateId : workspace?.fields[sourceId]?.candidateId ??
      (last?.preview === result.previewId && last.sourceId === sourceId ? last.candidateId : null) ?? null;
    const sourceName = result.standardization.find(item => item.id === sourceId)?.sourceName;
    const columnKey = sourceName ? normalizeContextColumn(sourceName) : '';
    const customerContext = {
      customerMetadata: contextUploads.customer_metadata?.notes[columnKey],
      businessDefinition: contextUploads.business_concept?.notes[columnKey],
    };
    const answer = await provider.directCsvAssistant(result, sourceId, candidateId, text.slice(0, 240), signal, { ...customerContext, mappingChat: scope === 'mapping' });
    if (signal.aborted) return;
    lastQuestion.current[scope] = { preview: result.previewId, sourceId, candidateId };
    const provenance = answer.recommendationSource === 'existing_standard' ? '기존 표준 추천 · 로컬 사전'
      : answer.recommendationSource === 'ai_new' ? 'AI 신규생성 후보 · 미검증'
      : answer.recommendationSource === 'held' ? '추천 보류 · 추가 근거 필요' : null;
    return { text: answer.answer, modelUsed: answer.modelUsed,
      recommendationSource: answer.recommendationSource,
      steps: [provenance, `공공표준 판본 · ${answer.referenceVersion}`,
        ...answer.evidence.map(item => item.detail)].filter((item): item is string => !!item),
      proposals: [] };
  }

  function appendTurn(scope: Scope, turn: ChatTurn, chatId: string) {
    setActive(values => ({ ...values, [scope]: chatId }));
    setChats(items => {
      if (items.some(item => item.id === chatId)) return items.map(item => item.id === chatId
        ? { ...item, turns: [...item.turns, turn].slice(-40) } : item);
      return [...items, { id: chatId, scope, previewId: result?.previewId ?? '', title: turn.text.slice(0, 60),
        createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), turns: [turn] }].slice(-20);
    });
  }

  return { admin, tableName, physicalName, setTableName, setPhysicalName, columns, file, targetFile, busy, designError, result, availableColumns,
    bronze, analyzeBronze, bronzeSources: admin ? provider.bronzeSources : undefined, batchId: batch?.id,
    contextUploads, contextBusy, uploadContext,
    getMappingContexts: (requestBatchId: string, fileIds: readonly string[]) =>
      batch?.id === requestBatchId ? mappingContexts.current.getContexts(session, requestBatchId, fileIds) : [],
    customerName: batch?.company ?? '선택한 회원사 없음', lastRemoved, recommended, designedTargets: saved, mappingTasks, activeDesignId,
    allMappingReviewsComplete,
    selectedSources: current?.sourceIds.filter(id => !hiddenSources.includes(id)) ?? [], sources,
    linkOverrides,
    toggleSource: (id: string) => { if (current?.sourceIds.includes(id)) setHiddenSources(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]); },
    setLinkOverride: (key: string, value: LinkOverrides[string]) => setOverrides(current => {
      const next = updateLinkOverrides(current, key, value);
      if (result?.previewId) reviewsByPreview.current[result.previewId] = next;
      return next;
    }),
    resetMapping: () => {
      if (result?.previewId) delete reviewsByPreview.current[result.previewId];
      setOverrides({});
    },
    analyze,
    setTargetFile: (input?: File) => { if (bronze) return; if (file) void analyze(file, input ?? null); else setTargetFile(input); },
    reset, startNewTarget: () => reset(true), saveTargetDesign, selectTargetDesign, addManualColumn, addProposals, ask,
    togglePrimaryKey: (id: string) => {
      if (!admin || busy || targetFile) return;
      const next = toggleTargetPrimaryKey(columns, id);
      if (next === columns) return;
      state.invalidateDraftReview(activeDesignId);
      setActiveDesign(''); setDesignError(''); setColumns(next);
    },
    updateColumn: (id: string, changes: Partial<TargetColumn>) => {
      if (admin) {
        const existing = columns.find(row => row.id === id);
        if (existing && (['physicalName', 'logicalName', 'type', 'sourceId', 'candidateId', 'dictionary', 'decision'] as const)
          .some(key => key in changes && changes[key] !== existing[key])) {
          state.invalidateDraftReview(activeDesignId); setActiveDesign('');
        }
        setDesignError(''); setColumns(rows => rows.map(row => {
        if (row.id !== id) return row;
        // Only the dedicated key action may select a PK.
        const updated = { ...row, ...changes, primaryKey: row.primaryKey };
        if (updated.primaryKey && !canSelectTargetPrimaryKey(updated)) {
          updated.primaryKey = false; updated.decision = 'pending';
        }
        if (typeof changes.physicalName === 'string' && changes.physicalName !== row.physicalName &&
            physicalSqlIdentifier(changes.physicalName)) updated.needsPhysicalNameReview = false;
        return updated;
      })); }
    },
    // 2026-11-27(금) [타겟 설계의 컬럼 순서를 마우스로 바꾸게 해 달라는 요청]으로 컬럼 순서 바꾸기 추가 (다른 편집처럼 검토 초안을 무효로 한다)
    moveColumn: (id: string, targetId: string, after: boolean) => {
      if (!admin || busy) return false;
      const next = moveRow(columns, id, targetId, after);
      if (next === columns) return false;
      state.invalidateDraftReview(activeDesignId); setActiveDesign(''); setDesignError(''); setColumns([...next]);
      return true;
    },
    moveColumnBy: (id: string, step: -1 | 1) => {
      if (!admin || busy) return false;
      const next = moveRowBy(columns, id, step);
      if (next === columns) return false;
      state.invalidateDraftReview(activeDesignId); setActiveDesign(''); setDesignError(''); setColumns([...next]);
      return true;
    },
    removeColumn: (id: string) => {
      if (!admin) return false;
      const next = removePreviewColumn(columns, id);
      if (next.removed) {
        state.invalidateDraftReview(activeDesignId); setActiveDesign('');
      }
      setColumns(next.columns); setLastRemoved(next.removed);
      return !!next.removed;
    },
    undoRemove: () => {
      if (!admin || !lastRemoved) return false;
      state.invalidateDraftReview(activeDesignId); setActiveDesign('');
      setColumns(restorePreviewColumn(columns, lastRemoved)); setLastRemoved(null);
      return true;
    },
    confirmColumns: (ids: string[], checked: boolean) => {
      if (admin) { state.invalidateDraftReview(activeDesignId); setActiveDesign(''); setDesignError(''); setColumns(rows => rows.map(row => ids.includes(row.id)
        ? { ...row, decision: checked ? 'approved-preview' : 'pending' } : row)); }
    },
    chats: chats.filter(chat => chat.previewId === result?.previewId), activeChat, appendTurn,
    updateTurn: (scope: Scope, turnId: string, changes: Partial<ChatTurn>) => setChats(items => items.map(item =>
      item.scope === scope ? { ...item, turns: item.turns.map(turn => turn.id === turnId ? { ...turn, ...changes } : turn) } : item)),
    openChat: (scope: Scope, id: string) => { delete lastQuestion.current[scope]; setActive(values => ({ ...values, [scope]: id })); },
    newChat: (scope: Scope) => { delete lastQuestion.current[scope]; setActive(values => ({ ...values, [scope]: undefined })); },
  };
}
const FlowContext = createContext<ReturnType<typeof useFlowState> | null>(null);
export function DevAiFlowProvider({ children }: { children: ReactNode }) {
  const value = useFlowState();
  return <FlowContext.Provider value={value}>{children}</FlowContext.Provider>;
}
export function useDevAiFlow() {
  const value = useContext(FlowContext);
  if (!value) throw new Error('DEV AI preview provider is missing');
  return value;
}
