import { publicStandardAgreement } from '../../data/reviewMetrics.mjs';
// 2026-11-22(일) [용어를 한글 "타겟"으로 통일하려고] 화면 문구의 "Target 테이블"을 "타겟 테이블"로 수정
// 2026-11-26(목) [타겟 설계를 설계 · 검토 · 확정 3탭으로 나누고 화면을 단순하게 하려고] 표 · 상단 정보 · 검토 화면 · 확정 화면 수정
import { createPortal } from 'react-dom';
import { validTargetType } from './designBatchModel';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '../../session/SessionContext';
import { useSelectedBatch } from '../../session/selectedBatch';
import { useDirectCsvSession } from '../ai/DirectCsvSession';
import { canMarkDevE2eTarget, canMarkAllDevE2eTargets } from '../ai/devE2eTargetGate';
// 2026-11-23(월) [관리자가 타겟 설계를 서버에 확정하려고] 타겟 확정 호출과 변환 가져오기 추가
import { useDataProvider } from '../../data/DataProviderContext';
import type { BronzeSourceSummary } from '../../data/bronzeSource';
import { buildSelectedPkPolicies, buildTargetConfirmBody, canConfirmAllDrafts, formatKst, TargetConfirmError, type TargetConfirmState, type CustomerTargetInventory, type CustomerTargetRow } from '../../data/targetConfirm';
import { useDevAiFlow } from './DevAiFlow';
import { BronzeSourcePicker, isMetaDesignReady } from './BronzeSourcePicker';
import { MultiSourceTargetDesign } from './MultiSourceTargetDesign';
import { validateTargetDraft } from './targetDraftValidation';
import { targetPriorityPrompt } from './targetAgentModel';
import { targetColumnPhysicalName, physicalSqlIdentifier, canSelectTargetPrimaryKey, isPrimaryKeyCandidate, syntheticFullTargetDdl, targetPrimaryKeyPreview, type TargetColumn } from './flowModel';
import { downloadPreviewText, targetOutputNames } from './targetOutputNames';
import { sourceRefLabel } from './schemaMetadata';
import './aiLocal.css';
import './targetSourceFlow.css';
import './devTargetUpload.css';
import { AiWorkflowProgress } from '../../layout/AiWorkflowProgress';
import { AgentIcon } from './AgentIcons';
import { AiAgentPanel } from './AiAgentPanel';
import { DictionaryRegistrationPanel, type DictionaryRegistrationScope } from './DictionaryRegistrationDialog';
import { ROUTES } from '../../routes';
import { StepFooter, TARGET_TAB_ROUTE, TargetFrame, type TargetStep } from './TargetTabs';
import { TARGET_CONFIRMED_EVENT } from '../../layout/useMappingGate';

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

function PageGuard({ children }: { children: ReactNode }) {
  const { session } = useSession();
  if (!session || session.role === 'requester') {
    return <section className="maps-local-page"><div className="maps-local-card">관리자 또는 조회자 계정으로 로그인한 뒤 확인할 수 있습니다.</div></section>;
  }
  return <>{children}</>;
}

function StatusChip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'green' | 'orange' | 'blue' | 'red' }) {
  return <span className={`maps-local-chip ${tone}`}>{children}</span>;
}

const TYPES = ['VARCHAR(10)', 'VARCHAR(20)', 'VARCHAR(40)', 'VARCHAR(100)', 'VARCHAR(200)', 'VARCHAR(400)', 'VARCHAR(4000)', 'VARCHAR2(50)', 'CHAR(1)', 'CHAR(8)', 'NUMBER(18,2)', 'DECIMAL(18,2)', 'INT', 'INTEGER', 'BIGINT', 'DATE', 'DATETIME', 'TIMESTAMP', 'TEXT', 'BOOLEAN'];

// 2026-11-27(금) [원본 근거가 한 줄 칩이라 보기 불편하다는 요청]으로 원본을 한 줄에 하나씩 줄바꿈해서 보이고, 3개를 넘으면 카드로 전체를 보도록 수정
function SourceChips({ row, onMore }: { row: TargetColumn; onMore: () => void }) {
  const sources = row.sources ?? [];
  if (!sources.length) return <StatusChip tone="orange">원본 없음</StatusChip>;
  return <ul className="mt-src-list">
    {sources.slice(0, 3).map(ref => <li key={`${ref.tableId}-${ref.column}`}>{sourceRefLabel(ref)}</li>)}
    {sources.length > 3 && <li><button type="button" className="mt-src-more" onClick={onMore}>외 {sources.length - 3}개 모두 보기</button></li>}
  </ul>;
}

/** 칸 안에 넣기엔 긴 설명 · 오류 · 원본 목록을 카드 팝업으로 보여 준다 */
function InfoCard({ title, tone, children, onClose }: { title: string; tone?: 'error'; children: ReactNode; onClose: () => void }) {
  return createPortal(<div className="mt-modal-overlay" role="presentation" onMouseDown={onClose}>
    <section className={`mt-modal mt-info-card${tone === 'error' ? ' error' : ''}`} role="dialog" aria-modal="true" aria-label={title}
      onMouseDown={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
      <h2>{title}</h2>
      {children}
      <div className="mt-modal-actions"><button type="button" className="mt-btn primary" autoFocus onClick={onClose}>닫기</button></div>
    </section>
  </div>, document.body);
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
  return <button type="button" className="mt-btn small" onClick={() => navigator.clipboard?.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1600); }).catch(() => setDone(false))}>
    {done ? '복사했어요' : label}</button>;
}

/** 세 탭이 같이 쓰는 화면 이동 · 검증. 저장되지 않은 초안은 검증을 통과해야 타겟 확정 탭으로 넘어간다. */
function useTargetSteps(viewOnly: boolean) {
  const navigate = useNavigate();
  const flow = useDevAiFlow();
  const [blocked, setBlocked] = useState(false);
  const draftValidation = flow.result && !flow.targetFile ? validateTargetDraft({
    tableName: flow.tableName, physicalName: flow.physicalName,
    columns: flow.columns, standardization: flow.result.standardization,
  }) : null;
  const pending = flow.columns.filter(row => row.decision !== 'approved-preview' && physicalSqlIdentifier(row.physicalName));
  const invalidNames = flow.columns.filter(row => !physicalSqlIdentifier(row.physicalName) || targetColumnPhysicalName(row) !== row.physicalName);
  const duplicateNames = new Set(flow.columns.map(row => physicalSqlIdentifier(row.physicalName))).size !== flow.columns.length;
  const canConfirmAll = flow.columns.length > 0 && invalidNames.length === 0 && !duplicateNames &&
    flow.columns.every(row => validTargetType(row.type) && !row.needsPhysicalNameReview);
  const empty = flow.columns.length === 0 && flow.designedTargets.length === 0;
  const saved = flow.activeDesignId !== '';
  async function go(step: TargetStep) {
    if (step !== 'confirm' || viewOnly || saved || flow.columns.length === 0) { navigate(TARGET_TAB_ROUTE[step]); return; }
    if (draftValidation?.issues.length) { setBlocked(true); return; }
    if (await flow.saveTargetDesign()) navigate(TARGET_TAB_ROUTE.confirm);
  }
  return { go, blocked, setBlocked, draftValidation, pending, canConfirmAll, empty, saved };
}

