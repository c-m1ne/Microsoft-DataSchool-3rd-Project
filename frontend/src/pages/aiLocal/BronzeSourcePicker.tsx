import { useEffect, useRef, useState } from 'react';
import { bronzeStateLabels, type BronzeSourceList, type BronzeSourceSummary } from '../../data/bronzeSource';
import { useDevAiFlow } from './DevAiFlow';
import type { DirectSourceCsvResult } from '../../data/directSourceCsv';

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

export function isMetaDesignReady(result: DirectSourceCsvResult | undefined, batchId: string | undefined): boolean {
  const source = result?.source;
  return !!batchId && !!result && source?.kind === 'fabric_bronze' &&
    source.batchId === batchId && source.state === 'ready' &&
    source.schemaHash === result.revision && result.standardization.length > 0 &&
    result.standardization.length === result.inferredColumns.length;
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

  if (!api) return <section className="maps-local-card" aria-label="Fabric META Source"><strong>Source 스키마</strong><p className="maps-local-secondary">이 계정 또는 환경에서는 META Source를 조회할 수 없어요.</p></section>;
  const sources = list?.batchId === batchId ? list?.sources : undefined;
  const current = flow.result?.source;
  const currentSource = current?.batchId === batchId ? current : undefined;
  const needsRetry = !!error || !!flow.designError || (!!sources && (sources.length === 0 || sources.some(source => source.state !== 'ready' || !usableSource(source))));

  return <section className="maps-local-card maps-meta-source" aria-label="Fabric META Source" aria-busy={loading || flow.busy}>
    <div className="maps-local-upload-text">
      <strong>Source 스키마 · Fabric META</strong>
      <span role="status">{!batchId
        ? '진행 현황에서 배치를 선택한 뒤 설계 시작하기를 눌러 주세요.'
        : loading ? '선택한 배치의 META Source를 자동으로 불러오는 중이에요.'
        : '등록된 파일과 Schema Registry·자료형 추론 결과를 확인합니다. 원본 데이터 행은 조회하지 않아요.'}</span>
    </div>
    {error && <p role="alert">{error}</p>}
    {currentSource && flow.result && <div className="maps-meta-schema">
      <div className="maps-meta-source-heading">
        <strong>{currentSource.displayName}</strong>
        <span className={`maps-local-chip ${currentSource.state === 'ready' ? 'green' : 'orange'}`}>{currentSource.state === 'ready' ? '설계 입력 준비 완료' : '자료형 추론 대기'}</span>
      </div>
      <p className="maps-local-secondary">컬럼 {flow.result.standardization.length}개 · {flow.result.rowCount === null ? '행 수 미조회' : `${flow.result.rowCount.toLocaleString()}행`} · 스키마 판본 {currentSource.schemaHash.slice(0, 12)}</p>
      <div className="maps-meta-schema-scroll" tabIndex={0} aria-label="Source 컬럼 스키마">
        <table className="maps-meta-schema-table">
          <thead><tr><th scope="col">순서</th><th scope="col">Source 컬럼명</th><th scope="col">추론 자료형</th><th scope="col">NULL 허용</th><th scope="col">추론 상태</th></tr></thead>
          <tbody>{flow.result.standardization.map((column, index) => {
            const inferred = flow.result?.inferredColumns[index];
            return <tr key={column.id}><td>{index + 1}</td><td>{column.sourceName}</td>
              <td>{!inferred || inferred.type === 'unknown' ? '미확정' : inferred.type}</td>
              <td>{!inferred ? '미확인' : inferred.nullable ? '허용' : '불가'}</td>
              <td>{inferred?.status === 'inferred' ? '확인' : inferred?.status === 'empty' ? '데이터 없음' : '확인 필요'}</td></tr>;
          })}</tbody>
        </table>
      </div>
      {currentSource.state !== 'ready' && <p className="maps-local-secondary">자료형 추론 완료 후 META 상태를 다시 확인해 주세요.</p>}
    </div>}
    {sources && sources.length === 0 && <p role="status">이 배치에서 조회되는 META Source가 없어요.</p>}
    {sources && sources.length > 1 && <p role="status">설계할 Source 파일을 선택해 주세요.</p>}
    {sources && sources.length > 0 && <ul className="maps-meta-source-list" aria-label="META Source 목록">
      {sources.map(source => {
        const selected = flow.bronze?.fileId === source.fileId && flow.bronze.batchId === batchId;
        const activeSource = currentSource?.fileId === source.fileId && currentSource.schemaHash === source.revision && currentSource.state === source.state;
        return <li key={source.fileId} className="maps-meta-source-item">
          <strong>{source.displayName}</strong>
          {' · '}{source.columnCount === null ? '컬럼 정보 없음' : `컬럼 ${source.columnCount}개`} · {source.rowCount === null ? '행 수 미조회' : `${source.rowCount.toLocaleString()}행`} · {bronzeStateLabels[source.state]}
          {source.reason === 'schema_metadata_missing' ? <span className="maps-local-secondary">등록 파일은 확인됐지만 이 파일의 스키마가 아직 생성되지 않았어요. 데이터 준비 단계 완료 후 다시 확인해 주세요.</span> : source.reason && ` (${source.reason})`}
          {source.columnCount !== null && source.columnCount > MAX_COLUMNS && ' · 컬럼 64개 초과'}
          {activeSource ? <span role="status"> · 설계 입력 연결됨</span> : <> {' '}<button type="button" className="maps-local-link-button" disabled={disabled || !usableSource(source) || flow.busy || loading}
            onClick={() => {
              if ((flow.columns.length || flow.file || flow.contextUploads?.customer_metadata || flow.contextUploads?.business_concept) &&
                  !window.confirm('현재 작업 중인 설계와 참조 자료가 변경될 수 있어요. 이 Source로 전환할까요?')) return;
              void flow.analyzeBronze(sourceRef(source));
            }}>
            {selected ? '이 Source 다시 분석' : '이 Source로 설계'}
          </button></>}
        </li>;
      })}
    </ul>}
    {list?.batchId === batchId && list?.truncated && <p role="status">Source가 많아 앞의 32개만 표시했어요.</p>}
    {flow.busy && <p role="status">Source 스키마를 설계 입력에 연결하고 있어요.</p>}
    {needsRetry && <button type="button" className="maps-local-link-button" disabled={disabled || !batchId || loading || flow.busy}
      onClick={() => setRetry(value => value + 1)}>META 상태 다시 확인</button>}
  </section>;
}
