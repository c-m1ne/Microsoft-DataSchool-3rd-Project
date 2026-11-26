import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DirectSourceCsvResult, DirectTargetSelection, DirectCsvRecommendationSource } from '../../data/directSourceCsv';
import { useSession } from '../../session/SessionContext';
import { useSelectedBatch } from '../../session/selectedBatch';
import { useDirectCsvSession, type ReviewDraft } from '../ai/DirectCsvSession';
import { codePhysicalName, recommendTargetPhysicalType, physicalSqlIdentifier, canSelectTargetPrimaryKey, toggleTargetPrimaryKey, removePreviewColumn, restorePreviewColumn, type RemovedTargetColumn, type TargetColumn } from './flowModel';
import type { CompletedTarget } from './completedTargetModel';
import type { SourceTable } from './schemaMetadata';
import { allMappingDraftsReviewed, availableTargetSourceIds, isNextTargetSuggestionQuestion, isSequentialTargetSuggestionQuestion, orderedNextTargetContext, recordTargetSuggestionAttempt, provisionalUnboundPhysicalName, requestedUnboundTargetConcept, proposeTargetPhysicalName, publicStandardProposalFields, selectApplicableTargetProposals, selectSingleDictionaryProposal, selectTargetRecommendationPair, sourceIdForTargetQuestion, targetQuestionScope, updateLinkOverrides, type ColumnProposal, type LinkOverrides } from './targetAgentModel';
import { normalizeContextColumn, parseCustomerContext, type CustomerContextKind, type CustomerContextUpload } from './customerContext';
import { validateTargetDraft } from './targetDraftValidation';
import type { BronzeSourceRef } from '../../data/bronzeSource';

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
    const chosen = sourceId
      ? currentSource?.candidates.find(candidate => candidate.id === workspace.fields[sourceId]?.candidateId)
      : undefined;
    const sources = (target.status === 'candidate' || target.status === 'type_review') &&
      target.candidates.length === 1 ? target.candidates.flatMap(hit => {
      const col = preview.standardization.find(item => item.id === hit.sourceId);
      return col ? [{ tableId: source.id, column: col.sourceName, mapping: hit.evidence }] : [];
    }) : [];
    return { id: target.id, sourceId, sourceUnbound, primaryKey: !!original && workspace.primaryKeyColumnId === original.id && canSelectTargetPrimaryKey({ physicalName: original.name }), candidateId: chosen?.id, logicalName: workspace.physicalColumns?.[target.id]?.logicalLabel ?? (chosen?.logicalName || original?.logicalName || target.name),
      physicalName: target.name,
      type: workspace.physicalColumns?.[target.id]?.dataType ?? (types[target.type] ?? target.type), domain: chosen?.standard?.domainName ?? '—', standard: chosen?.standard, score: null, dictionary: chosen?.basis ?? 'unregistered', words: [],
      definition: chosen?.standard?.definition ?? (target.candidates.map(hit => {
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
      setContextUploads(current => ({ ...current, [kind]: parsed }));
    } finally { if (contextEpoch.current === epoch) setContextBusy(false); }
  }

  function addManualColumn(): boolean {
    if (!admin || busy || !result || targetFile || columns.length >= 64) return false;
    const next: TargetColumn = {
      id: `target-only-${crypto.randomUUID()}`, sourceUnbound: true,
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
    const accepted = [...bound, ...unbound].slice(0, 64 - columns.length);
    if (accepted.length) setColumns(rows => [...rows, ...accepted.map((proposal): TargetColumn => ({
      ...proposal, physicalName: proposal.basis === 'public' && proposal.standard ? proposal.standard.physicalName : codePhysicalName(proposal.logicalName, proposal.physicalName), id: proposal.sourceId ?? `target-only-${crypto.randomUUID()}`,
      sourceUnbound: proposal.sourceUnbound === true,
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
      if (selection.candidateId !== null) {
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
        physicalColumns[column.id] = { dataType: row.type.trim().toUpperCase(), logicalLabel: row.logicalName.trim() };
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
    contextEpoch.current++; setContextUploads({}); setContextBusy(false);
    setFile(draft.workspace.source); setBronze(draft.workspace.bronze); setTargetFile(draft.workspace.suppliedTarget); setTableName(draft.workspace.logicalName);
    setPhysicalName(draft.workspace.physicalName); setColumns(targetFor(draft).columns);
    setActiveDesign(id); setHiddenSources([]);
    setOverrides(reviewsByPreview.current[id] ?? {});
    setLastRemoved(null); setDesignError('');
  }
  async function ask(scope: Scope, text: string, signal: AbortSignal, columnName?: string) {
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
    if (scope === 'target' && questionMode === 'single' && unboundConcept &&
        !isSequentialTargetSuggestionQuestion(text) && !col && !boundSourceId && !named) {
      const answer = await provider.directCsvAssistant(result, '__target__', null, text.slice(0, 240), signal);
      if (signal.aborted) return;
      const proposedName = provisionalUnboundPhysicalName([
        ...columns, ...(scopedAiProposals.current?.previewId === result.previewId
          ? scopedAiProposals.current.proposals : []),
      ]);
      const proposal: ColumnProposal | null = answer.recommendationSource === 'ai_new' &&
        answer.suggestedTerm && proposedName ? {
          key: `target-only-${result.revision}-${crypto.randomUUID()}`,
          sourceUnbound: true, basis: 'unregistered', logicalName: answer.suggestedTerm,
          physicalName: codePhysicalName(answer.suggestedTerm, proposedName), needsPhysicalNameReview: true, type: recommendTargetPhysicalType(answer.suggestedTerm),
          domain: '—', definition: 'MAPSgent 제안 · Source 미연결 · 자료형·업무 의미 검토 필요',
          sources: [], matched: false,
        } : null;
      if (proposal) {
        const existing = scopedAiProposals.current?.previewId === result.previewId
          ? scopedAiProposals.current.proposals : [];
        scopedAiProposals.current = { previewId: result.previewId, proposals: [...existing, proposal] };
      }
      return { text: answer.answer, modelUsed: answer.modelUsed,
        recommendationSource: answer.recommendationSource, recommendationMode: 'single' as const,
        steps: ['요청 Target 의미 검토', 'MAPS 공공표준 후보 확인', '원본 매핑 없는 초안 제안'],
        proposals: proposal ? [proposal] : [] };
    }
    if (scope === 'target' && questionMode === 'all') {
      const columnContexts = result.standardization.flatMap(item => {
        const key = normalizeContextColumn(item.sourceName);
        const customerMetadata = contextUploads.customer_metadata?.notes[key];
        const businessDefinition = contextUploads.business_concept?.notes[key];
        return customerMetadata || businessDefinition
          ? [{ sourceId: item.id, customerMetadata, businessDefinition }] : [];
      });
      const answer = await provider.directCsvAssistant(result, '__all__', null,
        '전체 Source 컬럼의 Target 명칭 후보 추천해줘', signal, { columnContexts });
      if (signal.aborted) return;
      const aiProposals = (answer.bulkRecommendations ?? []).flatMap(item => {
        if (item.status !== 'suggested' || !item.term) return [];
        const source = result.standardization.find(col => col.id === item.sourceId);
        const inferred = result.inferredColumns.find(col => col.id === item.sourceId);
        const physical = source && proposeTargetPhysicalName(source, result.standardization);
        if (!source || !inferred || !physical) return [];
        const proposal: ColumnProposal = { key: `ai-${result.revision}-${item.sourceId}`,
          sourceId: source.id, basis: 'unregistered', logicalName: item.term,
          physicalName: codePhysicalName(item.term, physical.physicalName), needsPhysicalNameReview: physical.needsPhysicalNameReview,
          type: recommendTargetPhysicalType(item.term, inferred.type), domain: '—',
          definition: `Azure OpenAI 독립 추천 · 미검증: ${item.reason}` +
            (physical.needsPhysicalNameReview ? ' · 임시 물리명: 수정 후 검토 필요' : ''),
          sources: [{ tableId: result.revision, column: source.sourceName }], matched: true };
        return [proposal];
      });
      scopedAiProposals.current = { previewId: result.previewId, proposals: aiProposals };
      // Keep both options visible for sources with a dictionary match.
      const proposals = [...recommended, ...aiProposals];
      return { text: answer.answer, modelUsed: answer.modelUsed,
        recommendationSource: answer.recommendationSource, recommendationMode: 'all' as const,
        steps: [`Source 전체 ${result.standardization.length}개 컬럼 분석`,
          'MAPS 표준사전 후보 확인', 'Azure OpenAI 독립 추천', '검토 전 후보 확인'],
        proposals };
    }
    if (scope === 'target' && questionMode === 'single') {
      const activeTurns = chats.find(chat => chat.scope === 'target' &&
        chat.id === active.target && chat.previewId === result.previewId)?.turns ?? [];
      const recentTurns = activeTurns.filter(turn => !turn.pending && turn.text.trim())
        .slice(-6).map(turn => ({
          role: turn.role,
          text: turn.text.replace(/\s+/g, ' ').trim().slice(0, 240),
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
      const answer = await provider.directCsvAssistant(result, '__single__', null,
        text.slice(0, 240), signal, {
          ...(orderedNext ? { preferredSourceId: orderedNext.preferredSourceId }
            : preferredSourceId ? { preferredSourceId } : {}),
          excludedSourceIds: orderedNext?.excludedSourceIds ?? [...excluded],
          recentTurns,
        });
      if (signal.aborted) return;
      // A successful "held" response is still an attempted Source. Advance after
      // ambiguity, but do not consume an ID for failed or aborted HTTP requests.
      if (orderedNext) {
        suggestedSourceIds.current[result.previewId] = recordTargetSuggestionAttempt(
          suggestedSourceIds.current[result.previewId] ?? [],
          orderedNext.preferredSourceId, sourceIds);
      }
      const source = result.standardization.find(item =>
        item.id === answer.singleSourceId && !excluded.has(item.id));
      if (answer.singleSourceId && (!source ||
          (orderedNext && answer.singleSourceId !== orderedNext.preferredSourceId))) {
        return { text: '서버가 허용되지 않은 Source 컬럼을 반환하여 이번 추천을 보류했습니다.',
          modelUsed: answer.modelUsed, recommendationSource: 'held' as const, recommendationMode: 'single' as const,
          steps: ['Source 식별자와 후보 순서 검증', '잘못된 Source 연결 차단'], proposals: [] };
      }
      const inferred = source && result.inferredColumns.find(item => item.id === source.id);
      const physical = source && proposeTargetPhysicalName(source, result.standardization);
      if (source && answer.recommendationSource !== 'held') {
        lastQuestion.current[scope] = { preview: result.previewId, sourceId: source.id, candidateId: null };
        const previous = suggestedSourceIds.current[result.previewId] ?? [];
        suggestedSourceIds.current[result.previewId] = recordTargetSuggestionAttempt(
          previous, source.id, sourceIds);
      }
      const aiProposals: ColumnProposal[] = source && inferred && physical && answer.suggestedTerm &&
        answer.recommendationSource === 'ai_new' ? [{
          key: `ai-${result.revision}-${source.id}`, sourceId: source.id,
          basis: 'unregistered', logicalName: answer.suggestedTerm,
          physicalName: codePhysicalName(answer.suggestedTerm, physical.physicalName), needsPhysicalNameReview: physical.needsPhysicalNameReview,
          type: recommendTargetPhysicalType(answer.suggestedTerm, inferred.type), domain: '—',
          definition: 'Azure OpenAI 단일 추천 · 미검증',
          sources: [{ tableId: result.revision, column: source.sourceName }], matched: true,
        }] : [];
      if (aiProposals.length) {
        const previous = scopedAiProposals.current?.previewId === result.previewId
          ? scopedAiProposals.current.proposals : [];
        scopedAiProposals.current = { previewId: result.previewId,
          proposals: [...previous.filter(item => item.sourceId !== source?.id), ...aiProposals] };
      }
      // Only compare candidates for a verified or explicitly identified Source.
      const comparisonSourceId = source?.id ?? (answer.recommendationSource === 'held'
        ? orderedNext?.preferredSourceId ?? ((col || boundSourceId || named) ? preferredSourceId : null)
        : null);
      const explicitCandidateId = named && named.sourceId === comparisonSourceId ? named.candidateId : null;
      const proposals = comparisonSourceId
        ? selectTargetRecommendationPair(recommended, aiProposals, comparisonSourceId, explicitCandidateId)
        : [];
      const publicCount = recommended.filter(item => item.sourceId === comparisonSourceId && item.basis === 'public').length;
      const standard = proposals.find(item => item.basis === 'public');
      const independent = proposals.find(item => item.basis === 'unregistered');
      const comparisonText = comparisonSourceId ? [
        `공공표준 추천: ${standard?.logicalName ?? (publicCount > 1 ? '복수 일치 · 표준용어를 지정해 검토해 주세요.' : '이름·별칭 정확 일치 후보 없음')}`,
        `AI 자율 추천: ${independent?.logicalName ?? '추천 보류 또는 생성 후보 없음'}`,
      ].join('\n') : '';
      const responseText = (orderedNext && answer.recommendationSource === 'held'
        ? answer.answer + '\n\n이번 Source는 추천 보류로 기록했습니다. 다음 요청에서는 원본의 다음 컬럼을 검토합니다.'
        : answer.answer) + (comparisonText ? `\n\n${comparisonText}` : '');
      return { text: responseText, modelUsed: answer.modelUsed,
        recommendationSource: answer.recommendationSource, recommendationMode: 'single' as const,
        steps: ['선택한 업무 개념 분석', 'Source 컬럼 1개 이하 검증', '공공표준과 AI 자율 후보 비교'],
        proposals };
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
    const answer = await provider.directCsvAssistant(result, sourceId, candidateId, text.slice(0, 240), signal, customerContext);
    if (signal.aborted) return;
    lastQuestion.current[scope] = { preview: result.previewId, sourceId, candidateId };
    const provenance = answer.recommendationSource === 'existing_standard' ? '기존 표준 추천 · 로컬 사전'
      : answer.recommendationSource === 'ai_new' ? 'AI 신규생성 후보 · 미검증'
      : answer.recommendationSource === 'held' ? '추천 보류 · 추가 근거 필요' : null;
    const singleRecommendations = scope === 'target' && questionMode === 'single'
      ? selectSingleDictionaryProposal(recommended, sourceId, candidateId) : [];
    let aiProposal: ColumnProposal | null = null;
    if (scope === 'target' && questionMode === 'single' &&
        answer.recommendationSource === 'ai_new' && answer.suggestedTerm) {
      const source = result.standardization.find(item => item.id === sourceId);
      const inferred = result.inferredColumns.find(item => item.id === sourceId);
      const physical = source && proposeTargetPhysicalName(source, result.standardization);
      if (source && inferred && physical) {
        aiProposal = { key: `ai-${result.revision}-${sourceId}`, sourceId,
          basis: 'unregistered', logicalName: answer.suggestedTerm, physicalName: codePhysicalName(answer.suggestedTerm, physical.physicalName),
          needsPhysicalNameReview: physical.needsPhysicalNameReview,
          type: recommendTargetPhysicalType(answer.suggestedTerm, inferred.type), domain: '—',
          definition: 'Azure OpenAI 독립 추천 · 미검증',
          sources: [{ tableId: result.revision, column: source.sourceName }], matched: true };
        const previous = scopedAiProposals.current?.previewId === result.previewId
          ? scopedAiProposals.current.proposals : [];
        scopedAiProposals.current = { previewId: result.previewId,
          proposals: [...previous.filter(item => item.sourceId !== sourceId), aiProposal] };
      }
    }
    const proposals = aiProposal ? [aiProposal] : singleRecommendations;
    return { text: answer.answer, modelUsed: answer.modelUsed,
      recommendationSource: answer.recommendationSource,
      recommendationMode: questionMode === 'single' ? 'single' as const : undefined,
      steps: [provenance, `공공표준 판본 · ${answer.referenceVersion}`,
        ...answer.evidence.map(item => item.detail)].filter((item): item is string => !!item),
      proposals: scope === 'target' && questionMode === 'single' ? proposals : [] };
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
