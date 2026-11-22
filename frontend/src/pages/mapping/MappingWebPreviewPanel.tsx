import { useEffect, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import type { MappingWebPreview } from '../../data/mappingWebPreview';
import './mappingWebPreview.css';

const reasonLabels: Record<string, string> = {
  target_not_provided: 'Target 미제공',
  target_not_confirmed: 'Target 미확정',
  standard_term_unresolved: '표준용어 판정 보류',
  no_target_term_match: 'Target 표준용어 연결 없음',
  target_type_conflict: '자료형 불일치',
  ambiguous_target: '복수 Target 후보',
  duplicate_target_assignment: 'Target 중복 할당',
  mapping_evidence_insufficient: '매핑 근거 부족',
};

/** Read-only visibility; this component never mutates mapping decisions. */
export function MappingWebPreviewPanel({ batchId }: { batchId?: string }) {
  const read = useDataProvider().getMappingWebPreview;
  const [snapshot, setSnapshot] = useState<{ batchId: string; value: MappingWebPreview }>();
  const [error, setError] = useState('');

  useEffect(() => {
    setSnapshot(undefined);
    setError('');
    if (!batchId || !read) return;
    const controller = new AbortController();
    void read(batchId, controller.signal)
      .then(value => {
        if (!controller.signal.aborted && value) setSnapshot({ batchId, value });
      })
      .catch(reason => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '매핑 결과를 읽지 못했습니다.');
      });
    return () => controller.abort();
  }, [batchId, read]);

  const preview = snapshot && snapshot.batchId === batchId ? snapshot.value : undefined;
  if (!preview && !error) return null;
  const suggestions = preview?.rows.filter(row => row.status === 'candidate').length ?? 0;
  const held = (preview?.rows.length ?? 0) - suggestions;

  return <section className="maps-local-card maps-mapping-web-preview" aria-label="서버 매핑 후보 읽기 전용">
    <h3>서버 Source–Target 매핑 후보 <small>읽기 전용 · 승인 전</small></h3>
    {error ? <p role="alert">{error}</p> : <>
      <p>규칙·사전 기준의 미검증 후보입니다. GPT·Azure RAG 추천 또는 확정 매핑이 아니며, 승인·저장·Gold 반영은 수행하지 않습니다.</p>
      <div className="maps-mapping-web-preview-summary" role="status">
        <span>검토 대상 {preview!.rows.length}개</span>
        <span>후보 {suggestions}개</span>
        <span>보류 {held}개</span>
        <span>신뢰도 미측정</span>
      </div>
      <div className="maps-mapping-web-preview-table" role="region" aria-label="매핑 후보 표" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Source</th><th scope="col">Target 후보</th><th scope="col">상태·근거</th></tr></thead>
          <tbody>{preview!.rows.map(row => {
            const candidate = row.candidates[0];
            const key = [row.source.systemId, row.source.tableId, row.source.columnId].join(':');
            return <tr key={key}>
              <td><strong>{row.source.columnName}</strong><small>{row.source.dataType} · {row.source.tableId} / {row.source.columnId}</small></td>
              <td>{candidate ? <><strong>{candidate.target.columnName}</strong><small>{candidate.target.dataType} · {candidate.target.tableName} / {candidate.target.columnId}</small></> : <span>대응 후보 보류</span>}</td>
              <td><strong>{row.status === 'candidate' ? '후보 · 검토 필요' : '판단 보류'}</strong>
                <small>{candidate ? '용어·자료형 정확 일치 규칙' : row.holdReasons.map(reason => reasonLabels[reason] ?? '추가 검토 필요').join(' · ')}</small>
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className="maps-local-secondary">결과 판본 {preview!.resultVersion} · 메타데이터 판본 {preview!.metadataVersion} · Target 판본 {preview!.targetVersion ?? '없음'} · 서버 Source·Target 권한 확인 전</p>
    </>}
  </section>;
}
