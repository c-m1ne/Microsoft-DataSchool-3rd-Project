import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ROUTES } from '../../routes';
import { useDirectCsvSession } from './DirectCsvSession';
import type { DirectSourceCsvResult } from '../../data/directSourceCsv';
import { ReadOnlyMappingGraph } from '../mapping/OperationalMappingPage';

const statusLabel = {
  candidate: '연결 후보', unmapped: '미매핑', ambiguous: '복수 연결 · 판단 보류', type_review: '자료형 검토 · 판단 보류',
};

export function DirectCsvMappingPanel({ result, onAsk }: { result: DirectSourceCsvResult; onAsk?: (sourceId: string) => void }) {
  const [mode, setMode] = useState<'erd' | 'table'>('erd');
  const { drafts, openDraft } = useDirectCsvSession();
  const mapping = result.mapping;
  if (!mapping) return <p role="status">Target 메타데이터를 선택하면 매핑 초안을 검증할 수 있어요.</p>;

  const names = new Map(result.standardization.map((col, index) =>
    [col.id, { name: col.sourceName, type: result.inferredColumns[index].type }]));
  const table = {
    id: 'direct-csv-mapping', name: '직접 매핑 검증', bronzeName: 'Source CSV', standardName: 'Target 초안',
    sourceColumns: [...names.values()].map(source => ({ name: source.name, sampleValue: source.type })),
    targets: mapping.targets.map(target => ({
      id: target.id, koName: target.name, code: target.type, subtitle: statusLabel[target.status],
      confidence: null, sourceColumn: target.status === 'candidate'
        ? names.get(target.candidates[0].sourceId)?.name ?? null : null,
      decision: 'pending' as const, needsReview: true,
    })),
  };

  return <section aria-label="읽기 전용 매핑 검증">
    <section className="am-sources" aria-label="원본 선택">
      <h3>원본 선택</h3>
      {drafts.length > 0 ? <div className="am-source-grid">{drafts.map(draft =>
        <label key={draft.preview.previewId} className={`am-source-card${draft.preview.previewId === result.previewId ? ' on' : ''}`}>
          <input type="radio" name={`source-${result.previewId}`} checked={draft.preview.previewId === result.previewId}
            onChange={() => openDraft(draft)} />
          <span className="am-source-body"><strong>{draft.workspace.logicalName || '미확정 Target'}</strong>
            <span className="am-source-meta">Source 컬럼 {draft.preview.inferredColumns.length}개</span>
            <span className="am-source-state">읽기 전용 초안</span>
          </span>
        </label>)}</div> : <p>현재 Source CSV · 컬럼 {result.inferredColumns.length}개</p>}
      {!!drafts.length && <Link to={ROUTES.aiMappingErd}>전체 ERD</Link>}
    </section>
    <h3>Source–Target 매핑 초안</h3>
    <p>Target은 입력 초안 상태입니다. 연결과 변환은 검토용이며 신뢰도는 미측정입니다.</p>
    <p>연결 후보 {mapping.targets.filter(row => row.status === 'candidate').length}개 · 미매핑 Target {
      mapping.targets.filter(row => row.status === 'unmapped').length}개 · 판단 보류 Target {
      mapping.targets.filter(row => row.status === 'type_review' || row.status === 'ambiguous').length}개</p>
    <div className="maps-target-tabs" role="group" aria-label="매핑 보기">
      <button type="button" aria-pressed={mode === 'erd'} onClick={() => setMode('erd')}>Source–Target ERD</button>
      <button type="button" aria-pressed={mode === 'table'} onClick={() => setMode('table')}>매핑 근거 테이블</button>
    </div>
    {mode === 'erd' ? <div className="maps-target-table-wrap"><ReadOnlyMappingGraph table={table} /></div> :
      <div className="maps-target-table-wrap"><table className="maps-target-table">
        <thead><tr><th>Target</th><th>자료형</th><th>연결 후보 Source</th><th>판단</th></tr></thead>
        <tbody>{mapping.targets.map(target => <tr key={target.id}>
          <td><code>{target.name}</code></td><td>{target.type}</td>
          <td>{target.candidates.map(candidate => names.get(candidate.sourceId)?.name).join(', ') || '—'}</td>
          <td>{statusLabel[target.status]}</td>
        </tr>)}</tbody>
      </table></div>}
    <ul aria-label="매핑 근거와 변환 후보">
      {mapping.targets.map(target => <li key={target.id}>
        <strong>{target.name} · {statusLabel[target.status]}</strong>
        {!target.candidates.length && <p>자료형을 비교할 Source 연결 근거가 없어요.</p>}
        {target.candidates.map(candidate => <p key={candidate.sourceId}>
          {names.get(candidate.sourceId)?.name} · {candidate.evidence === 'dictionary_term'
            ? `같은 표준 용어 · 판본 ${candidate.termVersion}` : '컬럼 이름 일치'} · {
            candidate.transform === 'identity' ? '동일 자료형 복사 후보'
              : candidate.transform === 'integer_to_decimal' ? '정수 → 소수 변환 후보 · 정밀도 확인 필요'
              : '변환 판단 보류'
          }{onAsk && <> · <button type="button" className="maps-local-button"
            onClick={() => onAsk(candidate.sourceId)}>Agent에 근거 질문</button></>}
        </p>)}
      </li>)}
    </ul>
    <p>미매핑 Source · {mapping.unmappedSourceIds.map(id => names.get(id)?.name).join(', ') || '없음'}</p>
  </section>;
}
