// 2026-11-30(월) [에이전트 이미지를 빙하 스케치 이미지로 바꿔 달라는 요청]으로 에이전트 로고 · 아바타를 이미지 마크로 수정
// 2026-11-29(일) [프로파일링과 프로파일링 리뷰를 한 화면으로 합쳐서] 이동 문구를 프로파일링으로 수정
// 2026-11-22(일) [단계 이름을 프로파일링 리뷰로 바꿔서] 링크 문구 수정
// 2026-11-22(일) [용어를 한글 "타겟"으로 통일하려고] 화면 문구의 "Target 테이블"을 "타겟 테이블"로 수정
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
import '../aiLocal/aiLocal.css';
import { PageHeading, TargetBranchNav, NextBar, StatusChip, DeleteConfirmation } from '../aiLocal/DevTargetLayout';
import { AgentIcon, AgentMark } from '../aiLocal/AgentIcons';
import { targetOutputNames } from '../aiLocal/targetOutputNames';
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
    <TargetBranchNav />
    {session?.role === 'admin' && run ? <DirectSourceCsvPanel key={selectedBatch ?? 'no-batch'} run={run} /> :
      <><h1>타겟 테이블 설계</h1><p role="status">관리자만 CSV를 직접 분석할 수 있어요.</p></>}
    <nav className="maps-target-operation" aria-label="기존 배치 운영">
      <Link to={ROUTES.bronze}>Bronze 적재 확인</Link>
      <Link to={ROUTES.profiling}>프로파일링</Link>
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
  const batch = useSelectedBatch();
  const [deleteId, setDeleteId] = useState<string>();
  const [selectedRows, setSelectedRows] = useState<string[]>([]);
  const [ddlOpen, setDdlOpen] = useState(false);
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
  const outputNames = targetOutputNames(physicalName);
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
    setSelectedRows([]);
    setDeleteId(undefined);
    setDdlOpen(false);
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
          <div className="maps-local-target-head v2" aria-hidden="true">
            <span>삭제</span><span>#</span><span>요청 용어</span><span>물리명 · 데이터 타입</span><span>원본 근거</span><span>확정</span>
          </div>
          {draftRows.map(({ column, inferredType }, index) => {
            const fields = draftFields[column.id];
            const id = prefix + '-' + column.id;
            const selected = selectedRows.includes(column.id);
            return <fieldset key={column.id} disabled={busy} className={`maps-local-column v2 ${selected ? 'selected' : ''}`}>
              <legend className="maps-local-cell-label">{column.sourceName}</legend>
              <div className="maps-local-column-main v2">
                <button type="button" className="maps-local-remove-column" aria-label={`${column.sourceName} 컬럼 삭제`}
                  disabled={!fields?.candidateId} onClick={() => setDeleteId(column.id)}>×</button>
                <button type="button" className="maps-local-index" aria-label={`${index + 1}번 행 선택`} aria-pressed={selected}
                  onClick={() => setSelectedRows(rows => selected ? rows.filter(id => id !== column.id) : [...rows, column.id])}>{index + 1}</button>
                <div className="maps-local-cell">
                  <label className="maps-local-cell-label" htmlFor={id + '-candidate'}>초안에 넣을 표준 후보</label>
                  <select className="maps-local-inline-input" id={id + '-candidate'} value={fields?.candidateId ?? ''} onChange={event =>
                    changeDraft(column.id, inferredType, { candidateId: event.target.value })}>
                    <option value="">초안에 포함하지 않음</option>
                    {column.candidates.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.logicalName} · {candidate.basis === 'public' ? '공공' : '프로젝트'}</option>)}
                  </select>
                </div>
                <div className="maps-local-cell">
                  <label className="maps-local-cell-label" htmlFor={id + '-name'}>Target 컬럼 이름</label>
                  <input className="maps-local-inline-input code" id={id + '-name'} value={fields?.name ?? ''} disabled={!fields?.candidateId}
                    onChange={event => changeDraft(column.id, inferredType, { name: event.target.value })} maxLength={128} />
                  <label className="maps-local-cell-label" htmlFor={id + '-type'}>Target 자료형</label>
                  <select className="maps-local-inline-input" id={id + '-type'} value={fields?.type ?? inferredType} disabled={!fields?.candidateId}
                    onChange={event => changeDraft(column.id, inferredType, { type: event.target.value })}>
                    {['string', 'integer', 'decimal', 'date', 'datetime', 'boolean'].map(type => <option key={type}>{type}</option>)}
                  </select>
                </div>
                <div className="maps-local-cell">
                  <StatusChip tone="blue">{column.sourceName} · {inferredType}</StatusChip>
                  <button type="button" className="maps-local-link-button" onClick={() =>
                    setFocus({ sourceId: column.id, candidateId: fields?.candidateId })}>AI에게 원본 다시 찾기</button>
                </div>
                <div className="maps-local-cell"><StatusChip>미확정</StatusChip></div>
              </div>
            </fieldset>;
          })}
          {deleteId && <DeleteConfirmation row={{ logicalName: result.standardization.find(row => row.id === deleteId)?.sourceName ?? '',
            physicalName: draftFields[deleteId]?.name ?? '' }} onCancel={() => setDeleteId(undefined)} onConfirm={() => {
              const row = result.inferredColumns.find(item => item.id === deleteId);
              if (row) changeDraft(row.id, row.type, { candidateId: '' });
              setDeleteId(undefined);
            }} />}
          <div className="maps-local-actions wrap">
            <button type="button" className="maps-local-button" onClick={() => {
              const first = draftRows.find(({ column }) => !draftFields[column.id]?.candidateId)?.column;
              if (first) document.getElementById(prefix + '-' + first.id + '-candidate')?.focus();
            }}>+ 직접 추가</button>
            <button type="button" className="maps-local-button" disabled={selectedRows.length === 0} onClick={() => {
              // 2026-11-23(월) [Source 없는 컬럼은 sourceId가 null이라 타입 검사가 실패해서] null이 아닐 때만 선택 행에서 찾도록 수정
              const lines = selections.filter(row => row.sourceId !== null && selectedRows.includes(row.sourceId)).map(row => `${row.name}	${row.type}`);
              if (lines.length) void navigator.clipboard?.writeText(lines.join('\n')).catch(() => setError('복사 권한을 확인해 주세요.'));
            }}>선택 행 복사 · {selectedRows.length}개</button>
          </div>
          <section className="maps-local-ddl"><button type="button" className="maps-local-link-button" onClick={() => setDdlOpen(v => !v)}>
            SQL 미리보기 {ddlOpen ? '접기' : '열기'}</button>
            {ddlOpen && <p>서버 초안으로 만든 전체 SQL DDL은 최종 Target 검토에서 확인할 수 있어요.</p>}
          </section>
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
    <PageHeading number="타겟 설계 분기" title="타겟 테이블 설계"
      subtitle="Source CSV를 분석해 표준 후보를 검토하고 미확정 Target을 설계합니다."
      right={<>
        {input}
        <button type="button" className="maps-local-button maps-target-source-upload" disabled={busy}
          onClick={() => sourcePicker.current?.click()}>CSV 업로드</button>
        <button type="button" className="maps-local-button" onClick={resetDesign}>현재 설계 초기화</button>
      </>} />
      <div className="maps-local-card maps-local-table-summary" aria-label="Target 설계 요약">
        <div className="maps-local-field"><label>고객사</label><div className="maps-local-customer">{batch?.company ?? '선택한 회원사 없음'}</div></div>
        <div className="maps-local-field"><label htmlFor="maps-table-logical">타겟 테이블 논리명</label>
          <input id="maps-table-logical" value={logicalName} maxLength={120} onChange={event => setLogicalName(event.target.value)} /></div>
        <div className="maps-local-field"><label htmlFor="maps-table-physical">타겟 테이블 물리명</label>
          <input id="maps-table-physical" value={physicalName} maxLength={60} onChange={event => setPhysicalName(event.target.value)} placeholder="예: TARGET_CONTACTS" />
          <span className="maps-local-secondary">{outputNames ? `JSON: ${outputNames.jsonFileName} · 예상 Gold 이름: ${outputNames.goldBaseName} (미연동)` : '영문 대문자, 숫자, 밑줄로 물리명을 입력하세요.'}</span></div>
        <div className="maps-local-summary-right">컬럼 {result?.targetDraft?.columns.length ?? 0}개 · 원본 연결 {result?.mapping?.targets.filter(row => row.status === 'candidate').length ?? 0}
          <StatusChip>{result ? '미확정 · 미저장' : 'Source 입력 대기'}</StatusChip></div>
      </div>
    <AgentSplitLayout storageKey="target" defaultAgentWidth={400} agent={
      agentResult ? <DirectCsvAssistantPanel key={agentResult.previewId} result={agentResult} focus={focus}
        onChoose={(sourceId, candidateId) => {
          const row = draftRows.find(item => item.column.id === sourceId);
          if (row) changeDraft(sourceId, row.inferredType, { candidateId });
        }} /> :
        <aside className="maps-agent-panel" aria-label="AI Agent 검증 도우미">
          <div className="maps-agent-header">
            <span className="maps-agent-logo"><AgentMark size={27} /></span>
            <div className="maps-agent-header-title"><strong>AI Agent</strong><span>Target 설계 · 서버 근거 도우미</span></div>
          </div>
          <div className="maps-agent-body"><div className="maps-agent-greeting">
            <h2>어떤 타겟 테이블을 만들까요?</h2><p>CSV를 분석한 뒤 Source 컬럼의 추천 근거를 질문할 수 있어요.</p>
          </div></div>
        </aside>
    }>
      <section className="maps-local-card maps-local-target-list" aria-label="Target 컬럼 설계">
        <p role="status">직접 CSV 경로 · Bronze·DQ 단계와 독립 · 읽기 전용</p>
        {!result && !busy && <div className="maps-local-target-empty"><span className="maps-local-target-empty-icon">
          <AgentIcon name="table" size={26} /></span><strong>아직 컬럼이 없어요</strong>
          <p>UTF-8 CSV를 선택하면 Source 컬럼과 표준화 후보가 표시돼요.</p></div>}
        {content}
      </section>
    </AgentSplitLayout>
    <NextBar title="Target 설계 저장" summary="저장 및 전체 확정 서버 연동 대기"
      action="Target 설계 저장" disabled />
  </>;
}
