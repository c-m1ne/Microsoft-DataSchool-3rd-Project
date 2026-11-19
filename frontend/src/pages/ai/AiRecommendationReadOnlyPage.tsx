import { useCallback, useEffect, useRef, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import {
  AiReviewUnavailable, measuredScore, type AiReviewReadonlySnapshot, type RecommendationJob,
} from '../../data/aiReviewReadonly';
import { useSession } from '../../session/SessionContext';
import { useSelectedBatch } from '../../session/selectedBatch';
import './aiRecommendationReadOnly.css';

const evidenceLabels: Record<string, string> = {
  source_name_alias_match: 'Source 이름과 사전 별칭 일치',
  business_concept_label_match: '제공된 업무개념 명칭과 일치',
  business_description_label_match: '제공된 업무 설명에 후보 명칭 포함',
  business_meaning_not_validated: '업무 의미 검토 필요',
  business_context_missing: '업무 맥락 미제공',
  current_project_approval_not_verified: '현재 프로젝트 승인 미확인',
  ambiguous_public_term: '일치하는 공공표준 용어가 여러 개',
  ambiguous_project_term: '일치하는 프로젝트표준 용어가 여러 개',
  domain_type_unresolved: '도메인 자료형 미확인',
  domain_type_conflict: '도메인 자료형 불일치',
  source_domain_type_conflict: 'Source와 도메인 자료형 불일치',
};

function EvidenceList({ codes }: { codes: string[] }) {
  const labels = [...new Set(codes.map(code => Object.prototype.hasOwnProperty.call(evidenceLabels, code)
    ? evidenceLabels[code] : '기타 검토 사유'))];
  return <ul>{labels.map(label => <li key={label}>{label}</li>)}</ul>;
}

function ColumnCandidates({ rows }: { rows: AiReviewReadonlySnapshot['standardization'] }) {
  const [columnId, setColumnId] = useState('');
  const [candidateId, setCandidateId] = useState<string | null>(null);
  const column = rows.find(item => item.id === columnId);
  const selected = column?.candidates.find(item => item.id === (candidateId ?? column.selectedCandidateId));
  if (!rows.length) return <p className="air-notice" role="status">이 결과에 검토할 Source 컬럼이 없어요.</p>;

  return <section className="air-selection">
    <label htmlFor="air-source-column">Source 컬럼</label>
    <select id="air-source-column" value={columnId} onChange={event => {
      setColumnId(event.target.value);
      setCandidateId(null);
    }}>
      <option value="">테이블과 컬럼을 선택하세요</option>
      {rows.map(row => <option key={row.id} value={row.id}>{row.tableId} · {row.sourceName}</option>)}
    </select>
    {column && <>
      <div className="air-summary">
        <span>{column.sourceName}</span><span>검토 필요</span>
        {selected && <span>선택 후보 · {selected.logicalName}</span>}
      </div>
      {column.candidates.length === 0 && <p className="air-notice" role="status">이 컬럼의 표준화 추천 후보가 없어요.</p>}
      {column.candidates.length > 0 && <fieldset className="air-candidates">
        <legend>표준화 추천 후보</legend>
        <p className="air-muted">후보 선택은 화면에서 비교하는 용도이며 검토 결정으로 저장되지 않아요.</p>
        {column.candidates.map(candidate => <div className="air-candidate" key={candidate.id}>
          <label>
            <input type="radio" name="ai-recommendation-candidate" checked={selected?.id === candidate.id}
              onChange={() => setCandidateId(candidate.id)} />
            <strong>{candidate.logicalName}</strong>
          </label>
          <small>출처 · {candidate.basis === 'public' ? '공공표준' : '프로젝트표준'} · 판본 {candidate.version}</small>
          <small>공공표준 신뢰도 {measuredScore(candidate.confidence.publicStandard)}
            {' · '}업무개념 신뢰도 {measuredScore(candidate.confidence.businessConcept)}</small>
          <div className="air-evidence">
            <strong>추천 근거</strong>
            {candidate.matchEvidence.length > 0
              ? <EvidenceList codes={candidate.matchEvidence} />
              : <p>결과에 별도 추천 근거가 기록되지 않았어요.</p>}
            {candidate.reviewReasons.length > 0 && <>
              <strong>검토가 필요한 이유</strong>
              <EvidenceList codes={candidate.reviewReasons} />
            </>}
          </div>
        </div>)}
      </fieldset>}
    </>}
  </section>;
}

export function AiRecommendationReadOnlyPage() {
  const batch = useSelectedBatch();
  return <RecommendationResults key={batch?.id ?? ''} />;
}

function RecommendationResults() {
  const { session } = useSession();
  const provider = useDataProvider();
  const batch = useSelectedBatch();
  const [result, setResult] = useState<AiReviewReadonlySnapshot | null>(null);
  const [error, setError] = useState<'forbidden' | 'failure' | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const refreshResult = useCallback(() => setRefresh(count => count + 1), []);
  const permitted = session?.role === 'admin' || session?.role === 'viewer';

  useEffect(() => {
    let mounted = true;
    setResult(null);
    setError(null);
    setMissing(false);
    if (!permitted || !provider.getAiReviewPreview) {
      setBusy(false);
      return;
    }
    setBusy(true);
    provider.getAiReviewPreview().then(value => {
      if (mounted) setResult(value);
    }).catch((err: unknown) => {
      if (!mounted) return;
      if (err instanceof AiReviewUnavailable && err.reason === 'missing') {
        setMissing(true);
      } else {
        setError(err instanceof AiReviewUnavailable && err.reason === 'forbidden' ? 'forbidden' : 'failure');
      }
    }).finally(() => { if (mounted) setBusy(false); });
    return () => { mounted = false; };
  }, [provider, permitted, refresh]);

  return <main className="air-page">
    <header className="air-heading">
      <div>
        <p className="air-eyebrow">AI 추천 · 검토</p><h1>표준화 후보 검토</h1>
        <p className="air-muted">선택한 배치의 표준화 추천을 실행하고 판본이 검증된 저장 결과를 검토해요.</p>
      </div>
      <button type="button" onClick={() => setRefresh(count => count + 1)}
        disabled={!permitted || busy || !provider.getAiReviewPreview}>다시 조회</button>
    </header>
    {permitted && batch && <RecommendationJobPanel batchId={batch.id} canSubmit={session?.role === 'admin'}
      onCompleted={refreshResult} />}
    {!permitted && <p className="air-notice">이 화면은 관리자와 조회자만 사용할 수 있어요.</p>}
    {permitted && !provider.getAiReviewPreview && <p className="air-notice" role="status">AI 결과 조회 API가 연결되지 않았어요.</p>}
    {busy && <p className="air-notice" role="status">추천 결과를 조회하고 있어요.</p>}
    {error && <p className="air-notice" role="alert">{error === 'forbidden'
      ? '이 배치의 AI 결과를 조회할 권한이 없어요.'
      : 'AI 결과를 불러오지 못했어요. 다시 시도해 주세요.'}</p>}
    {!busy && !error && permitted && provider.getAiReviewPreview && result === null && <p className="air-notice" role="status">
      {missing ? '이 배치에 게시된 AI 추천 결과가 없어요.' : '조회할 활성 배치가 없어요.'}
    </p>}
    {!busy && !error && permitted && result?.mode === 'unconfigured' && <p className="air-notice" role="status">
      이 배치에 AI 결과 저장소 또는 결과 판본이 연결되지 않았어요.
    </p>}
    {!busy && !error && permitted && result?.mode === 'live' && (result.capabilities.recommendations ? <>
      <div className="air-summary">
        <span>검증된 저장 결과</span>
        <span>Source 컬럼 {result.standardization.length}개</span>
        <span>추천 판본 · {result.revision.slice(0, 12)}</span>
      </div>
      <ColumnCandidates key={result.revision} rows={result.standardization} />
    </> : <p className="air-notice" role="status">이 결과는 표준화 추천 조회를 지원하지 않아요.</p>)}
  </main>;
}

const jobLabel: Record<RecommendationJob['state'], string> = {
  not_configured: '이 환경에 추천 실행기가 연결되지 않았어요.',
  waiting_source: '서버에서 확인한 Source 스키마를 기다리고 있어요.',
  ready: '서버에 Source 판본이 등록됐어요. 추천 실행 시 파일을 검증합니다.',
  queued: '추천 요청을 접수했어요. 실행을 기다리고 있어요.',
  running: '추천을 생성하고 있어요.',
  completed: '추천 결과를 저장하고 판본을 확인했어요.',
  failed: '추천 생성이나 저장에 실패했어요. 이전에 검증된 결과가 있으면 계속 조회할 수 있어요.',
};

function RecommendationJobPanel({ batchId, canSubmit, onCompleted }: {
  batchId: string; canSubmit: boolean; onCompleted: () => void;
}) {
  const api = useDataProvider().recommendationJobs;
  const [job, setJob] = useState<RecommendationJob>();
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const completed = useRef<string | null>(null);
  const retry = useRef<{ id: string; sourceRevision: string } | null>(null);
  const submission = useRef<AbortController | null>(null);

  useEffect(() => () => submission.current?.abort(), []);
  useEffect(() => {
    if (!api || sending) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const state = await api!.status(batchId, controller.signal);
        if (controller.signal.aborted) return;
        setJob(state);
        if (state.state === 'completed' && state.revision && completed.current !== state.revision) {
          completed.current = state.revision;
          onCompleted();
        }
        if (['queued', 'running', 'waiting_source'].includes(state.state))
          timer = setTimeout(() => void poll(), 2000);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '추천 작업 조회에 실패했어요.');
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [api, batchId, sending, refresh, onCompleted]);

  async function submit() {
    const sourceRevision = job?.sourceRevision;
    if (!api || !sourceRevision || sending || submission.current) return;
    const current = retry.current?.sourceRevision === sourceRevision ? retry.current :
      { id: crypto.randomUUID(), sourceRevision };
    const controller = new AbortController();
    retry.current = current;
    submission.current = controller;
    setSending(true);
    setError('');
    try {
      setJob(await api.submit(batchId, current.id, sourceRevision, controller.signal));
      retry.current = null;
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '추천 실행 요청에 실패했어요.');
    } finally {
      submission.current = null;
      if (!controller.signal.aborted) setSending(false);
    }
  }
  return <section className="air-notice" aria-label="추천 실행">
    <p role="status">{sending ? '추천 실행을 요청하고 있어요.' : !api ? jobLabel.not_configured :
      job ? jobLabel[job.state] : '추천 작업 상태를 확인하고 있어요.'}</p>
    {job?.code === 'SOURCE_METADATA_INVALID' && <p>Source 스키마의 판본이나 형식을 확인해 주세요.</p>}
    {job?.code === 'RECOMMENDATION_STORAGE_UNAVAILABLE' && <p>추천 파일을 읽거나 저장하지 못했어요. 저장소와 권한을 확인해 주세요.</p>}
    {job?.code === 'RECOMMENDATION_STORAGE_ACCESS_REQUIRED' && <p>추천 작업 저장소에 접근할 권한이 필요해요.</p>}
    {job?.code === 'FABRIC_DISPATCH_PENDING' && <p>Fabric에서 실행 요청을 접수했는지 확인하고 있어요.</p>}
    {job?.code === 'FABRIC_DISPATCH_UNCONFIRMED' && <p>Fabric의 실행 접수가 확인되지 않았어요. 작업 이력을 확인해 주세요.</p>}
    {job?.code === 'FABRIC_EXECUTION_FAILED' && <p>Fabric 실행이 실패하거나 취소됐어요.</p>}
    {job?.code === 'FABRIC_RESULT_NOT_VERIFIED' && <p>Fabric 실행은 종료됐지만 검증된 추천 결과가 없어요.</p>}
    {job?.code === 'FABRIC_ACCESS_REQUIRED' && <p>Fabric 실행 또는 상태 조회 권한이 필요해요.</p>}
    {job?.sourceRevision && <p className="air-muted">Source 입력 판본 · {job.sourceRevision.slice(0, 12)}</p>}
    {job?.state === 'completed' && <p className="air-muted">규칙 기반 추천 · 모델 미호출</p>}
    {error && <p role="alert">{error}</p>}
    {canSubmit && <button type="button" onClick={() => void submit()} disabled={sending ||
      !job?.sourceRevision || !['ready', 'completed', 'failed'].includes(job.state)}>추천 실행</button>}
    {api && <button type="button" disabled={sending} onClick={() => { setError(''); setRefresh(count => count + 1); }}>실행 상태 확인</button>}
  </section>;
}
