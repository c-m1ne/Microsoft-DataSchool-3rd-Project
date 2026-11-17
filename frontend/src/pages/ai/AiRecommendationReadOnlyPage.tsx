import { useEffect, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import { measuredScore, type AiReviewReadonlySnapshot, type AiPreviewCandidate } from '../../data/aiReviewReadonly';
import { useSession } from '../../session/SessionContext';
import './aiRecommendationReadOnly.css';

const MAX_ROWS = 200;

function candidateCell(candidates: AiPreviewCandidate[], basis: AiPreviewCandidate['basis']) {
  const matches = candidates.filter(item => item.basis === basis);
  if (matches.length === 0) return <span className="air-muted">후보 없음</span>;
  return <div className="air-candidates">{matches.slice(0, 3).map(item => (
    <div className="air-candidate" key={item.id}>
      <strong>{item.logicalName}</strong>
      <small>기준 판본: {item.version}</small>
      <small>공공표준 {measuredScore(item.confidence.publicStandard)} · 업무개념 {measuredScore(item.confidence.businessConcept)}</small>
    </div>
  ))}{matches.length > 3 && <small className="air-muted">추가 후보 {matches.length - 3}개는 별도 검토</small>}</div>;
}

export function AiRecommendationReadOnlyPage() {
  const { session } = useSession();
  const provider = useDataProvider();
  const [result, setResult] = useState<AiReviewReadonlySnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const permitted = session?.role === 'admin' || session?.role === 'viewer';

  useEffect(() => {
    let mounted = true;
    if (!permitted || !provider.getAiReviewPreview) {
      setResult(null);
      setError(null);
      setBusy(false);
      return;
    }
    setBusy(true);
    setError(null);
    provider.getAiReviewPreview().then(value => {
      if (mounted) setResult(value);
    }).catch(() => {
      if (mounted) { setResult(null); setError('AI 결과를 확인하지 못했어요. API 연결 및 접근 권한을 확인해 주세요.'); }
    }).finally(() => { if (mounted) setBusy(false); });
    return () => { mounted = false; };
  }, [provider, permitted, refresh]);

  const rows = result?.standardization ?? [];
  const active = permitted && result?.mode === 'live' && result.capabilities.recommendations;
  return <main className="air-page">
    <header className="air-heading">
      <div><p className="air-eyebrow">AI 추천 · 읽기 전용</p><h1>표준화 후보 검토</h1>
        <p className="air-muted">저장된 AI Pipeline 결과를 판본 검증 후 조회합니다. 조회는 승인이나 데이터 이관을 실행하지 않습니다.</p>
      </div>
      <button type="button" onClick={() => setRefresh(count => count + 1)} disabled={!permitted || busy || !provider.getAiReviewPreview}>다시 조회</button>
    </header>
    {!permitted && <div className="air-notice">이 화면은 관리자와 조회자만 사용할 수 있습니다.</div>}
    {permitted && !provider.getAiReviewPreview && <div className="air-notice">AI 결과 조회 API가 연결되지 않았습니다.</div>}
    {busy && <div className="air-notice" role="status">검증된 추천 결과를 조회하고 있어요.</div>}
    {error && <div className="air-notice" role="alert">{error}</div>}
    {!busy && !error && permitted && provider.getAiReviewPreview && result === null && <div className="air-notice">조회 가능한 활성 작업이 없습니다.</div>}
    {!busy && !error && permitted && result?.mode === 'unconfigured' && <div className="air-notice">아직 이 작업의 AI 결과 저장소와 고정 판본이 연결되지 않았습니다.</div>}
    {!busy && !error && active && <>
      <div className="air-summary"><span>확인된 저장 결과</span><span>Source 컬럼 {rows.length}개</span><span>추천 판본: {result.revision.slice(0, 12)}…</span></div>
      <p className="air-muted">추천 후보는 모두 미승인 상태입니다. 미측정 신뢰도를 임의의 점수나 일괄 승인 기준으로 대체하지 않습니다.</p>
      <div className="air-table-wrapper"><table className="air-table"><thead><tr>
        <th scope="col">Source 컬럼</th><th scope="col">프로젝트표준 후보</th><th scope="col">공공표준 후보</th><th scope="col">검토 상태</th>
      </tr></thead><tbody>{rows.slice(0, MAX_ROWS).map(row => <tr key={row.id}>
        <td><strong>{row.sourceName}</strong><small>{row.tableId}</small></td>
        <td>{candidateCell(row.candidates, 'project')}</td>
        <td>{candidateCell(row.candidates, 'public')}</td>
        <td><span className="air-held">검토 필요</span></td>
      </tr>)}</tbody></table></div>
      {rows.length > MAX_ROWS && <p className="air-muted">화면에는 처음 {MAX_ROWS}개 컬럼만 표시합니다. 전체 결과는 서버에서 판본으로 관리합니다.</p>}
    </>}
    {!busy && !error && permitted && result?.mode === 'live' && !active && <div className="air-notice">이 결과에서는 추천 조회 기능이 활성화되지 않았습니다.</div>}
  </main>;
}