function IssuesDialog({ issues, canConfirmAll, pendingCount, viewOnly, onBack, onConfirmAll }: {
  issues: { columnId: string | null; label: string; reason: string }[];
  canConfirmAll: boolean; pendingCount: number; viewOnly: boolean;
  onBack: () => void; onConfirmAll: () => void;
}) {
  return <div className="mt-modal-overlay" role="presentation" onMouseDown={onBack}>
    <section className="mt-modal" role="dialog" aria-modal="true" aria-labelledby="mt-issues-title"
      onMouseDown={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape') onBack(); }}>
      <h2 id="mt-issues-title">확정 전에 확인할 항목이 있어요</h2>
      <p>컬럼 확정은 서버 승인이나 데이터 저장이 아니에요. 아래 항목을 확인한 뒤 다시 넘어가 주세요.</p>
      <ul>
        {issues.slice(0, 12).map((item, index) => <li key={`${item.columnId ?? 'table'}-${index}`}><strong>{item.label}</strong>: {item.reason}</li>)}
        {issues.length > 12 && <li>추가 확인 항목 {issues.length - 12}개가 더 있어요.</li>}
      </ul>
      <div className="mt-modal-actions">
        {pendingCount > 0 && <button type="button" className="mt-btn" disabled={viewOnly || !canConfirmAll} onClick={onConfirmAll}>지금 모두 확정하기 · {pendingCount}개</button>}
        <button type="button" className="mt-btn primary" autoFocus onClick={onBack}>컬럼 검토로 돌아가기</button>
      </div>
    </section>
  </div>;
}

function RowMenu({ row, viewOnly, busy, confirmed, registered, onClose, onPk, onAsk, onStandard, onUndoConfirm, onDelete }: {
  row: TargetColumn; viewOnly: boolean; busy: boolean; confirmed: boolean; registered: boolean;
  onClose: () => void; onPk: () => void; onAsk: () => void; onStandard: () => void; onUndoConfirm: () => void; onDelete: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) onClose(); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [onClose]);
  const pkHint = !row.primaryKey && !canSelectTargetPrimaryKey(row) ? '물리명을 먼저 확인해 주세요' : isPrimaryKeyCandidate(row) ? '_ID 컬럼이라 PK 후보예요' : undefined;
  const run = (action: () => void) => () => { onClose(); action(); };
  return <div ref={box} className="mt-menu" role="menu">
    <button type="button" role="menuitem" title={pkHint} disabled={viewOnly || busy || (!row.primaryKey && !canSelectTargetPrimaryKey(row))} onClick={run(onPk)}>
      <AgentIcon name="key" size={15} />{row.primaryKey ? 'PK 지정 해제' : 'PK로 지정'}</button>
    <button type="button" role="menuitem" onClick={run(onAsk)}><AgentIcon name="sparkle" size={15} />AI에게 원본 다시 찾기</button>
    <button type="button" role="menuitem" disabled={viewOnly || registered} onClick={run(onStandard)}><AgentIcon name="plus" size={15} />{registered ? '표준사전 후보예요' : '표준사전에 추가하기'}</button>
    {confirmed && <button type="button" role="menuitem" disabled={viewOnly} onClick={run(onUndoConfirm)}><AgentIcon name="undo" size={15} />확정 되돌리기</button>}
    <hr />
    <button type="button" role="menuitem" className="danger" disabled={viewOnly} onClick={run(onDelete)}><AgentIcon name="trash" size={15} />컬럼 삭제</button>
  </div>;
}

// 2026-11-27(금) [타겟 설계의 컬럼 순서를 마우스로 바꾸게 해 달라는 요청]으로 행 끌어서 옮기기(손잡이 · 놓을 자리 표시 · 키보드) 추가
interface RowDrag {
  dragging: boolean;
  mark?: 'before' | 'after';
  onStart: (id: string) => void;
  onEnd: () => void;
  onOver: (id: string, after: boolean) => void;
  onDrop: (id: string) => void;
  onKey: (id: string, step: -1 | 1) => void;
}

