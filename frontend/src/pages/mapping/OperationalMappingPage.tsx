// 2026-11-04(수) [화면설계서 SCR-009 구현]으로 AI 매핑 화면(브리핑 · 연결선 · 승인 반려 · 근거 팝업 · 매핑 도우미) 추가
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { EmptyStage, INBOX_ICON } from '../../components/EmptyStage';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { ViewerBanner } from '../../components/ViewerBanner';
import { useDataProvider } from '../../data/DataProviderContext';
import type { HelperReply, MappingEvidence, MappingResult, MappingTable, MappingTarget } from '../../data/types';
import { StageFrame } from '../../layout/StageFrame';
import { stageSteps } from '../../layout/stageSteps';
import { useSession } from '../../session/SessionContext';
import { MappingLedgerReviewPanel } from './MappingLedgerReviewPanel';
import { getSelectedBatch, setSelectedBatch, useSelectedBatch } from '../../session/selectedBatch';
import type { CustomerTargetInventory, CustomerTargetRow } from '../../data/targetConfirm';
import { activeCustomerMappingTargets, chooseCustomerMappingTarget, customerMappingTargetKey, mappingSourceLabel } from './customerMappingTargets';
import { MappingReadinessPanel } from './MappingReadinessPanel';
import { SourceJoinPanel } from './SourceJoinPanel';
import { useDirectCsvSession } from '../ai/DirectCsvSession';
import { AgentSplitLayout } from '../../components/AgentSplitLayout';
import { PageHeading } from '../aiLocal/DevTargetLayout';
import { AgentIcon } from '../aiLocal/AgentIcons';
import '../aiLocal/aiLocal.css';
import './mappingWebPreview.css';
import { useConfirm } from '../../components/Confirm';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const ROW = 60; // 카드 높이 50 + 간격 10 (연결선 좌표 계산에 쓴다)
const HEAD = 26; // 열 제목 높이 18 + 여백 8
const LINE_W = 220;
/** 확인 필요 기준 · 가중치는 목업용 가정값이라 설정으로 뺀다 (설계서 미결 11 · 12번) */
const SURE_THRESHOLD = 0.85;

const word = (c: number) => (c >= SURE_THRESHOLD ? '높음' : c >= 0.6 ? '보통' : '낮음');
const bars = (c: number) => Math.max(1, Math.round(c * 4));

/** SCR-009 AI 매핑 (관리자 결정 · 조회자 보기) */
function sourceBindingKey(row: CustomerTargetRow): string | undefined {
  if (row.sourceScope === 'unknown' || !row.sourceFiles.length) return undefined;
  return JSON.stringify([row.batchId, row.sourceFiles.map(file => file.fileId).sort()]);
}

