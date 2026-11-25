// 2026-11-22(일) [용어를 한글 "타겟"으로 통일하려고] 화면 문구의 "Target 테이블"을 "타겟 테이블"로 수정
import { createPortal } from 'react-dom';
import { validTargetType } from './designBatchModel';
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '../../session/SessionContext';
import { useSelectedBatch } from '../../session/selectedBatch';
import { useDirectCsvSession } from '../ai/DirectCsvSession';
import { canMarkDevE2eTarget, canMarkAllDevE2eTargets } from '../ai/devE2eTargetGate';
// 2026-11-23(월) [관리자가 타겟 설계를 서버에 확정하려고] 타겟 확정 호출과 변환 가져오기 추가
import { useDataProvider } from '../../data/DataProviderContext';
import { buildTargetConfirmBody, canConfirmAllDrafts, formatKst, sourceQuarantineKeyPolicy, targetKeyPolicySelectionId, TargetConfirmError, type TargetConfirmState, type TargetKeyPolicy, type CustomerTargetInventory, type CustomerTargetRow } from '../../data/targetConfirm';
import { useDevAiFlow } from './DevAiFlow';
import { BronzeSourcePicker, isMetaDesignReady } from './BronzeSourcePicker';
import { validateTargetDraft } from './targetDraftValidation';
import { targetPriorityPrompt } from './targetAgentModel';
import { codePhysicalName, physicalSqlIdentifier, canSelectTargetPrimaryKey, isPrimaryKeyCandidate, syntheticFullTargetDdl, targetPrimaryKeyPreview, type TargetColumn } from './flowModel';
import { downloadPreviewText, targetOutputNames } from './targetOutputNames';
import { sourceRefLabel } from './schemaMetadata';
import './aiLocal.css';
import './devTargetUpload.css';
import { AgentSplitLayout } from '../../components/AgentSplitLayout';
import { AiWorkflowProgress } from '../../layout/AiWorkflowProgress';
import { AiAgentPanel } from './AiAgentPanel';
import { AgentIcon } from './AgentIcons';
import { ROUTES } from '../../routes';

const paths = {
  dictionary: ROUTES.publicTermSnapshot,
  target: ROUTES.aiTargetPreview,
  final: ROUTES.aiTargetFinal,
  mapping: ROUTES.aiMapping,
} as const;

/**
 * 2026-11-17 [수평선은 Source–Target 매핑 화면에서만] Target 설계·최종 검토는 다른 분기이므로 파이프라인 줄을 띄우지 않는다.
 */
export function AiLocalNavigation() {
  const { session } = useSession();
  const { pathname } = useLocation();
  if (!session || session.role === 'requester') return null;
  if (!pathname.startsWith(ROUTES.aiMapping)) return null;
  return <AiWorkflowProgress />;
}

export function AiLocalExistingWrapper({ children }: { children: ReactNode }) {
  return <><AiLocalNavigation />{children}</>;
}

/** 타겟 설계 분기 안에서만 쓰는 두 화면 이동 (수평 파이프라인 대신). */
export function TargetBranchNav() {
  const flow = useDevAiFlow();
  return <div className="maps-local-nav-outer maps-local-branch-nav">
    <span className="maps-local-branch-label">타겟 설계 분기</span>
    <nav className="maps-local-nav" aria-label="타겟 설계 단계">
      <NavLink end to={paths.target} className={({ isActive }) => `maps-local-nav-link${isActive ? ' active' : ''}`}>① Target 설계</NavLink>
      <NavLink to={paths.final} className={({ isActive }) => `maps-local-nav-link${isActive ? ' active' : ''}`}>② 최종 검토 · 확정</NavLink>
    </nav>
    <span className="maps-local-nav-note">META 기반 설계 · 세션 Target {flow.designedTargets.length}개 · {(flow.activeDesignId !== '') ? '현재 초안 미저장' : '현재 설계 중'}</span>
  </div>;
}

function PageGuard({ children }: { children: ReactNode }) {
  const { session } = useSession();
  if (!session || session.role === 'requester') {
    return <section className="maps-local-page"><div className="maps-local-card">관리자 또는 조회자 계정으로 로그인한 뒤 확인할 수 있습니다.</div></section>;
  }
  return <>{children}</>;
}

function PageHeading({ number, title, subtitle, right }: { number: string; title: string; subtitle: string; right?: ReactNode }) {
  return <div className="maps-local-heading">
    <div><div className="maps-local-kicker">{number}</div><h1>{title}</h1><p>{subtitle}</p></div>
    {right && <div className="maps-local-heading-actions">{right}</div>}
  </div>;
}

function NextBar({ title, summary, action, path, onAction, disabled }: { title: string; summary: string; action: string; path?: string; onAction?: () => void; disabled?: boolean }) {
  const navigate = useNavigate();
  return <div className="maps-local-next" aria-label="다음 작업 안내">
    <div><strong>다음 작업 · {title}</strong><span>{summary}</span></div>
    <button type="button" className="maps-local-button dark" disabled={disabled || (!path && !onAction)}
      onClick={() => { if (onAction) onAction(); else if (path) navigate(path); }}>{action}</button>
  </div>;
}

function StatusChip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'green' | 'orange' | 'blue' }) {
  return <span className={`maps-local-chip ${tone}`}>{children}</span>;
}

const TYPES = ['VARCHAR(10)', 'VARCHAR(20)', 'VARCHAR(40)', 'VARCHAR(100)', 'VARCHAR(200)', 'VARCHAR(400)', 'VARCHAR(4000)', 'VARCHAR2(50)', 'CHAR(1)', 'CHAR(8)', 'NUMBER(18,2)', 'DECIMAL(18,2)', 'INT', 'INTEGER', 'BIGINT', 'DATE', 'DATETIME', 'TIMESTAMP', 'TEXT', 'BOOLEAN'];

function SourceChips({ row }: { row: TargetColumn }) {
  const sources = row.sources ?? [];
  if (!sources.length) return <StatusChip tone="orange">원본 없음</StatusChip>;
  return <div className="maps-local-inline-wrap">
    {sources.slice(0, 2).map(ref => <StatusChip key={`${ref.tableId}-${ref.column}`} tone="blue">{sourceRefLabel(ref)}</StatusChip>)}
    {sources.length > 2 && <span className="maps-local-secondary" title={sources.map(sourceRefLabel).join('\n')}>+{sources.length - 2}개 원본</span>}
  </div>;
}

