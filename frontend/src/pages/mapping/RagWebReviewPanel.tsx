import { useEffect, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import type { RagWebReview } from '../../data/ragWebReview';

const labels: Record<string, string> = {
  public_standard: '공공표준',
  project_standard: '프로젝트표준',
  licensed_industry_reference: '사용 승인된 산업 참조',
};

/** A separate standardization review; never merged into confirmed Target mappings. */
export function RagWebReviewPanel({ batchId }: { batchId?: string }) {
  const read = useDataProvider().getRagWebReview;
  const [snapshot, setSnapshot] = useState<{ batchId: string; value: RagWebReview }>();
  const [error, setError] = useState('');

  useEffect(() => {
    setSnapshot(undefined);
    setError('');
    if (!batchId || !read) return;
    const controller = new AbortController();
    void read(batchId, controller.signal).then(result => {
      if (!controller.signal.aborted && result) setSnapshot({ batchId, value: result });
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'RAG 결과를 읽지 못했습니다.');
    });
    return () => controller.abort();
  }, [batchId, read]);

  const preview = snapshot && snapshot.batchId === batchId ? snapshot.value : undefined;
  if (!preview && !error) return null;
  return <section className="maps-local-card" aria-label="RAG 표준화 후보 조회" style={{ marginTop: 16 }}>
    <h3>RAG 표준화 후보 <small>읽기 전용 · 매핑 확정 아님</small></h3>
    {error ? <p role="alert">{error}</p> : <>
      <p>표준용어 검토 참고자료입니다. 아래 참조는 확정된 Target 컬럼 연결, 정확도 측정 또는 자동 승인을 의미하지 않습니다.</p>
      <p><strong>Source:</strong> {preview!.source.columnName} ({preview!.source.columnId}) ·
        <strong> 검색:</strong> {preview!.retrieval.method === 'hybrid_keyword_vector' ? '키워드+벡터' :
          preview!.retrieval.method === 'keyword_only' ? '키워드' : '미실행'} ·
        <strong> 모델 호출:</strong> {preview!.retrieval.modelUsed ? '실행됨(검토 필요)' : '미실행'}</p>
      {preview!.candidates.length > 0 ? <ul>
        {preview!.candidates.map(item => <li key={`${item.origin}:${item.referenceId}`}>
          {labels[item.origin]} · {item.referenceType === 'standard_term' ? '표준용어' : '표준단어'} ·
          참조 ID {item.referenceId} · 판본 {item.referenceVersion}
        </li>)}
      </ul> : <p role="status">추천 보류 · {preview!.holdReasons.join(', ')}</p>}
      <p>Source 스냅샷 {preview!.versions.snapshot} · 검토 필수 · 신뢰도 미측정 · 승인 및 Gold 반영 불가</p>
    </>}
  </section>;
}
