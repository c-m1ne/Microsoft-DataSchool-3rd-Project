import { useEffect, useRef, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import type { OperationalReview, ReviewChoice, ReviewSource } from '../../data/operationalMappingReview';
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
  useEffect(() => {
    const controller = new AbortController();
    setSnapshot(undefined);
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
    try {
      if (prepare) await api.start(batchId);
      if (write) { await write(); saved = true; }
      const latest = await api.read(batchId);
      setSnapshot(latest);
      if (saved) setMessage('서버 승인 장부를 다시 확인했어요. Gold 실행은 수행하지 않았어요.');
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

  return <section className="maps-local-card maps-mapping-web-preview" aria-label="운영 매핑 검토" aria-busy={busy}>
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
      <h3>서버 매핑 검토 · 개별 결정</h3>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="maps-local-button" onClick={onExit} disabled={busy}>이전</button>
        <button type="button" className="maps-local-button" onClick={() => void perform()} disabled={busy}>새로고침</button>
      </div>
    </div>
    <p>서버에서 DQ·Silver와 확정 Target을 확인한 뒤 기존 유효한 추천 판본을 열거나 규칙 기반 후보를 준비합니다. 후보는 자동 승인이 아니며, 신규 용어 등 근거가 부족한 컬럼은 직접 검토합니다. Gold 실행과 일괄 승인은 수행하지 않습니다.</p>
    {message && <p role="status">{message}</p>}
    {error && <div role="alert"><p>{error}</p>
      {!snapshot && <button type="button" className="maps-local-button dark" disabled={busy}
        onClick={() => void perform(undefined, true)}>매핑 후보 다시 준비</button>}
    </div>}
    {busy && <p role="status">서버 근거 확인 중…</p>}
    {snapshot && api && <>
      <p><strong>{snapshot.scope.sourceTable}</strong> · 결과 {snapshot.binding.resultVersion} · Target {snapshot.binding.targetVersion}</p>
      <div className="maps-mapping-web-preview-summary">
        <span>원본 {snapshot.scope.sources.length}개</span>
        <span>현재 판본 결정 {snapshot.decisions.filter(d => !d.stale).length}개</span>
        <span>실행 권한 없음</span>
      </div>
      {snapshot.scope.sources.map(source => <ReviewRow key={snapshot.binding.resultVersion + ':' + source.columnId}
        source={source} snapshot={snapshot} busy={busy}
        onDecide={choice => void perform(() => api.decide(snapshot, choice))}
        onUndo={id => void perform(() => api.undo(snapshot, id))} />)}
    </>}
  </section>;
}

function ReviewRow({ source, snapshot, busy, onDecide, onUndo }: {
  source: ReviewSource; snapshot: OperationalReview; busy: boolean;
  onDecide: (choice: ReviewChoice) => void; onUndo: (id: string) => void;
}) {
  const candidates = snapshot.scope.candidates.filter(c => c.sourceColumnId === source.columnId);
  const candidateKeys = [...new Set(candidates.map(c => targetKey(c.targetTableId, c.targetColumnId)))];
  const [selected, setSelected] = useState(candidateKeys.length === 1 ? candidateKeys[0] : '');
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
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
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