function TargetRow({ row, index, viewOnly, selected, onConfirm, onDelete, onAsk, onRowMouseDown, onRowMouseEnter, onKeyboardSelect }: {
  row: TargetColumn; index: number; viewOnly: boolean; selected: boolean;
  onConfirm: (id: string, confirmed: boolean) => void;
  onDelete: (row: TargetColumn) => void;
  onAsk: (row: TargetColumn) => void;
  onRowMouseDown: (index: number, event: ReactMouseEvent<HTMLDivElement>) => void;
  onRowMouseEnter: (index: number) => void;
  onKeyboardSelect: (index: number, shiftKey: boolean) => void;
}) {
  const { updateColumn, togglePrimaryKey, busy } = useDevAiFlow();
  const [standardOpen, setStandardOpen] = useState(false);
  const [definition, setDefinition] = useState(row.definition || '');
  const [standardNotice, setStandardNotice] = useState('');
  const registered = row.dictionary === 'public' || row.dictionary === 'project';
  const confirmed = row.decision === 'approved-preview';
  const validName = !!physicalSqlIdentifier(row.physicalName);
  const canReview = validName && codePhysicalName(row.logicalName, row.physicalName) === row.physicalName && !row.needsPhysicalNameReview;
  return <div className={`maps-local-column v2 ${confirmed ? 'approved' : ''} ${!row.sources?.length ? 'unregistered' : ''} ${selected ? 'selected' : ''}`}
    onMouseDown={event => onRowMouseDown(index, event)} onMouseEnter={() => onRowMouseEnter(index)}>
    <div className="maps-local-column-main v2">
      <button type="button" data-no-row-select className="maps-local-remove-column" aria-label={`${row.logicalName} 컬럼 삭제`}
        title="컬럼 삭제" disabled={viewOnly} onClick={() => onDelete(row)}>×</button>
      <div className="maps-local-index" title="끌어서 행 선택" role="button" tabIndex={0} aria-label={`${index + 1}번 행 선택`} aria-pressed={selected} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onKeyboardSelect(index, event.shiftKey); } }}>{index + 1}</div>
      <div className="maps-local-cell">
        <label className="maps-local-cell-label" htmlFor={`logical-${row.id}`}>요청 용어</label>
        <input data-no-row-select id={`logical-${row.id}`} className="maps-local-inline-input" value={row.logicalName}
          onChange={event => updateColumn(row.id, { logicalName: event.target.value, decision: 'pending' })}
          onBlur={event => { const name = codePhysicalName(event.currentTarget.value, row.physicalName); if (!viewOnly && name !== row.physicalName) updateColumn(row.id, { physicalName: name, decision: 'pending' }); }} readOnly={viewOnly} />
        {row.definition && <span className="maps-local-secondary">{row.definition}</span>}
      </div>
      <div className="maps-local-cell">
        <label className="maps-local-cell-label" htmlFor={`physical-${row.id}`}>물리명 · 데이터 타입</label>
        <input data-no-row-select id={`physical-${row.id}`} className="maps-local-inline-input code" value={row.physicalName} aria-invalid={!validName}
          onChange={event => updateColumn(row.id, { physicalName: event.target.value.toUpperCase(), decision: 'pending' })}
          onBlur={event => { const name = codePhysicalName(row.logicalName, event.currentTarget.value); if (!viewOnly && name !== row.physicalName) updateColumn(row.id, { physicalName: name, decision: 'pending' }); }} readOnly={viewOnly} />
        <input data-no-row-select className="maps-local-inline-input maps-local-type-input" list={`maps-target-types-${row.id}`} aria-label={`${row.logicalName} 데이터 타입`} value={row.type} readOnly={viewOnly} aria-invalid={!validTargetType(row.type)}
          onChange={event => updateColumn(row.id, { type: event.target.value.toUpperCase(), decision: 'pending' })} />
        <datalist id={`maps-target-types-${row.id}`}>{TYPES.map(type => <option key={type} value={type} />)}</datalist>
        {!validTargetType(row.type) && <span role="alert">자료형과 길이를 확인하세요. 예: VARCHAR(10)</span>}
        <span className="maps-local-secondary">확정한 자료형은 서버 저장 및 데이터팀 전달에 그대로 사용됩니다.</span>
        <button data-no-row-select type="button" className="maps-local-link-button" disabled={viewOnly || registered} onClick={() => { setDefinition(row.definition || ''); setStandardOpen(true); }}>{registered ? 'MAPS 표준사전 후보' : '맵스 표준사전에 추가하기'}</button>
        {standardOpen && createPortal(<div className="maps-local-modal-overlay" onMouseDown={() => setStandardOpen(false)}><section className="maps-local-modal" role="dialog" aria-modal="true" aria-label="MAPS 표준사전 추가" data-no-row-select onMouseDown={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape') setStandardOpen(false); }}>
          <strong>{row.logicalName} · {row.physicalName} · {row.type}</strong>
          <label>정의<input aria-label="표준용어 정의" value={definition} onChange={event => setDefinition(event.target.value)} /></label>
          <p>표준사전 서버 등록은 아직 연결되지 않았습니다. 정의는 이 화면의 세션 초안에만 반영됩니다.</p>
          <button type="button" disabled={viewOnly || !validName || !validTargetType(row.type) || !definition.trim()} onClick={() => {
            updateColumn(row.id, { definition: definition.trim(), decision: 'pending' });
            setStandardNotice('정의를 Target 세션 초안에 반영했습니다. MAPS 표준사전에 적재하지 않았습니다.');
            setStandardOpen(false);
          }}>세션 초안에 반영</button><button type="button" onClick={() => setStandardOpen(false)}>취소</button>
        </section></div>, document.body)}
        {standardNotice && <span role="status">{standardNotice}</span>}
        {!validName && <span className="maps-local-hold-reason">물리명은 A-Z, 숫자, _ 만</span>}
        {row.needsPhysicalNameReview && <span className="maps-local-hold-reason">임시 물리명입니다. 수정 후 확정하세요.</span>}
      </div>
      <div className="maps-local-cell">
        <label className="maps-local-cell-label">원본 근거 · 스키마 메타데이터</label>
        <SourceChips row={row} />
        <button data-no-row-select type="button" className="maps-local-link-button" onClick={() => onAsk(row)}>AI에게 원본 다시 찾기</button>
      </div>
      <div className="maps-local-cell">
        <label className="maps-local-cell-label">확정</label>
        {confirmed ? <>
          <StatusChip tone="green">확정</StatusChip>
          <button data-no-row-select className="maps-local-link-button" type="button" disabled={viewOnly} onClick={() => onConfirm(row.id, false)}>되돌리기</button>
        </> : <button data-no-row-select type="button" className="maps-local-button small dark" disabled={viewOnly || !canReview || !validTargetType(row.type)} onClick={() => onConfirm(row.id, true)}>확정하기</button>}
        <div className="maps-target-pk-control" data-no-row-select>
          <button type="button" className={`maps-target-pk-button${row.primaryKey ? ' selected' : ''}`}
            aria-pressed={!!row.primaryKey} aria-label={`${row.physicalName} PK ${row.primaryKey ? '지정 해제' : '지정'}`}
            disabled={viewOnly || busy || (!row.primaryKey && !canSelectTargetPrimaryKey(row))} onClick={() => togglePrimaryKey(row.id)}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="4.5"/><path d="m11.2 11.2 8 8 2-2-2-2 1.5-1.5-2-2-1.5 1.5-4-4"/></svg>
            <span>{row.primaryKey ? 'PK 지정됨' : 'PK 지정'}</span>
            {row.primaryKey && <AgentIcon name="check" size={12} />}
          </button>
          <span className="maps-target-pk-hint">{row.primaryKey ? 'GENERATE_ID · 세션 설계' : !canSelectTargetPrimaryKey(row) ? '물리명 확인 필요' : isPrimaryKeyCandidate(row) ? '_ID · PK 후보' : '사용자 직접 지정'}</span>
          {row.primaryKey && <span className="maps-target-pk-hint">NOT NULL · 서버 적재 미연결</span>}
        </div>
      </div>
    </div>
  </div>;
}

