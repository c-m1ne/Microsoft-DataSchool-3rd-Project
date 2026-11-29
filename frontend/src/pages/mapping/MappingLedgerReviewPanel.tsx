import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AgentSplitLayout } from '../../components/AgentSplitLayout';
import { Modal } from '../../components/Modal';
import { WaitingCard } from '../../components/WaitingCard';
import { useDataProvider } from '../../data/DataProviderContext';
import type { CustomerTargetRow } from '../../data/targetConfirm';
import { verifiedMappingSourceName } from './customerMappingTargets';
import { allowsIdentity, buildRecommendedChoices, buildReviewDecision, canPublishMapping, confirmableRecommendationLinks, dateParser, overlayReviewDrafts, remainingUnlinkedExclusion, reviewComplete, reviewDeliveryKey, reviewTargetLinks, type OperationalReview, type ReviewChoice, type ReviewSource, type ReviewTarget } from '../../data/operationalMappingReview';
import { AgentIcon } from '../aiLocal/AgentIcons';
import { OperationalWorkbookButton } from './OperationalWorkbookButton';
import { MappingExecutionPanel, RetryIconButton } from './MappingExecutionPanel';
import { isMappingTransportFailure, retryMappingRead, type StatusTone } from '../../data/mappingExecution';
import '../aiLocal/aiAgent.css';
import './mapping.css';
import './mappingWebPreview.css';
import { useConfirm } from '../../components/Confirm';
import { Link } from 'react-router-dom';
import { ROUTES } from '../../routes';

const targetKey = (table: string, column: string) => JSON.stringify([table, column]);
function assertSelectedTarget(snapshot: OperationalReview, target?: CustomerTargetRow): void {
  if (target && (snapshot.binding.targetVersion !== target.revision ||
      !snapshot.scope.targets.some(item => item.tableId === target.tableId)))
    throw new Error('선택한 타겟 판본이 변경됐어요. 매핑 대상을 다시 선택해 주세요.');
}
const statusLabel = { approved: '승인', excluded: '이행 제외', rejected: '반려' } as const;

type ReviewPanelProps = {
  batchId: string; onExit: () => void; initialTarget?: CustomerTargetRow; inventoryRows?: readonly CustomerTargetRow[];
  renderScopePicker?: (blocked: boolean, sourcePicker?: ReactNode) => ReactNode;
};

export function MappingLedgerReviewPanel(props: ReviewPanelProps) {
  const [selectedFile, setSelectedFile] = useState<string>();
  const files = props.initialTarget?.sourceFiles ?? [];
  if (props.initialTarget?.mappingMode !== 'independent' || props.initialTarget.sourceScope !== 'table' || files.length !== 2)
    return <FileReviewPanel {...props} />;
  const fileId = files.find(file => file.fileId === selectedFile)?.fileId ?? files[0].fileId;
  return <FileReviewPanel {...props} key={fileId} fileId={fileId} renderScopePicker={blocked => {
    const sourcePicker = <select aria-label="매핑할 고객 원본" value={fileId} disabled={blocked} onChange={event => setSelectedFile(event.target.value)}>
      {files.map(file => <option key={file.fileId} value={file.fileId}>{file.name}</option>)}
    </select>;
    return props.renderScopePicker
      ? props.renderScopePicker(blocked, sourcePicker)
      : <label className="maps-local-card am-unified-scope">매핑할 고객 원본{sourcePicker}</label>;
  }} />;
}

