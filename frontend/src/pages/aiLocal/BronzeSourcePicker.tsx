import { useEffect, useRef, useState } from 'react';
import { bronzeStateLabels, type BronzeSourceList, type BronzeSourceSummary } from '../../data/bronzeSource';
import { useDevAiFlow } from './DevAiFlow';

const MAX_COLUMNS = 64;

function usableSource(source: BronzeSourceSummary): boolean {
  return (source.state === 'ready' || source.state === 'type_pending') &&
    source.columnCount !== null && source.columnCount > 0 && source.columnCount <= MAX_COLUMNS && !!source.revision;
}

export function automaticMetaSource(list: BronzeSourceList): BronzeSourceSummary | undefined {
  if (list.truncated || list.sources.length !== 1) return undefined;
  const source = list.sources[0];
  return source.batchId === list.batchId && usableSource(source) ? source : undefined;
}

function sourceRef(source: BronzeSourceSummary) {
  return { batchId: source.batchId, fileId: source.fileId, displayName: source.displayName, revision: source.revision };
}

export function BronzeSourcePicker({ disabled }: { disabled: boolean }) {
  const flow = useDevAiFlow();
  const api = flow.bronzeSources;
  const batchId = flow.batchId;
  const latest = useRef({ flow, disabled });
  latest.current = { flow, disabled };
  const [list, setList] = useState<BronzeSourceList>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  // Entering Target design uses the batch already selected in Progress.
  // Cancel obsolete requests when the selected batch or screen changes.
  useEffect(() => {
    setList(undefined); setError(''); setLoading(false);
    if (!api || !batchId || disabled) return;
    const request = new AbortController();
    setLoading(true);
    void (async () => {
      try {
        const response = await api.list(batchId, request.signal);
        if (request.signal.aborted || latest.current.flow.batchId !== batchId) return;
        setList(response);
        const source = automaticMetaSource(response);
        const active = latest.current;
        // Do not replace an existing draft, direct CSV, or active analysis.
        if (source && !active.disabled && !active.flow.result && !active.flow.file &&
            !active.flow.bronze && !active.flow.busy && !active.flow.columns.length && !active.flow.targetFile) {
          await active.flow.analyzeBronze(sourceRef(source));
        }
      } catch (e) {
        if (!request.signal.aborted) {
          setError(e instanceof Error ? e.message : 'Fabric Source 목록을 불러오지 못했어요.');
        }
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    })();
    return () => request.abort();
  }, [api, batchId, disabled, retry]);

  if (!api) return null;
  const sources = list?.batchId === batchId ? list?.sources : undefined;
  const current = flow.result?.source;
  const currentSource = current?.batchId === batchId ? current : undefined;
  const needsRetry = !!error || (!!sources && (sources.length === 0 || sources.some(source => source.state !== 'ready' || !usableSource(source))));

  return <section className="maps-local-card" aria-label="Fabric META Source" aria-busy={loading}>
    <div className="maps-local-upload-text">
      <strong>Fabric META Source</strong>
      <span role="status">{!batchId
        ? '진행 현황에서 배치를 선택한 뒤 설계 시작하기를 눌러 주세요.'
        : loading ? '선택한 배치의 META Source를 자동으로 불러오는 중이에요.'
        : '선택한 배치의 Schema Registry·자료형 추론 결과를 사용해요. 원본 행은 가져오지 않아요.'}</span>
    </div>
    {error && <p role="alert">{error}</p>}
    {currentSource && <p role="status">
      현재 입력 · Fabric META · {currentSource.displayName} · {bronzeStateLabels[currentSource.state]}
      {` · 스키마 판본 ${currentSource.schemaHash.slice(0, 12)}`}
      {currentSource.state !== 'ready' && ' · 자료형 추론이 끝나지 않아 이 Source의 컬럼은 아직 Target 초안에 넣을 수 없어요.'}
    </p>}
    {sources && sources.length === 0 && <p role="status">이 배치에서 조회되는 META Source가 없어요.</p>}
    {sources && sources.length > 1 && <p role="status">설계할 Source 파일을 선택해 주세요.</p>}
    {sources && sources.length > 0 && <ul aria-label="META Source 목록">
      {sources.map(source => {
        const selected = flow.bronze?.fileId === source.fileId && flow.bronze.batchId === batchId;
        const activeSource = currentSource?.fileId === source.fileId && currentSource.schemaHash === source.revision && currentSource.state === source.state;
        return <li key={source.fileId}>
          <strong>{source.displayName}</strong>
          {' · '}{source.columnCount === null ? '컬럼 정보 없음' : `컬럼 ${source.columnCount}개`} · {source.rowCount === null ? '행 수 미조회' : `${source.rowCount.toLocaleString()}행`} · {bronzeStateLabels[source.state]}
          {source.reason && ` (${source.reason})`}
          {source.columnCount !== null && source.columnCount > MAX_COLUMNS && ' · 컬럼 64개 초과'}
          {activeSource ? <span role="status"> · 설계 입력 연결됨</span> : <> {' '}<button type="button" className="maps-local-link-button" disabled={disabled || !usableSource(source) || flow.busy || loading}
            onClick={() => void flow.analyzeBronze(sourceRef(source))}>
            {selected ? '이 Source 다시 분석' : '이 Source로 설계'}
          </button></>}
        </li>;
      })}
    </ul>}
    {list?.batchId === batchId && list?.truncated && <p role="status">Source가 많아 앞의 32개만 표시했어요.</p>}
    {needsRetry && <button type="button" className="maps-local-link-button" disabled={disabled || !batchId || loading || flow.busy}
      onClick={() => setRetry(value => value + 1)}>META 상태 다시 확인</button>}
  </section>;
}