function DeleteConfirmation({ row, onCancel, onConfirm }: {
  row: TargetColumn; onCancel: () => void; onConfirm: () => void;
}) {
  return <div className="maps-local-modal-overlay" role="presentation" onMouseDown={onCancel}>
    <section className="maps-local-modal" role="dialog" aria-modal="true" aria-labelledby="maps-preview-delete-title"
      onMouseDown={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape') onCancel(); }}>
      <h2 id="maps-preview-delete-title">Target 컬럼 삭제</h2>
      <p><strong>{row.logicalName}</strong> (<code>{row.physicalName}</code>) 컬럼을 Target 설계에서 빼시겠습니까?</p>
      <p>컬럼 목록, JSON, DDL 미리보기와 매핑 화면이 함께 바뀝니다. 실제 DB는 변경되지 않으며 삭제 후 실행 취소할 수 있습니다.</p>
      <div className="maps-local-actions end">
        <button type="button" className="maps-local-button" autoFocus onClick={onCancel}>취소</button>
        <button type="button" className="maps-local-button dark" onClick={onConfirm}>컬럼 삭제</button>
      </div>
    </section>
  </div>;
}

function shouldSkipRowSelection(target: EventTarget | null) {
  return target instanceof HTMLElement && !!target.closest('[data-no-row-select], button, input, select, textarea, a, label');
}

function CustomerTargetSummary() {
  const flow = useDevAiFlow();
  const { session } = useSession();
  const viewOnly = session?.role !== 'admin';
  const outputNames = targetOutputNames(flow.physicalName);
  const confirmed = flow.columns.filter(row => row.decision === 'approved-preview').length;
  const linked = flow.columns.filter(row => row.sources?.length).length;
  return <div className="maps-local-card maps-local-table-summary">
    <div className="maps-local-field"><label>회원사</label><div className="maps-local-customer">{flow.customerName}</div></div>
    <div className="maps-local-field"><label htmlFor="maps-table-logical">타겟 테이블 · 현재 작업 1개</label><input id="maps-table-logical" value={flow.tableName} readOnly={viewOnly} onChange={event => flow.setTableName(event.target.value)} /></div>
    <div className="maps-local-field"><label htmlFor="maps-table-physical">테이블 물리명 · 관리자 입력</label>
      <input id="maps-table-physical" value={flow.physicalName} readOnly={viewOnly} aria-invalid={!outputNames} maxLength={60} placeholder="예: TB_C" autoCapitalize="characters"
        onChange={event => flow.setPhysicalName(event.target.value)} />
      <span className="maps-local-secondary">{outputNames ? `JSON: ${outputNames.jsonFileName} · Gold 기본 이름: ${outputNames.goldBaseName}` : 'A–Z, 0–9, 밑줄(_)만 입력하세요. 첫 글자는 영문 대문자여야 합니다.'}</span>
    </div>
    <div className="maps-local-summary-right">컬럼 {flow.columns.length}개 · 확정 {confirmed} · 원본 연결 {linked}
      <StatusChip tone={(flow.activeDesignId !== '') ? 'blue' : 'neutral'}>{(flow.activeDesignId !== '') ? '세션 초안' : '설계 중'}</StatusChip></div>
  </div>;
}

export function TargetDesignPage() {
  const navigate = useNavigate();
  const flow = useDevAiFlow();
  const { session } = useSession();
  const viewOnly = session?.role !== 'admin' || !flow.admin;
  const metaReady = isMetaDesignReady(flow.result, flow.batchId);
  const [ddlOpen, setDdlOpen] = useState(false);
  const [notification, setNotification] = useState('');
  const [pendingDelete, setPendingDelete] = useState<TargetColumn | null>(null);
  const [reviewBeforeNext, setReviewBeforeNext] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dragAnchor, setDragAnchor] = useState<number | null>(null);
  const [prompt, setPrompt] = useState<{ text: string; nonce: number } | null>(null);
  const selectedRows = flow.columns.filter(row => selectedIds.includes(row.id));
  const pending = flow.columns.filter(row => row.decision !== 'approved-preview' && physicalSqlIdentifier(row.physicalName));
  const invalidNames = flow.columns.filter(row => !physicalSqlIdentifier(row.physicalName) || codePhysicalName(row.logicalName, row.physicalName) !== row.physicalName);
  const duplicateNames = new Set(flow.columns.map(row => physicalSqlIdentifier(row.physicalName))).size !== flow.columns.length;
  const canConfirmAll = flow.columns.length > 0 && invalidNames.length === 0 && !duplicateNames &&
    flow.columns.every(row => validTargetType(row.type) && !row.needsPhysicalNameReview);
  const draftValidation = flow.result && !flow.targetFile ? validateTargetDraft({
    tableName: flow.tableName, physicalName: flow.physicalName,
    columns: flow.columns, standardization: flow.result.standardization,
  }) : null;
  const starters = flow.recommended.slice(0, 8);
  const metadataPicker = useRef<HTMLInputElement>(null);
  const businessPicker = useRef<HTMLInputElement>(null);
  const [contextError, setContextError] = useState('');
  const ask = (text: string) => setPrompt({ text, nonce: Date.now() });

  useEffect(() => {
    const finishDrag = () => setDragAnchor(null);
    window.addEventListener('mouseup', finishDrag);
    return () => window.removeEventListener('mouseup', finishDrag);
  }, []);

  const confirmDelete = () => {
    if (!pendingDelete || viewOnly) { setPendingDelete(null); return; }
    const deleted = flow.removeColumn(pendingDelete.id);
    setPendingDelete(null);
    if (deleted) setNotification(`${pendingDelete.logicalName} 컬럼을 목록에서 뺐습니다.`);
  };
  const undoDelete = () => {
    if (flow.undoRemove()) setNotification('방금 삭제한 컬럼을 복원했습니다.');
  };
  const updateSelectedRange = (start: number, end: number) => {
    const [from, to] = [Math.min(start, end), Math.max(start, end)];
    setSelectedIds(flow.columns.slice(from, to + 1).map(row => row.id));
  };
  const handleRowMouseDown = (index: number, event: ReactMouseEvent<HTMLDivElement>) => {
    if (shouldSkipRowSelection(event.target)) return;
    if (event.button !== 0) return;
    event.preventDefault();
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey) {
      const id = flow.columns[index]?.id;
      if (id) setSelectedIds(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
      setDragAnchor(null);
      return;
    }
    if (event.shiftKey && selectedIds.length > 0) {
      const firstSelectedIndex = flow.columns.findIndex(row => row.id === selectedIds[0]);
      const anchor = firstSelectedIndex < 0 ? index : firstSelectedIndex;
      updateSelectedRange(anchor, index);
      setDragAnchor(anchor);
      return;
    }
    setDragAnchor(index);
    updateSelectedRange(index, index);
  };
  const handleRowMouseEnter = (index: number) => {
    if (dragAnchor === null) return;
    updateSelectedRange(dragAnchor, index);
  };
  const handleKeyboardSelect = (index: number, shiftKey: boolean) => {
    if (shiftKey && selectedIds.length > 0) {
      const anchor = flow.columns.findIndex(row => row.id === selectedIds[0]);
      updateSelectedRange(anchor >= 0 ? anchor : index, index);
    } else updateSelectedRange(index, index);
  };
  const confirmAll = (all = false) => {
    if (!canConfirmAll || viewOnly) {
      setNotification('물리명 오류·중복이 없는지 먼저 확인해 주세요.');
      return;
    }
    const ids = (all ? pending : selectedRows.length ? selectedRows : pending).map(row => row.id);
    flow.confirmColumns(ids, true);
    setNotification(`${ids.length}개 컬럼을 세션 검토로 표시했습니다.`);
  };
  const confirmedCount = flow.columns.filter(row => row.decision === 'approved-preview').length;

  return <PageGuard><TargetBranchNav /><main className="maps-local-page maps-dev-target">
    <BronzeSourcePicker disabled={viewOnly} />
    <section className="maps-local-card maps-meta-context" aria-label="설계 참고 자료">
      <div className="maps-meta-context-heading">
        <div className="maps-local-upload-text">
          <strong>설계 참고 자료 (선택)</strong>
          {metaReady && <strong style={{fontSize: 22, overflowWrap: 'anywhere'}}>{flow.result?.source?.displayName ?? flow.file?.name}</strong>}
          <span>{metaReady ? 'Source 컬럼과 연결할 고객 메타데이터와 업무개념데이터를 추가할 수 있어요.' : 'META Source 연결이 완료되면 참고 자료를 추가할 수 있어요.'}</span>
        </div>
      {!viewOnly && <div className="maps-meta-context-actions">
        <input ref={metadataPicker} type="file" accept=".csv,.json" aria-label="고객 메타데이터 파일" hidden
          onChange={event => { const selected = event.currentTarget.files?.[0]; event.currentTarget.value = '';
            if (selected) { setContextError(''); void flow.uploadContext('customer_metadata', selected)
              .catch(error => setContextError(error instanceof Error ? error.message : '파일을 확인하지 못했습니다.')); } }} />
        <button type="button" className="maps-local-button dark" disabled={!metaReady || flow.busy || flow.contextBusy}
          onClick={() => metadataPicker.current?.click()}>고객 메타데이터 업로드</button>
        <input ref={businessPicker} type="file" accept=".csv,.json" aria-label="업무개념데이터 파일" hidden
          onChange={event => { const selected = event.currentTarget.files?.[0]; event.currentTarget.value = '';
            if (selected) { setContextError(''); void flow.uploadContext('business_concept', selected)
              .catch(error => setContextError(error instanceof Error ? error.message : '파일을 확인하지 못했습니다.')); } }} />
        <button type="button" className="maps-local-button dark" disabled={!metaReady || flow.busy || flow.contextBusy}
          onClick={() => businessPicker.current?.click()}>업무개념데이터 업로드</button>
      </div>}
      </div>
      <div className="maps-local-context-status" role="status">
        <span>참조 자료는 현재 화면 세션에서만 유지됩니다. CSV/JSON, 최대 256 KiB. AI 질문 시 일치한 컬럼의 설명만 모델에 전달됩니다.</span>
        {flow.contextUploads.customer_metadata && <span>고객 메타데이터: 연결 {flow.contextUploads.customer_metadata.linked}개 · 미연결 {flow.contextUploads.customer_metadata.unmatched}개 · 중복 {flow.contextUploads.customer_metadata.ambiguous}개</span>}
        {flow.contextUploads.business_concept && <span>업무개념데이터: 연결 {flow.contextUploads.business_concept.linked}개 · 미연결 {flow.contextUploads.business_concept.unmatched}개 · 중복 {flow.contextUploads.business_concept.ambiguous}개</span>}
        {contextError && <span className="maps-local-context-error" role="alert">{contextError}</span>}
      </div>
    </section>
    {!metaReady && <section className="maps-local-card" aria-label="설계 준비 상태"><strong>Source 스키마 확인 후 설계를 시작할 수 있어요.</strong><p className="maps-local-secondary">위 Source 목록에서 준비 상태를 확인해 주세요. 메타데이터가 없다면 기존 데이터 준비 단계에서 Schema Registry와 자료형 추론이 완료된 뒤 다시 확인하세요.</p><Link to={ROUTES.progress} className="maps-local-button small">진행 현황으로</Link>{flow.designError && <p className="maps-local-alert" role="alert">{flow.designError}</p>}</section>}
    {metaReady && <>
    {flow.targetFile && <p>선택 Target: {flow.targetFile.name} <button type="button" className="maps-local-link-button" disabled={flow.busy} onClick={() => flow.setTargetFile()}>Target 파일 제외</button></p>}
    <CustomerTargetSummary />
    {flow.designedTargets.length > 0 && <div className="maps-local-completed-note" role="status">
      세션 미리보기 Target {flow.designedTargets.length}개가 있습니다.
      <Link to={paths.final} className="maps-local-button small">세션 초안 목록 · 최종 검토</Link>
    </div>}
    {(notification || flow.lastRemoved) && <div className="maps-local-delete-notice" role="status">
      <span>{notification || '삭제한 컬럼을 복원할 수 있습니다.'}</span>
      {flow.lastRemoved && <button type="button" className="maps-local-button small" disabled={viewOnly}
        onClick={undoDelete}>삭제 실행 취소 · {flow.lastRemoved.column.logicalName}</button>}
    </div>}
    <AgentSplitLayout storageKey="target" defaultAgentWidth={400} agent={<AiAgentPanel viewOnly={!!viewOnly} onNotice={setNotification} externalPrompt={prompt} />}>
      <section className="maps-local-card maps-local-target-list" aria-label="Target 컬럼 설계">
        <div className="maps-local-target-head v2"><span>삭제</span><span>#</span><span>요청 용어</span><span>물리명 · 데이터 타입</span><span>원본 근거</span><span>확정</span></div>
        {flow.columns.map((row, index) => <TargetRow key={row.id} row={row} index={index} viewOnly={viewOnly || !!flow.targetFile} selected={selectedIds.includes(row.id)}
          onConfirm={(id, confirmed) => flow.confirmColumns([id], confirmed)} onDelete={setPendingDelete}
          onAsk={item => ask(`${item.logicalName} 원본 컬럼 다시 찾아줘`)}
          onRowMouseDown={handleRowMouseDown} onRowMouseEnter={handleRowMouseEnter} onKeyboardSelect={handleKeyboardSelect} />)}
        {flow.columns.length === 0 && <div className="maps-local-target-empty">
          <span className="maps-local-target-empty-icon"><AgentIcon name="table" size={26} /></span>
          <strong>아직 컬럼이 없어요</strong>
          <p>오른쪽 MAPSgent에 필요한 업무 용어를 입력하면, 연결된 META 스키마에서 찾아 여기에 컬럼으로 추가돼요.</p>
          <div className="maps-local-target-empty-chips">{starters.map(entry =>
            <button type="button" key={entry.key} disabled={viewOnly} onClick={() => ask(`${entry.term} 추가해줘`)}>{entry.term}</button>)}</div>
          <button type="button" className="maps-local-button dark" disabled={viewOnly} onClick={() => ask(targetPriorityPrompt)}>Target 컬럼 1개 추천</button>
        </div>}
        <div className="maps-local-actions wrap"><button type="button" className="maps-local-button"
          disabled={viewOnly || !flow.result || flow.busy || flow.columns.length >= 64}
          onClick={() => setNotification(flow.addManualColumn()
            ? 'Source 미연결 Target 컬럼을 추가했습니다. 이름·물리명·자료형을 입력하고 확정하세요.'
            : '직접 추가할 수 없습니다. Source 연결과 컬럼 수를 확인하세요.')}>+ 직접 추가</button>
          <button type="button" className="maps-local-button dark" disabled={viewOnly || !canConfirmAll || pending.length === 0} onClick={() => confirmAll(false)}>
            {selectedRows.length ? `선택 ${selectedRows.length}개 확정하기` : `전체 컬럼 확정하기 · ${pending.length}개`}</button>
          <button type="button" className="maps-local-button" disabled={!flow.columns.length} onClick={() => navigator.clipboard?.writeText((selectedRows.length ? selectedRows : flow.columns).map(row => `${row.logicalName}\t${row.physicalName}\t${row.type}`).join('\n')).then(() => setNotification(selectedRows.length ? '선택한 행을 복사했습니다.' : '표를 복사했습니다.')).catch(() => setNotification('복사를 허용해 주세요.'))}>{selectedRows.length ? `선택 행 복사 · ${selectedRows.length}개` : '표 복사'}</button>
        </div>
        <section className="maps-local-ddl"><button type="button" className="maps-local-link-button" onClick={() => setDdlOpen(v => !v)}>SQL 미리보기 {ddlOpen ? '접기' : '열기'}</button>
          {ddlOpen && <pre>{syntheticFullTargetDdl(flow.physicalName, flow.columns)}</pre>}</section>
      </section>
    </AgentSplitLayout>
    <NextBar title="Target 초안 검토"
      summary={`Target 컬럼 ${flow.columns.length}개 · 확정 ${confirmedCount}개 · 서버 검증 후 세션 초안으로 표시합니다`}
      action={`${flow.tableName.trim() || 'Target'} 확정하기`} disabled={flow.columns.length === 0 || viewOnly || flow.busy}
      onAction={async () => {
        if (draftValidation?.issues.length) {
          setReviewBeforeNext(true);
          return;
        }
        if (await flow.saveTargetDesign()) navigate(paths.final);
      }} />
    {flow.designError && <p className="maps-local-alert" role="alert">{flow.designError}</p>}
    {reviewBeforeNext && <div className="maps-local-modal-overlay" role="presentation" onMouseDown={() => setReviewBeforeNext(false)}>
      <section className="maps-local-modal" role="dialog" aria-modal="true" aria-labelledby="maps-bulk-review-title"
        onMouseDown={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape') setReviewBeforeNext(false); }}>
        <h2 id="maps-bulk-review-title">초안 검토 전에 확인할 항목</h2>
        <p>컬럼 검토 표시는 서버 승인이나 데이터 저장이 아닙니다. 아래 항목을 확인한 뒤 다시 초안 검토를 선택하세요.</p>
        {draftValidation?.issues.length ? <ul className="maps-local-review-issues">
          {draftValidation.issues.slice(0, 12).map((item, index) =>
            <li key={`${item.columnId ?? 'table'}-${index}`}><strong>{item.label}</strong>: {item.reason}</li>)}
          {draftValidation.issues.length > 12 && <li>추가 확인 항목 {draftValidation.issues.length - 12}개가 있습니다.</li>}
        </ul> : <p>검토할 항목이 변경되었습니다. 다시 확인해 주세요.</p>}
        <div className="maps-local-actions end">
          <button type="button" className="maps-local-button dark" autoFocus onClick={() => setReviewBeforeNext(false)}>컬럼 검토로 돌아가기</button>
        </div>
      </section>
    </div>}
    {pendingDelete && <DeleteConfirmation row={pendingDelete} onCancel={() => setPendingDelete(null)} onConfirm={confirmDelete} />}
    </>}
  </main></PageGuard>;
}

/** 예전 보류 검토 주소는 Target 설계로 보낸다. */
export function HeldReviewRedirect() {
  const navigate = useNavigate();
  useEffect(() => { navigate(paths.target, { replace: true }); }, [navigate]);
  return null;
}

function targetSpec(customer: string, table: string, physical: string, rows: TargetColumn[], confirmed: boolean) {
  return {
    preview: true,
    persisted: false,
    referencedMetadata: 'dev-csv-server',
    customer,
    target: { logicalName: table, physicalName: physical, confirmed },
    outputNames: targetOutputNames(physical),
    goldIntegration: 'not_connected',
    summary: { total: rows.length, confirmed: rows.filter(r => r.decision === 'approved-preview').length, withSource: rows.filter(r => r.sources?.length).length },
    columns: rows.map(r => ({
      logicalName: r.logicalName, physicalName: r.physicalName, dataType: r.type, domain: r.domain, definition: r.definition,
      ...targetPrimaryKeyPreview(r),
      confirmed: false, sources: (r.sources ?? []).map(ref => ({ table: ref.tableId, column: ref.column })),
    })),
  };
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="maps-local-button small" onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1600); }).catch(() => setDone(false))}>
    {done ? '복사했어요' : label}</button>;
}