function FileReviewPanel({ batchId, onExit, initialTarget, inventoryRows, renderScopePicker, fileId }: ReviewPanelProps & { fileId?: string }) {
  const api = useDataProvider().operationalMappingReview;
  const confirm = useConfirm();
  const [serverSnapshot, setSnapshot] = useState<OperationalReview>();
  const [drafts, setDrafts] = useState<ReviewChoice[]>([]);
  const snapshot = serverSnapshot ? overlayReviewDrafts(serverSnapshot, drafts) : undefined;
  useEffect(() => {
    if (!drafts.length) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [drafts.length]);
  const [busy, setBusy] = useState(Boolean(api));
  const [recommending, setRecommending] = useState(false);
  const [executionBusy, setExecutionBusy] = useState(false);
  // 2026-11-27(금) [매핑엔진 실행 준비 중에는 타겟모델 엑셀과 타겟모델저장이 눌리면 안 된다는 요청]으로 실행 상태 확인 · 준비 중 상태 추가
  const [executionPreparing, setExecutionPreparing] = useState(false);
  const [operation, setOperation] = useState<'save' | 'publish'>();
  const [deliveryProgress, setDeliveryProgress] = useState('');
  const [saveError, setSaveError] = useState('');
  const [publishError, setPublishError] = useState('');
  const [publishUncertain, setPublishUncertain] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const locked = useRef(false);
  const [deliveryKey, setDeliveryKey] = useState<string>();
  const [deliveryRefresh, setDeliveryRefresh] = useState(0);
  const [review, setReview] = useState<{ sourceId?: string; target?: ReviewTarget; intent?: 'approve' | 'reject' }>();
  // 2026-11-27(금) [원본 컬럼을 끌어 타겟에 놓아 직접 매핑하는 요청]으로 끌기 상태 추가
  const [dragSource, setDragSource] = useState<string>();
  const [dropTarget, setDropTarget] = useState<string>();
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<{role: 'user' | 'assistant'; text: string}[]>([]);
  const [asking, setAsking] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<{ prompt: string; controller: AbortController }>();
  const askController = useRef<AbortController>();
  const sentQuestion = useRef<AbortController>();
  const [agentSnapshot, setAgentSnapshot] = useState<OperationalReview>();
  const [askError, setAskError] = useState('');
  const [agentTopic, setAgentTopic] = useState<'links' | 'pending' | 'types'>('links');
  const [showAll, setShowAll] = useState(false);
  const [excludeReview, setExcludeReview] = useState<{ key: string; reason: string }>();
  const [tableId, setTableId] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    askController.current?.abort();
    askController.current = undefined;
    sentQuestion.current = undefined;
    setPendingQuestion(undefined);
    setAsking(false);
    setQuestion('');
    setTurns([]);
    setAskError('');
    setAgentSnapshot(undefined);
    setSnapshot(undefined);
    setRecommending(false);
    setDrafts([]);
    setOperation(undefined);
    setDeliveryProgress('');
    setSaveError('');
    setPublishError('');
    setPublishUncertain(false);
    setDeliveryKey(undefined);
    setReview(undefined);
    setAgentTopic('links');
    setShowAll(false);
    setExcludeReview(undefined);
    setTableId(initialTarget?.tableId);
    setMessage('');
    setError('');
    if (!api) { setBusy(false); return; }
    setBusy(true);
    locked.current = true;
    void api.start(batchId, controller.signal, initialTarget?.revision, fileId)
      .then(() => api.read(batchId, controller.signal, fileId)).then(async value => {
      if (controller.signal.aborted) return;
      assertSelectedTarget(value, initialTarget);
      setAgentSnapshot(value);
      if (!fileId && !value.decisions.length && value.scope.recommendationKind !== 'ai_mapping_suggestions') {
        try {
          setRecommending(true);
          try {
            await api.recommend(batchId, controller.signal, initialTarget?.revision);
          } finally {
            if (!controller.signal.aborted) setRecommending(false);
          }
          value = await api.read(batchId, controller.signal);
        } catch (e) {
          if (!controller.signal.aborted) {
            setError(e instanceof Error ? e.message : 'AI 추천에 실패했어요.');
            // A failed response may follow a successful registration; never display a stale draft.
            value = await api.read(batchId, controller.signal);
          }
        }
      }
      if (!controller.signal.aborted) {
        assertSelectedTarget(value, initialTarget);
        setSnapshot(value);
        setAgentSnapshot(value);
      }
    }).catch(e => {
      if (!controller.signal.aborted) {
        setAgentSnapshot(undefined);
        setError(e instanceof Error ? e.message : '조회하지 못했어요.');
      }
    }).finally(() => {
      if (!controller.signal.aborted) { locked.current = false; setBusy(false); }
    });
    return () => { controller.abort(); askController.current?.abort(); };
  }, [api, batchId, initialTarget, fileId]);

  async function perform(write?: () => Promise<void>, prepare = false) {
    if (!api || locked.current) return;
    if (drafts.length) { setError('미저장 검토가 있어요. 전체 컬럼 확정 또는 초안 취소 후 다시 시도해 주세요.'); return; }
    locked.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    let saved = false;
    setDeliveryKey(undefined);
    try {
      if (prepare) {
        await api.start(batchId, undefined, initialTarget?.revision, fileId);
        const prepared = await api.read(batchId, undefined, fileId);
        assertSelectedTarget(prepared, initialTarget);
        setAgentSnapshot(prepared);
        if (!fileId && !prepared.decisions.length && prepared.scope.recommendationKind !== 'ai_mapping_suggestions') {
          setRecommending(true);
          try {
            await api.recommend(batchId, undefined, initialTarget?.revision);
          } finally {
            setRecommending(false);
          }
        }
      }
      if (write) { await write(); saved = true; }
      const latest = await api.read(batchId, undefined, fileId);
      assertSelectedTarget(latest, initialTarget);
      setSnapshot(latest);
      setAgentSnapshot(latest);
      if (saved) {
        setReview(undefined);
        setExcludeReview(undefined);
        setMessage('서버 승인 장부를 다시 확인했어요. Gold 실행은 수행하지 않았어요.');
      }
      else if (prepare) setMessage('현재 Source·Target의 매핑 후보와 검토 판본을 준비했어요.');
    } catch (e) {
      // A failed write must not erase the user's editor or pretend a decision succeeded.
      // Re-read the authoritative ledger; if it cannot be verified, disable editing.
      try {
        const latest = await api.read(batchId, undefined, fileId);
        assertSelectedTarget(latest, initialTarget);
        setSnapshot(latest);
        setAgentSnapshot(latest);
        if (saved) setReview(undefined);
      } catch {
        setSnapshot(undefined);
        setAgentSnapshot(undefined);
        setReview(undefined);
      }
      setError(saved ? '서버 결정 응답은 성공했지만 재조회하지 못했어요. 새로고침으로 확인해 주세요.'
        : e instanceof Error ? e.message : '서버 검토 요청에 실패했어요.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const chatSnapshot = serverSnapshot ?? agentSnapshot;
  async function askAgent() {
    if (!api || askController.current || !question.trim() || (!chatSnapshot && !busy)) return;
    const controller = new AbortController();
    askController.current = controller;
    setAsking(true);
    setAskError('');
    const prompt = question.trim();
    try {
      if (!(await confirm({ title: 'Azure AI에 질문할까요?', message: '모델 호출 비용이 발생할 수 있으므로 개인정보나 실제 데이터 값은 입력하지 마세요.', confirmLabel: '질문 보내기' })) || controller.signal.aborted) {
        if (askController.current === controller) { askController.current = undefined; setAsking(false); }
        return;
      }
      setPendingQuestion({ prompt, controller });
      setQuestion('');
    } catch {
      if (askController.current === controller) { askController.current = undefined; setAsking(false); }
    }
  }

  // Wait for a verified binding, independently of the mapping operation.
  useEffect(() => {
    if (!pendingQuestion || !api) return;
    const { prompt, controller } = pendingQuestion;
    if (controller.signal.aborted || askController.current !== controller || sentQuestion.current === controller) return;
    if (!chatSnapshot && busy) return;
    const tables = chatSnapshot?.scope.targets.map(target => target.tableId) ?? [];
    const table = tables.includes(tableId ?? '') ? tableId : tables[0];
    if (!chatSnapshot || !table) {
      setPendingQuestion(undefined);
      setQuestion(prompt);
      setAskError('현재 매핑 판본을 확인하지 못했어요. 매핑을 준비한 뒤 다시 질문해 주세요.');
      askController.current = undefined;
      setAsking(false);
      return;
    }
    sentQuestion.current = controller;
    setPendingQuestion(undefined);
    const binding = chatSnapshot;
    void api.ask(binding, table, prompt, turns.slice(-6), fileId, controller.signal).then(answer => {
      if (!controller.signal.aborted && askController.current === controller)
        setTurns(previous => [...previous, { role: 'user', text: prompt }, { role: 'assistant', text: answer }]);
    }).catch(e => {
      if (!controller.signal.aborted && askController.current === controller) {
        setQuestion(prompt);
        setAskError(e instanceof Error ? e.message : 'AI 답변을 확인하지 못했어요.');
      }
    }).finally(() => {
      if (!controller.signal.aborted && askController.current === controller) {
        askController.current = undefined;
        setAsking(false);
      }
    });
  }, [api, pendingQuestion, chatSnapshot, busy, tableId, turns, fileId]);

  function stageChoices(choices: ReviewChoice[]) {
    if (!serverSnapshot || locked.current) return;
    try {
      overlayReviewDrafts(serverSnapshot, [...drafts, ...choices]);
      setDrafts(previous => [...previous, ...choices]);
      setReview(undefined);
      setExcludeReview(undefined);
      setError('');
      setDeliveryKey(undefined);
      setMessage('검토 초안을 반영했어요. 전체 컬럼 확정 전에는 DB에 저장하지 않습니다.');
    } catch (e) { setError(e instanceof Error ? e.message : '검토 초안을 확인해 주세요.'); }
  }

  async function completeReview() {
    if (!api || !serverSnapshot || !snapshot || !drafts.length || locked.current || !reviewComplete(snapshot)) return;
    locked.current = true;
    setOperation('save');
    setSaveError('');
    setPublishError('');
    setPublishUncertain(false);
    setDeliveryProgress('전체 검토 결정을 DB에 저장하는 중입니다.');
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api.completeReview(serverSnapshot, drafts, fileId);
      // Keep the locked review visible until the acknowledged write is reverified.
      setDeliveryKey(undefined);
      setDeliveryProgress('저장된 DB 결정과 판본을 다시 확인하는 중입니다.');
      let latest: OperationalReview;
      try {
        latest = await api.read(batchId, undefined, fileId);
        assertSelectedTarget(latest, initialTarget);
      } catch (e) {
        // Never retry drafts after a successful 204 or expose an unverified ledger.
        setDrafts([]);
        setAgentSnapshot(undefined);
        setSnapshot(undefined);
        throw e;
      }
      setDrafts([]);
      setSnapshot(latest);
      setAgentSnapshot(latest);
      if (!canPublishMapping(latest)) throw new Error('저장은 응답했지만 현재 판본을 다시 확인해 주세요.');
      setMessage('전체 컬럼의 검토 결정을 DB에 저장했어요. 데이터팀 전달은 타겟모델저장 버튼으로 진행하세요.');
    } catch (e) {
      const detail = e instanceof Error ? e.message : '전체 검토 저장 결과를 확인하지 못했어요.';
      setSaveError(detail);
      setError(detail);
    } finally { locked.current = false; setBusy(false); setOperation(undefined); setDeliveryProgress(''); }
  }

  async function discardDrafts() {
    if (locked.current || !drafts.length) return;
    // 2026-11-27(금) [브라우저 기본 확인 창이 우리 화면과 어울리지 않아서] 확인 창을 사이트 안 팝업으로 수정
    if (!(await confirm({ title: '초안을 취소할까요?', message: '저장하지 않은 컬럼 검토 초안을 취소해요. 기존 DB 결정은 유지돼요.', confirmLabel: '초안 취소', cancelLabel: '돌아가기' }))) return;
    setDrafts([]);
    setReview(undefined);
    setExcludeReview(undefined);
    setError('');
    setMessage('미저장 초안을 취소했어요.');
  }

  async function publish() {
    if (!api || !snapshot || drafts.length || locked.current || executionBusy || !canPublishMapping(snapshot)) return;
    locked.current = true;
    setOperation('publish');
    setPublishError('');
    setPublishUncertain(false);
    setDeliveryProgress('현재 서버 승인 장부와 판본을 확인하는 중입니다.');
    setBusy(true);
    setError('');
    setMessage('');
    setDeliveryKey(undefined);
    const expected = reviewDeliveryKey(snapshot);
    let deliveryRequested = false;
    try {
      // Recheck the exact decisions before and after the existing server delivery endpoint.
      const before = await retryMappingRead(() => api.read(batchId, undefined, fileId));
      assertSelectedTarget(before, initialTarget);
      setSnapshot(before);
      setAgentSnapshot(before);
      if (reviewDeliveryKey(before) !== expected) throw new Error('검토 판본이 변경됐어요. 현재 결정을 다시 확인해 주세요.');
      setDeliveryProgress('Fabric OneLake에 모델·매핑·Receipt를 저장하고 읽기 검증하는 중입니다.');
      deliveryRequested = true;
      await api.publish(before, fileId);
      setDeliveryProgress('전달 후 서버 승인 판본을 다시 확인하는 중입니다.');
      const after = await retryMappingRead(() => api.read(batchId, undefined, fileId));
      assertSelectedTarget(after, initialTarget);
      setSnapshot(after);
      setAgentSnapshot(after);
      if (reviewDeliveryKey(after) !== expected) throw new Error('전달 후 검토 판본이 변경됐어요. 현재 판본을 다시 검토해 주세요.');
      setDeliveryKey(expected);
      setMessage('');
    } catch (e) {
      const transportFailure = isMappingTransportFailure(e);
      setPublishUncertain(deliveryRequested && transportFailure);
      const detail = transportFailure
        ? deliveryRequested
          ? '타겟모델 저장 응답을 받지 못했어요. 실행 상태를 다시 조회해 현재 저장 이력을 확인해 주세요.'
          : '저장 전 서버 판본 조회에 실패했어요. 연결 복구 후 타겟모델저장을 다시 눌러 주세요.'
        : e instanceof Error ? e.message : '전달 결과를 확인하지 못했어요.';
      setPublishError(detail);
    } finally {
      locked.current = false;
      setBusy(false);
      setOperation(undefined);
      setDeliveryProgress('');
      setDeliveryRefresh(value => value + 1);
    }
  }

  const workspace = snapshot && api ? (() => {
      const decisions = snapshot.decisions.filter(d => !d.stale);
      const pending = snapshot.scope.sources.filter(s => !snapshot.decisions.some(d => d.sourceColumnId === s.columnId));
      const tables = [...new Set(snapshot.scope.targets.map(t => t.tableId))];
      const currentTable = tables.includes(tableId ?? '') ? tableId! : tables[0];
      const sourceName = verifiedMappingSourceName(inventoryRows ?? [], batchId,
        snapshot.binding.targetVersion, currentTable, snapshot.scope.tableId);
      const links = reviewTargetLinks(snapshot, currentTable);
      const confirmable = confirmableRecommendationLinks(snapshot, currentTable);
      const confirmableIds = new Set(confirmable.map(link => link.target.columnId));
      const confirmRecommendations = async (columnId?: string) => {
        if (busy || locked.current) return;
        try {
          const choices = buildRecommendedChoices(snapshot, currentTable, () => crypto.randomUUID(), columnId);
          if (!choices.length) return;
          const unresolved = choices.filter(choice => choice.operation !== 'COPY').length;
          // 2026-11-27(금) [브라우저 기본 확인 창이 우리 화면과 어울리지 않아서] 확인 창을 사이트 안 팝업으로 수정
          if ((columnId === undefined || unresolved > 0) && !(await confirm({ title: '추천 연결을 확정할까요?',
            message: `추천 연결 ${choices.length}개를 확정해요. ${unresolved ? `변환 미확정 ${unresolved}개는 연결만 확정해요. ` : ''}미연결 원본은 유지되며 전체 컬럼 확정 전에는 DB에 저장하지 않아요.`, confirmLabel: '확정' }))) return;
          stageChoices(choices);
        } catch (e) {
          setError(e instanceof Error ? e.message : '추천 연결을 확정하지 못했어요.');
        }
      };
      const complete = canPublishMapping(snapshot);
      const allReviewed = reviewComplete(snapshot);
      const remaining = remainingUnlinkedExclusion(snapshot);
      const publishedInSession = deliveryKey === reviewDeliveryKey(snapshot);
      const linked = new Set(links.flatMap(l => l.source ? [l.source.columnId] : []));
      const visible = snapshot.scope.sources.filter(s => showAll || linked.has(s.columnId));
      const unlinked = snapshot.scope.sources.filter(s => !linked.has(s.columnId));
      const height = Math.max(visible.length, links.length) * 60;
      const basisLabel = { approved: '서버 승인 완료', candidate: '규칙 추천 후보', ai: 'AI 추천 후보', 'same-name': '물리명 일치 · 직접 검토', 'date-alias': '등록일시 이름 후보 · 직접 검토', none: '대응 원본 없음' } as const;
      const reviewSource = snapshot.scope.sources.find(s => s.columnId === review?.sourceId);
      const openSource = (sourceId: string) => {
        const link = links.find(l => l.source?.columnId === sourceId);
        setError('');
        setReview({ sourceId, target: link?.target });
      };
      const openTarget = (link: typeof links[number], intent?: 'approve' | 'reject') => {
        setError('');
        setReview({ sourceId: link.source?.columnId, target: link.target, intent });
      };
      const agentContent = <>
          <div className="maps-agent-tasks">
            <button type="button" onClick={() => setAgentTopic('links')}><span className="maps-agent-icon">✧</span><span><strong>연결 근거 살펴보기</strong><small>Target {links.length}개 · 현재 판본</small></span></button>
            <button type="button" onClick={() => setAgentTopic('pending')}><span className="maps-agent-icon">≡</span><span><strong>미검토 원본 확인</strong><small>{pending.length}개 · 직접 검토 필요</small></span></button>
            <button type="button" onClick={() => setAgentTopic('types')}><span className="maps-agent-icon">◇</span><span><strong>자료형·변환 방식 확인</strong><small>변환 인자 및 엔진 제약</small></span></button>
          </div>
          {agentTopic === 'links' && <section className="maps-agent-apply"><strong>현재 연결 근거</strong>{links.map(l => <div className="maps-agent-diff" key={targetKey(l.target.tableId,l.target.columnId)}>
            <code>{l.source?.name ?? '미연결'}</code><span>→</span><code>{l.target.name}</code><small>{l.decision?.local ? '검토 완료 · 미저장' : basisLabel[l.basis]}</small>
            <button type="button" className="maps-local-button" disabled={busy} onClick={() => openTarget(l)}>연결 검토</button>
          </div>)}</section>}
          {agentTopic === 'pending' && <section className="maps-agent-tasks">{pending.length === 0 ? <p>미검토 원본이 없습니다.</p> : pending.map(s => <button key={s.columnId} type="button" disabled={busy} onClick={() => openSource(s.columnId)}><span>›</span><span><strong>{s.name}</strong><small>{s.sourceDataType} · 원본 결정 필요</small></span></button>)}</section>}
          {agentTopic === 'types' && <section className="maps-agent-apply"><strong>변환 검토 안내</strong><p>COPY는 복사 의도입니다. DATE·TIMESTAMP 파싱은 실제 원본 형식을 지정해야 합니다. PK 생성·상수·코드 변환과 Gold 실행은 별도 정책이 필요합니다.</p></section>}
      </>;
      return {
        currentTable,
        agentContent,
        before: <>
        {!renderScopePicker && <>
        <div className="am-target-picker-label">매핑할 타겟 테이블</div>
        <details className="am-target-picker" key={currentTable}>
          <summary aria-disabled={busy || tables.length === 1} onClick={e => { if (busy || tables.length === 1) e.preventDefault(); }}>
            <span className="am-target-picker-current"><span className="am-target-picker-caption">현재 선택한 Target</span><strong>{currentTable}</strong></span>
            <span className="am-target-picker-controls"><span className="am-target-picker-status">서버 설계 확정</span>{tables.length > 1 && <span className="am-target-picker-trigger">다른 Target 선택 <span className="am-target-picker-chevron" /></span>}</span>
          </summary>
          {tables.length > 1 && <div className="am-target-options" role="group" aria-label="매핑할 Target 선택">{tables.map(t => <button key={t} type="button" aria-pressed={t === currentTable} disabled={busy || asking} onClick={e => { e.currentTarget.closest('details')?.removeAttribute('open'); setTableId(t); setReview(undefined); setShowAll(false); setTurns([]); setQuestion(''); setAskError(''); }}><strong>{t}</strong>{t === currentTable && <span>현재 선택</span>}</button>)}</div>}
        </details></>}
        <section className="am-operational-graph" aria-label="매핑할 고객 원본" style={{marginBottom: 12}}>
          {!renderScopePicker && <><div className="am-target-picker-label">매핑할 고객 원본</div>
          <div className="am-restored-source-tab">{sourceName ?? snapshot.scope.sourceTable}</div>
          {sourceName && sourceName !== snapshot.scope.sourceTable && <p className="maps-local-secondary">{snapshot.scope.sourceTable}</p>}</>}
          {snapshot.decisions.some(d=>d.stale) && <p role="alert">이전 판본 결정은 되돌린 후 다시 검토해 주세요.</p>}
        </section>
        </>,
        editor: <div style={{ minWidth: 0 }}>
            <section id="operational-mapping-columns" className="am-operational-graph" aria-label="Source와 Target 연결">
              <div className="am-unified-graph-heading">
                <h3>컬럼 연결 검토</h3>
                <button type="button" className="maps-local-button dark" disabled={busy || !confirmable.length}
                  onClick={() => confirmRecommendations()}>일괄 확정 · {confirmable.length}개</button>
              </div>
              <p className="am-operational-empty-links">현재 Target의 서버 추천 연결을 확인하고 확정하세요. 전체 컬럼 확정 시 DB에 저장합니다.</p>
              <p role="status">{snapshot.scope.recommendationKind === 'ai_mapping_suggestions'
                ? snapshot.scope.modelUsed ? 'AI·규칙 추천 준비 완료' : '규칙 추천 준비 완료 · 추가 AI 호출 불필요'
                : '규칙 추천 결과 · AI 추천 미등록'} · 확정 가능 {confirmable.length}개</p>
              {snapshot.scope.recommendationKind !== 'ai_mapping_suggestions' && !snapshot.decisions.length &&
                <button type="button" className="maps-local-button" disabled={busy || drafts.length > 0}
                  onClick={() => void perform(undefined, true)}>AI 추천 다시 시도</button>}
              {snapshot.scope.recommendationKind !== 'ai_mapping_suggestions' && snapshot.decisions.length > 0 &&
                <p>기존 검토 결정을 보존하기 위해 추천 판본을 자동 교체하지 않아요.</p>}
              <div className="am-operational-graph-scroll" tabIndex={0} role="region" aria-label="컬럼 연결도">
                <div className="am-restored-grid">
                  <div><div className="am-operational-heading">원본 · Fabric META</div>{visible.map(s=>{
                    const d=snapshot.decisions.find(item=>item.sourceColumnId===s.columnId);
                    // 2026-11-27(금) [일부 브라우저(Firefox 등)는 button 요소를 끌 수 없어서] 끌 수 있는 원본 컬럼을 button에서 role=button인 div로 수정
                    return <div role="button" tabIndex={busy?-1:0} aria-disabled={busy||undefined} className={`am-operational-node am-restored-source${dragSource===s.columnId?' dragging':''}`} key={s.columnId} draggable={!busy && !d}
                      onDragStart={e=>{e.dataTransfer.effectAllowed='link';e.dataTransfer.setData('text/plain',s.columnId);setDragSource(s.columnId);}}
                      onDragEnd={()=>{setDragSource(undefined);setDropTarget(undefined);}} onClick={()=>{if(!busy)openSource(s.columnId);}}
                      onKeyDown={e=>{if(!busy&&(e.key==='Enter'||e.key===' ')){e.preventDefault();openSource(s.columnId);}}}><strong>{s.name}</strong><small>{d ? d.stale ? '이전 판본' : d.local ? statusLabel[d.status] + ' · 미저장' : statusLabel[d.status] : s.sourceDataType}</small></div>;
                  })}</div>
                  <div style={{paddingTop:26}}><svg width="100%" height={height} viewBox={`0 0 80 ${height}`} preserveAspectRatio="none" aria-hidden="true">{links.map((l,ti)=>{
                    const si=visible.findIndex(s=>s.columnId===l.source?.columnId);if(si<0)return null;
                    const y1=si*60+25,y2=ti*60+25;
                    // 2026-11-27(금) [AI 추천은 연한 점선, 실제 연결은 검정 실선으로 구분하는 요청]으로 선 스타일 수정
                    return <path key={targetKey(l.target.tableId,l.target.columnId)} d={`M0 ${y1} C40 ${y1} 40 ${y2} 80 ${y2}`} fill="none" className={l.decision?'am-link-line connected':'am-link-line suggested'}/>;
                  })}</svg></div>
                  <div><div className="am-operational-heading">Target · {currentTable}</div>{links.map(l=>{
                    const tk=targetKey(l.target.tableId,l.target.columnId);
                    return <div className={`am-restored-target${l.decision?' approved':' pending'}${dragSource&&dropTarget===tk?' drop-over':''}`} key={tk}
                    onDragOver={e=>{if(!dragSource||busy)return;e.preventDefault();e.dataTransfer.dropEffect='link';if(dropTarget!==tk)setDropTarget(tk);}}
                    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null)&&dropTarget===tk)setDropTarget(undefined);}}
                    onDrop={e=>{e.preventDefault();const sourceId=dragSource??e.dataTransfer.getData('text/plain');setDragSource(undefined);setDropTarget(undefined);
                      if(!sourceId||busy)return;setError('');setReview({sourceId,target:l.target,intent:'approve'});}}>
                    <button type="button" className="am-restored-target-name" disabled={busy} onClick={()=>openTarget(l)}><strong>{l.target.name}</strong><small>{l.target.dataType}{l.target.isPrimaryKey?' · PK':''} · {l.decision?.local ? '검토 완료 · 미저장' : basisLabel[l.basis]}</small></button>
                    <span className="am-restored-confidence">{l.basis === 'ai' && !l.decision ? 'AI' : '—'}</span>
                    {!l.decision && l.source && <button type="button" className="maps-local-button am-restored-small" disabled={busy} onClick={()=>openTarget(l,'reject')}>반려</button>}
                    {confirmableIds.has(l.target.columnId) && <button type="button" className="maps-local-button dark am-restored-small" disabled={busy}
                      onClick={() => confirmRecommendations(l.target.columnId)}>확정</button>}
                    <button type="button" className="maps-local-button am-restored-small" disabled={busy} onClick={()=>openTarget(l,'approve')}>{l.decision?'검토 보기':confirmableIds.has(l.target.columnId)?'근거 보기':l.source?'직접 검토':'원본 지정'}</button>
                  </div>;})}</div>
                </div>
              </div>
              {unlinked.length>0 && <button type="button" className="am-unused-source-toggle" disabled={busy} aria-expanded={showAll} onClick={()=>setShowAll(v=>!v)}><span className="am-unused-source-count">미연결 원본 <b>{unlinked.length}</b></span><span className="am-unused-source-action">{showAll?'모두 접기':'모두 펼치기'}</span></button>}
              <div className="am-unlinked-review-actions">
                <div><strong>미연결 검토</strong><p>현재 전체 Target에서 연결 후보가 없는 미검토 원본 {remaining.length}개를 일괄 확정할 수 있어요. 기존 승인과 다른 Target의 후보는 유지합니다.</p></div>
                <button type="button" className="maps-local-button dark" disabled={busy || executionBusy || !remaining.length}
                  onClick={() => setExcludeReview({key: reviewDeliveryKey(snapshot), reason: ''})}>미연결 검토 일괄확정 · {remaining.length}개</button>
              </div>
              <div className="am-operational-legend"><span className="am-legend-connected">연결한 매핑</span><span className="am-legend-suggested">AI 추천</span><span>원본 컬럼을 끌어 타겟 컬럼에 놓으면 바로 연결을 검토해요. 미연결 원본은 아래 "미연결 원본"을 펼치면 끌 수 있어요.</span><span>일괄확정된 미연결 원본은 이행 제외 초안으로 기록합니다.</span></div>
              {pending.length>0 && <button type="button" className="maps-local-button" disabled={busy} onClick={()=>openSource(pending[0].columnId)}>다음 미검토 원본 · {pending.length}개</button>}
            </section>
          </div>,
        finish: <>
        <OperationalWorkbookButton batchId={batchId} fileId={fileId} expected={serverSnapshot} disabled={busy || executionBusy || executionPreparing || !complete}
          render={(workbookButton, workbookLog) => {
            // Keep execution actions together and the export at the end.
            const renderFinish = (executionButtons: ReactNode, executionLog: ReactNode, executionStatus?: { text: string; tone: StatusTone; candidateReady: boolean; deliveryVerified: boolean; phase: 'prepare' | 'execute' }) => {
              const delivered = executionStatus?.deliveryVerified === true;
              const publishIssue = delivered && publishUncertain ? '' : publishError;
              const steps: { key: string; label: string; text: string; tone: StatusTone }[] = [
                { key: 'save', label: '매핑결과저장', tone: saveError ? 'err' : operation === 'save' ? 'run' : complete ? 'done' : allReviewed ? 'now' : 'next',
                  text: operation === 'save' ? deliveryProgress : complete ? '전체 컬럼 DB 저장 완료' : allReviewed ? '전체 검토 완료 · DB 저장 대기' : `미검토 원본 ${snapshot.scope.sources.length-decisions.length}개 · 미저장 검토 ${drafts.length}개` },
                { key: 'publish', label: '타겟모델 저장', tone: publishIssue ? 'err' : operation === 'publish' ? 'run' : delivered ? 'done' : complete ? 'now' : 'next',
                  text: operation === 'publish' ? deliveryProgress : publishIssue || (delivered ? '타겟모델 저장 이력 및 현재 판본 확인 완료 · 데이터팀 수신 별도 확인 필요' : publishedInSession ? 'OneLake 저장 완료 · 실행용 저장 이력 확인 필요' : complete ? '타겟모델 저장 필요' : '타겟모델 저장 대기 · DB 저장 필요') },
                { key: 'run', label: executionStatus?.phase === 'execute' ? '매핑엔진 실행' : '매핑엔진 실행 준비', tone: executionStatus?.tone ?? 'next', text: executionStatus?.text ?? '매핑엔진 실행 대기 · DB 저장 필요' },
              ];
              const current = busy && !operation && !recommending
                ? { label: '매핑결과 조회', text: '현재 서버 매핑 판본을 확인하는 중…', tone: 'run' as const }
                : steps.find(x => x.tone === 'run') ?? steps.find(x => x.tone === 'err') ?? steps.find(x => x.tone !== 'done') ?? steps[steps.length - 1];
              return <section className="am-mapping-finish am-finish-workflow" aria-label="매핑 결과 저장 및 실행">
              <div className="am-finish-toolbar" role="group" aria-label="매핑 저장, 실행 및 Excel 다운로드">
                <button type="button" className="maps-local-button dark" disabled={busy || executionBusy || !allReviewed || !drafts.length}
                  onClick={() => void completeReview()}>매핑결과저장</button>
                <button type="button" className="maps-local-button dark" disabled={busy || executionBusy || executionPreparing || !complete}
                  onClick={() => void publish()}>타겟모델저장</button>
                {executionButtons}
                <div className="am-finish-download">{workbookButton}</div>
              </div>
              <div className={`am-finish-bar ${current.tone}`} role="status" aria-live="polite" aria-label="저장 및 실행 상태">
                <span className="am-finish-bar-icon" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{current.tone === 'run' ? <circle className="am-finish-spinner" cx="12" cy="12" r="8" strokeDasharray="38 13" /> : <path d={current.tone === 'done' ? 'M5 12.5l4.5 4.5L19 7.5' : current.tone === 'err' ? 'M12 7v6 M12 17h.01' : 'M5 12h14 M13 6l6 6-6 6'} />}</svg>
                </span>
                <div className="am-finish-bar-text"><strong>{current.label}</strong><span>{current.text}</span></div>
                <ol className="am-finish-bar-steps" aria-label="저장 및 실행 단계">
                  {steps.map(x => <li key={x.key} className={x.tone} title={`${x.label} · ${x.text}`}><i aria-hidden="true" />{x.label}</li>)}
                </ol>
              </div>
              {/* 2026-11-27(금) [매핑엔진 실행이 성공하면 골드 적재로 가는 버튼이 나와야 한다는 요청]으로 골드 테이블 적재하러 가기 버튼 추가 */}
              {executionStatus?.candidateReady && <div className="am-finish-next" role="group" aria-label="다음 단계">
                <span>매핑엔진 실행이 끝나고 Gold 후보가 준비됐어요.</span>
                {/* 2026-11-29(일) [원본 파일을 고른 매핑에서는 골드 적재 버튼이 안 보인다는 제보]로 고른 원본 파일을 골드 화면에 넘겨 버튼을 보이도록 수정 */}
                <Link className="maps-local-button dark" to={fileId ? `${ROUTES.gold}?file=${encodeURIComponent(fileId)}` : ROUTES.gold}>골드 테이블 적재하러 가기</Link>
              </div>}
              <div className="am-finish-details">
                {workbookLog}
                <div aria-live="polite">
                  {saveError && <p role="alert">{saveError}</p>}
                  {drafts.length > 0 && <button type="button" className="am-finish-text-action" disabled={busy || executionBusy} onClick={discardDrafts}>미저장 초안 취소</button>}
                  {publishIssue && current.label !== '타겟모델 저장' && <p role="alert">{publishIssue}</p>}
                </div>
                {executionLog}
              </div>
            </section>;
            };
            return complete ? <MappingExecutionPanel key={`${batchId}:${reviewDeliveryKey(snapshot)}`}
              batchId={batchId} targetVersion={snapshot.binding.targetVersion} fileId={fileId}
              reviewKey={reviewDeliveryKey(snapshot)} deliveryRefresh={deliveryRefresh} disabled={busy} onWorkingChange={setExecutionBusy} onPreparingChange={setExecutionPreparing}
              render={renderFinish} /> : renderFinish(
                <div className="am-finish-buttons"><button type="button" className="maps-local-button dark" disabled>매핑엔진 실행 준비</button>
                  <button type="button" className="maps-local-button dark" disabled>매핑엔진 실행</button>
                  <RetryIconButton disabled onClick={() => undefined} /></div>,
                null,
              );
          }} />
        </>,
        after: <>
        {review && <Modal label="매핑 근거 및 결정" width={620} radius={8} onClose={()=>{if(!busy)setReview(undefined);}}>
          {/* 2026-11-27(금) [매핑 팝업을 사이트 스타일로 바꾸는 요청]으로 머리글과 원본→타겟 요약을 카드 형태로 수정 */}
          <div className="am-review-head"><h3>{review.intent === 'reject' ? '매핑 반려 검토' : '매핑 근거 및 결정'}</h3><button type="button" className="am-review-close" aria-label="닫기" disabled={busy} onClick={()=>setReview(undefined)}>×</button></div>
          <div className="am-review-flow"><span><small>원본</small><strong>{reviewSource?.name ?? '선택 전'}</strong></span><i aria-hidden="true">→</i><span><small>타겟</small><strong>{review.target ? review.target.name : '선택 전'}</strong>{review.target && <em>{review.target.dataType}</em>}</span></div>
          {error && <p role="alert" className="maps-local-alert">{error}</p>}
          <div className="am-operational-editor am-restored-modal-editor">
            <label>검토할 원본 컬럼<select value={review.sourceId??''} disabled={busy} onChange={e=>setReview({...review,sourceId:e.target.value||undefined})}><option value="">원본 선택</option>{snapshot.scope.sources.map(s=>{
              const d=snapshot.decisions.find(x=>x.sourceColumnId===s.columnId);return <option key={s.columnId} value={s.columnId}>{s.name} · {d?d.stale?'이전 판본':d.local?statusLabel[d.status]+' · 미저장':statusLabel[d.status]:'검토 전'}</option>;
            })}</select></label>
            {reviewSource ? <ReviewRow key={JSON.stringify([snapshot.binding.resultFingerprint,reviewSource.columnId,review.target?.tableId,review.target?.columnId])}
              source={reviewSource} snapshot={snapshot} busy={busy} preferredTarget={review.target?targetKey(review.target.tableId,review.target.columnId):undefined}
              onDecide={choice=>stageChoices([choice])}
              onUndo={id=>{
                if (drafts.some(d => d.requestId === id)) { setDrafts(previous=>previous.filter(d=>d.requestId!==id)); setReview(undefined); }
                else void perform(()=>api.undo(snapshot,id,fileId));
              }}/> : <p className="am-review-hint">원본 컬럼을 선택하면 승인, 이행 제외, 반려를 진행할 수 있어요.</p>}
          </div>
        </Modal>}
        {excludeReview && <Modal label="미연결 원본 일괄 이행 제외" width={620} radius={8} onClose={() => { if (!busy) setExcludeReview(undefined); }}>
          {/* 2026-11-27(금) [매핑 팝업을 사이트 스타일로 바꾸는 요청]으로 일괄 제외 팝업도 같은 카드 형태로 수정 */}
          <div className="am-review-head"><h3>미연결 원본 {remaining.length}개를 이행 제외로 확정할까요?</h3></div>
          <p className="am-review-hint">아래 원본은 Gold로 이행하지 않도록 EXCLUDE / NONE 초안으로 반영돼요. 전체 컬럼을 확정할 때만 DB에 저장해요.</p>
          <div className="am-review-list">{remaining.map(s => <span key={s.columnId}>{s.name}</span>)}</div>
          <label className="am-review-reason">제외 사유 (선택)<textarea value={excludeReview.reason} maxLength={500} rows={2} disabled={busy}
            onChange={e => setExcludeReview({...excludeReview, reason: e.target.value})}/></label>
          <div className="am-review-actions end">
          <button type="button" className="maps-local-button" disabled={busy} onClick={() => setExcludeReview(undefined)}>돌아가기</button>
          <button type="button" className="maps-local-button dark" disabled={busy || executionBusy || !remaining.length ||
            excludeReview.key !== reviewDeliveryKey(snapshot)} onClick={() => stageChoices(remaining.map(s => ({ action: 'exclude', sourceColumnId: s.columnId,
              operation: 'COPY', format: '', reason: excludeReview.reason, requestId: crypto.randomUUID() })))}>미연결 검토 일괄확정</button>
          </div>
        </Modal>}
        <details className="am-operational-versions">
          <summary>서버 판본 정보</summary>
          <p>결과 {snapshot.binding.resultVersion} · Target {snapshot.binding.targetVersion}</p>
        </details>
        </>,
      };
    })() : null;

  const agent = <aside className="maps-agent-panel maps-agent-mapping" aria-label="MAPSgent 매핑 근거">
    <header className="maps-agent-header">
      <span className="maps-agent-logo"><AgentIcon name="sparkle" size={17} /></span>
      <div className="maps-agent-header-title"><strong>MAPSgent</strong><span>매핑 · 현재 서버 판본 근거</span></div>
    </header>
    <div className="maps-agent-context"><span>보고 있는 대상</span><span className="maps-agent-badge">{workspace?.currentTable ?? initialTarget?.tableId ?? '타겟 확인 중'}</span></div>
    <div className="maps-agent-body">
      <div className="maps-agent-greeting"><h2>어떤 매핑을 살펴볼까요?</h2><p>{workspace ? '현재 Target의 AI 추천과 연결 근거를 확인하고 질문할 수 있어요.' : '매핑을 준비하면 현재 연결 근거와 컬럼별 추천을 확인할 수 있어요.'}</p></div>
      {workspace?.agentContent}
          <section className="maps-agent-apply" aria-label="AI 매핑 대화">
            {turns.map((turn,i) => <p key={i}><strong>{turn.role === 'user' ? '나' : 'MAPSgent'}</strong> · {turn.text}</p>)}
            {asking && <p role="status">{pendingQuestion ? '매핑 판본 확인 후 질문을 전송합니다.' : '답변 요청 중...'}</p>}
            {askError && <p role="alert">{askError}</p>}
          </section>
    </div>
        <form className="maps-agent-composer" onSubmit={event => { event.preventDefault(); void askAgent(); }}>
          <textarea aria-label="매핑 질문" value={question} maxLength={240} rows={2} disabled={asking || !api}
            placeholder="추천 근거·자료형 질문 (개인정보 및 실제 데이터 값 입력 금지)" onChange={e=>setQuestion(e.target.value)}/>
          <div className="maps-agent-composer-footer"><div><span>서버 판본 근거 · 모델 사용 여부는 응답 후 확인</span></div>
            <button type="submit" className="maps-agent-send" aria-label={asking ? '답변 생성 중' : '질문 보내기'} disabled={asking || !api || (!chatSnapshot && !busy) || !question.trim()}>↑</button></div>
        </form>
  </aside>;

  return <section className="am-operational-review" aria-label="운영 매핑 검토">
    <AgentSplitLayout storageKey="mapping" defaultAgentWidth={400} agent={agent}>
      <div aria-busy={busy}>
    {renderScopePicker?.(busy || asking || executionBusy || drafts.length > 0)}
    <div className="am-operational-actions" aria-label="매핑 화면 이동 및 조회">
      {!renderScopePicker && <button type="button" className="maps-local-button" onClick={async () => { if (!drafts.length || await confirm({ title: '이전 화면으로 이동할까요?', message: '저장하지 않은 검토가 사라져요.', confirmLabel: '이동', cancelLabel: '머무르기' })) onExit(); }} disabled={busy || asking || executionBusy}>이전</button>}
      <button type="button" className="maps-local-button" onClick={() => void perform()} disabled={busy || executionBusy || !api || drafts.length > 0}>새로고침</button>
    </div>
    {message && <p role="status">{message}</p>}
    {workspace?.finish}
    {!workspace && busy && !recommending && <section className="am-mapping-finish am-finish-workflow" aria-label="매핑 조회">
      <div className="am-finish-bar run" role="status" aria-live="polite">
        <span className="am-finish-bar-icon" aria-hidden="true">→</span>
        <div className="am-finish-bar-text"><strong>매핑결과 조회</strong><span>현재 서버 매핑 판본을 확인하는 중…</span></div>
      </div>
    </section>}
    {error && <div role="alert"><p>{error}</p>
      {!snapshot && <button type="button" className="maps-local-button dark" disabled={busy}
        onClick={() => void perform(undefined, true)}>매핑 후보 다시 준비</button>}
    </div>}
    {workspace?.before}
      {recommending ? <section className="am-operational-graph" aria-label="컬럼 연결 검토" aria-busy="true">
        <div className="am-unified-graph-heading"><h3>컬럼 연결 검토</h3></div>
        <WaitingCard ring minHeight={240} title="AI가 추천 중입니다..." />
      </section> : workspace?.editor ?? <section className="am-operational-graph" aria-label="컬럼 연결 검토">
        <div className="am-unified-graph-heading"><h3>컬럼 연결 검토</h3></div>
        {!busy && <p role="status">{error ? '매핑 후보를 다시 준비해 주세요.' : '매핑 후보를 확인할 수 없어요.'}</p>}
      </section>}
      {workspace?.after}
      </div>
    </AgentSplitLayout>
  </section>;
}

