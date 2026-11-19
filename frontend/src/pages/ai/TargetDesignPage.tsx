import { useEffect, useId, useRef, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import { measuredScore, type AiPreviewColumn } from '../../data/aiPreviewColumns';
import { useSession } from '../../session/SessionContext';
import { useSelectedBatch } from '../../session/selectedBatch';
import type { DirectSourceCsvResult, DirectTargetDraftRequest, DirectTargetSelection } from '../../data/directSourceCsv';
import { DirectCsvMappingPanel } from './DirectCsvMappingPanel';
import { DirectCsvAssistantPanel } from './DirectCsvAssistantPanel';
import { useDirectCsvSession, type TargetDraftFields } from './DirectCsvSession';
import { AgentSplitLayout } from '../../components/AgentSplitLayout';
import { Link } from 'react-router-dom';
import { ROUTES } from '../../routes';
import './aiRecommendationReadOnly.css';
import './targetDesign.css';

const evidenceLabels: Record<string, string> = {
  source_name_alias_match: 'Source 이름과 사전 별칭 일치',
  business_concept_label_match: '제공된 업무개념 명칭과 일치',
  business_description_label_match: '제공된 업무 설명에 후보 명칭 포함',
  business_meaning_not_validated: '업무 의미 검토 필요',
  business_context_missing: '업무 맥락 미제공',
  current_project_approval_not_verified: '현재 프로젝트 승인 미확인',
  ambiguous_public_term: '일치하는 공공표준 용어가 여러 개',
  ambiguous_project_term: '일치하는 프로젝트표준 용어가 여러 개',
  numeric_precision_not_verified: '숫자 정밀도 미확인',
  domain_type_unresolved: '도메인 자료형 미확인',
  domain_type_conflict: '도메인 자료형 불일치',
  source_domain_type_conflict: 'Source와 도메인 자료형 불일치',
};

function EvidenceList({ codes }: { codes: string[] }) {
  const labels = [...new Set(codes.map(code => Object.prototype.hasOwnProperty.call(evidenceLabels, code)
    ? evidenceLabels[code] : '기타 검토 사유'))];
  return <ul>{labels.map(label => <li key={label}>{label}</li>)}</ul>;
}

function ColumnCandidates({ rows }: { rows: AiPreviewColumn[] }) {
  const selectId = useId();
  const [columnId, setColumnId] = useState('');
  const [candidateId, setCandidateId] = useState<string | null>(null);
  const column = rows.find(item => item.id === columnId);
  const selected = column?.candidates.find(item => item.id === (candidateId ?? column.selectedCandidateId));
  if (!rows.length) return <p className="air-notice" role="status">이 결과에 검토할 Source 컬럼이 없어요.</p>;

  return <section className="air-selection">
    <label htmlFor={selectId}>Source 컬럼</label>
    <select id={selectId} value={columnId} onChange={event => {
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
            <input type="radio" name={selectId + "-candidate"} checked={selected?.id === candidate.id}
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

export function TargetDesignPage() {
  const { session } = useSession();
  const run = useDataProvider().directSourceCsv;
  const selectedBatch = useSelectedBatch()?.id;
  return <main className="maps-local-page maps-dev-target">
    {session?.role === 'admin' && run ? <DirectSourceCsvPanel key={selectedBatch ?? 'no-batch'} run={run} /> :
      <><h1>Target 테이블 설계</h1><p role="status">관리자만 CSV를 직접 분석할 수 있어요.</p></>}
    <nav className="maps-target-operation" aria-label="기존 배치 운영">
      <Link to={ROUTES.bronze}>Bronze 적재 확인</Link>
      <Link to={ROUTES.dqReview}>기존 DQ 검토</Link>
    </nav>
  </main>;
}

function DirectSourceCsvPanel({ run }: {
  run: NonNullable<ReturnType<typeof useDataProvider>['directSourceCsv']>;
}) {
  const prefix = useId();
  const { preview, workspace, setPreview } = useDirectCsvSession();
  const [file, setFile] = useState<File | undefined>(workspace?.source);
  const sourcePicker = useRef<HTMLInputElement>(null);
  const [context, setContext] = useState(workspace?.context ?? '');
  const [target, setTarget] = useState<File | undefined>(workspace?.suppliedTarget);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<DirectSourceCsvResult | undefined>(preview);
  const [logicalName, setLogicalName] = useState(workspace?.logicalName ?? '');
  const [physicalName, setPhysicalName] = useState(workspace?.physicalName ?? '');
  const [focus, setFocus] = useState<{ sourceId: string; candidateId?: string }>();
  const [draftFields, setDraftFields] = useState<TargetDraftFields>(workspace?.fields ?? {});
  const draftRows = result?.standardization.flatMap((column, index) =>
    result.inferredColumns[index].status === 'inferred' && column.candidates.length
      ? [{ column, inferredType: result.inferredColumns[index].type }] : []) ?? [];
  const selections: DirectTargetSelection[] = draftRows.flatMap(({ column, inferredType }) => {
    const fields = draftFields[column.id];
    const candidate = column.candidates.find(item => item.id === fields?.candidateId);
    return candidate && fields ? [{ sourceId: column.id, candidateId: candidate.id, version: candidate.version,
      name: fields.name.trim(), type: fields.type || inferredType }] : [];
  });
  const names = selections.map(item => item.name.toLowerCase());
  const duplicateNames = new Set(names.filter(Boolean)).size !== names.filter(Boolean).length;
  const canDraft = selections.length > 0 && !duplicateNames &&
    selections.every(item => /^[A-Za-z][A-Za-z0-9_]{0,127}$/.test(item.name));
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  function clearOutput() {
    running.current?.abort();
    running.current = null;
    setResult(undefined);
    setPreview(undefined);
    setDraftFields({});
    setFocus(undefined);
    setError('');
    setBusy(false);
  }

  function changeDraft(sourceId: string, inferredType: string, change: Partial<typeof draftFields[string]>) {
    setDraftFields(current => ({ ...current, [sourceId]: {
      ...(current[sourceId] ?? { candidateId: '', name: '', type: inferredType }), ...change,
    } }));
    if (result?.targetDraft) setPreview(undefined);
    setResult(current => current?.targetDraft ? { ...current, targetDraft: null, mapping: null } : current);
    setError('');
  }

  async function submit(draft?: DirectTargetDraftRequest, inputFile = file) {
      if (!inputFile || running.current) return;
      const controller = new AbortController();
      running.current = controller;
      setPreview(undefined);
      if (draft) setResult(current => current && { ...current, targetDraft: null, mapping: null });
      else { setResult(undefined); setDraftFields({}); }
      setError('');
      setBusy(true);
      try {
        const value = await run(inputFile, context.trim(), controller.signal, draft ? undefined : target, 'local', draft);
        if (!controller.signal.aborted) {
          setResult(value);
          setPreview(value, { source: inputFile, suppliedTarget: target, context, logicalName, physicalName,
            fields: draft ? draftFields : {} });
        }
      } catch (reason) {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : 'CSV 검증을 완료하지 못했어요.');
      } finally {
        if (running.current === controller) {
          running.current = null;
          setBusy(false);
        }
      }
  }

  const agentResult = preview && result?.previewId === preview.previewId ? preview : undefined;
  const input = <input ref={sourcePicker} id={prefix + '-file'} type="file" accept=".csv,text/csv"
    hidden aria-label="Source CSV" onChange={event => {
      clearOutput();
      const selected = event.target.files?.[0];
      setFile(selected);
      if (selected) void submit(undefined, selected);
    }} />;
  const fields = <>
    <label htmlFor={prefix + '-context'}>업무 설명 (선택)</label>{' '}
    <input id={prefix + '-context'} value={context} maxLength={512} onChange={event => {
      clearOutput();
      setContext(event.target.value);
    }} />{' '}
    <label htmlFor={prefix + '-target'}>Target 메타데이터 (선택)</label>{' '}
    <input id={prefix + '-target'} type="file" accept=".csv,.json" onChange={event => {
      clearOutput();
      setTarget(event.target.files?.[0]);
    }} />{' '}
    <button type="submit" className="maps-local-button" disabled={!file || busy}>
      {target ? '표준화 및 매핑 후보 생성' : '표준화 후보 생성'}
    </button>
  </>;
  const content = <>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="maps-target-inputs">
        <section aria-label="Source 파일">
          <strong>Source CSV (필수)</strong>
          <p>{file?.name ?? '선택한 파일 없음'} · UTF-8 CSV</p>
        </section>
        <section aria-label="Target 파일 및 업무 설명">{fields}{target && <p>비교 대상 · {target.name}</p>}</section>
      </div>
    </form>
    {busy && <p role="status">CSV를 분석하고 표준화 후보를 생성하고 있어요.</p>}
    {error && <p role="alert">{error}</p>}
    {result && <>
      <section className="maps-local-card maps-target-summary" aria-label="Target 설계 요약">
        <label>Target 테이블 논리명<input value={logicalName} maxLength={120} onChange={e => setLogicalName(e.target.value)} /></label>
        <label>Target 테이블 물리명<input value={physicalName} maxLength={128} onChange={e => setPhysicalName(e.target.value)} placeholder="예: TARGET_CONTACTS" /></label>
        <span className="maps-target-pill">미확정 · {result.targetDraft?.columns.length ?? 0}개 컬럼</span>
      </section>
      <p role="status">직접 검증 · 데이터 {result.rowCount}행 · 컬럼 {result.standardization.length}개 · 승인 및 이관 불가</p>
      <p>{result.referenceProvider === 'local' ? '서버 공공표준 스냅샷 · Azure AI Search 미호출'
        : result.azureSearchUsed ? `Azure AI Search · 승인 컬럼 ${result.searchedColumns.length}개 검색`
          : 'Azure AI Search · 검색 승인 컬럼 없음 · 미호출'}</p>
      {result.referenceProvider === 'azure_search' && result.searchedColumns.length < result.standardization.length &&
        <p>검색 범위 밖 컬럼은 공공표준 후보 없음으로 판정하지 않았어요.</p>}
      <p>공공표준 판본 · {result.references.public} / 프로젝트표준 · {result.references.project ?? '사전 미연결'}</p>
      <ul aria-label="검증용 추정 자료형">
        {result.inferredColumns.map((column, index) => <li key={column.id}>
          {result.standardization[index].sourceName} · {column.type}
          {column.status === 'mixed' ? ' (혼합 값, 문자열 처리)' : column.status === 'empty' ? ' (값 없음)' : ' (추정)'}
        </li>)}
      </ul>
      <ColumnCandidates key={result.revision} rows={result.standardization} />
      {result.newStandardColumnIds.length > 0 && <p>신규 생성 검토 · {result.standardization
        .filter(col => result.newStandardColumnIds.includes(col.id)).map(col => col.sourceName).join(', ')}
        {' · 연결된 사전에서 후보 없음'}</p>}
      {!target && <section aria-label="Target 초안 생성">
        <h3>Target 초안 생성</h3>
        {draftRows.length === 0 ? <p>초안에 넣을 수 있는 표준 후보가 없어요.</p> : <>
          <div className="maps-target-column-head" aria-hidden="true">
            <span>Source 컬럼</span><span>표준 후보</span><span>물리명 · 데이터 타입</span><span>설계 상태</span>
          </div>
          {draftRows.map(({ column, inferredType }) => {
            const fields = draftFields[column.id];
            const id = prefix + '-' + column.id;
            return <fieldset key={column.id} disabled={busy} className="air-candidates maps-target-column-row">
              <legend>{column.sourceName}</legend><small>Source 자료형 · {inferredType}</small>
              <div className="maps-target-cell"><label htmlFor={id + '-candidate'}>초안에 넣을 표준 후보</label>{' '}
              <select id={id + '-candidate'} value={fields?.candidateId ?? ''} onChange={event =>
                changeDraft(column.id, inferredType, { candidateId: event.target.value })}>
                <option value="">초안에 포함하지 않음</option>
                {column.candidates.map(candidate => <option key={candidate.id} value={candidate.id}>
                  {candidate.logicalName} · {candidate.basis === 'public' ? '공공' : '프로젝트'}
                </option>)}
              </select></div>
              <div className="maps-target-cell"><label htmlFor={id + '-name'}>Target 컬럼 이름</label>{' '}
              <input id={id + '-name'} value={fields?.name ?? ''} disabled={!fields?.candidateId}
                onChange={event => changeDraft(column.id, inferredType, { name: event.target.value })} maxLength={128} /></div>
              <div className="maps-target-cell"><label htmlFor={id + '-type'}>Target 자료형</label>{' '}
              <select id={id + '-type'} value={fields?.type ?? inferredType} disabled={!fields?.candidateId}
                onChange={event => changeDraft(column.id, inferredType, { type: event.target.value })}>
                {['string', 'integer', 'decimal', 'date', 'datetime', 'boolean'].map(type => <option key={type}>{type}</option>)}
              </select></div>
              <div className="maps-target-row-actions">
                <button type="button" className="maps-local-button"
                  onClick={() => setFocus({ sourceId: column.id, candidateId: fields?.candidateId })}>근거 질문</button>
                <button type="button" className="maps-local-button" disabled={!fields?.candidateId}
                  onClick={() => changeDraft(column.id, inferredType, { candidateId: '' })}>선택 제외</button>
                <span className="maps-target-draft-state">미확정</span>
              </div>
            </fieldset>;
          })}
          <p>선택 {selections.length}개{duplicateNames && ' · Target 컬럼 이름이 중복됐어요.'}</p>
          <button type="button" className="maps-local-button maps-target-primary" disabled={!canDraft || busy}
            onClick={() => void submit({ sourceRevision: result.revision, selections })}>
            Target 초안 생성 및 매핑 비교
          </button>
        </>}
        {result.targetDraft && <>
          <h4>생성된 Target 초안 · {result.targetDraft.columns.length}개 · 확정 전</h4>
          <ul aria-label="미확정 Target 컬럼">
            {result.targetDraft.columns.map(column => <li key={column.id}>
              {result.standardization.find(source => source.id === column.sourceId)?.sourceName} → {column.name} · {column.type}
            </li>)}
          </ul>
        </>}
      </section>}
      <DirectCsvMappingPanel result={result} />
      {agentResult?.mapping && <div className="maps-target-next">
        <span>이 분석의 검증 결과 · 저장 및 확정 미연동</span>
        <nav aria-label="Target 결과 이동">
          {agentResult.targetDraft && <Link to={ROUTES.aiTargetFinal} className="maps-local-button maps-target-primary"
            onClick={() => file && setPreview(agentResult, { source: file, suppliedTarget: target, context,
              fields: draftFields, logicalName, physicalName })}>최종 Target 검토</Link>}
          <Link to={ROUTES.aiMapping} className="maps-local-button">AI 매핑 화면에서 검증 결과 보기</Link>
        </nav>
      </div>}
    </>}
  </>;
  function resetDesign() {
    clearOutput();
    setFile(undefined);
    setTarget(undefined);
    setContext('');
    setLogicalName('');
    setPhysicalName('');
    if (sourcePicker.current) sourcePicker.current.value = '';
    const targetInput = document.getElementById(prefix + '-target') as HTMLInputElement | null;
    if (targetInput) targetInput.value = '';
  }
  return <>
    <header className="maps-local-heading">
      <div><h1>Target 테이블 설계</h1>
        <p>Source CSV를 분석해 표준 후보를 검토하고 미확정 Target을 설계합니다.</p></div>
      <div className="maps-local-heading-actions">
        {input}
        <button type="button" className="maps-local-button maps-target-source-upload" disabled={busy}
          onClick={() => sourcePicker.current?.click()}>CSV 업로드</button>
        <button type="button" className="maps-local-button" onClick={resetDesign}>현재 설계 초기화</button>
      </div>
    </header>
    <AgentSplitLayout storageKey="target" defaultAgentWidth={400} agent={
      agentResult ? <DirectCsvAssistantPanel key={agentResult.previewId} result={agentResult} focus={focus} /> :
        <aside className="maps-local-card" aria-label="AI Agent 검증 도우미">
          <h2>AI Agent · 근거 도우미</h2><p>CSV 분석 후 컬럼을 선택하면 근거를 질문할 수 있어요.</p>
        </aside>
    }>
      <section className="maps-local-card maps-local-target-list" aria-label="Target 컬럼 설계">
        <p role="status">직접 CSV 경로 · Bronze·DQ 단계와 독립 · 읽기 전용</p>
        {!result && !busy && <p>UTF-8 CSV를 선택하면 Source 컬럼과 표준화 후보가 표시돼요.</p>}
        {content}
      </section>
    </AgentSplitLayout>
  </>;
}