export function FinalReviewPage() {
  const navigate = useNavigate();
  const provider = useDataProvider();
  const flow = useDevAiFlow();
  const e2eSession = useDirectCsvSession();
  const selectedBatch = useSelectedBatch();
  const batchId = selectedBatch?.id;
  const companyId = selectedBatch?.companyId;
  const { session } = useSession();
  const viewOnly = session?.role !== 'admin' || !flow.admin;
  const [reportTab, setReportTab] = useState<'table' | 'json' | 'sql'>('table');
  const confirmed = flow.columns.filter(row => row.decision === 'approved-preview').length;
  const invalid = flow.columns.filter(row => !physicalSqlIdentifier(row.physicalName)).length;
  const outputNames = targetOutputNames(flow.physicalName);
  const [saveNotice, setSaveNotice] = useState('');
  // 2026-11-23(월) [관리자가 타겟 설계를 서버에 확정하려고] 서버 확정 상태 조회 · 확정 · 취소 상태 추가
  const targetApi = useDataProvider().targetConfirm;
  const [serverTarget, setServerTarget] = useState<TargetConfirmState>();
  const [serverBusy, setServerBusy] = useState(false);
  const [inventory, setInventory] = useState<{ companyId: string; session: typeof session; value: CustomerTargetInventory }>();
  const [inventoryError, setInventoryError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [inventoryVersion, setInventoryVersion] = useState(0);
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ companyId: string; row: CustomerTargetRow }>();
  const currentScope = useRef({ batchId, companyId, session });
  currentScope.current = { batchId, companyId, session };
  const visibleInventory = inventory?.companyId === companyId && inventory?.session === session ? inventory?.value : undefined;
  const deleteRow = pendingDelete?.companyId === companyId ? pendingDelete?.row : undefined;
  useEffect(() => { setDeleteError(''); setPendingDelete(undefined); }, [companyId, session]);
  useEffect(() => {
    setInventory(undefined); setInventoryError('');
    if (!targetApi || !companyId || !session || session.role === 'requester') {
      setInventoryLoading(false); return;
    }
    const request = new AbortController();
    setInventoryLoading(true);
    targetApi.listCustomerTables(companyId, request.signal).then(value => {
      if (!request.signal.aborted && value.companyId === companyId) setInventory({ companyId, session, value });
    }).catch(error => {
      if (!request.signal.aborted) setInventoryError(error instanceof Error ? error.message : '타겟 목록을 읽지 못했어요.');
    }).finally(() => { if (!request.signal.aborted) setInventoryLoading(false); });
    return () => request.abort();
  }, [targetApi, companyId, session, inventoryVersion]);
  const [serverError, setServerError] = useState('');
  const [askRevoke, setAskRevoke] = useState(false);
  const [keyPolicies, setKeyPolicies] = useState<Record<string, TargetKeyPolicy | undefined>>({});
  const pendingRequest = useRef<{ key: string; id: string }>();
  const activeBatch = useRef(batchId);
  activeBatch.current = batchId;
  useEffect(() => {
    setServerTarget(undefined); setServerError(''); setAskRevoke(false); setKeyPolicies({});
    if (!targetApi || !batchId) return;
    const request = new AbortController();
    targetApi.get(batchId, request.signal).then(setServerTarget)
      .catch(error => { if (!request.signal.aborted) setServerError(error instanceof Error ? error.message : '확정 상태를 읽지 못했어요.'); });
    return () => request.abort();
  }, [targetApi, batchId]);
  const currentSaved = (flow.activeDesignId !== '') && flow.designedTargets.some(item => item.id === flow.activeDesignId);
  const canFinish = flow.tableName.trim().length > 0 && flow.columns.length > 0 && confirmed === flow.columns.length && invalid === 0 && new Set(flow.columns.map(row => row.physicalName)).size === flow.columns.length && flow.columns.every(row => validTargetType(row.type)) && !!outputNames;
  const reviewedTargetCount = e2eSession.drafts.filter(draft => canMarkDevE2eTarget(draft, batchId)).length;
  const allTargetsReviewed = e2eSession.drafts.length > 0 &&
    reviewedTargetCount === e2eSession.drafts.length;
  const canCompleteAllDevTargets = !viewOnly && currentSaved && allTargetsReviewed &&
    import.meta.env.MODE === 'development' && !!provider.directCsvAssistant &&
    canMarkAllDevE2eTargets(e2eSession.drafts, flow.result, batchId);
  const supportsDesignSelection = serverTarget?.supportsDesignSelection === true;
  const supportsDesignMetadata = serverTarget?.supportsDesignMetadata === true;
  const supportsKeyPolicy = serverTarget?.supportsKeyPolicy === true;
  const selectedPk = flow.columns.find(row => row.primaryKey);
  const currentDraft = e2eSession.drafts.find(draft => draft.preview.previewId === flow.result?.previewId);
  const savedPk = currentDraft?.preview.targetDraft?.columns.find(column => column.id === currentDraft.workspace.primaryKeyColumnId);
  const unsavedPk = (!!selectedPk || !!savedPk) &&
    (selectedPk ? physicalSqlIdentifier(selectedPk.physicalName) : undefined) !== savedPk?.name;
  const pendingKeyContract = !supportsDesignSelection && (e2eSession.drafts.some(draft => !!draft.workspace.primaryKeyColumnId) || !!selectedPk);
  const allReviewed = !unsavedPk && canConfirmAllDrafts(e2eSession.drafts, supportsDesignSelection, supportsDesignMetadata);
  async function confirmAll() {
    if (!targetApi || !batchId || serverBusy || pendingKeyContract || !allReviewed) return;
    setServerBusy(true); setServerError('');
    try {
      const activePolicies = supportsKeyPolicy ? keyPolicies : {};
      const body = buildTargetConfirmBody(e2eSession.drafts, '', supportsDesignSelection, supportsDesignMetadata, activePolicies);
      const draftKey = JSON.stringify(body);
      if (pendingRequest.current?.key !== draftKey) pendingRequest.current = { key: draftKey, id: crypto.randomUUID() };
      const confirmation = await targetApi.confirm(batchId, { ...body, requestId: pendingRequest.current.id });
      const latest = await targetApi.get(batchId);
      if (activeBatch.current !== batchId) return;
      if (latest.state !== 'confirmed' || latest.revision !== confirmation.revision ||
          latest.structureFingerprint !== confirmation.structureFingerprint)
        throw new Error('서버의 타겟 확정 판본을 확인하지 못했어요. 새로고침 후 다시 확인해 주세요.');
      setServerTarget(latest);
      pendingRequest.current = undefined;
      setSaveNotice('타겟 설계를 서버에 확정했어요.');
      setInventoryVersion(version => version + 1);
      navigate(paths.mapping);
    } catch (error) {
      setServerError(error instanceof Error ? error.message : '타겟 확정에 실패했어요.');
      if (error instanceof TargetConfirmError && !error.code.startsWith('TARGET_STORE_') && !error.code.startsWith('HTTP_5')) pendingRequest.current = undefined;
    } finally { setServerBusy(false); }
  }
  async function revokeAll() {
    if (!targetApi || !batchId || serverBusy || serverTarget?.state !== 'confirmed' || !askRevoke) return;
    const expected = serverTarget;
    setServerBusy(true); setServerError('');
    try {
      await targetApi.revokeWithMapping(batchId, expected);
      const latest = await targetApi.get(batchId);
      if (activeBatch.current !== batchId) return;
      setServerTarget(latest);
      if (latest.state !== 'none') throw new Error('서버 확정 취소 상태를 확인하지 못했어요.');
      pendingRequest.current = undefined;
      setKeyPolicies({});
      setAskRevoke(false);
      setSaveNotice('타겟 확정과 관련 매핑 결정을 되돌렸어요. 기존 설계 초안과 이력은 유지됩니다.');
      setInventoryVersion(version => version + 1);
    } catch (error) {
      if (activeBatch.current === batchId) {
        setAskRevoke(false);
        try { setServerTarget(await targetApi.get(batchId)); } catch { setServerTarget(undefined); }
        setServerError(error instanceof Error ? error.message : '확정을 취소하지 못했어요.');
      }
    } finally { setServerBusy(false); }
  }
  async function deleteTarget() {
    if (!targetApi || !companyId || !deleteRow || viewOnly || serverBusy || !visibleInventory?.tables.includes(deleteRow)) return;
    const row = deleteRow;
    const scope = currentScope.current;
    setServerBusy(true); setDeleteError('');
    try {
      await targetApi.deleteCustomerTable(companyId, row);
      if (currentScope.current.companyId !== companyId || currentScope.current.session !== scope.session) return;
      setPendingDelete(undefined);
      if (row.batchId === scope.batchId && currentScope.current.batchId === scope.batchId) {
        e2eSession.removeTargetDraft(row.tableId);
        if (flow.physicalName.trim() === row.tableId) flow.startNewTarget();
        setServerTarget(undefined); setKeyPolicies({}); setAskRevoke(false);
        pendingRequest.current = undefined;
        const latest = await targetApi.get(row.batchId);
        if (currentScope.current.batchId === row.batchId && currentScope.current.companyId === companyId &&
            currentScope.current.session === scope.session) setServerTarget(latest);
      }
      setSaveNotice('타겟 테이블을 활성 설계에서 제거했어요. 기존 저장 판본과 이력은 유지됩니다.');
    } catch (error) {
      if (currentScope.current.companyId === companyId && currentScope.current.session === scope.session)
        setDeleteError(error instanceof Error ? error.message : '타겟 삭제 상태를 확인하지 못했어요.');
    } finally {
      if (currentScope.current.companyId === companyId && currentScope.current.session === scope.session) {
        setPendingDelete(undefined); setInventoryVersion(version => version + 1);
      }
      setServerBusy(false);
    }
  }
  const json = JSON.stringify(targetSpec(flow.customerName, flow.tableName, flow.physicalName, flow.columns, false), null, 2);
  const sql = syntheticFullTargetDdl(flow.physicalName, flow.columns);
  const code = reportTab === 'json' ? json : sql;
  return <PageGuard><TargetBranchNav /><main className="maps-local-page maps-local-final-review">
    <PageHeading number="12 · 최종 검토 · 타겟 설계 분기" title="최종 타겟 테이블 확인 · 검토"
      subtitle="DEV 서버에서 생성한 Target 미리보기 전체를 확인합니다."
      right={<Link to={paths.target} className="maps-local-button link">← Target 설계로</Link>} />
    {!!!flow.result && <p role="alert">Source CSV 분석 결과가 필요합니다.</p>}
    <section className="maps-local-card maps-local-finish" aria-label="Target 설계 검토 상태">
      <div>
        <strong>{(flow.activeDesignId !== '') ? '타겟 테이블 검토 초안' : '타겟 테이블을 확정하세요'}</strong>
        <span>{flow.customerName} · {flow.tableName} <code>{flow.physicalName}</code> · 컬럼 {flow.columns.length}개 · 확정 {confirmed}개{invalid ? ` · 물리명 확인 ${invalid}개` : ''}</span>
      </div>
      <StatusChip tone={canFinish ? 'blue' : 'orange'}>{(flow.activeDesignId !== '') ? '세션 초안' : canFinish ? '초안 검토 가능' : '컬럼 확인 필요'}</StatusChip>
    </section>
    <section className="maps-local-card" aria-label="Target 전체 결과">
      <header className="maps-local-card-heading"><div><strong>{flow.tableName} · Target 전체 구조</strong>
        <span><code>{flow.physicalName}</code> · 전체 {flow.columns.length}개 · 확정 {confirmed}개 · 실제 DB 실행 없음</span></div>
        <StatusChip tone="orange">읽기 전용 · 미저장</StatusChip></header>
      <p className="maps-local-secondary">{outputNames
        ? `JSON ${outputNames.jsonFileName} · DDL ${outputNames.ddlFileName} · Gold 기본 이름 ${outputNames.goldBaseName} (미연동)`
        : '관리자가 유효한 Target 물리명을 입력해야 출력 이름을 만들 수 있습니다.'}</p>
      <div className="maps-local-tabs" role="tablist" aria-label="최종 Target 출력 형식">
        {([['table', '전체 테이블'], ['json', 'JSON'], ['sql', 'SQL DDL']] as const).map(([key, label]) =>
          <button key={key} type="button" role="tab" aria-selected={reportTab === key}
            className={reportTab === key ? 'active' : ''} onClick={() => setReportTab(key)}>{label}</button>)}
        {reportTab !== 'table' && <span className="maps-local-tab-tool"><CopyButton text={code} label={reportTab === 'json' ? 'JSON 복사' : 'DDL 복사'} />
          <button type="button" className="maps-local-button small" disabled={!outputNames} onClick={() => {
            if (!outputNames) return;
            downloadPreviewText(reportTab === 'json' ? outputNames.jsonFileName : outputNames.ddlFileName,
              code, reportTab === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8');
          }}>{reportTab === 'json' ? 'JSON 다운로드' : 'DDL 다운로드'}</button></span>}
      </div>
      {reportTab === 'table' ? <div className="maps-local-report-table">
        <div className="maps-local-report-header maps-local-report-full"><span>업무 용어 / 물리명</span><span>자료형 / 도메인</span><span>원본 근거</span><span>원본 수</span><span>상태</span></div>
        {flow.columns.map(row => <div className="maps-local-report-item maps-local-report-full" key={row.id}>
          <span><strong>{row.logicalName}</strong><code>{row.physicalName}</code>{row.primaryKey && <span className="maps-target-pk-review">PK · GENERATE_ID (세션)</span>}</span>
          <span><strong>{row.type}</strong><span className="maps-local-secondary">{row.domain}</span></span>
          <span>{row.sources?.length ? row.sources.map(sourceRefLabel).join(', ') : '원본 없음'}</span>
          <span>{row.sources?.length ?? 0}</span>
          <span>{row.decision === 'approved-preview' ? '세션 검토' : '확인 전'}</span>
        </div>)}
        {flow.columns.length === 0 && <p className="maps-local-alert">아직 Target 컬럼이 없습니다. Target 설계에서 MAPSgent와 대화해 컬럼을 추가하세요.</p>}
      </div> : <pre className="maps-local-code" aria-label={reportTab === 'sql' ? '전체 Target SQL DDL' : '전체 Target JSON'}>{code}</pre>}
      <p className="maps-local-secondary">전체 컬럼으로 만든 결과입니다. 잘못된 물리명이나 지원하지 않는 자료형은 SQL에서 임시 이름·자료형으로 바뀝니다. 데이터베이스 실행, 저장, 발행은 하지 않습니다.</p>
    </section>
    {flow.designError && <p className="maps-local-alert" role="alert">{flow.designError}</p>}
    {!canFinish && <p className="maps-local-secondary">테이블 이름·컬럼 물리명·자료형·컬럼 확정을 확인하세요. 수정은 Target 설계 화면에서 할 수 있습니다.</p>}
    {saveNotice && <p role="status">{saveNotice}</p>}
    {(companyId || currentSaved || flow.designedTargets.length > 0) && <section className="maps-local-card maps-local-design-completion" aria-label="회원사 타겟 테이블 관리">
      <header className="maps-local-card-heading"><div><strong>타겟 테이블 관리</strong>
        <span>{flow.customerName} · 서버 확정 타겟 {visibleInventory ? visibleInventory.tables.length : '—'}개</span></div>
        {targetApi && companyId && <button type="button" className="maps-local-button small" disabled={inventoryLoading || serverBusy}
          onClick={() => setInventoryVersion(version => version + 1)}>새로고침</button>}</header>
      {inventoryLoading && <p role="status">서버 타겟 목록을 불러오는 중이에요.</p>}
      {inventoryError && <p className="maps-local-alert" role="alert">{inventoryError}</p>}
      {deleteError && <p className="maps-local-alert" role="alert">{deleteError}</p>}
      {!targetApi && <p className="maps-local-secondary">서버 타겟 목록 조회가 연결되지 않았어요.</p>}
      {visibleInventory && visibleInventory.unavailableBatchCount > 0 && <p className="maps-local-alert" role="alert">확인하지 못한 타겟 배치 {visibleInventory.unavailableBatchCount}개가 있어요. 조회 결과가 전체 목록과 다를 수 있습니다.</p>}
      {visibleInventory && visibleInventory.tables.length === 0 && visibleInventory.unavailableBatchCount === 0 && <p className="maps-target-management-empty">저장된 타겟 테이블이 없습니다.</p>}
      {visibleInventory && visibleInventory.tables.length > 0 && <div className="maps-local-report-table">
        <div className="maps-local-report-header maps-local-report-full"><span>논리명 / 물리명</span><span>Source 파일</span><span>설계 상태</span><span>컬럼 수</span><span>관리</span></div>
        {visibleInventory.tables.map(row => {
          const draft = row.batchId === batchId && serverTarget?.state === 'confirmed' && serverTarget.revision === row.revision
            ? flow.designedTargets.find(item => item.targetPhysical === row.tableId) : undefined;
          const blocked = row.deleteBlocker === 'mapping_started' ? '매핑 시작 후 삭제 불가'
            : row.deleteBlocker === 'execution_release_exists' ? '실행 승인 이력 있음'
            : row.deleteBlocker === 'batch_closed' ? '종료된 배치' : '삭제 조건 확인 필요';
          return <div key={`${row.batchId}/${row.tableId}`} className="maps-local-report-item maps-local-report-full">
            <span><strong>{row.name}</strong><code>{row.tableId}</code></span>
            <span>{row.sourceFiles.map(file => file.name).join(', ') || '연결 정보 없음'}
              {row.sourceScope !== 'table' && <span className="maps-local-secondary">{row.sourceScope === 'batch' ? '배치 연결 · 테이블별 미확인' : '연결 미확인'}</span>}</span>
            <span>{row.status === 'completed' ? '종료' : row.status === 'rejected' ? '반려된 배치' : '서버 확정'}<span className="maps-local-secondary">{formatKst(row.confirmedAt)}</span></span>
            <span>{row.columnCount}</span>
            <span>{draft && <button type="button" className="maps-local-button small" disabled={serverBusy || (!currentSaved && flow.columns.length > 0)}
              onClick={() => flow.selectTargetDesign(draft.id)}>보기</button>}
              {!viewOnly && companyId && <button type="button" className="maps-local-button small" disabled={!row.canDelete || serverBusy || inventoryLoading}
                title={row.canDelete ? '타겟 삭제' : blocked} onClick={() => setPendingDelete({ companyId, row })}>삭제</button>}
              {!row.canDelete && <span className="maps-local-secondary">{blocked}</span>}</span>
          </div>;
        })}
      </div>}
      {serverTarget?.state !== 'confirmed' && flow.designedTargets.length > 0 && <section className="maps-target-management-section" aria-label="현재 설계 초안">
        <div className="maps-target-management-heading"><strong>현재 설계 초안</strong><span>{flow.designedTargets.length}개</span></div>
        <div className="maps-target-management-drafts">{flow.designedTargets.map(item => <button type="button" key={item.id}
          className="maps-target-management-draft" aria-pressed={item.id === flow.activeDesignId}
          disabled={!currentSaved && flow.columns.length > 0}
          onClick={() => { flow.selectTargetDesign(item.id); setSaveNotice('세션 Target 초안을 열었습니다.'); }}>
          <span><strong>{item.targetLogical}</strong><code>{item.targetPhysical}</code></span>
          {item.id === flow.activeDesignId && <span className="maps-target-management-selected">현재 선택</span>}
        </button>)}</div>
      </section>}
      {!viewOnly && supportsKeyPolicy && serverTarget?.state === 'none' && <fieldset className="maps-target-management-policy">
        <legend>테이블별 PK 중복 처리 정책</legend>
        <div className="maps-target-management-policy-grid">{e2eSession.drafts.map(draft => {
          const { workspace } = draft;
          const selectionId = targetKeyPolicySelectionId(draft);
          return <label key={selectionId} className="maps-target-management-policy-item">
            <span className="maps-target-management-policy-label"><strong>{workspace.physicalName}</strong>
              {!workspace.primaryKeyColumnId && <span className="maps-local-secondary">PK 선택 필요</span>}</span>
            <select className="maps-target-management-policy-select" value={workspace.primaryKeyColumnId && keyPolicies[selectionId] ? 'source-quarantine' : ''}
              disabled={serverBusy || !workspace.primaryKeyColumnId}
              onChange={event => {
                const choice = event.target.value === 'source-quarantine' ? sourceQuarantineKeyPolicy : undefined;
                setKeyPolicies(previous => ({ ...previous, [selectionId]: choice }));
              }}>
              <option value="">미확정</option>
              <option value="source-quarantine">원본에서 PK 연결 · 배치 내 중복 모두 격리</option>
            </select>
          </label>;
        })}</div>
      </fieldset>}
      <div className="maps-local-actions wrap">
        <button type="button" className="maps-local-button" disabled={!!viewOnly || (!currentSaved && flow.columns.length > 0)} onClick={() => { flow.startNewTarget(); navigate(paths.target); }}>타겟테이블 추가하기</button>
        {/* 2026-11-23(월) [버튼 이름을 짧게 하려고] '전체 Target 설계 완료'를 '타겟설계 완료'로 수정 */}
        <button type="button" className="maps-local-button dark"
          disabled={viewOnly || !targetApi || !allReviewed || pendingKeyContract || serverBusy || serverTarget?.state !== 'none'}
          aria-describedby="maps-target-completion-unavailable" onClick={() => void confirmAll()}>
          {serverBusy ? '처리 중…' : '타겟설계 완료'}</button>
        {serverTarget?.state === 'confirmed' && (askRevoke
          ? <>
            <p role="alert">현재 타겟 확정과 매핑 결정 {serverTarget.mappingDecisionIds?.length ?? '확인 필요'}건을 함께 되돌립니다. 초안과 이력은 보존합니다.</p>
            <button type="button" className="maps-local-button" disabled={viewOnly || serverBusy || !Array.isArray(serverTarget.mappingDecisionIds)} onClick={() => void revokeAll()}>매핑 결정과 함께 확정 취소</button>
            <button type="button" className="maps-local-button" onClick={() => setAskRevoke(false)}>돌아가기</button>
          </>
          : <button type="button" className="maps-local-button" disabled={viewOnly || serverBusy} onClick={() => setAskRevoke(true)}>확정 취소</button>)}
        {serverTarget?.state === 'confirmed' && !askRevoke && <Link className="maps-local-button dark" to={paths.mapping}>AI 매핑으로 이동</Link>}
        {!targetApi && import.meta.env.MODE === 'development' && (
          <button type="button" className="maps-local-button dark"
            disabled={!canCompleteAllDevTargets || e2eSession.e2eAllTargetsReady}
            onClick={() => setSaveNotice(e2eSession.markAllDevE2eTargets()
              ? "전체 Target의 DEV 세션 검토를 표시했습니다. 운영 Target/표준화 승인, 저장 및 Gold 적재는 수행하지 않았습니다."
              : "저장된 Target을 모두 검토하고 현재 배치의 최신 초안을 다시 선택해 주세요.")}>
            전체 Target 설계 완료 (DEV 세션)
          </button>
        )}
      </div>
      <p id="maps-target-completion-unavailable" className="maps-target-management-note" role="status">{serverTarget?.state === 'confirmed'
        // 2026-11-24(화) [확정 시각이 UTC로 보이던 문제로] 한국 시간으로 표시하도록 수정
        ? `서버에 확정했어요 · ${formatKst(serverTarget.confirmedAt)}`
        : pendingKeyContract ? 'PK 지정은 세션 초안에만 저장됩니다. PK 서버 적재 계약이 연결되기 전에는 이 설계를 서버에 확정할 수 없어요.'
        : !allReviewed ? '모든 타겟 초안의 컬럼을 검토하고 세션에 저장하면 확정할 수 있어요.'
          : '확정하면 타겟 설계가 서버에 기록돼요.'}</p>
      {serverError && <p className="maps-local-alert" role="alert">{serverError}</p>}
      <p className="maps-target-management-note">전체 {e2eSession.drafts.length}개 Target 중 검토 완료 {reviewedTargetCount}개입니다.</p>
      {!targetApi && import.meta.env.MODE === 'development' && (e2eSession.e2eAllTargetsReady && canCompleteAllDevTargets
        ? <Link className="maps-local-button dark" to={paths.mapping}>DEV 세션 AI 매핑 미리보기로</Link>
        : <p role="status">각 타겟의 모든 컬럼을 검토하고 초안을 저장하세요. 로컬 미리보기는 서버 확정이 아닙니다.</p>)}
    </section>}
    {deleteRow && <div className="maps-local-modal-overlay" role="presentation" onMouseDown={() => { if (!serverBusy) setPendingDelete(undefined); }}>
      <section className="maps-local-modal" role="dialog" aria-modal="true" aria-labelledby="maps-target-delete-title"
        onMouseDown={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape' && !serverBusy) setPendingDelete(undefined); }}>
        <h2 id="maps-target-delete-title">타겟 테이블 삭제</h2>
        <p><strong>{deleteRow.name}</strong> ({deleteRow.tableId}) 타겟을 활성 설계에서 제거할까요?</p>
        <p>기존 확정 판본과 이력, Source 및 실제 DB 데이터는 삭제하지 않습니다. 매핑 또는 실행 이력이 있으면 삭제할 수 없습니다.</p>
        <div className="maps-local-actions end"><button type="button" className="maps-local-button" autoFocus disabled={serverBusy} onClick={() => setPendingDelete(undefined)}>취소</button>
          <button type="button" className="maps-local-button dark" disabled={serverBusy || !visibleInventory?.tables.includes(deleteRow)} onClick={() => void deleteTarget()}>{serverBusy ? '처리 중…' : '삭제'}</button></div>
      </section>
    </div>}
  </main></PageGuard>;
}
