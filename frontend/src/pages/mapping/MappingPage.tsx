// 2026-11-22(일) [단계 이름을 프로파일링 리뷰로 바꿔서] 문구 수정
// 2026-11-22(일) [용어를 한글 "타겟"으로 통일하려고] 화면 문구의 "Target 테이블"을 "타겟 테이블"로 수정
import { visibleMappingSources } from './sourceVisibility';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { ViewerBanner } from '../../components/ViewerBanner';
import type { MappingTable, MappingTarget } from '../../data/types';
import { AiWorkflowProgress } from '../../layout/AiWorkflowProgress';
import { StageFrame } from '../../layout/StageFrame';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';
import { AgentSplitLayout } from '../../components/AgentSplitLayout';
import { MappingAgentPanel } from './MappingAgentPanel';
import type { MappingAiSuggestion } from '../../data/directSourceCsv';
import { useDirectCsvSession } from '../ai/DirectCsvSession';
import { useDevAiFlow } from '../aiLocal/DevAiFlow';
import { summarizeTargetPreview } from './targetPreviewSummary';
import { type SourceTable } from '../aiLocal/schemaMetadata';
import { buildLinks, linkKey, mappingProgress, rankSourceCandidates, type MappingLink } from '../aiLocal/targetAgentModel';
import type { TargetColumn } from '../aiLocal/flowModel';
import { AgentIcon } from '../aiLocal/AgentIcons';
import './mapping.css';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const ROW = 60; // 카드 높이 50 + 간격 10 (연결선 좌표 계산에 쓴다)
const HEAD = 26; // 열 제목 높이 18 + 여백 8
const LINE_W = 112;
const BASIS_TEXT: Record<MappingLink['basis'], string> = {
  'schema-term': '스키마 메타데이터 용어 일치',
  'same-name': '컬럼 이름 같음',
  'reviewed-source': 'Target 설계에서 선택한 원본 · 검토 필요',
  manual: '사람이 직접 지정',
  none: '대응 원본 없음',
};

/** 원본 1개 × Target 1개 연결을 기존 Stage 시각화가 읽는 형태로 바꾼다. */
function toMappingTable(table: SourceTable, columns: TargetColumn[], links: MappingLink[], targetPhysical: string): MappingTable {
  return {
    id: table.id, name: table.label, bronzeName: table.table, standardName: targetPhysical,
    // 연결된 원본 컬럼을 Target 순서대로 위에 두어 선이 짧고 읽기 쉽게 한다. 나머지는 원래 순서로 아래에.
    sourceColumns: [...table.columns].sort((a, b) => a.position - b.position).map(column => ({ name: column.name, sampleValue: column.sourceType })),
    targets: links.map(link => {
      const column = columns.find(item => item.id === link.targetId) as TargetColumn;
      const needsReview = link.source !== null || column.mappingStatus === 'ambiguous' || column.mappingStatus === 'type_review';
      return {
        id: linkKey(table.id, link.targetId), koName: column.logicalName, code: column.physicalName,
        subtitle: link.source ? `${link.source} → ${column.physicalName} · ${BASIS_TEXT[link.basis]}` : column.mappingStatus === 'ambiguous' ? '복수 후보 · 판단 보류' : column.mappingStatus === 'type_review' ? '자료형 검토 · 판단 보류' : '대응 컬럼 없음',
        confidence: link.confidence, sourceColumn: link.source, decision: link.decision, needsReview,
        reviewReason: link.basis === 'manual'
          ? '검토자가 원본 연결을 변경했습니다. 업무 의미와 자료형을 확인해 주세요.'
          : column.definition,
      };
    }),
  };
}