export function OperationalMappingPage() {
  const confirm = useConfirm();
  const location = useLocation();
  const provider = useDataProvider();
  const { session } = useSession();
  const batch = useSelectedBatch();
  const batchId = batch?.id;
  const companyId = batch?.companyId;
  const { drafts } = useDirectCsvSession();
  const [enteredBatch, setEnteredBatch] = useState<string>();
  const targetApi = provider.targetConfirm;
  const useInventory = session?.role === 'admin' && !!provider.operationalMappingReview && !!targetApi;
  const [inventory, setInventory] = useState<{ companyId: string; session: typeof session; value: CustomerTargetInventory }>();
  const [inventoryBusy, setInventoryBusy] = useState(false);
  const [inventoryError, setInventoryError] = useState('');
  const [selectionError, setSelectionError] = useState('');
  const [inventoryRefresh, setInventoryRefresh] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string>();
  const [autoEntryKey, setAutoEntryKey] = useState<string>();
  const [sourceFilterKey, setSourceFilterKey] = useState<string>();
  const [enteredTarget, setEnteredTarget] = useState<CustomerTargetRow>();
  const [enteredInventory, setEnteredInventory] = useState<CustomerTargetRow[]>([]);
  const [selectionBusy, setSelectionBusy] = useState(false);
  const visibleInventory = inventory?.companyId === companyId && inventory?.session === session ? inventory?.value : undefined;
  const rows = activeCustomerMappingTargets(visibleInventory?.tables ?? []);
  const saved = location.state as { targetBatchId?: string; targetRevision?: string } | null;
  const savedRow = saved?.targetBatchId === batchId ? rows.find(row => row.batchId === batchId && row.revision === saved?.targetRevision) : undefined;
  const selectedTarget = chooseCustomerMappingTarget(rows, batchId, selectedKey ?? (savedRow && customerMappingTargetKey(savedRow)));
  const selectedMulti = selectedTarget?.mappingMode === 'join' ||
    (selectedTarget?.mappingMode === undefined && selectedTarget?.sourceScope === 'table' && selectedTarget.sourceFiles.length > 1);
  const current = useRef({ session, companyId, batchId, selectedKey, provider });
  current.current = { session, companyId, batchId, selectedKey, provider };
  const entryRequest = useRef<AbortController>();
  useEffect(() => {
    setSelectedKey(undefined);
    setSourceFilterKey(undefined);
    setEnteredBatch(undefined);
    setAutoEntryKey(undefined);
    setSelectionError('');
    setEnteredTarget(undefined);
    setEnteredInventory([]);
  }, [companyId, session, provider]);
  useEffect(() => {
    return () => entryRequest.current?.abort();
  }, [companyId, batchId, session, provider]);
  useEffect(() => {
    setInventory(undefined);
    setInventoryError('');
    if (!useInventory || !targetApi || !companyId) {
      setInventoryBusy(false); return;
    }
    const controller = new AbortController();
    setInventoryBusy(true);
    targetApi.listCustomerTables(companyId, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      if (value.companyId !== companyId) throw new Error('회원사 타겟 목록의 범위를 확인할 수 없어요.');
      setInventory({ companyId, session, value });
    }).catch(error => {
      if (!controller.signal.aborted) setInventoryError(error instanceof Error ? error.message : '타겟 목록을 읽지 못했어요.');
    }).finally(() => { if (!controller.signal.aborted) setInventoryBusy(false); });
    return () => controller.abort();
  }, [useInventory, targetApi, companyId, session, inventoryRefresh]);

  async function selectCustomerTarget(key: string) {
    const row = rows.find(item => customerMappingTargetKey(item) === key);
    if (!row || !batch || selectionBusy || inventoryBusy) return;
    // 2026-11-27(금) [브라우저 기본 확인 창이 우리 화면과 어울리지 않아서] 확인 창을 사이트 안 팝업으로 수정
    if (row.batchId !== batch.id && drafts.length &&
        !(await confirm({ title: '다른 배치로 이동할까요?', message: '다른 배치로 이동하면 현재 세션 설계 초안이 사라질 수 있어요.', confirmLabel: '이동', cancelLabel: '머무르기' }))) return;
    if (selectedTarget && customerMappingTargetKey(selectedTarget) === key && enteredBatch === batch.id) return;
    setEnteredBatch(undefined);
    setEnteredTarget(undefined);
    setEnteredInventory([]);
    setSourceFilterKey(undefined);
    setSelectionError('');
    setSelectedKey(key);
    setAutoEntryKey(key);
    if (row.batchId !== batch.id)
      setSelectedBatch({ id: row.batchId, runId: row.runId, companyId: batch.companyId, company: batch.company });
  }

  const sourceGroups = new Map<string, CustomerTargetRow[]>();
  for (const row of rows) {
    const key = sourceBindingKey(row);
    if (key) sourceGroups.set(key, [...(sourceGroups.get(key) ?? []), row]);
  }

  async function selectCustomerSource(key: string) {
    const matches = sourceGroups.get(key);
    if (!matches?.length || !batch || selectionBusy || inventoryBusy) return;
    if (selectedTarget && sourceBindingKey(selectedTarget) === key) return;
    if (matches.length === 1) {
      await selectCustomerTarget(customerMappingTargetKey(matches[0]));
      return;
    }
    const row = matches[0];
    // 2026-11-27(금) [브라우저 기본 확인 창이 우리 화면과 어울리지 않아서] 확인 창을 사이트 안 팝업으로 수정
    if (row.batchId !== batch.id && drafts.length &&
        !(await confirm({ title: '다른 배치로 이동할까요?', message: '다른 배치로 이동하면 현재 세션 설계 초안이 사라질 수 있어요.', confirmLabel: '이동', cancelLabel: '머무르기' }))) return;
    setEnteredBatch(undefined);
    setEnteredTarget(undefined);
    setEnteredInventory([]);
    setSelectionError('');
    setSelectedKey('');
    setAutoEntryKey(undefined);
    setSourceFilterKey(key);
    if (row.batchId !== batch.id)
      setSelectedBatch({ id: row.batchId, runId: row.runId, companyId: batch.companyId, company: batch.company });
  }

  async function enterOperationalMapping(id: string) {
    if (!useInventory) { setEnteredBatch(id); return; }
    if (!targetApi || !companyId || !selectedTarget || selectedTarget.batchId !== id ||
        current.current.selectedKey !== selectedKey || current.current.batchId !== id ||
        inventoryBusy || selectionBusy || entryRequest.current) return;
    const expected = customerMappingTargetKey(selectedTarget);
    const scope = current.current;
    const controller = new AbortController();
    entryRequest.current = controller;
    setSelectionBusy(true);
    setSelectionError('');
    try {
      const latest = await targetApi.listCustomerTables(companyId, controller.signal);
      const now = current.current;
      if (controller.signal.aborted || getSelectedBatch()?.id !== id ||
          now.companyId !== companyId || now.session !== scope.session || now.provider !== scope.provider ||
          now.selectedKey !== scope.selectedKey) return;
      if (latest.companyId !== companyId) throw new Error('회원사 타겟 목록의 범위를 확인할 수 없어요.');
      setInventory({ companyId, session, value: latest });
      const row = chooseCustomerMappingTarget(latest.tables, id, expected);
      if (!row) {
        setSelectionError('타겟이 삭제되었거나 판본이 변경됐어요. 새 목록에서 다시 선택해 주세요.');
        setSelectedKey(expected);
        return;
      }
      await targetApi.selectRevision(id, row.revision, controller.signal);
      const selected = await targetApi.get(id, controller.signal);
      const after = current.current;
      if (controller.signal.aborted || getSelectedBatch()?.id !== id || after.companyId !== companyId ||
          after.session !== scope.session || after.provider !== scope.provider || after.selectedKey !== scope.selectedKey) return;
      if (selected.state !== 'confirmed' || selected.revision !== row.revision)
        throw new Error('선택한 타겟 판본을 서버에서 확인하지 못했어요.');
      setEnteredTarget(row);
      setEnteredInventory(activeCustomerMappingTargets(latest.tables).filter(item => item.batchId === id && item.revision === row.revision));
      setEnteredBatch(id);
    } catch (error) {
      if (!controller.signal.aborted) setSelectionError(error instanceof Error ? error.message : '타겟을 다시 확인하지 못했어요.');
    } finally {
      if (entryRequest.current === controller) {
        entryRequest.current = undefined;
        setSelectionBusy(false);
      }
    }
  }

  function exitOperationalMapping() {
    setAutoEntryKey(undefined);
    setEnteredBatch(undefined);
    setEnteredTarget(undefined);
    setEnteredInventory([]);
    setInventoryRefresh(value => value + 1);
  }

  useEffect(() => {
    setEnteredBatch(undefined);
  }, [batchId, provider]);
  if (useInventory) {
    const reviewing = !!batchId && enteredBatch === batchId && !!enteredTarget &&
      !!selectedTarget && customerMappingTargetKey(enteredTarget) === customerMappingTargetKey(selectedTarget);
    const renderScopePicker = (reviewBlocked: boolean, sourcePicker?: ReactNode) => {
      const blocked = inventoryBusy || selectionBusy || reviewBlocked;
      const targets = sourceFilterKey ? rows.filter(row => sourceBindingKey(row) === sourceFilterKey) : rows;
      const independentFiles = selectedTarget?.mappingMode === 'independent' &&
        selectedTarget.sourceScope === 'table' && selectedTarget.sourceFiles.length === 2
        ? selectedTarget.sourceFiles : undefined;
      return <section className="maps-local-card am-unified-scope" aria-label="매핑 대상 선택">
        <div className="am-unified-fields">
          <label>회원사<strong className="am-unified-company">{batch?.company ?? '회원사 선택 필요'}</strong></label>
          <label>매핑할 타겟 테이블
            <select aria-label="매핑할 타겟 테이블" value={selectedTarget ? customerMappingTargetKey(selectedTarget) : ''}
              disabled={blocked || !targets.length} onChange={event => selectCustomerTarget(event.target.value)}>
              <option value="" disabled>타겟 테이블 선택</option>
              {targets.map(row => <option key={customerMappingTargetKey(row)} value={customerMappingTargetKey(row)}>
                {row.name} · {row.tableId} · {row.runId} · {row.revision.slice(-8)}
              </option>)}
            </select>
          </label>
          <label>매핑할 고객 원본
            {sourcePicker ?? (independentFiles ? <select aria-label="매핑할 고객 원본" value={independentFiles[0].fileId} disabled>
              {independentFiles.map(file => <option key={file.fileId} value={file.fileId}>{file.name}</option>)}
            </select> : <select aria-label="매핑할 고객 원본" value={(selectedTarget && sourceBindingKey(selectedTarget)) || sourceFilterKey || ''}
              disabled={blocked || !sourceGroups.size} onChange={event => selectCustomerSource(event.target.value)}>
              <option value="" disabled>{selectedTarget ? 'Source 연결 확인 필요' : '고객 원본 선택'}</option>
              {[...sourceGroups].map(([key, matches]) => <option key={key} value={key}>
                {mappingSourceLabel(matches[0])} · {matches[0].runId}
              </option>)}
            </select>)}
          </label>
        </div>
        <div className="am-unified-scope-footer">
          <span>{reviewBlocked ? '현재 작업 완료 또는 미저장 검토 취소 후 대상을 변경할 수 있어요.' :
            '서버에 확정된 타겟과 연결된 원본만 선택할 수 있어요.'}</span>
          <button type="button" className="maps-local-button" disabled={blocked || !companyId}
            onClick={() => { exitOperationalMapping(); }}>타겟 목록 새로고침</button>
          {sourceFilterKey && <button type="button" className="maps-local-button" disabled={blocked}
            onClick={() => setSourceFilterKey(undefined)}>전체 타겟 보기</button>}
        </div>
        {inventoryBusy && <p role="status">서버 확정 타겟 목록 조회 중…</p>}
        {inventoryError && <p role="alert">{inventoryError}</p>}
        {selectionError && <p role="alert">{selectionError}</p>}
        {visibleInventory && visibleInventory.unavailableBatchCount > 0 && <p role="alert">일부 배치의 타겟을 확인하지 못했어요.</p>}
        {visibleInventory && !rows.length && visibleInventory.unavailableBatchCount === 0 && <p>매핑할 활성 확정 타겟이 없습니다.</p>}
      </section>;
    };
    return <MappingReadinessPanel compact onEnter={id => void enterOperationalMapping(id)} targetVersion={selectedTarget?.revision}
      autoEnterKey={!reviewing && selectedTarget && customerMappingTargetKey(selectedTarget) === autoEntryKey ? autoEntryKey : undefined}
      entryBlocked={reviewing || !selectedTarget || inventoryBusy || selectionBusy}
      renderCompact={(status, actions) => <main className="maps-local-page maps-unified-mapping">
      <PageHeading title="AI 매핑" right={status} />
      {reviewing && batchId && enteredTarget ? <MappingLedgerReviewPanel
        key={customerMappingTargetKey(enteredTarget)} batchId={batchId} initialTarget={enteredTarget}
        inventoryRows={enteredInventory} onExit={exitOperationalMapping} renderScopePicker={renderScopePicker} /> : <>
        {renderScopePicker(false)}
        <AgentSplitLayout storageKey="mapping" defaultAgentWidth={400} agent={<aside className="maps-agent-panel" aria-label="MAPSgent 매핑 근거">
          <header className="maps-agent-header"><span className="maps-agent-logo"><AgentIcon name="sparkle" size={17} /></span>
            <div className="maps-agent-header-title"><strong>MAPSgent</strong><span>매핑 · 서버 근거</span></div>
          </header>
          <div className="maps-agent-body"><div className="maps-agent-greeting"><h2>어떤 매핑을 살펴볼까요?</h2>
            <p>확정된 매핑 판본을 준비하면 연결 근거를 질문할 수 있어요.</p></div></div>
          <div className="maps-agent-composer"><textarea aria-label="매핑 질문" rows={2} disabled placeholder="매핑 대상을 먼저 준비해 주세요." /></div>
        </aside>}>
        {targetApi && selectedMulti && selectedTarget && selectedTarget.batchId === batchId &&
          <SourceJoinPanel key={customerMappingTargetKey(selectedTarget)}
            api={targetApi} batchId={selectedTarget.batchId} revision={selectedTarget.revision} onSaved={revision => {
              setSelectedKey(customerMappingTargetKey({ ...selectedTarget, revision }));
              setInventoryRefresh(value => value + 1);
            }} />}
        {!selectedMulti && <>
          <section className="maps-local-card" aria-label="컬럼 연결 검토">
            <h3>컬럼 연결 검토</h3>
            {actions}
            <div className="maps-local-target-empty"><span className="maps-local-target-empty-icon"><AgentIcon name="table" size={26} /></span>
              <strong>아직 매핑 후보가 없어요</strong><p>확정된 타겟과 고객 원본을 선택해 매핑을 준비하세요.</p></div>
          </section>
        </>}
        </AgentSplitLayout>
      </>}
    </main>} />;
  }
  if (batchId && enteredBatch === batchId) {
    if (session?.role === 'admin' && provider.operationalMappingReview)
      return <StageFrame steps={stageSteps(5)} current={5} kicker="4단계 · AI 추천" chip="매핑 검토" title="AI 매핑">
        <MappingLedgerReviewPanel key={batchId} batchId={batchId} initialTarget={enteredTarget}
          inventoryRows={enteredInventory} onExit={exitOperationalMapping} />
      </StageFrame>;
    return <MappingReview key={batchId} />;
  }
  const uncheckedSteps = stageSteps(0).map((step, index) => ({
    title: step.title, state: index === 5 ? 'now' as const : 'next' as const,
  }));
  // 2026-11-23(월) [단계 막대가 5단계로 합쳐져서] 단계 번호를 데이터 준비 기준으로 수정
  return <div className="maps-mapping-gate">
    <StageFrame steps={uncheckedSteps} current={5} kicker="4단계 · 수동" chip="진입 전" title="AI 매핑">
      <MappingReadinessPanel targetVersion={selectedTarget?.revision}
        onEnter={id => void enterOperationalMapping(id)}
        autoEnterKey={useInventory && selectedTarget && customerMappingTargetKey(selectedTarget) === autoEntryKey ? autoEntryKey : undefined}
        entryBlocked={useInventory && (!selectedTarget || inventoryBusy || selectionBusy)}
      />
    </StageFrame>
  </div>;
}

