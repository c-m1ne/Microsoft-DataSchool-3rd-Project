import { useEffect, useRef, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import { canPublishMapping, reviewDeliveryKey, type OperationalReview, type ReviewChoice, type ReviewSource } from '../../data/operationalMappingReview';
import { AgentIcon } from '../aiLocal/AgentIcons';
import './mapping.css';
import './mappingWebPreview.css';

const targetKey = (table: string, column: string) => JSON.stringify([table, column]);
const statusLabel = { approved: '승인', excluded: '이행 제외', rejected: '반려' } as const;

export function MappingLedgerReviewPanel({ batchId, onExit }: { batchId: string; onExit: () => void }) {
  const api = useDataProvider().operationalMappingReview;
  const [snapshot, setSnapshot] = useState<OperationalReview>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const locked = useRef(false);
  const [deliveryKey, setDeliveryKey] = useState<string>();
  const [selectedSource, setSelectedSource] = useState<string>();
  const [preferredTarget, setPreferredTarget] = useState<string>();
  const [showAll, setShowAll] = useState(false);
  const [tableId, setTableId] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    setSnapshot(undefined);
    setDeliveryKey(undefined);
    setSelectedSource(undefined);
    setPreferredTarget(undefined);
    setShowAll(false);
    setTableId(undefined);
    setMessage('');
    setError('');
    if (!api) return;
    setBusy(true);
    locked.current = true;
    void api.start(batchId, controller.signal).then(() => api.read(batchId, controller.signal)).then(value => {
      if (!controller.signal.aborted) setSnapshot(value);
    }).catch(e => {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '조회하지 못했어요.');
    }).finally(() => {
      if (!controller.signal.aborted) { locked.current = false; setBusy(false); }
    });
    return () => controller.abort();
  }, [api, batchId]);

  async function perform(write?: () => Promise<void>, prepare = false) {
    if (!api || locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    let saved = false;
    setDeliveryKey(undefined);
    try {
      if (prepare) await api.start(batchId);
      if (write) { await write(); saved = true; }
      const latest = await api.read(batchId);
      setSnapshot(latest);
      if (saved) {
        const next = latest.scope.sources.find(s => !latest.decisions.some(d => d.sourceColumnId === s.columnId));
        setSelectedSource(next?.columnId);
        setPreferredTarget(undefined);
        setMessage('서버 승인 장부를 다시 확인했어요. Gold 실행은 수행하지 않았어요.');
      }
      else if (prepare) setMessage('현재 Source·Target의 매핑 후보와 검토 판본을 준비했어요.');
    } catch (e) {
      setSnapshot(undefined);
      setError(saved ? '서버 결정 응답은 성공했지만 재조회하지 못했어요. 새로고침으로 확인해 주세요.'
        : e instanceof Error ? e.message : '서버 검토 요청에 실패했어요.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function publish() {
    if (!api || !snapshot || locked.current || !canPublishMapping(snapshot)) return;
    locked.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    setDeliveryKey(undefined);
    const expected = reviewDeliveryKey(snapshot);
    try {
      // Recheck the exact decisions before and after the existing server delivery endpoint.
      const before = await api.read(batchId);
      setSnapshot(before);
      if (reviewDeliveryKey(before) !== expected) throw new Error('검토 판본이 변경됐어요. 현재 결정을 다시 확인해 주세요.');
      await api.publish(before);
      const after = await api.read(batchId);
      setSnapshot(after);
      if (reviewDeliveryKey(after) !== expected) throw new Error('전달 후 검토 판본이 변경됐어요. 현재 판본을 다시 검토해 주세요.');
      setDeliveryKey(expected);
      setMessage('서버가 Target 모델·컬럼 매핑·Receipt 저장 및 읽기 검증을 완료했어요. 데이터팀 수신과 Gold 실행은 별도 확인이 필요합니다.');
    } catch (e) {
      setError(e instanceof Error ? e.message : '전달 결과를 확인하지 못했어요.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return <section className="am-operational-review" aria-label="운영 매핑 검토" aria-busy={busy}>
    <div className="am-operational-actions" aria-label="매핑 화면 이동 및 조회">
      <button type="button" className="maps-local-button" onClick={onExit} disabled={busy}>이전</button>
      <button type="button" className="maps-local-button" onClick={() => void perform()} disabled={busy || !api}>새로고침</button>
    </div>
    {message && <p role="status">{message}</p>}
    {error && <div role="alert"><p>{error}</p>
      {!snapshot && <button type="button" className="maps-local-button dark" disabled={busy}
        onClick={() => void perform(undefined, true)}>매핑 후보 다시 준비</button>}
    </div>}
    {busy && !snapshot && <p role="status">서버 매핑 후보를 불러오는 중…</p>}
    {snapshot && api && (() => {
      const decisions = snapshot.decisions.filter(d => !d.stale);
      const pending = snapshot.scope.sources.filter(s => !snapshot.decisions.some(d => d.sourceColumnId === s.columnId));
      const source = snapshot.scope.sources.find(s => s.columnId === selectedSource) ?? pending[0] ?? snapshot.scope.sources[0];
      const tables = [...new Set(snapshot.scope.targets.map(t => t.tableId))];
      const currentTable = tables.includes(tableId ?? '') ? tableId! : tables[0];
      const targets = snapshot.scope.targets.filter(t => t.tableId === currentTable);
      const complete = canPublishMapping(snapshot);
      const delivered = deliveryKey === reviewDeliveryKey(snapshot);
      const linked = new Set([
        ...snapshot.scope.candidates.filter(c => c.targetTableId === currentTable && !snapshot.decisions.some(d => d.sourceColumnId === c.sourceColumnId)).map(c => c.sourceColumnId),
        ...decisions.filter(d => d.status === 'approved' && d.targetTableId === currentTable).map(d => d.sourceColumnId),
      ]);
      const visible = snapshot.scope.sources.filter(s => showAll || linked.has(s.columnId) || s.columnId === source.columnId);
      const chooseSource = (id: string) => { setSelectedSource(id); setPreferredTarget(undefined); };
      const chooseTarget = (id: string, column: string) => {
        const existing = snapshot.decisions.find(d => !d.stale && d.status === 'approved' && d.targetTableId === id && d.targetColumnId === column);
        if (existing) { chooseSource(existing.sourceColumnId); return; }
        const candidate = snapshot.scope.candidates.find(c => c.targetTableId === id && c.targetColumnId === column &&
          c.sourceColumnId === source.columnId && !snapshot.decisions.some(d => d.sourceColumnId === c.sourceColumnId));
        const next = candidate ? source : pending.find(s => snapshot.scope.candidates.some(c => c.sourceColumnId === s.columnId && c.targetTableId === id && c.targetColumnId === column))
          ?? (pending.some(s => s.columnId === source.columnId) ? source : pending[0]);
        if (next) { setSelectedSource(next.columnId); setPreferredTarget(targetKey(id, column)); }
      };
      const rowHeight = 60;
      const lineWidth = 112;
      const height = Math.max(visible.length, targets.length) * rowHeight;
      const links = [
        ...snapshot.scope.candidates.filter(c => c.targetTableId === currentTable && !snapshot.decisions.some(d => d.sourceColumnId === c.sourceColumnId))
          .map(c => ({ sourceId: c.sourceColumnId, targetId: c.targetColumnId, approved: false })),
        ...decisions.filter(d => d.status === 'approved' && d.targetTableId === currentTable)
          .map(d => ({ sourceId: d.sourceColumnId, targetId: d.targetColumnId, approved: true })),
      ];
      return <>
        <div className="am-target-picker-label">매핑할 타겟 테이블</div>
        <details className="am-target-picker" key={currentTable}>
          <summary aria-disabled={busy || tables.length === 1} onClick={event => {
            if (busy || tables.length === 1) event.preventDefault();
          }}>
            <span className="am-target-picker-current">
              <span className="am-target-picker-caption">현재 선택한 Target</span>
              <strong>{currentTable}</strong>
              <span>{targets.length}개 컬럼</span>
            </span>
            <span className="am-target-picker-controls">
              <span className="am-target-picker-status">설계 확정</span>
              {tables.length > 1 && <span className="am-target-picker-trigger">
                다른 Target 선택 <span className="am-target-picker-chevron" />
              </span>}
            </span>
          </summary>
          {tables.length > 1 && <div className="am-target-options" role="group" aria-label="매핑할 Target 선택">
            {tables.map(table => <button key={table} type="button" aria-pressed={table === currentTable} disabled={busy}
              onClick={event => {
                event.currentTarget.closest('details')?.removeAttribute('open');
                setTableId(table);
                setPreferredTarget(undefined);
              }}>
              <strong>{table}</strong>
              {table === currentTable && <span>현재 선택</span>}
            </button>)}
          </div>}
        </details>

        <section className="am-erd-banner am-operational-brief" aria-label="AI 매핑 브리핑">
          <span className="am-erd-banner-icon" aria-hidden="true"><AgentIcon name="sparkle" size={22} /></span>
          <div className="am-operational-brief-body">
            <div className="am-erd-banner-kicker">AI 매핑 브리핑 · {snapshot.scope.sourceTable} → {currentTable}</div>
            <h2>{complete ? '모든 원본 컬럼을 검토했어요' : `검토가 필요한 원본 컬럼 ${snapshot.scope.sources.length - decisions.length}개`}</h2>
            <p>승인 {decisions.filter(d => d.status === 'approved').length}개 · 이행 제외 {decisions.filter(d => d.status === 'excluded').length}개 · 반려 {decisions.filter(d => d.status === 'rejected').length}개</p>
            <div className="am-operational-progress">
              <span>결정 {decisions.length} / {snapshot.scope.sources.length}</span>
              <progress max={snapshot.scope.sources.length} value={decisions.length} aria-label="현재 판본 검토 진행률" />
            </div>
            {snapshot.decisions.some(d => d.stale) && <p>이전 판본의 결정은 되돌린 후 다시 검토해 주세요.</p>}
          </div>
        </section>

        <div className="am-operational-workspace">
          <section className="am-operational-graph" aria-label="Source와 Target 연결">
            <div className="am-section-head">
              <div><strong>컬럼 매핑</strong><span>{snapshot.scope.sourceTable} → {currentTable}</span></div>
              <button type="button" className="maps-local-button" disabled={busy} aria-pressed={showAll}
                onClick={() => setShowAll(value => !value)}>{showAll ? '연결 중심 보기' : `전체 원본 보기 · ${snapshot.scope.sources.length}개`}</button>
            </div>
            {!links.length && <p className="am-operational-empty-links">서버 연결 후보가 없습니다. 원본과 Target을 선택해 직접 검토할 수 있어요.</p>}
            <div className="am-operational-graph-scroll" tabIndex={0} role="region" aria-label="스크롤할 수 있는 컬럼 연결도">
              <div className="am-operational-grid" style={{ gridTemplateColumns: `minmax(180px, 1fr) ${lineWidth}px minmax(220px, 1.3fr)` }}>
                <div><div className="am-operational-heading">Source · 원본 컬럼</div>
                  {visible.map(s => {
                    const d = snapshot.decisions.find(item => item.sourceColumnId === s.columnId);
                    return <button type="button" key={s.columnId} className="am-operational-node" aria-pressed={s.columnId === source.columnId}
                      disabled={busy} onClick={() => chooseSource(s.columnId)}>
                      <strong>{s.name}</strong><small>{s.sourceDataType} · {d ? d.stale ? '이전 판본' : statusLabel[d.status] : linked.has(s.columnId) ? '연결 후보' : '직접 검토 필요'}</small>
                    </button>;
                  })}
                </div>
                <div style={{ paddingTop: 26 }}><svg width={lineWidth} height={height} viewBox={`0 0 ${lineWidth} ${height}`} aria-hidden="true">
                  {links.map((link, index) => {
                    const si = visible.findIndex(s => s.columnId === link.sourceId);
                    const ti = targets.findIndex(t => t.columnId === link.targetId);
                    if (si < 0 || ti < 0) return null;
                    const y1 = si * rowHeight + 25, y2 = ti * rowHeight + 25;
                    return <path key={index} d={`M0 ${y1} C56 ${y1} 56 ${y2} 112 ${y2}`} fill="none"
                      stroke={link.approved ? 'var(--f1D1D1F)' : 'var(--fAEAEB2)'} strokeWidth={link.sourceId === source.columnId ? 3 : 1.7} strokeDasharray={link.approved ? undefined : '5 4'} />;
                  })}
                </svg></div>
                <div><div className="am-operational-heading">Target · {currentTable}</div>
                  {targets.map(t => {
                    const approved = decisions.some(d => d.status === 'approved' && d.targetTableId === t.tableId && d.targetColumnId === t.columnId);
                    const hasCandidate = links.some(l => l.targetId === t.columnId && !l.approved);
                    return <button type="button" key={targetKey(t.tableId, t.columnId)} className="am-operational-node" aria-pressed={preferredTarget === targetKey(t.tableId, t.columnId)} disabled={busy}
                      onClick={() => chooseTarget(t.tableId, t.columnId)}>
                      <strong>{t.name}</strong><small>{t.dataType}{t.isPrimaryKey ? ' · PK' : ''} · {approved ? '승인 완료' : hasCandidate ? '연결 후보' : '미연결'}</small>
                    </button>;
                  })}
                </div>
              </div>
            </div>
            <div className="am-operational-legend"><span>━ 승인된 연결</span><span>┄ 검토할 후보</span></div>
          </section>
          <section className="am-operational-editor" aria-label="선택한 원본 컬럼 검토">
            <h3>원본 컬럼 검토</h3>
            <div className="am-operational-toolbar">
              <label>검토할 원본
                <select value={source.columnId} disabled={busy} onChange={event => chooseSource(event.target.value)}>
                  {snapshot.scope.sources.map(item => {
                    const decision = snapshot.decisions.find(value => value.sourceColumnId === item.columnId);
                    return <option key={item.columnId} value={item.columnId}>{item.name} · {decision ? decision.stale ? '이전 판본' : statusLabel[decision.status] : '검토 전'}</option>;
                  })}
                </select>
              </label>
              <button type="button" className="maps-local-button" disabled={busy || pending.length === 0}
                onClick={() => chooseSource((pending.find(item => item.columnId !== source.columnId) ?? pending[0]).columnId)}>다음 미검토</button>
            </div>
            <ReviewRow key={JSON.stringify([snapshot.binding.resultFingerprint, source.columnId, preferredTarget])}
              source={source} snapshot={snapshot} busy={busy} preferredTarget={preferredTarget}
              onDecide={choice => void perform(() => api.decide(snapshot, choice))}
              onUndo={id => void perform(() => api.undo(snapshot, id))} />
          </section>
        </div>
        <section className="am-mapping-finish" aria-label="데이터팀 전달">
          <div><strong>{delivered ? '서버 전달 저장·검증 완료' : complete ? '데이터팀 전달 준비 완료' : '데이터팀 전달 대기'}</strong>
            <span>{delivered ? '모델·매핑·Receipt의 저장을 확인했습니다. 데이터팀 수신은 별도로 확인해 주세요.' : complete ? '현재 판본의 Target 모델과 매핑을 전달할 수 있습니다.' : '현재 판본의 모든 원본 컬럼을 검토하면 전달할 수 있습니다.'}</span></div>
          <button type="button" className="maps-local-button dark" disabled={busy || !complete}
            onClick={() => void publish()}>{delivered ? '전달 다시 확인' : '타겟 모델·매핑 데이터팀 전달'}</button>
        </section>
        <details className="am-operational-versions">
          <summary>서버 판본 정보</summary>
          <p>결과 {snapshot.binding.resultVersion} · Target {snapshot.binding.targetVersion}</p>
        </details>
      </>;
    })()}
  </section>;
}

function ReviewRow({ source, snapshot, busy, preferredTarget, onDecide, onUndo }: {
  source: ReviewSource; snapshot: OperationalReview; busy: boolean; preferredTarget?: string;
  onDecide: (choice: ReviewChoice) => void; onUndo: (id: string) => void;
}) {
  const candidates = snapshot.scope.candidates.filter(c => c.sourceColumnId === source.columnId);
  const candidateKeys = [...new Set(candidates.map(c => targetKey(c.targetTableId, c.targetColumnId)))];
  const [selected, setSelected] = useState(preferredTarget ?? (candidateKeys.length === 1 ? candidateKeys[0] : ''));
  const [operation, setOperation] = useState<ReviewChoice['operation']>('COPY');
  const [format, setFormat] = useState('');
  const [reason, setReason] = useState('');
  const decision = snapshot.decisions.find(d => d.sourceColumnId === source.columnId);
  const target = snapshot.scope.targets.find(t => targetKey(t.tableId, t.columnId) === selected);
  const occupied = target && snapshot.decisions.some(d => d.status === 'approved' &&
    d.targetTableId === target.tableId && d.targetColumnId === target.columnId);
  const enabled = !busy && reason.trim().length > 0 && reason.trim().length <= 500;
  const savedTarget = decision && snapshot.scope.targets.find(t => t.tableId === decision.targetTableId && t.columnId === decision.targetColumnId);

  function decide(action: ReviewChoice['action']) {
    onDecide({ action, sourceColumnId: source.columnId, target, operation, format, reason, requestId: crypto.randomUUID() });
  }

  return <article style={{ borderTop: '1px solid var(--fE5E5EA)', padding: '16px 0' }}>
    <strong>{source.name}</strong> <small>{source.sourceDataType} · 추론 {source.inferredType ?? '미확인'}</small>
    {decision ? <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
      <span>{statusLabel[decision.status]}{savedTarget && decision.status === 'approved' ? ' · ' + savedTarget.tableId + '.' + savedTarget.name : ''}</span>
      {decision.stale && <strong>이전 판본 · 되돌림 필요</strong>}
      <button type="button" className="maps-local-button" disabled={busy} onClick={() => onUndo(decision.decisionId)}>되돌리기</button>
    </div> : <>
      <p style={{ margin: '6px 0' }}>추천 후보: {candidates.length ? candidates.map(c => {
        const t = snapshot.scope.targets.find(item => item.tableId === c.targetTableId && item.columnId === c.targetColumnId);
        return (t?.tableId ?? c.targetTableId) + '.' + (t?.name ?? c.targetColumnId) + ' (' + (c.kind === 'ai' ? 'AI' : '규칙') + ')';
      }).join(' · ') : '없음 · 직접 검토 필요'}</p>
      <div className="am-operational-fields">
        <label>Target 컬럼
          <select style={{ display: 'block', width: '100%' }} value={selected} disabled={busy}
            onChange={e => { setSelected(e.target.value); setOperation('COPY'); setFormat(''); }}>
            <option value="">선택</option>
            {snapshot.scope.targets.map(t => <option key={targetKey(t.tableId, t.columnId)} value={targetKey(t.tableId, t.columnId)}
              disabled={snapshot.decisions.some(d => d.status === 'approved' && d.targetTableId === t.tableId && d.targetColumnId === t.columnId)}>
              {t.tableId}.{t.name} ({t.dataType}{t.isPrimaryKey ? ', PK' : ''})
            </option>)}
          </select>
        </label>
        <label>변환 방식
          <select style={{ display: 'block', width: '100%' }} value={operation} disabled={busy}
            onChange={e => setOperation(e.target.value as ReviewChoice['operation'])}>
            <option value="COPY">COPY · 원본 복사 의도</option>
            <option value="parse_date" disabled={target?.dataType !== 'DATE'}>날짜 형식 파싱</option>
            <option value="parse_timestamp" disabled={!['TIMESTAMP', 'DATETIME'].includes(target?.dataType ?? '')}>일시 형식 파싱</option>
          </select>
        </label>
        {operation !== 'COPY' && <label>원본 형식
          <input style={{ display: 'block', width: '100%' }} value={format} maxLength={40}
            placeholder="예: yyyyMMdd" disabled={busy} onChange={e => setFormat(e.target.value)} />
        </label>}
      </div>
      <label style={{ display: 'block', marginTop: 10 }}>검토 사유
        <textarea style={{ display: 'block', width: '100%' }} value={reason} maxLength={500} rows={2}
          disabled={busy} placeholder="선택 또는 제외·반려 근거" onChange={e => setReason(e.target.value)} />
      </label>
      <p><small>COPY는 검토된 이행 의도이며 실제 엔진 자료형 호환성을 보장하지 않습니다. 지원되지 않는 변환은 반려 후 추가 검토해 주세요.</small></p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="button" className="maps-local-button dark" disabled={!enabled || !target || !!occupied || operation !== 'COPY' && !format.trim()}
          onClick={() => decide('approve')}>매핑 승인</button>
        <button type="button" className="maps-local-button" disabled={!enabled} onClick={() => decide('exclude')}>이행 제외 승인</button>
        <button type="button" className="maps-local-button" disabled={!enabled} onClick={() => decide('reject')}>반려</button>
      </div>
    </>}
  </article>;
}