/** SCR-009 AI 매핑 · Source–Target 매핑 검토 (MVP: 고객 원본 N개 → 타겟 테이블 1개) */
export function MappingPage({ onExit }: { onExit: () => void }) {
  const flow = useDevAiFlow();
  const { e2eAllTargetsReady } = useDirectCsvSession();
  const navigate = useNavigate();
  const toast = useToast();
  const { session } = useSession();
  const [tableId, setTableId] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<MappingTarget | null>(null);
  const [helperOpen, setHelperOpen] = useState(true);
  const [helperFocus, setHelperFocus] = useState<string | null>(null);
  const openAgentFor = (targetId: string) => { setHelperFocus(targetId); setHelperOpen(true); };
  const [showAllNeed, setShowAllNeed] = useState(false);
  const [localNotice, setLocalNotice] = useState('');
  const [showUnused, setShowUnused] = useState(false);
  const switchTarget = (id: string) => {
    flow.selectTargetDesign(id); setTableId(null); setHover(null); setEvidence(null); setHelperFocus(null); setShowAllNeed(false); setShowUnused(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const isAlreadyMapped = false;

  const viewer = session?.role === 'viewer';
  // Browser-session review only; operational mapping approvals are never invoked.
  const canDecide = flow.admin && !viewer;
  const activeTask = flow.mappingTasks.find(task => task.id === flow.result?.previewId);
  const columns = activeTask?.columns ?? [];
  const ready = !!activeTask && columns.length > 0;
  const selected = flow.sources.filter(source => flow.selectedSources.includes(source.id));
  const tables = useMemo(() => selected.map(table => toMappingTable(table, columns, buildLinks(table, columns, flow.linkOverrides), flow.physicalName)),
    [selected.map(t => t.id).join(','), columns, flow.linkOverrides, flow.physicalName]); // eslint-disable-line react-hooks/exhaustive-deps
  const table: MappingTable | undefined = tables.find(t => t.id === tableId) ?? tables[0];
  const progress = mappingProgress(selected, columns, flow.linkOverrides);

  const all = tables.flatMap(t => t.targets.filter(g => g.sourceColumn).map(g => ({ t, g })));
  const need = all.filter(({ g }) => g.needsReview && g.decision === 'pending');
  const done = all.filter(({ g }) => g.decision !== 'pending').length;
  const pendingCount = all.filter(({ g }) => g.decision === 'pending').length;

  const decide = (g: MappingTarget, d: 'approve' | 'reject') => {
    if (!canDecide) return toast.show('세션 검토 권한이 없습니다.');
    if (!g.sourceColumn) return toast.show('먼저 유효한 원본 컬럼을 선택해 주세요.');
    flow.setLinkOverride(g.id, { decision: d === 'approve' ? 'approved' : 'rejected' });
    setLocalNotice(`${g.koName} · ${d === 'approve' ? '세션 검토 완료' : '세션 반려'} (운영 승인·저장 아님)`);
  };
  const setSource = (g: MappingTarget, source: string | null) => {
    if (!canDecide || !table) return;
    if (source !== null && !table.sourceColumns.some(item => item.name === source)) return;
    if (source !== null && table.targets.some(item => item.id !== g.id &&
      item.sourceColumn === source && item.decision !== 'rejected')) {
      toast.show('이 원본은 다른 Target에 연결돼 있습니다. 기존 연결부터 검토해 주세요.');
      return;
    }
    flow.setLinkOverride(g.id, { source, decision: 'pending' });
    setLocalNotice(source ? `${g.koName} 원본을 ${source}(으)로 변경했습니다. 다시 검토해 주세요.` :
      `${g.koName}의 원본 연결을 보류했습니다. 운영 데이터는 변경되지 않았습니다.`);
    setEvidence(null);
  };
  const applyAiSuggestion = (suggestion: MappingAiSuggestion) => {
    if (!canDecide || !table || !flow.result?.mapping ||
        suggestion.status !== 'suggested' || !suggestion.sourceId || !suggestion.sourceColumn) return;
    const source = flow.result.standardization.find(item => item.id === suggestion.sourceId &&
      item.sourceName === suggestion.sourceColumn);
    const target = flow.result.mapping.targets.find(item => item.id === suggestion.targetId &&
      item.status === 'unmapped');
    const key = linkKey(table.id, suggestion.targetId);
    const current = table.targets.find(item => item.id === key);
    if (!source || !target || !current || current.sourceColumn ||
        !table.sourceColumns.some(item => item.name === source.sourceName)) return;
    if (table.targets.some(item => item.id !== key &&
      item.sourceColumn === source.sourceName && item.decision !== 'rejected')) {
      toast.show('추천 Source가 다른 Target에 연결되어 적용하지 않았습니다.');
      return;
    }
    flow.setLinkOverride(key, { source: source.sourceName, decision: 'pending' });
    setLocalNotice(`${source.sourceName} → ${current.code}: AI 후보를 세션 검토 대상으로 선택했습니다. 업무 의미와 자료형을 확인해 주세요.`);
  };
  return (
    <div className="maps-mapping-gate maps-demo-mapping">
    <AiWorkflowProgress />
    <div className="maps-local-page" style={{ paddingBottom: 0 }}>
      <section className="maps-local-card" role="status" style={{ marginBottom: 0, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span style={{ flex: 1, minWidth: 240 }}><strong>DEV 시연 · DQ 완료 가정</strong> · 세션 원본 연결 수정·검토 가능 (운영 저장 없음)</span>
        <button type="button" className="maps-local-button" onClick={onExit}>완료 조건으로 돌아가기</button>
      </section>
    </div>
    <StageFrame steps={[]} current={5} kicker="AI 매핑 · Source–Target 매핑 검토" chip="DEV 시연 · DQ 완료 가정" title="Source–Target 매핑 검토">
      <p style={{ color: 'var(--f6E6E73)', fontSize: 13, marginTop: 0 }}>
        DEV 서버의 매핑 후보를 세션에서 수정·검토합니다. 자동 연결은 운영 승인·저장·DQ 완료·Gold 반영을 의미하지 않습니다.
      </p>

      {flow.mappingTasks.length > 1 && <div className="am-completed-tasks" role="status">
        <div style={{ minWidth: 0, flex: 1 }}>
          <strong>검토용 Target {flow.mappingTasks.length}개 · 서로 독립적인 세션 초안</strong>
          <div role="list" aria-label="Target별 매핑 근거 요약" style={{ display: 'grid', gap: 8, marginTop: 10 }}>
            {flow.mappingTasks.map((task, index) => {
              const review = summarizeTargetPreview(task);
              return <div role="listitem" key={review.id} style={{ display: 'grid', gap: 3 }}>
                <span><strong>Target {index + 1} · {task.targetLogical}</strong> · <code>{task.targetPhysical}</code>
                  {task.id === flow.activeDesignId ? ' · 현재 선택' : ''}</span>
                <span>서버 연결 후보 {review.candidateTargets}개 · 판단 보류 {review.heldTargets}개 · 미연결 Target {review.unmappedTargets.length}개 · 미사용 Source {review.unusedSources.length}개</span>
                {review.unmappedTargets.length > 0 && <span>미연결 Target: {review.unmappedTargets.join(', ')} · 서버 연결 후보 없음 (업무상 불가능 판정 아님)</span>}
                {review.unassessedTargets > 0 && <span>상태 미확인 Target {review.unassessedTargets}개 · 서버 확인 필요</span>}
              </div>;
            })}
          </div>
        </div>
        <Link to={ROUTES.aiMappingErd} className="maps-local-button">누적 ERD 보기</Link>
        <button type="button" className="maps-local-button dark" disabled={session?.role !== 'admin'} onClick={() => navigate(ROUTES.aiTargetPreview)}>Target 설계 목록으로</button>
      </div>}
      <section className="maps-local-card">
        <div className="am-target-picker-label">매핑할 타겟 테이블</div>
        <details className="am-target-picker" id="mapping-target" key={flow.activeDesignId}>
          <summary aria-label={`매핑할 타겟 테이블 변경: ${flow.tableName || '선택 전'}`}
            aria-disabled={!(flow.designedTargets.length > 0)} onClick={event => { if (!(flow.designedTargets.length > 0)) event.preventDefault(); }}>
            <span className="am-target-picker-current">
              <span className="am-target-picker-caption">현재 선택한 Target</span>
              <strong>{flow.tableName || 'Target 선택'}</strong>
              <code>{flow.physicalName}</code>
            </span>
            <span className="am-target-picker-controls">
              <span className={`am-target-picker-status${isAlreadyMapped ? ' done' : ''}`}>{isAlreadyMapped ? '매핑 완료' : '매핑 대기'}</span>
              <span className="am-target-picker-trigger" aria-hidden="true">
                다른 Target 선택 <span className="am-target-picker-chevron" />
              </span>
            </span>
          </summary>
          {(flow.designedTargets.length > 0) && <div className="am-target-options" role="group" aria-label="매핑할 Target 선택">
            {flow.designedTargets.map(item => {
              const selected = item.id === flow.activeDesignId;
                            return <button type="button" key={item.id} aria-pressed={selected} onClick={event => { event.currentTarget.closest('details')?.removeAttribute('open'); switchTarget(item.id); }}>
                <span><strong>{item.targetLogical}</strong><code>{item.targetPhysical}</code></span>
                <span className="am-picker-state">검토 후보<span className={`am-target-option-check${selected ? ' selected' : ''}`} aria-hidden="true">{selected ? '✓' : ''}</span></span>
              </button>;
            })}
          </div>}
        </details>
        <p>세션 Target {flow.designedTargets.length}개 · DEV 서버의 검토 후보</p>
        {!(flow.designedTargets.length > 0) && <p role="alert">Target 설계 화면에서 서버 검토용 초안을 만들 수 있어요.</p>}
      </section>
      <GateCards ready={ready} columns={columns.length} />
      {!ready ? (
        <section className="am-locked" aria-live="polite">
          <span className="am-locked-icon"><AgentIcon name="lock" size={22} /></span>
          <strong>서버 매핑 후보를 확인할 수 없어요</strong>
          <p>Target 설계에서 CSV와 Target 초안을 확인해 주세요.</p>
        </section>
      ) : (
        <>
          {viewer && <ViewerBanner />}
          {localNotice && <p role="status" className="am-notice">{localNotice}</p>}

          <TargetHero customer={flow.customerName} logical={flow.tableName} physical={flow.physicalName} columns={columns.length} sources={selected.length} />

          <section className="am-sources" aria-label="매핑할 고객 원본 선택">
            <div className="am-section-head"><div><strong>① 매핑할 고객 원본 고르기</strong><span>서버 검증 원본 {flow.sources.length}종 · 이번 작업 선택 {selected.length}개 → Target 1개</span></div></div>
            <div className="am-source-grid">
              {flow.sources.map(source => {
                const on = flow.selectedSources.includes(source.id);
                const linkedToTarget = activeTask?.sourceIds.includes(source.id) ?? false;
                const sourceLinks = on ? buildLinks(source, columns, flow.linkOverrides).filter(l => l.source) : [];
                const pending = sourceLinks.filter(l => l.decision === 'pending').length;
                return (
                  <label key={source.id} className={`am-source-card${on ? ' on' : ''}`}>
                    <input type="checkbox" checked={on} disabled={!linkedToTarget} onChange={() => { flow.toggleSource(source.id); if (tableId === source.id) setTableId(null); }} />
                    <span className="am-source-body">
                      <strong>{source.label}</strong>
                      <code style={{ fontFamily: mono }}>{source.table}</code>
                      <span className="am-source-meta">컬럼 {source.columns.length}개 · {linkedToTarget ? '서버 CSV 스키마' : '다른 Target의 원본'}</span>
                      {on && <span className={`am-source-state${pending ? '' : ' done'}`}>{pending ? `검토 남음 ${pending}` : sourceLinks.length ? '검토 끝' : '연결 없음'}</span>}
                    </span>
                  </label>
                );
              })}
            </div>
          </section>

          {!table ? (
            <section className="am-locked"><strong>매핑할 원본을 하나 이상 골라 주세요</strong><p>원본을 고르면 Target 컬럼과의 연결 후보가 자동으로 만들어져요.</p></section>
          ) : (
            <AgentSplitLayout storageKey="mapping" defaultAgentWidth={340} agentOpen={helperOpen} agent={helperOpen && <MappingAgentPanel key={flow.result?.previewId} table={table} focusId={helperFocus} canReview={canDecide}
              onApplySuggestion={applyAiSuggestion} onClose={() => { setHelperOpen(false); setHelperFocus(null); }} />}>
              <div style={{ minWidth: 0 }}>
                <section className="am-brief" aria-label="AI 브리핑" style={{ background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', borderRadius: 20, padding: '24px 26px', marginBottom: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
                    <span style={{ flex: 'none', width: 44, height: 44, borderRadius: 12, background: 'rgba(var(--paper-rgb),.14)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <AgentIcon name="sparkle" size={22} />
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 12.5, color: 'var(--fA1A1A6)' }}>② 연결 검토 · 원본 {tables.length}개 → {flow.physicalName} · 연결 후보 {all.length}개</div>
                      <h2 style={{ margin: '2px 0 0', fontSize: 22, fontWeight: 600, letterSpacing: -0.3 }}>{need.length > 0 ? `근거 확인이 필요한 연결 ${need.length}개` : progress.complete ? '모든 연결을 결정했어요' : '연결 후보를 검토하세요'}</h2>
                      <div style={{ fontSize: 14, color: 'var(--fA1A1A6)', marginTop: 4 }}>세션 검토 전 연결 {pendingCount}개 · 후보는 자동 승인되지 않습니다.</div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, flex: 'none' }}>
                      <button type="button" aria-pressed={helperOpen} onClick={() => { setHelperFocus(null); setHelperOpen((v) => !v); }} style={{ font: 'inherit', border: 0, minHeight: 40, padding: '0 14px', borderRadius: 11, background: 'rgba(var(--paper-rgb),.14)', color: 'var(--fFFFFFF)', fontSize: 14, fontWeight: 500, cursor: 'pointer' }}>{helperOpen ? 'MAPSgent 닫기' : 'MAPSgent'}</button>
                      <button type="button" className="am-bbtn" disabled={!table || pendingCount === 0}
                        onClick={() => document.getElementById('mapping-columns')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                        style={{ font: 'inherit', border: 0, minHeight: 40, padding: '0 16px', borderRadius: 11,
                          background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', fontSize: 14, fontWeight: 500,
                          cursor: pendingCount ? 'pointer' : 'not-allowed', opacity: pendingCount ? 1 : 0.5 }}>
                        검토할 연결 보기 · {pendingCount}개
                      </button>
                    </div>
                  </div>
                  {need.length > 0 && (
                    <div style={{ marginTop: 18, borderTop: '1px solid rgba(255,255,255,.14)' }}>
                      {need.slice(0, showAllNeed ? need.length : 5).map(({ t, g }, i) => (
                        <button key={g.id} type="button" aria-label={`${g.koName} MAPSgent로 확인`} onClick={() => { setTableId(t.id); setHover(g.id); openAgentFor(g.id); }} style={{ font: 'inherit', width: '100%', display: 'grid', gridTemplateColumns: '26px minmax(0, 230px) minmax(0, 1fr) 16px', gap: 12, alignItems: 'center', border: 0, borderBottom: '1px solid rgba(255,255,255,.14)', background: 'none', color: 'var(--fFFFFFF)', textAlign: 'left', padding: '11px 4px', cursor: 'pointer', fontSize: 14 }}>
                          <span style={{ width: 22, height: 22, borderRadius: 11, border: '1px solid var(--fA1A1A6)', fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
                          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>
                            {g.koName}
                            <span style={{ display: 'block', fontSize: 12, fontWeight: 400, color: 'var(--fA1A1A6)' }}>{t.name} · <span style={{ fontFamily: mono }}>{g.sourceColumn} → {g.code}</span></span>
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
                  <div role="tablist" aria-label="원본 테이블" style={{ display: 'flex', gap: 6, overflowX: 'auto' }}>
                    {tables.map((x) => {
                      const on = x.id === table.id;
                      const left = x.targets.filter((g) => g.sourceColumn && g.decision === 'pending').length;
                      return (
                        <button key={x.id} type="button" role="tab" aria-selected={on} onClick={() => setTableId(x.id)} style={{ font: 'inherit', flex: 'none', border: `1px solid ${on ? 'var(--f1D1D1F)' : 'var(--fE5E5EA)'}`, background: on ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)', color: on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', borderRadius: 999, minHeight: 34, padding: '0 14px', fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                          {x.name}
                          <span style={{ fontSize: 11, fontWeight: 700, padding: '1px 6px', borderRadius: 999, background: on ? 'rgba(255,255,255,.2)' : 'var(--bF2F2F4)', color: on ? 'var(--fFFFFFF)' : 'var(--f3A3A3C)' }}>{left > 0 ? `남음 ${left}` : '✓'}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ margin: '20px 0 16px' }}>
                    <div style={{ fontSize: 16, fontWeight: 600 }}>{table.name} → {flow.tableName}</div>
                    <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>원본 {table.bronzeName} · Target {table.standardName} · 남은 결정 {table.targets.filter((g) => g.sourceColumn && g.decision === 'pending').length}개 · 카드를 누르면 근거와 원본 변경</div>
                  </div>
                  <Stage table={table} showUnused={showUnused} onToggleUnused={() => setShowUnused(value => !value)} hover={hover} setHover={setHover} canDecide={canDecide} onDecide={decide} onOpen={setEvidence} />
                  <div style={{ display: 'flex', gap: 18, marginTop: 6, fontSize: 12, color: 'var(--f6E6E73)', flexWrap: 'wrap' }}>
                    <span>━ 검토 완료</span><span>─ 결정 전</span><span>┄ 확인 필요</span><span>카드에 마우스를 올리면 연결된 원본이 보여요</span>
                  </div>
                </section>
              </div>
            </AgentSplitLayout>
          )}

          <section className="am-waiting" aria-live="polite" aria-label="매핑 후보 및 다음 화면">
            <strong>③ 매핑 후보 검토</strong>
            <span>서버 제안 {progress.total}개 · 운영 확정 없음</span>
            <Link className="maps-local-button dark" to={ROUTES.aiMappingErd}>ERD 보기</Link>
            {flow.admin && e2eAllTargetsReady &&
              <Link className="maps-local-button dark" to={ROUTES.gold}>골드 테이블 적재 화면 보기</Link>}
            {flow.admin && e2eAllTargetsReady && !flow.allMappingReviewsComplete &&
              <span role="status">미연결 또는 검토 미완료 Target이 있어요. Gold 화면은 확인할 수 있지만 실제 적재에는 승인된 처리 규칙이 필요합니다.</span>}
            <span>DEV 화면 이동만 지원합니다. Gold 적재·Fabric Pipeline 실행·운영 매핑 승인은 수행하지 않습니다.</span>
          </section>

          {evidence && (
            <Modal label="매핑 근거" width={640} onClose={() => setEvidence(null)}>
              <EvidenceBody target={evidence} columns={columns} sources={flow.sources} onClose={() => setEvidence(null)} onAsk={() => { const id = evidence.id; setEvidence(null); openAgentFor(id); }}
                canDecide={canDecide} onDecide={(d) => { decide(evidence, d); setEvidence(null); }} onSetSource={source => setSource(evidence, source)} />
            </Modal>
          )}
        </>
      )}
    </StageFrame>
    </div>
  );
}

function GateCards({ ready, columns }: { ready: boolean; columns: number }) {
  const items = [
    { key: 'dq', title: '프로파일링 리뷰', tone: 'assumed', icon: 'search' as const, state: '시연 가정',
      detail: '운영 DQ 상태는 완료 조건 화면에서 확인할 수 있어요', link: ROUTES.dqReview, linkLabel: '프로파일링 리뷰로' },
    { key: 'target', title: '타겟 테이블 설계', tone: ready ? 'draft' : '', icon: 'table' as const, state: ready ? '서버 초안' : '진행 전',
      detail: ready ? `검토용 컬럼 ${columns}개 · 미저장` : '아직 Target 컬럼이 없어요',
      link: ready ? ROUTES.aiTargetFinal : ROUTES.aiTargetPreview, linkLabel: ready ? 'Target 보기' : '타겟 설계로' },
  ];
  return (
    <section className="am-gate" aria-label="매핑 시작 조건">
      {items.map(item => (
        <div key={item.key} className={`am-gate-card${item.tone ? ` ${item.tone}` : ''}`}>
          <span className="am-gate-icon"><AgentIcon name={item.icon} size={20} strokeWidth={1.9} /></span>
          <div className="am-gate-text">
            <span className="am-gate-state">{item.state}</span>
            <strong>{item.title}</strong>
            <span>{item.detail}</span>
          </div>
          <div className="am-gate-actions">
            <Link to={item.link}>{item.linkLabel}</Link>
          </div>
        </div>
      ))}
      <div className={`am-gate-result${ready ? ' assumed' : ''}`}>
        <strong>{ready ? '읽기 전용 검토' : '매핑 잠김'}</strong>
        <span>운영 승인·저장 미연동</span>
      </div>
    </section>
  );
}

function TargetHero({ customer, logical, physical, columns, sources }: { customer: string; logical: string; physical: string; columns: number; sources: number }) {
  return (
    <section className="am-hero" aria-label="타겟 테이블">
      <div className="am-hero-main">
        <span className="am-hero-kicker">DEV 검토 · 작업당 원본 N개 → Target 1개 · 누적 Target 여러 개</span>
        <h2>{customer}</h2>
        <p>{logical} <code style={{ fontFamily: mono }}>{physical}</code></p>
      </div>
      <div className="am-hero-flow" aria-hidden="true">
        <span className="am-hero-pill">원본 {sources}개</span>
        <span className="am-hero-arrow" />
        <span className="am-hero-pill dark">Target 1개 · 컬럼 {columns}</span>
      </div>
    </section>
  );
}

function Stage({ showUnused, onToggleUnused, table, hover, setHover, canDecide, onDecide, onOpen }: { showUnused: boolean; onToggleUnused: () => void; table: MappingTable; hover: string | null; setHover: (id: string | null) => void; canDecide: boolean; onDecide: (g: MappingTarget, d: 'approve' | 'reject') => void; onOpen: (g: MappingTarget) => void }) {
  const visibleSources = visibleMappingSources(table.sourceColumns, table.targets.map(target => target.sourceColumn), showUnused);
  const srcIndex = (name: string | null) => visibleSources.findIndex((c) => c.name === name);
  const h = Math.max(visibleSources.length, table.targets.length) * ROW;
  const [hoverSource, setHoverSource] = useState<string | null>(null);
  const hoverTarget = table.targets.find((g) => g.id === hover);
  const used = new Set(table.targets.map(g => g.sourceColumn).filter(Boolean));
  return (
    <div id="mapping-columns" style={{ display: 'grid', gridTemplateColumns: `minmax(0, 1fr) ${LINE_W}px minmax(0, 1.6fr)`, alignItems: 'start' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 12, color: 'var(--f6E6E73)', height: 18, marginBottom: 8 }}>원본 · {table.bronzeName}</div>
        {visibleSources.map((s, i) => {
          const on = hoverTarget?.sourceColumn === s.name || hoverSource === s.name;
          const isUsed = used.has(s.name);
          return (
            <div key={s.name} onMouseEnter={() => setHoverSource(s.name)} onMouseLeave={() => setHoverSource(null)} style={{ height: 50, marginBottom: 10, boxSizing: 'border-box', borderRadius: 12, border: `1px solid ${on ? 'var(--f1D1D1F)' : 'var(--fE5E5EA)'}`, background: isUsed ? 'var(--bFFFFFF)' : 'var(--bF5F5F7)', display: 'flex', alignItems: 'center', gap: 10, padding: '0 14px', opacity: (hoverTarget || hoverSource) && !on ? 0.45 : isUsed ? 1 : 0.7 }} data-i={i}>
              <b style={{ fontFamily: mono, fontSize: 13, fontWeight: isUsed ? 600 : 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</b>
              <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--f6E6E73)', whiteSpace: 'nowrap' }}>{isUsed ? s.sampleValue : '미사용'}</span>
            </div>
          );
        })}
        {table.sourceColumns.some(source => !used.has(source.name)) && <button type="button" className="am-unused-source-toggle" aria-expanded={showUnused} aria-controls="mapping-columns" onClick={onToggleUnused}>
          <span className="am-unused-source-count">미사용 컬럼 <b>{table.sourceColumns.filter(source => !used.has(source.name)).length}</b></span>
          <span className="am-unused-source-action">{showUnused ? '모두 접기' : '모두 펼치기'}<span aria-hidden="true">{showUnused ? '⌃' : '⌄'}</span></span>
        </button>}
      </div>
      <div style={{ minWidth: 0, paddingTop: HEAD }}>
        <svg width={LINE_W} height={h} viewBox={`0 0 ${LINE_W} ${h}`} aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
          {table.targets.map((g, ti) => {
            const si = srcIndex(g.sourceColumn);
            if (si < 0) return null;
            const y1 = si * ROW + 25;
            const y2 = ti * ROW + 25;
            const active = hover === g.id || (hoverSource !== null && g.sourceColumn === hoverSource);
            return (
              <path key={g.id} d={`M0 ${y1} C${LINE_W / 2} ${y1} ${LINE_W / 2} ${y2} ${LINE_W} ${y2}`} fill="none" strokeWidth={active ? 3 : g.decision === 'approved' ? 2.5 : 1.5} strokeDasharray={g.needsReview && g.decision === 'pending' ? '4 4' : undefined} style={{ stroke: g.decision === 'rejected' ? 'transparent' : active ? '#E3B341' : g.decision === 'approved' ? 'var(--f1D1D1F)' : 'var(--fAEAEB2)', transition: 'stroke 120ms ease' }} />
            );
          })}
        </svg>
      </div>
      <div style={{ minWidth: 0 }} onMouseLeave={() => setHover(null)}>
        <div style={{ fontSize: 12, color: 'var(--f6E6E73)', height: 18, marginBottom: 8 }}>Target · {table.standardName}</div>
        {table.targets.map((g) => {
          const noSource = !g.sourceColumn;
          const rejected = g.decision === 'rejected' && !noSource;
          const approved = g.decision === 'approved';
          const dashed = g.needsReview && g.decision === 'pending';
          return (
            <div key={g.id} onMouseOver={() => setHover(g.id)} style={{ height: 50, marginBottom: 10, boxSizing: 'border-box', borderRadius: 12, border: `1px ${dashed || noSource ? 'dashed' : 'solid'} ${approved ? 'var(--f1D1D1F)' : 'var(--fC7C7CC)'}`, background: hover === g.id ? 'var(--bF5F5F7)' : noSource ? 'var(--bF5F5F7)' : 'var(--bFFFFFF)', display: 'flex', alignItems: 'center', gap: 10, padding: '0 8px 0 12px', opacity: rejected ? 0.45 : 1 }}>
              <button type="button" onClick={() => onOpen(g)} aria-label={`${g.koName} 근거 보기`} style={{ font: 'inherit', flex: 1, minWidth: 0, textAlign: 'left', border: 0, background: 'none', padding: 0, color: 'var(--f1D1D1F)', cursor: 'pointer', display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.koName}<span style={{ fontFamily: mono, fontSize: 11.5, fontWeight: 500, color: 'var(--f6E6E73)', marginLeft: 6 }}>{g.code}</span></span>
                <span style={{ fontSize: 11.5, color: 'var(--f6E6E73)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.subtitle}</span>
              </button>
              {noSource ? (
                <button type="button" disabled={!canDecide} onClick={() => onOpen(g)} style={{ font: 'inherit', fontSize: 12, fontWeight: 500, minHeight: 28, padding: '0 10px', borderRadius: 8, border: '1px solid var(--fC7C7CC)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: canDecide ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap' }}>원본 지정</button>
              ) : (
                <>
                  <span title="신뢰도 미측정" style={{ flex: 'none', width: 64, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <b style={{ fontSize: 12, fontWeight: 600 }}>미측정</b>
                    <span style={{ display: 'flex', gap: 2 }}>
                      {[0, 1, 2, 3].map((q) => <i key={q} style={{ flex: 1, height: 4, borderRadius: 2, background: 'var(--bE5E5EA)' }} />)}
                    </span>
                  </span>
                  {approved ? (
                    <span style={{ fontSize: 12, fontWeight: 600, padding: '0 8px', whiteSpace: 'nowrap' }}>✓ 검토 완료</span>
                  ) : rejected ? (
                    <span style={{ fontSize: 12, fontWeight: 600, padding: '0 8px', whiteSpace: 'nowrap', color: 'var(--f6E6E73)' }}>반려됨</span>
                  ) : (
                    <>
                      <button type="button" disabled={!canDecide} onClick={() => onDecide(g, 'reject')} style={{ font: 'inherit', fontSize: 12, fontWeight: 500, minHeight: 28, padding: '0 10px', borderRadius: 8, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: canDecide ? 'pointer' : 'not-allowed', opacity: canDecide ? 1 : 0.5 }}>반려</button>
                      <button type="button" disabled={!canDecide} onClick={() => onDecide(g, 'approve')} style={{ font: 'inherit', fontSize: 12, fontWeight: 500, minHeight: 28, padding: '0 10px', borderRadius: 8, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: canDecide ? 'pointer' : 'not-allowed', opacity: canDecide ? 1 : 0.5 }}>검토 완료</button>
                    </>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function EvidenceBody({ target, columns, sources, onClose, onAsk, canDecide, onDecide, onSetSource }: {
  target: MappingTarget; columns: TargetColumn[]; sources: SourceTable[]; onClose: () => void; onAsk: () => void; canDecide: boolean;
  onDecide: (d: 'approve' | 'reject') => void; onSetSource: (source: string | null) => void;
}) {
  const [tableId, columnId] = target.id.split('::');
  const source = sources.find(item => item.id === tableId);
  const column = columns.find(item => item.id === columnId);
  const candidates = source && column ? rankSourceCandidates(source, column) : [];
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
        <span style={{ width: 64, height: 64, borderRadius: 32, border: '5px solid var(--f1D1D1F)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 17, fontWeight: 700 }}>{target.sourceColumn ? '미측정' : '—'}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>{source?.label} → Target · 신뢰도 {target.sourceColumn ? '미측정' : '연결 없음'}</div>
          <div style={{ fontSize: 20, fontWeight: 600 }}>{target.koName}</div>
          <div style={{ fontSize: 12, color: 'var(--f6E6E73)', fontFamily: mono }}>원본 {target.sourceColumn ?? '없음'} · Target {target.code}</div>
        </div>
        <button type="button" onClick={onClose} style={{ font: 'inherit', fontSize: 13, minHeight: 34, padding: '0 14px', borderRadius: 9, border: 0, background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>닫기</button>
      </div>
      <h3 style={{ margin: '20px 0 8px', fontSize: 14, fontWeight: 600 }}>이 연결의 근거</h3>
      <div style={{ fontSize: 13, lineHeight: 1.65, color: 'var(--f3A3A3C)' }}>
        {target.reviewReason ?? target.subtitle}
      </div>
      <h3 style={{ margin: '18px 0 8px', fontSize: 14, fontWeight: 600 }}>원본 컬럼 바꾸기</h3>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {candidates.map(name => (
          <button key={name} type="button" disabled={!canDecide || name === target.sourceColumn} onClick={() => onSetSource(name)} style={{ font: 'inherit', fontFamily: mono, fontSize: 12, minHeight: 30, padding: '0 10px', borderRadius: 8, border: `1px solid ${name === target.sourceColumn ? 'var(--f1D1D1F)' : 'var(--fE5E5EA)'}`, background: name === target.sourceColumn ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)', color: name === target.sourceColumn ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', cursor: canDecide ? 'pointer' : 'not-allowed' }}>{name}</button>
        ))}
        {target.sourceColumn && <button type="button" disabled={!canDecide} onClick={() => onSetSource(null)} style={{ font: 'inherit', fontSize: 12, minHeight: 30, padding: '0 10px', borderRadius: 8, border: '1px dashed var(--fC7C7CC)', background: 'var(--bFFFFFF)', color: 'var(--f6E6E73)', cursor: canDecide ? 'pointer' : 'not-allowed' }}>이 원본에서는 비워 두기</button>}
      </div>
      {target.sourceColumn && (
        <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
          <button type="button" disabled={!canDecide} onClick={() => onDecide('reject')} style={{ font: 'inherit', flex: 1, minHeight: 44, borderRadius: 12, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', fontSize: 15, cursor: canDecide ? 'pointer' : 'not-allowed', opacity: canDecide ? 1 : 0.5 }}>반려</button>
          <button type="button" disabled={!canDecide} onClick={() => onDecide('approve')} style={{ font: 'inherit', flex: 2, minHeight: 44, borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', fontSize: 15, cursor: canDecide ? 'pointer' : 'not-allowed', opacity: canDecide ? 1 : 0.5 }}>검토 완료</button>
        </div>
      )}
      <button type="button" onClick={onAsk} style={{ font: 'inherit', width: '100%', marginTop: 10, minHeight: 40, borderRadius: 12, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', fontSize: 14, cursor: 'pointer' }}>잘 모르겠으면 MAPSgent에게 묻기</button>
    </>
  );
}