function MappingReview() {
  const provider = useDataProvider();
  const toast = useToast();
  const { session } = useSession();
  const [result, setResult] = useState<MappingResult | null | undefined>(undefined);
  const [tableId, setTableId] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<MappingEvidence | null>(null);
  const [helperOpen, setHelperOpen] = useState(false);
  const [showAllNeed, setShowAllNeed] = useState(false);

  const load = () => provider.getMapping().then(setResult);
  useEffect(() => {
    let alive = true;
    provider.getMapping().then((r) => alive && setResult(r));
    return () => {
      alive = false;
    };
  }, [provider]);

  const viewer = session?.role === 'viewer';
  const canDecide = !viewer && !!provider.decideMapping;
  const tables = result?.tables ?? [];
  const table: MappingTable | undefined = tables.find((t) => t.id === tableId) ?? tables[0];

  const all = useMemo(() => tables.flatMap((t) => t.targets.map((g) => ({ t, g }))), [tables]);
  const need = all.filter(({ g }) => g.needsReview && g.decision === 'pending');
  const done = all.filter(({ g }) => g.decision !== 'pending').length;
  const sureLeft = all.filter(({ g }) => !g.needsReview && g.decision === 'pending').length;

  async function changeMapping(write: () => Promise<unknown>, onSaved: () => void) {
    try {
      await write();
      await load();
      onSaved();
    } catch (error) {
      toast.show(error instanceof Error && error.message.includes('"AI_MAPPING_AUTHORITY_REQUIRED"')
        ? '현재 배치의 표준화 확정, Target 전체 확정, DQ 판본을 검증한 뒤 매핑을 변경할 수 있어요.'
        : '매핑 변경을 완료하지 못했어요. 연결 상태를 확인해 주세요.');
    }
  }

  const decide = async (g: MappingTarget, d: 'approve' | 'reject') => {
    if (viewer) return toast.show('조회 권한으로는 할 수 없어요');
    if (!provider.decideMapping) return;
    const write = provider.decideMapping;
    await changeMapping(() => write(g.id, d),
      () => toast.show(d === 'approve' ? `${g.koName} 승인했어요` : `${g.koName} 반려했어요`));
  };

  const openEvidence = async (g: MappingTarget) => {
    if (provider.getMappingEvidence) setEvidence(await provider.getMappingEvidence(g.id));
  };

  return (
    // 2026-11-23(월) [단계 막대가 5단계로 합쳐져서] 단계 번호를 데이터 준비 기준으로 수정
    <StageFrame steps={stageSteps(5)} current={5} kicker="4단계 · 수동" chip="지금 할 일" title="AI 매핑">
      {result === undefined ? null : result === null || !table ? (
        // 2026-11-18(수) [용어를 회원사로 통일하고 선택한 회원사 기준으로 안내]하려고 빈 화면 안내 문구 수정
        <EmptyStage icon={INBOX_ICON} title="아직 받은 데이터가 없어요" description="처리할 회원사를 선택하고 적재 확인을 마치면, 이 화면에 결과가 표시돼요." />
      ) : (
        <>
          {viewer && <ViewerBanner />}
          <div style={{ display: 'grid', gridTemplateColumns: helperOpen ? 'minmax(0, 1fr) 340px' : 'minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
            <div style={{ minWidth: 0 }}>
              <section className="am-brief" aria-label="AI 브리핑" style={{ background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', borderRadius: 20, padding: '24px 26px', marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16 }}>
                  <span style={{ flex: 'none', width: 44, height: 44, borderRadius: 12, background: 'rgba(var(--paper-rgb),.14)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z M19 3v4 M21 5h-4" /></svg>
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, color: 'var(--fA1A1A6)' }}>AI 추천 · 승인과 반려는 담당자가 해요 · 표준 테이블 {tables.length}개 · 컬럼 {all.length}개</div>
                    <h2 style={{ margin: '2px 0 0', fontSize: 22, fontWeight: 600, letterSpacing: -0.3 }}>{need.length > 0 ? `사람이 봐야 할 컬럼이 ${need.length}개 있어요` : '모든 컬럼을 확인했어요'}</h2>
                    <div style={{ fontSize: 14, color: 'var(--fA1A1A6)', marginTop: 4 }}>표준화 확정, Target 전체 확정, 현재 원본 판본의 DQ 통과를 서버에서 확인한 뒤 매핑을 변경할 수 있어요.</div>
                  </div>
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flex: 'none' }}>
                    <button type="button" aria-pressed={helperOpen} onClick={() => setHelperOpen((v) => !v)} style={{ font: 'inherit', border: 0, minHeight: 40, padding: '0 14px', borderRadius: 11, background: 'rgba(var(--paper-rgb),.14)', color: 'var(--fFFFFFF)', fontSize: 14, fontWeight: 500, cursor: 'pointer' }}>매핑 도우미</button>
                    <button type="button" className="am-bbtn" disabled={!canDecide || !provider.approveSureMappings || sureLeft === 0} onClick={() => {
                      const write = provider.approveSureMappings;
                      if (write) void changeMapping(() => write('all', table.id), () => toast.show(`컬럼 ${sureLeft}개를 승인했어요`));
                    }} style={{ font: 'inherit', border: 0, minHeight: 40, padding: '0 16px', borderRadius: 11, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', fontSize: 14, fontWeight: 500, cursor: canDecide ? 'pointer' : 'not-allowed', opacity: canDecide && sureLeft ? 1 : 0.5 }}>
                      {sureLeft}개 승인
                    </button>
                  </div>
                </div>
                {need.length > 0 && (
                  <div style={{ marginTop: 18, borderTop: '1px solid rgba(255,255,255,.14)' }}>
                    {need.slice(0, showAllNeed ? need.length : 5).map(({ t, g }, i) => (
                      <button key={g.id} type="button" onClick={() => { setTableId(t.id); setHover(g.id); }} style={{ font: 'inherit', width: '100%', display: 'grid', gridTemplateColumns: '26px minmax(0, 230px) minmax(0, 1fr) 16px', gap: 12, alignItems: 'center', border: 0, borderBottom: '1px solid rgba(255,255,255,.14)', background: 'none', color: 'var(--fFFFFFF)', textAlign: 'left', padding: '11px 4px', cursor: 'pointer', fontSize: 14 }}>
                        <span style={{ width: 22, height: 22, borderRadius: 11, border: '1px solid var(--fA1A1A6)', fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
                        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>
                          {g.koName}
                          <span style={{ display: 'block', fontSize: 12, fontWeight: 400, color: 'var(--fA1A1A6)' }}>{t.name} · <span style={{ fontFamily: mono }}>{g.code}</span></span>
                        </span>
                        <span style={{ color: 'var(--fA1A1A6)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.reviewReason}</span>
                        <span aria-hidden="true" style={{ color: 'var(--fA1A1A6)' }}>›</span>
                      </button>
                    ))}
                    {need.length > 5 && !showAllNeed && (
                      <button type="button" onClick={() => setShowAllNeed(true)} style={{ font: 'inherit', border: 0, background: 'none', color: 'var(--fA1A1A6)', fontSize: 14, padding: '11px 42px', cursor: 'pointer' }}>나머지 {need.length - 5}개 더 보기</button>
                    )}
                  </div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 16, fontSize: 13, color: 'var(--fA1A1A6)' }}>
                  <span>결정 {done} / {all.length}</span>
                  <span style={{ flex: 1, height: 6, borderRadius: 3, background: 'rgba(var(--paper-rgb),.14)', overflow: 'hidden' }}>
                    <span className="am-bfill" style={{ display: 'block', height: '100%', width: `${all.length ? (done / all.length) * 100 : 0}%`, background: 'var(--bFFFFFF)', transition: 'width .3s' }} />
                  </span>
                </div>
              </section>

              <section aria-label="컬럼 매핑" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '18px 24px 22px' }}>
                <div role="tablist" aria-label="테이블" style={{ display: 'flex', gap: 6, overflowX: 'auto' }}>
                  {tables.map((x) => {
                    const on = x.id === table.id;
                    const left = x.targets.filter((g) => g.needsReview && g.decision === 'pending').length;
                    return (
                      <button key={x.id} type="button" role="tab" aria-selected={on} onClick={() => setTableId(x.id)} style={{ font: 'inherit', flex: 'none', border: `1px solid ${on ? 'var(--f1D1D1F)' : 'var(--fE5E5EA)'}`, background: on ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)', color: on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', borderRadius: 999, minHeight: 34, padding: '0 14px', fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                        {x.name}
                        <span style={{ fontSize: 11, fontWeight: 700, padding: '1px 6px', borderRadius: 999, background: on ? 'rgba(255,255,255,.2)' : 'var(--bF2F2F4)', color: on ? 'var(--fFFFFFF)' : 'var(--f3A3A3C)' }}>{left > 0 ? `확인 ${left}` : '✓'}</span>
                      </button>
                    );
                  })}
                </div>
                <div style={{ margin: '20px 0 16px' }}>
                  <div style={{ fontSize: 16, fontWeight: 600 }}>{table.name} 매핑</div>
                  <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>표준 테이블 {table.standardName} · 확인 필요 {table.targets.filter((g) => g.needsReview && g.decision === 'pending').length}개 · 결정 {table.targets.filter((g) => g.decision !== 'pending').length} / {table.targets.length}</div>
                </div>
                <Stage table={table} hover={hover} setHover={setHover} canDecide={canDecide} onDecide={decide} onOpen={openEvidence} />
                <div style={{ display: 'flex', gap: 18, marginTop: 6, fontSize: 12, color: 'var(--f6E6E73)' }}>
                  <span>━ 승인함</span><span>─ 결정 전</span><span>┄ 확인 필요</span><span>카드에 마우스를 올리면 연결된 원본이 보여요</span>
                </div>
              </section>
            </div>
            {helperOpen && <HelperPanel table={table} onClose={() => setHelperOpen(false)} />}
          </div>
          {evidence && (
            <Modal label="매핑 근거" width={640} onClose={() => setEvidence(null)}>
              <EvidenceBody ev={evidence} onClose={() => setEvidence(null)} canDecide={canDecide} onDecide={async (d) => {
                const write = provider.decideMapping;
                if (write) await changeMapping(() => write(evidence.targetId, d), () => setEvidence(null));
              }} />
            </Modal>
          )}
        </>
      )}
    </StageFrame>
  );
}

type GraphTable = Omit<MappingTable, 'targets'> & {
  targets: Array<Omit<MappingTarget, 'confidence'> & { confidence: number | null }>;
};

export function ReadOnlyMappingGraph({ table }: { table: GraphTable }) {
  const [hover, setHover] = useState<string | null>(null);
  return <Stage table={table} hover={hover} setHover={setHover} canDecide={false} />;
}

function Stage({ table, hover, setHover, canDecide, onDecide, onOpen }: { table: GraphTable; hover: string | null; setHover: (id: string | null) => void; canDecide: boolean; onDecide?: (g: MappingTarget, d: 'approve' | 'reject') => void; onOpen?: (g: MappingTarget) => void }) {
  const srcIndex = (name: string | null) => table.sourceColumns.findIndex((c) => c.name === name);
  const h = Math.max(table.sourceColumns.length, table.targets.length) * ROW;
  const hoverTarget = table.targets.find((g) => g.id === hover);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `minmax(0, 1fr) ${LINE_W}px minmax(0, 1.6fr)`, alignItems: 'start' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 12, color: 'var(--f6E6E73)', height: 18, marginBottom: 8 }}>원본 · {table.bronzeName}</div>
        {table.sourceColumns.map((s, i) => {
          const on = hoverTarget?.sourceColumn === s.name;
          return (
            <div key={s.name} style={{ height: 50, marginBottom: 10, boxSizing: 'border-box', borderRadius: 12, border: `1px solid ${on ? 'var(--f1D1D1F)' : 'var(--fE5E5EA)'}`, background: 'var(--bFFFFFF)', display: 'flex', alignItems: 'center', gap: 10, padding: '0 14px', opacity: hoverTarget && !on ? 0.45 : 1 }} data-i={i}>
              <b style={{ fontFamily: mono, fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</b>
              <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--f6E6E73)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 96 }}>{s.sampleValue}</span>
            </div>
          );
        })}
      </div>
      <div style={{ minWidth: 0, paddingTop: HEAD }}>
        <svg width={LINE_W} height={h} viewBox={`0 0 ${LINE_W} ${h}`} aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
          {table.targets.map((g, ti) => {
            const si = srcIndex(g.sourceColumn);
            if (si < 0) return null;
            const y1 = si * ROW + 25;
            const y2 = ti * ROW + 25;
            const active = hover === g.id;
            return (
              <path key={g.id} d={`M0 ${y1} C${LINE_W / 2} ${y1} ${LINE_W / 2} ${y2} ${LINE_W} ${y2}`} fill="none" strokeWidth={g.decision === 'approved' ? 2.5 : active ? 2 : 1.5} strokeDasharray={g.needsReview && g.decision === 'pending' ? '4 4' : undefined} style={{ stroke: g.decision === 'approved' ? 'var(--f1D1D1F)' : g.decision === 'rejected' ? 'transparent' : active ? 'var(--f1D1D1F)' : 'var(--fAEAEB2)' }} />
            );
          })}
        </svg>
      </div>
      <div style={{ minWidth: 0 }} onMouseLeave={() => setHover(null)}>
        <div style={{ fontSize: 12, color: 'var(--f6E6E73)', height: 18, marginBottom: 8 }}>표준 · {table.standardName}</div>
        {table.targets.map((g) => {
          const rejected = g.decision === 'rejected';
          const approved = g.decision === 'approved';
          const actionTarget = g.confidence === null ? null : { ...g, confidence: g.confidence };
          const dashed = g.needsReview && g.decision === 'pending';
          return (
            <div key={g.id} onMouseOver={() => setHover(g.id)} style={{ height: 50, marginBottom: 10, boxSizing: 'border-box', borderRadius: 12, border: `1px ${dashed ? 'dashed' : 'solid'} ${approved ? 'var(--f1D1D1F)' : 'var(--fC7C7CC)'}`, background: hover === g.id ? 'var(--bF5F5F7)' : 'var(--bFFFFFF)', display: 'flex', alignItems: 'center', gap: 10, padding: '0 8px 0 12px', opacity: rejected ? 0.45 : 1 }}>
              <button type="button" disabled={!onOpen || !actionTarget} onClick={() => actionTarget && onOpen?.(actionTarget)} aria-label={`${g.koName} 근거 보기`} style={{ font: 'inherit', flex: 1, minWidth: 0, textAlign: 'left', border: 0, background: 'none', padding: 0, color: 'var(--f1D1D1F)', cursor: 'pointer', display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.koName}<span style={{ fontFamily: mono, fontSize: 11.5, fontWeight: 500, color: 'var(--f6E6E73)', marginLeft: 6 }}>{g.code}</span></span>
                <span style={{ fontSize: 11.5, color: 'var(--f6E6E73)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.subtitle}</span>
              </button>
              {g.confidence === null ? <small>미측정</small> : <span title={`신뢰도 ${g.confidence.toFixed(2)}`} style={{ flex: 'none', width: 64, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <b style={{ fontSize: 12, fontWeight: 600 }}>{word(g.confidence)}</b>
                <span style={{ display: 'flex', gap: 2 }}>
                  {[0, 1, 2, 3].map((q) => <i key={q} style={{ flex: 1, height: 4, borderRadius: 2, background: q < bars(g.confidence!) ? 'var(--b1D1D1F)' : 'var(--bE5E5EA)' }} />)}
                </span>
              </span>}
              {onDecide && actionTarget && (approved ? (
                <span style={{ fontSize: 12, fontWeight: 600, padding: '0 8px', whiteSpace: 'nowrap' }}>✓ 승인함</span>
              ) : (
                <>
                  <button type="button" disabled={!canDecide} onClick={() => onDecide(actionTarget, 'reject')} style={{ font: 'inherit', fontSize: 12, fontWeight: 500, minHeight: 28, padding: '0 10px', borderRadius: 8, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: canDecide ? 'pointer' : 'not-allowed', opacity: canDecide ? 1 : 0.5 }}>반려</button>
                  <button type="button" disabled={!canDecide} onClick={() => onDecide(actionTarget, 'approve')} style={{ font: 'inherit', fontSize: 12, fontWeight: 500, minHeight: 28, padding: '0 10px', borderRadius: 8, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: canDecide ? 'pointer' : 'not-allowed', opacity: canDecide ? 1 : 0.5 }}>승인</button>
                </>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function EvidenceBody({ ev, onClose, canDecide, onDecide }: { ev: MappingEvidence; onClose: () => void; canDecide: boolean; onDecide: (d: 'approve' | 'reject') => void }) {
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
        <span style={{ width: 64, height: 64, borderRadius: 32, border: '5px solid var(--f1D1D1F)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 17, fontWeight: 700 }}>{ev.confidence.toFixed(2)}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>{ev.tableName} · 신뢰도 {word(ev.confidence)} · 코드표 비교</div>
          <div style={{ fontSize: 20, fontWeight: 600 }}>{ev.koName}</div>
          <div style={{ fontSize: 12, color: 'var(--f6E6E73)', fontFamily: mono }}>원본 {ev.sourceColumn} · 표준 {ev.targetCode}</div>
        </div>
        <button type="button" onClick={onClose} style={{ font: 'inherit', fontSize: 13, minHeight: 34, padding: '0 14px', borderRadius: 9, border: 0, background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>닫기</button>
      </div>
      <h3 style={{ margin: '20px 0 8px', fontSize: 14, fontWeight: 600 }}>신뢰도 {ev.confidence.toFixed(2)}은 이렇게 나왔어요</h3>
      {ev.components.map((c) => (
        <div key={c.label} style={{ display: 'grid', gridTemplateColumns: '90px minmax(0, 1fr) 40px', gap: 10, alignItems: 'center', minHeight: 36, fontSize: 13 }}>
          <span>{c.label} <span style={{ color: 'var(--f6E6E73)' }}>{c.weightPercent}%</span></span>
          <span style={{ height: 6, background: 'var(--bE5E5EA)', borderRadius: 3, overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${c.score}%`, background: 'var(--b1D1D1F)' }} /></span>
          <span style={{ textAlign: 'right' }}>{c.score}</span>
        </div>
      ))}
      <h3 style={{ margin: '18px 0 8px', fontSize: 14, fontWeight: 600 }}>값 분포</h3>
      {ev.valueDistribution.map((v) => (
        <div key={v.source} style={{ display: 'grid', gridTemplateColumns: '90px 40px 20px minmax(0, 1fr)', gap: 8, fontSize: 13, minHeight: 28, alignItems: 'center' }}>
          <span>{v.source}</span><span>{v.count}</span><span>›</span><span style={{ fontFamily: mono }}>{v.mappedTo ?? '바꿀 수 없음'}</span>
        </div>
      ))}
      {ev.otherCandidates.length > 0 && (
        <>
          <h3 style={{ margin: '18px 0 8px', fontSize: 14, fontWeight: 600 }}>다른 후보</h3>
          {ev.otherCandidates.map((o) => <div key={o.column} style={{ fontSize: 13, fontFamily: mono }}>{o.column} · {o.score.toFixed(2)}</div>)}
        </>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
        <button type="button" disabled={!canDecide} onClick={() => onDecide('reject')} style={{ font: 'inherit', flex: 1, minHeight: 44, borderRadius: 12, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', fontSize: 15, cursor: canDecide ? 'pointer' : 'not-allowed', opacity: canDecide ? 1 : 0.5 }}>반려</button>
        <button type="button" disabled={!canDecide} onClick={() => onDecide('approve')} style={{ font: 'inherit', flex: 2, minHeight: 44, borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', fontSize: 15, cursor: canDecide ? 'pointer' : 'not-allowed', opacity: canDecide ? 1 : 0.5 }}>승인</button>
      </div>
    </>
  );
}

function HelperPanel({ table, onClose }: { table: MappingTable; onClose: () => void }) {
  const provider = useDataProvider();
  const [q, setQ] = useState('');
  const [log, setLog] = useState<Array<{ who: 'me' | 'ai'; text: string; reply?: HelperReply }>>([]);
  const ready = !!provider.askMappingHelper;
  const send = async () => {
    const text = q.trim();
    if (!text || !provider.askMappingHelper) return;
    setQ('');
    setLog((l) => [...l, { who: 'me', text }]);
    const reply = await provider.askMappingHelper(text, null);
    setLog((l) => [...l, { who: 'ai', text: reply.text, reply }]);
  };
  return (
    <aside aria-label="매핑 도우미" style={{ position: 'sticky', top: 132, background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: 18, display: 'flex', flexDirection: 'column', gap: 10, minHeight: 360 }}>
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>매핑 도우미</div>
          <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>표준 사전 · 공통 코드표 · 매핑 가이드에서 찾아 답해요</div>
        </div>
        <button type="button" onClick={onClose} style={{ font: 'inherit', fontSize: 12, minHeight: 30, padding: '0 10px', borderRadius: 8, border: 0, background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>닫기</button>
      </div>
      <div style={{ fontSize: 12, color: 'var(--f6E6E73)', borderTop: '1px solid var(--fF0F0F2)', paddingTop: 8 }}>보고 있는 표 · {table.name}</div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {log.map((m, i) => (
          <div key={i} style={{ alignSelf: m.who === 'me' ? 'flex-end' : 'flex-start', maxWidth: '90%', background: m.who === 'me' ? 'var(--b1D1D1F)' : 'var(--bF2F2F4)', color: m.who === 'me' ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', borderRadius: 12, padding: '8px 12px', fontSize: 13, whiteSpace: 'pre-line' }}>
            {m.text}
            {m.reply?.sources.map((s) => <div key={s.title} style={{ fontSize: 11, color: 'var(--f6E6E73)', marginTop: 6 }}>{s.title} · {s.origin}</div>)}
          </div>
        ))}
        {!ready && <div style={{ fontSize: 13, color: 'var(--f6E6E73)', padding: '10px 2px' }}>AI 연동 후 질문할 수 있어요. AI는 제안만 하고 결정은 사람이 해요.</div>}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input value={q} disabled={!ready} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void send()} placeholder="예: CHANNEL 왜 보통이야?" className="e-field" style={{ font: 'inherit', fontSize: 13, flex: 1, minHeight: 40, border: '1px solid var(--fE5E5EA)', borderRadius: 10, padding: '0 12px', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)' }} />
        <button type="button" disabled={!ready} onClick={() => void send()} style={{ font: 'inherit', fontSize: 13, minHeight: 40, padding: '0 14px', borderRadius: 10, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: ready ? 'pointer' : 'not-allowed', opacity: ready ? 1 : 0.5 }}>보내기</button>
      </div>
    </aside>
  );
}