function ReviewRow({ source, snapshot, busy, preferredTarget, onDecide, onUndo }: {
  source: ReviewSource; snapshot: OperationalReview; busy: boolean; preferredTarget?: string;
  onDecide: (choice: ReviewChoice) => void; onUndo: (id: string) => void;
}) {
  const candidates = snapshot.scope.candidates.filter(c => c.sourceColumnId === source.columnId);
  const candidateKeys = [...new Set(candidates.map(c => targetKey(c.targetTableId, c.targetColumnId)))];
  const [selected, setSelected] = useState(preferredTarget ?? (candidateKeys.length === 1 ? candidateKeys[0] : ''));
  const [operation, setOperation] = useState<ReviewChoice['operation'] | ''>('');
  const [format, setFormat] = useState('');
  const [reason, setReason] = useState('');
  const decision = snapshot.decisions.find(d => d.sourceColumnId === source.columnId);
  const target = snapshot.scope.targets.find(t => targetKey(t.tableId, t.columnId) === selected);
  const copyBlocked = target ? !allowsIdentity(target.dataType) : false;
  const parser = target ? dateParser(target.dataType) : undefined;
  const selectedOperation = operation || (copyBlocked ? '' : 'COPY');
  const occupied = target && snapshot.decisions.some(d => d.status === 'approved' &&
    d.targetTableId === target.tableId && d.targetColumnId === target.columnId);
  const [validation, setValidation] = useState('');
  const savedTarget = decision && snapshot.scope.targets.find(t => t.tableId === decision.targetTableId && t.columnId === decision.targetColumnId);

  function decide(action: ReviewChoice['action']) {
    try {
      if (action === 'approve' && !target) throw new Error('매핑할 Target 컬럼을 선택해 주세요.');
      if (action === 'approve' && !selectedOperation) throw new Error('변환 방식을 선택해 주세요.');
      const choice = { action, sourceColumnId: source.columnId, target, operation: selectedOperation || 'COPY',
        format, reason, requestId: crypto.randomUUID() } satisfies ReviewChoice;
      buildReviewDecision(snapshot, choice);
      setValidation('');
      onDecide(choice);
    } catch (e) {
      setValidation(e instanceof Error ? e.message : '검토 내용을 확인해 주세요.');
    }
  }

  return <article className="am-review-row">
    <div className="am-review-source"><strong>{source.name}</strong><small>{source.sourceDataType} · 추론 {source.inferredType ?? '미확인'}</small></div>
    {decision ? <div className="am-review-decided">
      <span>{statusLabel[decision.status]}{decision.local ? ' · 미저장' : ''}{savedTarget && decision.status === 'approved' ? ' · ' + savedTarget.tableId + '.' + savedTarget.name : ''}</span>
      {decision.stale && <strong>이전 판본 · 되돌림 필요</strong>}
      <button type="button" className="maps-local-button" disabled={busy} onClick={() => onUndo(decision.decisionId)}>되돌리기</button>
    </div> : <>
      <p className="am-review-candidates">추천 후보: {candidates.length ? candidates.map(c => {
        const t = snapshot.scope.targets.find(item => item.tableId === c.targetTableId && item.columnId === c.targetColumnId);
        return (t?.tableId ?? c.targetTableId) + '.' + (t?.name ?? c.targetColumnId) + ' (' + (c.kind === 'ai' ? 'AI' : '규칙') + ')';
      }).join(' · ') : '없음 · 직접 검토 필요'}</p>
      {candidates.filter(c=>c.reason).map(c=><p key={targetKey(c.targetTableId,c.targetColumnId)}><small>AI 근거: {c.reason}</small></p>)}
      <div className="am-operational-fields">
        <label>Target 컬럼
          <select value={selected} disabled={busy}
            onChange={e => { setSelected(e.target.value); setOperation(''); setFormat(''); }}>
            <option value="">선택</option>
            {snapshot.scope.targets.map(t => <option key={targetKey(t.tableId, t.columnId)} value={targetKey(t.tableId, t.columnId)}
              disabled={snapshot.decisions.some(d => d.status === 'approved' && d.targetTableId === t.tableId && d.targetColumnId === t.columnId)}>
              {t.tableId}.{t.name} ({t.dataType}{t.isPrimaryKey ? ', PK' : ''})
            </option>)}
          </select>
        </label>
        <label>변환 방식
          <select value={selectedOperation} disabled={busy}
            onChange={e => { setOperation(e.target.value as ReviewChoice['operation'] | ''); setFormat(''); }}>
            <option value="" disabled>변환 방식 선택</option>
            <option value="COPY" disabled={copyBlocked}>COPY · 문자열 복사</option>
            {parser && <>
              <option value={parser}>{parser === 'parse_date' ? '날짜 형식 파싱' : '일시 형식 파싱'}</option>
              <option value={`${parser}_unresolved`}>원본 형식 미확정</option>
            </>}
            {copyBlocked && !parser && <option value="unresolved">변환 미확정</option>}
          </select>
        </label>
        {parser && selectedOperation === parser && <label>원본 형식
          <input value={format} maxLength={40}
            placeholder="예: yyyyMMdd" disabled={busy} onChange={e => setFormat(e.target.value)} />
        </label>}
        {parser && selectedOperation === `${parser}_unresolved` &&
          <p><small>연결 검토만 기록하고 변환 형식은 미확정으로 전달합니다.</small></p>}
        {copyBlocked && !parser &&
          <p><small>이 타겟 자료형은 변환 미확정으로 전달할 수 있습니다.</small></p>}
      </div>
      <label className="am-review-reason">검토 사유 (선택)
        <textarea value={reason} maxLength={500} rows={2}
          disabled={busy} placeholder="필요한 경우 선택 또는 제외·반려 근거를 입력해 주세요." onChange={e => { setReason(e.target.value); setValidation(''); }} />
        <small>사유를 입력하지 않아도 검토를 확정할 수 있습니다.</small>
      </label>
      <p><small>COPY는 검토된 이행 의도이며 실제 엔진 자료형 호환성을 보장하지 않습니다. 지원되지 않는 변환은 반려 후 추가 검토해 주세요.</small></p>
      {validation && <p role="alert" className="maps-local-alert">{validation}</p>}
      {occupied && <p role="status">이미 다른 원본이 승인한 Target입니다. 기존 결정을 확인하세요.</p>}
      <div className="am-review-actions">
        <button type="button" className="maps-local-button dark" disabled={busy}
          onClick={() => decide('approve')}>매핑 승인</button>
        <button type="button" className="maps-local-button" disabled={busy} onClick={() => decide('exclude')}>이행 제외 승인</button>
        <button type="button" className="maps-local-button" disabled={busy} onClick={() => decide('reject')}>반려</button>
      </div>
    </>}
  </article>;
}