function TargetTableRow({ row, index, viewOnly, selected, drag, onSelect, onConfirm, onDelete, onAsk }: {
  row: TargetColumn; index: number; viewOnly: boolean; selected: boolean; drag: RowDrag;
  onSelect: (id: string, checked: boolean) => void;
  onConfirm: (id: string, confirmed: boolean) => void;
  onDelete: (row: TargetColumn) => void;
  onAsk: (row: TargetColumn) => void;
}) {
  const { updateColumn, togglePrimaryKey, busy } = useDevAiFlow();
  const [menuOpen, setMenuOpen] = useState(false);
  const [standardOpen, setStandardOpen] = useState(false);
  const [definition, setDefinition] = useState(row.definition || '');
  const [standardNotice, setStandardNotice] = useState('');
  const [card, setCard] = useState<'issues' | 'note' | 'sources' | null>(null);
  const registered = row.dictionary === 'public' || row.dictionary === 'project';
  const confirmed = row.decision === 'approved-preview';
  const validName = !!physicalSqlIdentifier(row.physicalName);
  const typeOk = validTargetType(row.type);
  const canReview = validName && targetColumnPhysicalName(row) === row.physicalName && !row.needsPhysicalNameReview;
  // 2026-11-27(금) [칸 안에 오류 글이 길게 붙어 보기 불편하다는 요청]으로 오류 글을 칸에서 빼고 요청 용어 칸의 빨간 박스와 오류 카드로 확인하도록 수정
  const issues = [
    !validName ? `물리명에는 A-Z, 숫자, _ 만 쓸 수 있어요. (현재: ${row.physicalName || '비어 있음'})` : null,
    validName && row.needsPhysicalNameReview ? '임시 물리명이에요. 고친 뒤 확정해 주세요.' : null,
    !typeOk ? `데이터 타입 형식이 맞지 않아요. 예: VARCHAR(10) (현재: ${row.type || '비어 있음'})` : null,
  ].filter((x): x is string => !!x);
  const rowClass = [selected ? 'selected' : '', drag.dragging ? 'dragging' : '', drag.mark ? `drop-${drag.mark}` : ''].filter(Boolean).join(' ') || undefined;
  return <tr className={rowClass}
    onDragOver={event => {
      if (viewOnly) return;
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      drag.onOver(row.id, event.clientY > box.top + box.height / 2);
    }}
    onDrop={event => { event.preventDefault(); drag.onDrop(row.id); }}>
    <td><input type="checkbox" checked={selected} aria-label={`${row.logicalName || index + 1} 행 선택`} onChange={event => onSelect(row.id, event.target.checked)} /></td>
    <td className="num">
      <span className="mt-rank">
        <button type="button" className="mt-drag" draggable={!viewOnly} disabled={viewOnly}
          aria-label={`${row.logicalName || index + 1} 순서 이동 (끌어서 옮기거나 Alt+위·아래 화살표)`} title="끌어서 컬럼 순서를 바꿔요"
          onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', row.id); drag.onStart(row.id); }}
          onDragEnd={drag.onEnd}
          onKeyDown={event => {
            if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
            event.preventDefault();
            drag.onKey(row.id, event.key === 'ArrowUp' ? -1 : 1);
          }}><AgentIcon name="grip" size={18} strokeWidth={2.6} /></button>
        {index + 1}
      </span>
    </td>
    <td>
      <div className={`mt-term-box${issues.length ? ' has-issue' : ''}`}>
      <div className="mt-cell">
        <input className="mt-cell-input" aria-label={`${index + 1}번 요청 용어`} value={row.logicalName} readOnly={viewOnly}
          onChange={event => updateColumn(row.id, { logicalName: event.target.value, decision: 'pending' })}
          onBlur={event => { const name = targetColumnPhysicalName(row, event.currentTarget.value); if (!viewOnly && name !== row.physicalName) updateColumn(row.id, { physicalName: name, decision: 'pending' }); }} />
        {row.primaryKey && <span className="mt-pk"><AgentIcon name="key" size={11} />PK</span>}
      </div>
      {issues.length > 0 && <button type="button" className="mt-issue-btn" onClick={() => setCard('issues')}>오류 {issues.length}건 · 눌러서 확인</button>}
      </div>
      {/* 2026-11-28(토) [요청 용어 아래 설명 글이 눌러야 팝업이 뜨는 줄 알기 어렵다는 요청]으로 설명 글 대신 작은 설명 보기 버튼 표시 */}
      {row.definition && <button type="button" className="mt-note-open" onClick={() => setCard('note')}>설명 보기</button>}
      {standardNotice && <span className="mt-cell-note" role="status">{standardNotice}</span>}
      {card === 'issues' && <InfoCard title="오류 메시지" tone="error" onClose={() => setCard(null)}>
        <p><strong>{row.logicalName || `${index + 1}번 컬럼`}</strong>에서 확인할 내용이 {issues.length}건 있어요.</p>
        <ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>
      </InfoCard>}
      {card === 'note' && <InfoCard title={`${row.logicalName || `${index + 1}번 컬럼`} 설명`} onClose={() => setCard(null)}>
        <p className="mt-info-text">{row.definition}</p>
      </InfoCard>}
      {card === 'sources' && <InfoCard title={`${row.logicalName || `${index + 1}번 컬럼`} 원본 근거`} onClose={() => setCard(null)}>
        <ul>{(row.sources ?? []).map(ref => <li key={`${ref.tableId}-${ref.column}`}>{sourceRefLabel(ref)}</li>)}</ul>
      </InfoCard>}
    </td>
    <td>
      <input className="mt-cell-input mono" aria-label={`${row.logicalName} 물리명`} value={row.physicalName} readOnly={viewOnly} aria-invalid={!validName}
        onChange={event => updateColumn(row.id, { physicalName: event.target.value.toUpperCase(), decision: 'pending' })}
        onBlur={event => { const name = targetColumnPhysicalName(row, row.logicalName, event.currentTarget.value); if (!viewOnly && name !== row.physicalName) updateColumn(row.id, { physicalName: name, decision: 'pending' }); }} />
    </td>
    <td>
      <input className="mt-cell-input mono" list={`mt-types-${row.id}`} aria-label={`${row.logicalName} 데이터 타입`} value={row.type} readOnly={viewOnly} aria-invalid={!typeOk}
        onChange={event => updateColumn(row.id, { type: event.target.value.toUpperCase(), decision: 'pending' })} />
      <datalist id={`mt-types-${row.id}`}>{TYPES.map(type => <option key={type} value={type} />)}</datalist>
    </td>
    <td><SourceChips row={row} onMore={() => setCard('sources')} /></td>
    <td className="mt-statuscell">
      {confirmed ? <span className="mt-ok"><AgentIcon name="check" size={14} />확정</span>
        : <button type="button" className="mt-btn primary tiny" disabled={viewOnly || !canReview || !typeOk} onClick={() => onConfirm(row.id, true)}>확정하기</button>}
    </td>
    <td className="mt-more">
      <button type="button" className="mt-more-btn" aria-label={`${row.logicalName} 더보기`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}><AgentIcon name="dots" size={18} /></button>
      {menuOpen && <RowMenu row={row} viewOnly={viewOnly} busy={busy} confirmed={confirmed} registered={registered}
        onClose={() => setMenuOpen(false)} onPk={() => togglePrimaryKey(row.id)} onAsk={() => onAsk(row)}
        onStandard={() => { setDefinition(row.definition || ''); setStandardOpen(true); }}
        onUndoConfirm={() => onConfirm(row.id, false)} onDelete={() => onDelete(row)} />}
      {standardOpen && createPortal(<div className="mt-modal-overlay" onMouseDown={() => setStandardOpen(false)}>
        <section className="mt-modal" role="dialog" aria-modal="true" aria-label="MAPS 표준사전 추가" onMouseDown={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape') setStandardOpen(false); }}>
          <h2>표준사전에 추가하기</h2>
          <p><strong>{row.logicalName}</strong> · <code>{row.physicalName}</code> · {row.type}</p>
          <label className="mt-label" htmlFor={`mt-def-${row.id}`}>정의</label>
          <input id={`mt-def-${row.id}`} className="mt-input" aria-label="표준용어 정의" value={definition} onChange={event => setDefinition(event.target.value)} />
          <p className="mt-muted">표준사전 서버 등록은 아직 연결되지 않았어요. 정의는 이 화면의 세션 초안에만 반영돼요.</p>
          <div className="mt-modal-actions">
            <button type="button" className="mt-btn" onClick={() => setStandardOpen(false)}>취소</button>
            <button type="button" className="mt-btn primary" disabled={viewOnly || !validName || !typeOk || !definition.trim()} onClick={() => {
              updateColumn(row.id, { definition: definition.trim(), decision: 'pending' });
              setStandardNotice('정의를 세션 초안에 반영했어요. 표준사전에는 적재하지 않았어요.');
              setStandardOpen(false);
            }}>세션 초안에 반영</button>
          </div>
        </section>
      </div>, document.body)}
    </td>
  </tr>;
}

function DeleteConfirmation({ row, onCancel, onConfirm }: {
  row: TargetColumn; onCancel: () => void; onConfirm: () => void;
}) {
  return <div className="mt-modal-overlay" role="presentation" onMouseDown={onCancel}>
    <section className="mt-modal" role="dialog" aria-modal="true" aria-labelledby="mt-delete-title"
      onMouseDown={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape') onCancel(); }}>
      <h2 id="mt-delete-title">컬럼을 삭제할까요?</h2>
      <p><strong>{row.logicalName}</strong> (<code>{row.physicalName}</code>) 컬럼을 타겟 설계에서 빼요.</p>
      <p className="mt-muted">컬럼 목록, JSON, DDL 미리보기와 매핑 화면이 함께 바뀌어요. 실제 DB는 바뀌지 않고, 삭제 후 실행 취소할 수 있어요.</p>
      <div className="mt-modal-actions">
        <button type="button" className="mt-btn" autoFocus onClick={onCancel}>취소</button>
        <button type="button" className="mt-btn primary" onClick={onConfirm}>컬럼 삭제</button>
      </div>
    </section>
  </div>;
}

function ColumnReportTable({ columns }: { columns: TargetColumn[] }) {
  return <div className="mt-tablewrap"><table className="mt-plain">
    {/* 2026-11-28(토) [상태 · 세션 검토 열을 빼 달라는 요청]으로 상태 열 제거 */}
    <thead><tr><th>업무 용어 / 물리명</th><th>자료형</th><th>원본 근거</th></tr></thead>
    <tbody>
      {columns.map(row => <tr key={row.id}>
        <td><strong>{row.logicalName}</strong>{row.primaryKey && <span className="mt-pk">PK</span>}<br /><code>{row.physicalName}</code></td>
        <td>{row.type}</td>
        <td>{row.sources?.length ? row.sources.map(sourceRefLabel).join(', ') : '원본 없음'}</td>
      </tr>)}
      {columns.length === 0 && <tr><td colSpan={3} className="mt-muted">아직 컬럼이 없어요. 타겟 설계 탭에서 추가해 주세요.</td></tr>}
    </tbody>
  </table></div>;
}

function stepFlags(flow: ReturnType<typeof useDevAiFlow>, saved: boolean, empty: boolean) {
  const confirmed = flow.columns.filter(row => row.decision === 'approved-preview').length;
  return {
    confirmed,
    meta: <>컬럼 {flow.columns.length}개 · 확정 {confirmed}개</>,
    done: (saved ? ['design', 'review'] : []) as TargetStep[],
    locked: (empty ? ['review', 'confirm'] : []) as TargetStep[],
  };
}

export function TargetDesignPage() {
  const flow = useDevAiFlow();
  const { session } = useSession();
  const viewOnly = session?.role !== 'admin' || !flow.admin;
  const [multiSourceDesign, setMultiSourceDesign] = useState(false);
  const steps = useTargetSteps(viewOnly);
  const { confirmed, meta, done, locked } = stepFlags(flow, steps.saved, steps.empty);
  const metaReady = isMetaDesignReady(flow.result, flow.batchId);
  const [notification, setNotification] = useState('');
  const [pendingDelete, setPendingDelete] = useState<TargetColumn | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  const [prompt, setPrompt] = useState<{ text: string; nonce: number } | null>(null);
  const [sqlOpen, setSqlOpen] = useState(false);
  const [contextError, setContextError] = useState('');
  const metadataPicker = useRef<HTMLInputElement>(null);
  const businessPicker = useRef<HTMLInputElement>(null);
  const rowsReadOnly = viewOnly || !!flow.targetFile;
  const selectedRows = flow.columns.filter(row => selectedIds.includes(row.id));
  const allSelected = flow.columns.length > 0 && selectedRows.length === flow.columns.length;
  const outputNames = targetOutputNames(flow.physicalName);
  const standardAgreement = publicStandardAgreement(flow.columns, flow.result);
  const starters = flow.recommended.slice(0, 8);
  const ask = (text: string) => setPrompt({ text, nonce: Date.now() });

  const confirmDelete = () => {
    if (!pendingDelete || viewOnly) { setPendingDelete(null); return; }
    const deleted = flow.removeColumn(pendingDelete.id);
    setSelectedIds(ids => ids.filter(id => id !== pendingDelete.id));
    setPendingDelete(null);
    if (deleted) setNotification(`${pendingDelete.logicalName} 컬럼을 목록에서 뺐어요.`);
  };
  const confirmColumns = (all = false) => {
    if (!steps.canConfirmAll || viewOnly) {
      setNotification('물리명 오류나 중복이 없는지 먼저 확인해 주세요.');
      return;
    }
    const ids = (all ? steps.pending : selectedRows.length ? selectedRows : steps.pending).map(row => row.id);
    flow.confirmColumns(ids, true);
    setNotification(`${ids.length}개 컬럼을 확정했어요.`);
  };
  const upload = (kind: 'customer_metadata' | 'business_concept', input: HTMLInputElement) => {
    const selected = input.files?.[0];
    input.value = '';
    if (!selected) return;
    setContextError('');
    void flow.uploadContext(kind, selected).catch(error => setContextError(error instanceof Error ? error.message : '파일을 확인하지 못했어요.'));
  };
  const contextLine = (label: string, value?: { linked: number; unmatched: number; ambiguous: number }) => value &&
    <div className="mt-muted">{label}: 연결 {value.linked}개 · 미연결 {value.unmatched}개 · 중복 {value.ambiguous}개</div>;

  if (multiSourceDesign && !viewOnly) return <PageGuard><MultiSourceTargetDesign key={flow.batchId} initialFileId={flow.bronze?.fileId} onBack={() => setMultiSourceDesign(false)} /></PageGuard>;
  return <PageGuard><TargetFrame title="타겟 모델 설계"
    active="design" meta={meta} done={done} locked={locked} lockHint="컬럼을 하나 이상 추가하면 열려요" onGo={step => void steps.go(step)}
    agent={<AiAgentPanel viewOnly={!!viewOnly} onNotice={setNotification} externalPrompt={prompt} />}
    footer={<StepFooter hint={flow.busy ? '처리 중이에요…' : `확정 ${confirmed} / ${flow.columns.length}`}
      right={<button type="button" className="mt-btn primary" disabled={steps.empty || flow.busy} onClick={() => void steps.go('review')}>타겟 검토</button>} />}>
    <BronzeSourcePicker disabled={viewOnly} onConnectSources={() => setMultiSourceDesign(true)} />
    {!metaReady && <div className="mt-banner warn" role="status"><span><strong>Source 스키마를 확인한 뒤 설계를 시작할 수 있어요.</strong> 위 Source 목록에서 준비 상태를 확인해 주세요. 메타데이터가 없다면 데이터 준비 단계에서 Schema Registry와 자료형 추론이 끝난 뒤 다시 확인해 주세요.</span>
      <Link to={ROUTES.progress} className="mt-btn small">진행 현황으로</Link></div>}
    {flow.designError && <p className="mt-banner error" role="alert"><span>{flow.designError}</span></p>}
    {metaReady && <>
      <section className="mt-section" aria-label="타겟 테이블 정보">
        <div className="mt-row">
          <div className="mt-field" style={{ flex: '0 1 200px' }}><span className="mt-label">회원사</span><div className="mt-customer">{flow.customerName}</div></div>
          <div className="mt-field"><label htmlFor="mt-table-logical">타겟 테이블</label>
            <input id="mt-table-logical" className="mt-input" value={flow.tableName} readOnly={viewOnly} onChange={event => flow.setTableName(event.target.value)} /></div>
          <div className="mt-field"><label htmlFor="mt-table-physical">테이블 물리명</label>
            <input id="mt-table-physical" className="mt-input mono" value={flow.physicalName} readOnly={viewOnly} aria-invalid={!outputNames} maxLength={60} placeholder="예: TB_C" autoCapitalize="characters"
              onChange={event => flow.setPhysicalName(event.target.value)} /></div>
        </div>
        {/* 2026-11-28(토) [물리명 입력 조건 안내가 눈에 안 띈다는 요청]으로 조건 안내를 빨간색으로 강조 */}
        <div className={outputNames ? 'mt-muted' : 'mt-muted mt-rule-red'} style={{ marginTop: 8 }}>{outputNames
          ? `JSON: ${outputNames.jsonFileName} · Gold 기본 이름: ${outputNames.goldBaseName}`
          : 'A–Z, 0–9, 밑줄(_)만 쓸 수 있고 첫 글자는 영문 대문자여야 해요.'}</div>
        <div className="mt-divider">
          {/* 2026-11-28(토) [설계 참고 자료 영역의 문구와 순서를 정리해 달라는 요청]으로 안내 문구를 버튼 아래로 옮기고 조건 문구를 빨간 작은 글씨 두 줄로 수정 */}
          <div className="mt-ref">
            <span className="mt-ref-name">{flow.result?.source?.displayName ?? flow.file?.name}</span>
            {!viewOnly && <div className="mt-ref-actions">
              <input ref={metadataPicker} type="file" accept=".csv,.json" aria-label="고객 메타데이터 파일" hidden onChange={event => upload('customer_metadata', event.currentTarget)} />
              <button type="button" className="mt-btn small" disabled={flow.busy || flow.contextBusy} onClick={() => metadataPicker.current?.click()}>고객 메타데이터 업로드</button>
              <input ref={businessPicker} type="file" accept=".csv,.json" aria-label="업무개념데이터 파일" hidden onChange={event => upload('business_concept', event.currentTarget)} />
              <button type="button" className="mt-btn small" disabled={flow.busy || flow.contextBusy} onClick={() => businessPicker.current?.click()}>업무개념데이터 업로드</button>
            </div>}
          </div>
          <div className="mt-ref-title">설계 중 참고할 수 있는 자료를 업로드할 수 있어요</div>
          <div className="mt-ref-rule" role="status">
            <div>CSV 또는 JSON 256 KiB까지 받아요. 이 화면 세션에서만 유지돼요.</div>
            <div>AI에게 질문할 때 일치한 컬럼의 설명만 모델에 전달돼요.</div>
          </div>
          {contextLine('고객 메타데이터', flow.contextUploads.customer_metadata)}
          {contextLine('업무개념데이터', flow.contextUploads.business_concept)}
          {contextError && <div className="mt-error" role="alert">{contextError}</div>}
        </div>
      </section>
      {flow.targetFile && <div className="mt-banner" role="status"><span>선택한 타겟 파일: <strong>{flow.targetFile.name}</strong></span>
        <button type="button" className="mt-btn small" disabled={flow.busy} onClick={() => flow.setTargetFile()}>타겟 파일 제외</button></div>}
      {(notification || flow.lastRemoved) && <div className="mt-banner ok" role="status">
        <span>{notification || '삭제한 컬럼을 복원할 수 있어요.'}</span>
        {flow.lastRemoved && <button type="button" className="mt-btn small" disabled={viewOnly}
          onClick={() => { if (flow.undoRemove()) setNotification('방금 삭제한 컬럼을 복원했어요.'); }}>삭제 실행 취소 · {flow.lastRemoved.column.logicalName}</button>}
      </div>}
      <section className="mt-section" aria-label="공공표준 일치율" style={{ marginBottom: 12 }}>
        <div className="mt-row" style={{ alignItems: 'baseline', gap: 12 }}>
          <strong>공공표준 일치율</strong>
          <strong style={{ fontSize: 22 }}>{standardAgreement.percent === null ? '평가 전' : standardAgreement.percent + '%'}</strong>
          <span className="mt-muted">일치 {standardAgreement.matched} / 설계 {standardAgreement.total}개 · 표준 후보 근거 {standardAgreement.referenced}개</span>
        </div>
        <div className="mt-muted">공공표준 후보의 물리명·자료형 일치 기준. 신규·미확인 컬럼은 전체에 포함되며 AI 정확도는 아닙니다.</div>
      </section>
      <div className="mt-tablewrap" aria-label="타겟 컬럼 설계">
        {flow.columns.length > 0 ? <table className="mt-table">
          <colgroup><col style={{ width: 40 }} /><col style={{ width: 128 }} /><col style={{ width: 230 }} /><col style={{ width: 170 }} /><col style={{ width: 160 }} /><col style={{ width: 190 }} /><col style={{ width: 110 }} /><col style={{ width: 52 }} /></colgroup>
          <thead><tr>
            <th><input type="checkbox" checked={allSelected} aria-label="전체 선택" onChange={event => setSelectedIds(event.target.checked ? flow.columns.map(row => row.id) : [])} /></th>
            {/* 2026-11-28(토) [# 대신 컬럼 순서 변경이라고 보여 달라는 요청]으로 헤더 이름 수정 */}
            <th>컬럼 순서 변경</th><th>요청 용어</th><th>물리명</th><th>데이터 타입</th><th>원본 근거</th><th>상태</th><th aria-label="더보기" />
          </tr></thead>
          <tbody>{flow.columns.map((row, index) => <TargetTableRow key={row.id} row={row} index={index} viewOnly={rowsReadOnly}
            selected={selectedIds.includes(row.id)}
            drag={{
              dragging: dragId === row.id,
              mark: dragId && dragId !== row.id && dropAt?.id === row.id ? (dropAt.after ? 'after' : 'before') : undefined,
              onStart: setDragId,
              onEnd: () => { setDragId(null); setDropAt(null); },
              onOver: (id, after) => setDropAt(prev => prev?.id === id && prev.after === after ? prev : { id, after }),
              onDrop: id => {
                if (dragId && flow.moveColumn(dragId, id, dropAt?.id === id ? dropAt.after : false)) setNotification('컬럼 순서를 바꿨어요.');
                setDragId(null); setDropAt(null);
              },
              onKey: (id, step) => { if (flow.moveColumnBy(id, step)) setNotification('컬럼 순서를 바꿨어요.'); },
            }}
            onSelect={(id, checked) => setSelectedIds(ids => checked ? [...ids, id] : ids.filter(item => item !== id))}
            onConfirm={(id, value) => flow.confirmColumns([id], value)} onDelete={setPendingDelete}
            onAsk={item => ask(`${item.logicalName} 원본 컬럼 다시 찾아줘`)} />)}</tbody>
        </table> : <div className="mt-empty">
          <span className="mt-empty-icon"><AgentIcon name="table" size={26} /></span>
          <strong>아직 컬럼이 없어요</strong>
          {/* 2026-11-28(토) [안내 문구가 중간에 줄바꿈된다는 요청]으로 한 줄로 나오도록 수정 */}
          <p className="mt-empty-line">오른쪽 MAPS 에이전트에 필요한 업무 용어를 입력하면, 연결된 META 스키마에서 찾아 컬럼으로 추가해요.</p>
          <div className="mt-chips">{starters.map(entry =>
            <button type="button" key={entry.key} disabled={viewOnly} onClick={() => ask(`${entry.term} 추가해줘`)}>{entry.term}</button>)}</div>
          <button type="button" className="mt-btn primary" disabled={viewOnly} onClick={() => ask(targetPriorityPrompt)}>타겟 컬럼 1개 추천</button>
        </div>}
      </div>
      <div className="mt-actions">
        <button type="button" className="mt-btn" disabled={viewOnly || !flow.result || flow.busy || flow.columns.length >= 64}
          onClick={() => setNotification(flow.addManualColumn()
            ? '원본이 연결되지 않은 컬럼을 추가했어요. 이름 · 물리명 · 자료형을 입력하고 확정해 주세요.'
            : '직접 추가할 수 없어요. Source 연결과 컬럼 수를 확인해 주세요.')}>+ 직접 추가</button>
        <button type="button" className="mt-btn primary" disabled={viewOnly || !steps.canConfirmAll || steps.pending.length === 0} onClick={() => confirmColumns(false)}>
          {selectedRows.length ? `선택 ${selectedRows.length}개 확정하기` : `전체 컬럼 확정하기 · ${steps.pending.length}개`}</button>
        <button type="button" className="mt-btn" disabled={!flow.columns.length}
          onClick={() => navigator.clipboard?.writeText((selectedRows.length ? selectedRows : flow.columns).map(row => `${row.logicalName}\t${row.physicalName}\t${row.type}`).join('\n'))
            .then(() => setNotification(selectedRows.length ? '선택한 행을 복사했어요.' : '표를 복사했어요.')).catch(() => setNotification('복사를 허용해 주세요.'))}>
          {selectedRows.length ? `선택 행 복사 · ${selectedRows.length}개` : '표 복사'}</button>
      </div>
      <details className="mt-sql" open={sqlOpen} onToggle={event => setSqlOpen(event.currentTarget.open)}>
        <summary>SQL 미리보기 {sqlOpen ? '접기' : '열기'}</summary>
        {sqlOpen && <pre className="mt-code">{syntheticFullTargetDdl(flow.physicalName, flow.columns)}</pre>}
      </details>
    </>}
    {steps.blocked && steps.draftValidation && <IssuesDialog issues={steps.draftValidation.issues} canConfirmAll={steps.canConfirmAll}
      pendingCount={steps.pending.length} viewOnly={viewOnly} onBack={() => steps.setBlocked(false)}
      onConfirmAll={() => { confirmColumns(true); steps.setBlocked(false); }} />}
    {pendingDelete && <DeleteConfirmation row={pendingDelete} onCancel={() => setPendingDelete(null)} onConfirm={confirmDelete} />}
  </TargetFrame></PageGuard>;
}

export function TargetReviewPage() {
  const flow = useDevAiFlow();
  const { session } = useSession();
  const navigate = useNavigate();
  const viewOnly = session?.role !== 'admin' || !flow.admin;
  const steps = useTargetSteps(viewOnly);
  const { meta, done, locked } = stepFlags(flow, steps.saved, steps.empty);
  const [reportTab, setReportTab] = useState<'table' | 'json' | 'sql'>('table');
  const outputNames = targetOutputNames(flow.physicalName);
  const issues = steps.draftValidation?.issues ?? [];
  const flagged = new Set(issues.map(item => item.columnId).filter((id): id is string => !!id));
  const passedColumns = flow.columns.filter(row => !flagged.has(row.id));
  const json = JSON.stringify(targetSpec(flow.customerName, flow.tableName, flow.physicalName, flow.columns, false), null, 2);
  const sql = syntheticFullTargetDdl(flow.physicalName, flow.columns);
  const code = reportTab === 'json' ? json : sql;
  const ready = !!flow.result && flow.columns.length > 0;

  return <PageGuard><TargetFrame title="타겟 모델 설계"
    active="review" meta={meta} done={done} locked={locked} lockHint="컬럼을 하나 이상 추가하면 열려요" onGo={step => void steps.go(step)}
    footer={<StepFooter hint={ready ? (issues.length ? `확인 필요 ${issues.length}건` : '모든 항목이 통과했어요') : undefined}
      left={<button type="button" className="mt-btn" onClick={() => navigate(TARGET_TAB_ROUTE.design)}>타겟 설계</button>}
      right={<button type="button" className="mt-btn primary" disabled={steps.empty || flow.busy} onClick={() => void steps.go('confirm')}>타겟 확정</button>} />}>
    {!flow.result && <div className="mt-banner warn" role="alert"><span>Source 분석 결과가 필요해요. 타겟 설계 탭에서 Source를 연결해 주세요.</span></div>}
    {flow.designError && <p className="mt-banner error" role="alert"><span>{flow.designError}</span></p>}
    {ready && <section className={`mt-summary${issues.length ? ' error' : ''}`} aria-label="검토 요약">
      <div className="mt-summary-head">
        <div style={{ flex: 1 }}>
          <strong>{issues.length ? `확인할 항목이 ${issues.length}건 있어요` : '확정할 준비가 됐어요'}</strong>
          {/* 2026-11-28(토) [확정할 준비가 됐어요 아래 정보를 회원사와 타겟 테이블로 줄바꿈해 보여 달라는 요청]으로 수정 */}
          <span className="mt-summary-info">회원사 : {flow.customerName}</span>
          <span className="mt-summary-info">타겟 테이블 : {flow.tableName}</span>
        </div>
        <StatusChip tone="green">통과 {passedColumns.length}</StatusChip>
        {issues.length > 0 && <StatusChip tone="red">확인 필요 {issues.length}</StatusChip>}
      </div>
      {issues.map((item, index) => <div className="mt-check" key={`${item.columnId ?? 'table'}-${index}`}>
        <div style={{ flex: 1 }}><b>{item.label}</b><span className="d">{item.reason}</span></div>
        <button type="button" className="mt-btn small" onClick={() => navigate(TARGET_TAB_ROUTE.design)}>고치러 가기</button>
      </div>)}
      {passedColumns.length > 0 && <details className="mt-fold" style={{ marginTop: 12 }}>
        <summary>통과한 컬럼 <small>{passedColumns.length}개</small></summary>
        {passedColumns.map(row => <div className="mt-pass" key={row.id}>
          <span className="ic"><AgentIcon name="check" size={14} /></span>
          <span><strong>{row.logicalName}</strong> · <code>{row.physicalName}</code> · {row.type}</span>
        </div>)}
      </details>}
    </section>}
    {flow.columns.length === 0 && flow.result && <div className="mt-banner" role="status"><span>아직 컬럼이 없어요. 타겟 설계 탭에서 컬럼을 추가해 주세요.</span></div>}
    {flow.columns.length > 0 && <section className="mt-section" aria-label="타겟 전체 결과">
      {/* 2026-11-28(토) [제목 앞 테이블 이름과 가운데 점을 빼 달라는 요청]으로 타겟 전체 구조만 남기도록 수정 */}
      <h2>타겟 전체 구조</h2>
      <div className="mt-section-sub">{outputNames
        ? `JSON ${outputNames.jsonFileName} · DDL ${outputNames.ddlFileName} · Gold 기본 이름 ${outputNames.goldBaseName} (미연동) · 실제 DB 실행 없음`
        : '유효한 타겟 물리명을 입력해야 출력 이름을 만들 수 있어요.'}</div>
      <div className="mt-tabs" role="tablist" aria-label="타겟 출력 형식">
        {([['table', '전체 테이블'], ['json', 'JSON'], ['sql', 'SQL DDL']] as const).map(([key, label]) =>
          <button key={key} type="button" role="tab" className="t" aria-selected={reportTab === key} onClick={() => setReportTab(key)}>{label}</button>)}
        {reportTab !== 'table' && <span className="tools"><CopyButton text={code} label={reportTab === 'json' ? 'JSON 복사' : 'DDL 복사'} />
          <button type="button" className="mt-btn small" disabled={!outputNames} onClick={() => {
            if (!outputNames) return;
            downloadPreviewText(reportTab === 'json' ? outputNames.jsonFileName : outputNames.ddlFileName,
              code, reportTab === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8');
          }}>{reportTab === 'json' ? 'JSON 다운로드' : 'DDL 다운로드'}</button></span>}
      </div>
      <div style={{ marginTop: 12 }}>{reportTab === 'table' ? <ColumnReportTable columns={flow.columns} />
        : <pre className="mt-code" style={{ marginTop: 0 }} aria-label={reportTab === 'sql' ? '전체 타겟 SQL DDL' : '전체 타겟 JSON'}>{code}</pre>}</div>
      <p className="mt-muted" style={{ marginTop: 10 }}>전체 컬럼으로 만든 결과예요. 잘못된 물리명이나 지원하지 않는 자료형은 SQL에서 임시 이름과 자료형으로 바뀌어요. 데이터베이스 실행, 저장, 발행은 하지 않아요.</p>
    </section>}
    {steps.blocked && steps.draftValidation && <IssuesDialog issues={steps.draftValidation.issues} canConfirmAll={steps.canConfirmAll}
      pendingCount={steps.pending.length} viewOnly={viewOnly} onBack={() => steps.setBlocked(false)}
      onConfirmAll={() => { flow.confirmColumns(steps.pending.map(row => row.id), true); steps.setBlocked(false); }} />}
  </TargetFrame></PageGuard>;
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
  const [recentConfirmation, setRecentConfirmation] = useState<DictionaryRegistrationScope & { companyId: string; session: typeof session }>();
  const currentScope = useRef({ batchId, companyId, session });
  currentScope.current = { batchId, companyId, session };
  const visibleInventory = inventory?.companyId === companyId && inventory?.session === session ? inventory?.value : undefined;
  const deleteRow = pendingDelete?.companyId === companyId ? pendingDelete?.row : undefined;
  useEffect(() => { setDeleteError(''); setPendingDelete(undefined); setRecentConfirmation(undefined); }, [companyId, session, batchId]);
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
  const pendingRequest = useRef<{ key: string; id: string }>();
  const activeBatch = useRef(batchId);
  activeBatch.current = batchId;
  useEffect(() => {
    setServerTarget(undefined); setServerError(''); setAskRevoke(false);
    if (!targetApi || !batchId) return;
    const request = new AbortController();
    targetApi.get(batchId, request.signal).then(value => { if (!request.signal.aborted) setServerTarget(value); })
      .catch(error => { if (!request.signal.aborted) setServerError(error instanceof Error ? error.message : '확정 상태를 읽지 못했어요.'); });
    return () => request.abort();
  }, [targetApi, batchId]);
  const currentSaved = (flow.activeDesignId !== '') && flow.designedTargets.some(item => item.id === flow.activeDesignId);
  const pendingDrafts = e2eSession.drafts.filter(draft => !draft.persistedRevision);
  const currentConfirmation = recentConfirmation && recentConfirmation.batchId === batchId &&
    recentConfirmation.companyId === companyId && recentConfirmation.session === session && !pendingDrafts.length
    ? recentConfirmation : undefined;
  const primaryFileId = pendingDrafts.length === 1 ? pendingDrafts[0].workspace.bronze?.fileId : undefined;
  const bronzeApi = provider.bronzeSources;
  const [additionalFiles, setAdditionalFiles] = useState<BronzeSourceSummary[]>([]);
  const [additionalFileId, setAdditionalFileId] = useState('');
  useEffect(() => {
    setAdditionalFiles([]);
    setAdditionalFileId('');
    if (!bronzeApi || !batchId || !primaryFileId || viewOnly) return;
    const controller = new AbortController();
    void bronzeApi.list(batchId, controller.signal).then(value => {
      if (!controller.signal.aborted) setAdditionalFiles(value.sources.filter(file =>
        file.fileId !== primaryFileId && file.state === 'ready' && !!file.revision));
    }).catch(() => undefined);
    return () => controller.abort();
  }, [batchId, bronzeApi, primaryFileId, viewOnly]);
  const reviewedTargetCount = pendingDrafts.filter(draft => canMarkDevE2eTarget(draft, batchId)).length;
  const allTargetsReviewed = pendingDrafts.length > 0 &&
    reviewedTargetCount === pendingDrafts.length;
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
  const pendingKeyContract = (!supportsDesignSelection || !supportsKeyPolicy) &&
    (pendingDrafts.some(draft => !!draft.workspace.primaryKeyColumnId) || !!selectedPk);
  const allReviewed = !unsavedPk && canConfirmAllDrafts(pendingDrafts, supportsDesignSelection, supportsDesignMetadata);
  async function confirmAll() {
    if (!targetApi || !batchId || !companyId || !serverTarget || serverBusy || pendingKeyContract || !allReviewed) return;
    const scope = currentScope.current;
    const additionalDesign = serverTarget.state === 'confirmed';
    setServerBusy(true); setServerError('');
    try {
      const body = { ...buildTargetConfirmBody(pendingDrafts, '', supportsDesignSelection, supportsDesignMetadata,
        buildSelectedPkPolicies(pendingDrafts)), additionalDesign };
      const additionalFile = additionalFiles.find(file => file.fileId === additionalFileId);
      if (additionalFile?.revision && body.sourceReferences?.length === 1) {
        body.sourceReferences.push({ fileId: additionalFile.fileId, schemaRevision: additionalFile.revision });
        delete body.tableSources;
      }
      const draftKey = JSON.stringify([batchId, { ...body, additionalDesign: undefined }]);
      if (pendingRequest.current?.key !== draftKey) pendingRequest.current = { key: draftKey, id: crypto.randomUUID() };
      const confirmation = await targetApi.confirm(batchId, { ...body, requestId: pendingRequest.current.id });
      // 2026-11-27(금) [타겟모델 저장 중 다른 화면에 갔다 오면 AI 매핑 메뉴가 막히던 제보]로 저장이 끝나면 화면을 떠났어도 AI 매핑 열림 상태를 다시 읽게 알림 추가
      window.dispatchEvent(new Event(TARGET_CONFIRMED_EVENT));
      const latest = await targetApi.get(batchId);
      const listing = await targetApi.listCustomerTables(companyId);
      if (currentScope.current.batchId !== batchId || currentScope.current.companyId !== companyId ||
          currentScope.current.session !== scope.session) return;
      const savedRows = listing.tables.filter(row => row.batchId === batchId && row.revision === confirmation.revision);
      if (listing.companyId !== companyId || savedRows.length !== body.tables.length ||
          !body.tables.every(table => savedRows.some(row => row.tableId === table.tableId)))
        throw new Error('서버에 저장된 새 타겟 판본을 확인하지 못했어요. 목록을 다시 확인해 주세요.');
      if (!additionalDesign && (latest.state !== 'confirmed' || latest.revision !== confirmation.revision ||
          latest.structureFingerprint !== confirmation.structureFingerprint))
        throw new Error('서버의 타겟 확정 판본을 확인하지 못했어요. 새로고침 후 다시 확인해 주세요.');
      setServerTarget(latest);
      setInventory({ companyId, session, value: listing });
      e2eSession.markPersisted(pendingDrafts.map(draft => draft.preview.previewId), confirmation.revision);
      pendingRequest.current = undefined;
      setSaveNotice(additionalDesign ? '새 타겟 판본을 저장했어요. 기존 타겟과 매핑 이력은 유지됩니다.' : '타겟 설계를 서버에 확정했어요.');
      setInventoryVersion(version => version + 1);
      setRecentConfirmation({ batchId, revision: confirmation.revision, companyId, session,
        targets: savedRows.filter(row => row.status !== 'rejected').map(row => ({ tableId: row.tableId, name: row.name })) });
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
      if (latest.state === 'confirmed' && latest.revision === expected.revision) throw new Error('서버 확정 취소 상태를 확인하지 못했어요.');
      pendingRequest.current = undefined;
      setAskRevoke(false);
      setRecentConfirmation(undefined);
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
      setRecentConfirmation(current => {
        if (!current || current.batchId !== row.batchId || current.revision !== row.revision) return current;
        const targets = current.targets.filter(target => target.tableId !== row.tableId);
        return targets.length ? { ...current, targets } : undefined;
      });
      if (row.batchId === scope.batchId && currentScope.current.batchId === scope.batchId) {
        e2eSession.removeTargetDraft(row.tableId);
        if (flow.physicalName.trim() === row.tableId) flow.startNewTarget();
        setServerTarget(undefined); setAskRevoke(false);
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

  const isConfirmed = serverTarget?.state === 'confirmed';
  const hasPendingDesign = pendingDrafts.length > 0;
  const statusNote = isConfirmed && !hasPendingDesign ? `서버에 확정했어요 · ${formatKst(serverTarget.confirmedAt)}`
    : pendingKeyContract ? 'PK 지정은 세션 초안에만 저장돼요. PK 서버 적재 계약이 연결되기 전에는 이 설계를 서버에 확정할 수 없어요.'
    : !allReviewed ? '모든 타겟 초안의 컬럼을 검토하고 세션에 저장하면 확정할 수 있어요.'
    : '확정하면 타겟 설계가 서버에 기록돼요.';
  const goStep = (step: TargetStep) => navigate(TARGET_TAB_ROUTE[step]);
  return <PageGuard><TargetFrame title="타겟 모델 설계"
    active="confirm" meta={<>타겟 {e2eSession.drafts.length}개 · 검토 완료 {reviewedTargetCount}개</>}
    done={isConfirmed && !hasPendingDesign ? ['design', 'review', 'confirm'] : currentSaved ? ['design', 'review'] : []} onGo={goStep}
    footer={<StepFooter hint={isConfirmed && !hasPendingDesign ? undefined : statusNote}
      left={<button type="button" className="mt-btn" onClick={() => goStep('review')}>타겟 검토</button>}
      right={(!isConfirmed || hasPendingDesign) && <button type="button" className="mt-btn primary"
        disabled={viewOnly || !targetApi || !allReviewed || pendingKeyContract || serverBusy || !serverTarget}
        aria-describedby="maps-target-completion-unavailable" onClick={() => void confirmAll()}>
        {serverBusy ? '처리 중…' : isConfirmed ? '새 타겟 추가 저장' : '타겟 설계 완료'}</button>} />}>
    {!flow.result && <div className="mt-banner warn" role="alert"><span>Source 분석 결과가 필요해요. 타겟 설계 탭에서 Source를 연결해 주세요.</span></div>}
    {flow.designError && <p className="mt-banner error" role="alert"><span>{flow.designError}</span></p>}
    {saveNotice && <div className="mt-banner ok" role="status"><span>{saveNotice}</span></div>}
    {serverError && <p className="mt-banner error" role="alert"><span>{serverError}</span></p>}
    {additionalFiles.length > 0 && hasPendingDesign && !viewOnly && <section className="target-source-card" aria-label="타겟테이블 사용 원본">
      <label className="target-source-label" htmlFor="additional-target-source">
        {additionalFiles.length === 1
          ? `${additionalFiles[0].displayName}에도 이 타겟테이블을 사용할까요?`
          : '다른 원본에도 이 타겟테이블을 사용할까요?'}
      </label>
      <div className="target-source-select-wrap">
        <select id="additional-target-source" className="target-source-select" disabled={serverBusy}
          value={additionalFileId} onChange={event => setAdditionalFileId(event.target.value)}>
          <option value="">현재 원본만 사용</option>
          {additionalFiles.map(file => <option key={file.fileId} value={file.fileId}>{additionalFiles.length === 1 ? '같은 타겟테이블 사용' : `${file.displayName}에도 사용`}</option>)}
        </select>
      </div>
      {additionalFileId && <p className="target-source-note" role="status">선택한 원본은 파일별로 매핑해요.</p>}
    </section>}
    {isConfirmed && !hasPendingDesign ? <section className="mt-done" aria-label="타겟 확정 완료">
      <span className="mt-done-icon"><AgentIcon name="check" size={20} /></span>
      <div style={{ flex: 1 }}><strong>타겟 설계를 확정했어요</strong><span className="mt-muted">{statusNote}</span></div>
      {askRevoke
        ? <>
          <p role="alert" className="mt-muted" style={{ flexBasis: '100%', margin: 0 }}>현재 타겟 확정과 매핑 결정 {serverTarget.mappingDecisionIds?.length ?? '확인 필요'}건을 함께 되돌려요. 초안과 이력은 보존해요.</p>
          <button type="button" className="mt-btn" onClick={() => setAskRevoke(false)}>돌아가기</button>
          <button type="button" className="mt-btn primary" disabled={viewOnly || serverBusy || !Array.isArray(serverTarget.mappingDecisionIds)} onClick={() => void revokeAll()}>매핑 결정과 함께 확정 취소</button>
        </>
        : <>
          <button type="button" className="mt-btn" disabled={viewOnly || serverBusy} onClick={() => { flow.startNewTarget(); navigate(paths.target); }}>+ 타겟테이블 추가하기</button>
          <button type="button" className="mt-btn" disabled={viewOnly || serverBusy} onClick={() => setAskRevoke(true)}>확정 취소</button>
          <Link className="mt-btn primary" to={paths.mapping}
            state={recentConfirmation?.batchId === batchId && recentConfirmation ? { targetBatchId: batchId, targetRevision: recentConfirmation.revision } : undefined}>AI 매핑으로 이동</Link>
        </>}
    </section> : <>
      <div>
        <h2 style={{ margin: 0, fontSize: 18 }}>타겟 설계를 완료할까요?</h2>
        {/* 2026-11-28(토) [확정 안내에서 회원사를 빼고 주의 문구를 빨간 글씨로 보여 달라는 요청]으로 수정 */}
        <div className="mt-section-sub mt-caution">주의(!) 확정하면 서버에 기록돼요. 신규 표준을 확인한 뒤 AI 매핑으로 이동할 수 있어요.</div>
      </div>
      <div className="mt-stats">
        <div className="mt-stat"><b>{pendingDrafts.length}</b><span>저장할 타겟</span></div>
        <div className={`mt-stat${reviewedTargetCount === pendingDrafts.length ? '' : ' warn'}`}><b>{reviewedTargetCount}</b><span>검토 완료</span></div>
        <div className="mt-stat"><b>{visibleInventory ? visibleInventory.tables.length : '—'}</b><span>서버에 확정된 타겟</span></div>
      </div>
      {flow.designedTargets.length > 0 && <section aria-label="현재 설계 초안">
        <div className="mt-label">현재 설계 초안 · {flow.designedTargets.length}개</div>
        <div className="mt-drafts">{flow.designedTargets.map(item => <button type="button" key={item.id}
          className="mt-draft" aria-pressed={item.id === flow.activeDesignId}
          disabled={!currentSaved && flow.columns.length > 0}
          onClick={() => { flow.selectTargetDesign(item.id); setSaveNotice('세션 타겟 초안을 열었어요.'); }}>
          <span><strong>{item.targetLogical}</strong><br /><code>{item.targetPhysical}</code></span>
          {item.id === flow.activeDesignId && <em>현재 선택</em>}
        </button>)}</div>
      </section>}
      <div className="mt-actions">
        <button type="button" className="mt-btn" disabled={!!viewOnly || (!currentSaved && flow.columns.length > 0)} onClick={() => { flow.startNewTarget(); navigate(paths.target); }}>+ 타겟테이블 추가하기</button>
      </div>
      <p id="maps-target-completion-unavailable" className="mt-muted" role="status">{statusNote}</p>
      {!targetApi && import.meta.env.MODE === 'development' && <div className="mt-actions">
        <button type="button" className="mt-btn"
          disabled={!canCompleteAllDevTargets || e2eSession.e2eAllTargetsReady}
          onClick={() => setSaveNotice(e2eSession.markAllDevE2eTargets()
            ? '전체 타겟의 DEV 세션 검토를 표시했어요. 운영 타겟/표준화 승인, 저장, Gold 적재는 하지 않았어요.'
            : '저장된 타겟을 모두 검토하고 현재 배치의 최신 초안을 다시 선택해 주세요.')}>
          전체 타겟 설계 완료 (DEV 세션)
        </button>
        {e2eSession.e2eAllTargetsReady && canCompleteAllDevTargets && <Link className="mt-btn primary" to={paths.mapping}>DEV 세션 AI 매핑 미리보기로</Link>}
      </div>}
    </>}
    {companyId && !viewOnly && <DictionaryRegistrationPanel key={JSON.stringify([companyId, batchId, currentConfirmation?.revision])}
      api={provider.publicTermSnapshot} scope={currentConfirmation} customerName={flow.customerName} disabled={serverBusy} />}
    {(companyId || currentSaved || flow.designedTargets.length > 0) && <details className="mt-fold" aria-label="회원사 타겟 테이블 관리">
      <summary>타겟 테이블 관리 <small>{flow.customerName} · {visibleInventory ? `${visibleInventory.tables.length}개` : '—'}</small></summary>
      <div className="mt-actions" style={{ marginBottom: 10 }}>
        {targetApi && companyId && <button type="button" className="mt-btn small" disabled={inventoryLoading || serverBusy}
          onClick={() => setInventoryVersion(version => version + 1)}>새로고침</button>}
        {inventoryLoading && <span className="mt-muted" role="status">서버 타겟 목록을 불러오는 중이에요.</span>}
      </div>
      {inventoryError && <p className="mt-banner error" role="alert"><span>{inventoryError}</span></p>}
      {deleteError && <p className="mt-banner error" role="alert"><span>{deleteError}</span></p>}
      {!targetApi && <p className="mt-muted">서버 타겟 목록 조회가 연결되지 않았어요.</p>}
      {visibleInventory && visibleInventory.unavailableBatchCount > 0 && <p className="mt-banner warn" role="alert"><span>확인하지 못한 타겟 배치 {visibleInventory.unavailableBatchCount}개가 있어요. 조회 결과가 전체 목록과 다를 수 있어요.</span></p>}
      {visibleInventory && visibleInventory.tables.length === 0 && visibleInventory.unavailableBatchCount === 0 && <p className="mt-muted">저장된 타겟 테이블이 없어요.</p>}
      {visibleInventory && visibleInventory.tables.length > 0 && <div className="mt-tablewrap"><table className="mt-plain">
        <thead><tr><th>논리명 / 물리명</th><th>Source 파일</th><th>설계 상태</th><th>컬럼 수</th><th>관리</th></tr></thead>
        <tbody>{visibleInventory.tables.map(row => {
          const draft = row.batchId === batchId && serverTarget?.state === 'confirmed' && serverTarget.revision === row.revision
            ? flow.designedTargets.find(item => item.targetPhysical === row.tableId) : undefined;
          const blocked = row.deleteBlocker === 'mapping_started' ? '매핑 시작 후 삭제 불가'
            : row.deleteBlocker === 'execution_release_exists' ? '실행 승인 이력 있음'
            : row.deleteBlocker === 'batch_closed' ? '종료된 배치' : row.deleteBlocker === 'multiple_target_revisions' ? '여러 저장 판본이 있어 삭제 제한' : '삭제 조건 확인 필요';
          return <tr key={`${row.batchId}/${row.tableId}/${row.revision}`}>
            <td><strong>{row.name}</strong><br /><code>{row.tableId}</code></td>
            <td>{row.sourceFiles.map(file => file.name).join(', ') || '연결 정보 없음'}
              {row.sourceScope !== 'table' && <div className="mt-muted">{row.sourceScope === 'batch' ? '배치 연결 · 테이블별 미확인' : '연결 미확인'}</div>}</td>
            <td>{row.status === 'completed' ? '종료' : row.status === 'rejected' ? '반려된 배치' : row.isActive ? '현재 선택' : '서버 확정'}<div className="mt-muted">{formatKst(row.confirmedAt)}</div></td>
            <td>{row.columnCount}</td>
            <td>
              <div className="mt-actions">
                {draft && <button type="button" className="mt-btn small" disabled={serverBusy || (!currentSaved && flow.columns.length > 0)}
                  onClick={() => flow.selectTargetDesign(draft.id)}>보기</button>}
                {!viewOnly && companyId && <button type="button" className="mt-btn small" disabled={!row.canDelete || serverBusy || inventoryLoading}
                  title={row.canDelete ? '타겟 삭제' : blocked} onClick={() => setPendingDelete({ companyId, row })}>삭제</button>}
              </div>
              {!row.canDelete && <div className="mt-muted">{blocked}</div>}
            </td>
          </tr>;
        })}</tbody>
      </table></div>}
    </details>}
    {deleteRow && <div className="mt-modal-overlay" role="presentation" onMouseDown={() => { if (!serverBusy) setPendingDelete(undefined); }}>
      <section className="mt-modal" role="dialog" aria-modal="true" aria-labelledby="maps-target-delete-title"
        onMouseDown={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape' && !serverBusy) setPendingDelete(undefined); }}>
        <h2 id="maps-target-delete-title">타겟 테이블을 삭제할까요?</h2>
        <p><strong>{deleteRow.name}</strong> ({deleteRow.tableId}) 타겟을 활성 설계에서 빼요.</p>
        <p className="mt-muted">기존 확정 판본과 이력, Source, 실제 DB 데이터는 삭제하지 않아요. 매핑이나 실행 이력이 있으면 삭제할 수 없어요.</p>
        <div className="mt-modal-actions"><button type="button" className="mt-btn" autoFocus disabled={serverBusy} onClick={() => setPendingDelete(undefined)}>취소</button>
          <button type="button" className="mt-btn primary" disabled={serverBusy || !visibleInventory?.tables.includes(deleteRow)} onClick={() => void deleteTarget()}>{serverBusy ? '처리 중…' : '삭제'}</button></div>
      </section>
    </div>}
  </TargetFrame></PageGuard>;
}
