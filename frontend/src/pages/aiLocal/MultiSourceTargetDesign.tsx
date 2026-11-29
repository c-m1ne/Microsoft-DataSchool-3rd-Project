import { useEffect, useRef, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import { useSession } from '../../session/SessionContext';
import { useSelectedBatch } from '../../session/selectedBatch';
import { useConfirm } from '../../components/Confirm';
import { type BronzeSourceRef, type BronzeSourceSummary } from '../../data/bronzeSource';
import type { DirectSourceCsvResult, DirectTargetSelection } from '../../data/directSourceCsv';
import { buildTargetConfirmBody, sourceQuarantineKeyPolicy, type TargetConfirmBody } from '../../data/targetConfirm';
import type { ReviewDraft } from '../ai/DirectCsvSession';
import { TARGET_CONFIRMED_EVENT } from '../../layout/useMappingGate';
import { codePhysicalName, physicalSqlIdentifier, recommendTargetPhysicalType } from './flowModel';
import { validTargetType } from './designBatchModel';
import { TargetFrame, StepFooter, type TargetStep } from './TargetTabs';
import { isMetaDesignReady } from './BronzeSourcePicker';

type Loaded = { ref: BronzeSourceRef; preview: DirectSourceCsvResult };
type Column = { id: string; fileId: string; sourceId: string; position: number; sourceName: string;
  logicalName: string; physicalName: string; dataType: string; candidateId: string; reviewed: boolean };

const sourceKey = (fileId: string, sourceId: string) => JSON.stringify([fileId, sourceId]);
const sourceReady = (source: BronzeSourceSummary) => source.state === 'ready' && !!source.revision &&
  source.columnCount !== null && source.columnCount > 0 && source.columnCount <= 64;
const toRef = (s: BronzeSourceSummary): BronzeSourceRef => ({ batchId: s.batchId, fileId: s.fileId,
  displayName: s.displayName, revision: s.revision });

function logicalType(physical: string): string | null {
  const type = physical.trim().toUpperCase();
  if (!validTargetType(type)) return null;
  if (type === 'TEXT' || /^(?:VARCHAR2?|CHAR)\(/.test(type)) return 'string';
  if (/^(?:DECIMAL|NUMERIC|NUMBER)\(/.test(type)) return 'decimal';
  if (/^(?:BIGINT|INTEGER|INT)$/.test(type)) return 'integer';
  if (type === 'DATE') return 'date';
  if (type === 'DATETIME' || type === 'TIMESTAMP') return 'datetime';
  if (type === 'BOOLEAN') return 'boolean';
  return null;
}

export function MultiSourceTargetDesign({ onBack, initialFileId }: { onBack: () => void; initialFileId?: string }) {
  const { session } = useSession();
  const batch = useSelectedBatch();
  const batchId = batch?.id;
  const companyId = batch?.companyId;
  const provider = useDataProvider();
  const bronzeApi = provider.bronzeSources;
  const targetApi = provider.targetConfirm;
  const confirm = useConfirm();
  const [list, setList] = useState<BronzeSourceSummary[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<Loaded[]>([]);
  const [columns, setColumns] = useState<Column[]>([]);
  const [tableName, setTableName] = useState('');
  const [physicalName, setPhysicalName] = useState('');
  const [pk, setPk] = useState('');
  const [step, setStep] = useState<TargetStep>('design');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saved, setSaved] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const request = useRef<AbortController>();
  const receipt = useRef<{ key: string; id: string }>();
  const scope = useRef({ batchId, session });
  scope.current = { batchId, session };
  const admin = session?.role === 'admin' && !!bronzeApi && !!targetApi;

  useEffect(() => {
    request.current?.abort(); receipt.current = undefined;
    setList([]); setSelected([]); setLoaded([]); setColumns([]); setPk('');
    setTableName(''); setPhysicalName(''); setStep('design'); setSaved(false); setError(''); setNotice('');
    if (!admin || !batchId || !bronzeApi || !targetApi) { setBusy(false); return; }
    const controller = new AbortController(); request.current = controller; setBusy(true);
    void targetApi.get(batchId, controller.signal).then(status => {
      if (!status.supportsMultiSourceDesign) throw new Error('통합 설계 백엔드가 아직 연결되지 않았어요.');
      return bronzeApi.list(batchId, controller.signal);
    }).then(value => {
      if (controller.signal.aborted) return;
      if (value.batchId !== batchId || value.sources.some(s => s.batchId !== batchId)) throw new Error('배치 정보가 일치하지 않아요.');
      setList(value.sources);
      if (initialFileId && value.sources.some(source => source.fileId === initialFileId && sourceReady(source)))
        setSelected([initialFileId]);
      if (value.truncated) setNotice('앞의 32개 원본만 표시해요.');
    }).catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '스키마 조회에 실패했어요.'); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => request.current?.abort();
  }, [admin, batchId, session, bronzeApi, targetApi, refresh, initialFileId]);

  const total = list.filter(s => selected.includes(s.fileId)).reduce((n,s) => n + (s.columnCount ?? 0),0);
  const loadedIds = loaded.map(s => s.ref.fileId);
  const selectionMatches = selected.length === loadedIds.length && selected.every(id => loadedIds.includes(id));
  const sourceById = (fileId: string) => loaded.find(s => s.ref.fileId === fileId);
  const sourceColumn = (row: Column) => sourceById(row.fileId)?.preview.standardization.find(s => s.id === row.sourceId);
  const publicCandidates = (row: Column) => sourceColumn(row)?.candidates.filter(c => c.basis === 'public' && !!c.standard) ?? [];

  function changeSelection(id: string, checked: boolean) {
    if (busy || saved || loaded.length) return;
    setSelected(old => checked ? [...new Set([...old,id])].slice(0,32) : old.filter(v => v !== id));
  }

  async function loadSources() {
    if (!admin || !bronzeApi || !batchId || busy || saved || selected.length < 2) return;
    const sources = list.filter(s => selected.includes(s.fileId));
    if (sources.length !== selected.length || sources.some(s => !sourceReady(s))) { setError('준비 완료된 원본을 다시 선택해 주세요.'); return; }
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setBusy(true); setError(''); setNotice('');
    try {
      const next: Loaded[] = [];
      for (const source of sources) {
        const ref = toRef(source);
        const preview = await bronzeApi.analyze(ref, controller.signal, undefined, true);
        if (controller.signal.aborted) return;
        if (!isMetaDesignReady(preview,batchId) || preview.source?.fileId !== ref.fileId || preview.revision !== ref.revision)
          throw new Error('Source 스키마 판본이 변경됐어요. 목록을 다시 불러와 주세요.');
        next.push({ ref, preview });
      }
      if (!controller.signal.aborted) setLoaded(next);
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '스키마 분석에 실패했어요.'); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }

  function addColumn(source: Loaded, sourceId: string, position: number) {
    if (busy || saved || step !== 'design' || columns.length >= 64) return;
    const col = source.preview.standardization.find(s => s.id === sourceId);
    if (!col || columns.some(c => sourceKey(c.fileId,c.sourceId) === sourceKey(source.ref.fileId,sourceId))) return;
    const inferred = source.preview.inferredColumns.find(s => s.id === sourceId);
    const candidates = col.candidates.filter(c => c.basis === 'public' && !!c.standard);
    const standard = candidates.length === 1 ? candidates[0] : undefined;
    const logicalName = standard?.logicalName ?? col.sourceName;
    const name = standard?.standard?.physicalName ?? codePhysicalName(logicalName, physicalSqlIdentifier(col.sourceName) ?? '');
    const row: Column = { id: `col-${crypto.randomUUID()}`, fileId: source.ref.fileId, sourceId, position,
      sourceName: col.sourceName, logicalName, physicalName: name,
      dataType: standard?.standard?.sqlType ?? recommendTargetPhysicalType(logicalName,inferred?.type),
      candidateId: standard?.id ?? '', reviewed: false };
    setColumns(old => [...old,row]); setError('');
  }

  function changeColumn(id: string, value: Partial<Column>) {
    if (busy || saved) return;
    setColumns(old => old.map(c => c.id === id ? { ...c, ...value, reviewed: value.reviewed ?? false } : c));
  }

  function chooseCandidate(row: Column, id: string) {
    const candidate = publicCandidates(row).find(c => c.id === id);
    changeColumn(row.id, candidate?.standard ? { candidateId: id, logicalName: candidate.logicalName,
      physicalName: candidate.standard.physicalName, dataType: candidate.standard.sqlType } : { candidateId: '' });
  }

  function issue(requireReview: boolean): string {
    if (!selectionMatches || loaded.length < 2) return '선택한 스키마를 먼저 불러와 주세요.';
    if (!physicalSqlIdentifier(physicalName) || !tableName.trim() || tableName.trim().length > 256) return '타겟 테이블 논리명과 물리명을 확인해 주세요.';
    if (!columns.length || columns.length > 64) return '타겟 컬럼을 1~64개 선택해 주세요.';
    if (!columns.some(c => c.id === pk)) return 'PK를 하나 선택해 주세요.';
    const names = new Set<string>();
    for (const row of columns) {
      const name = physicalSqlIdentifier(row.physicalName);
      const candidate = publicCandidates(row).find(c => c.id === row.candidateId);
      if (!name || names.has(name) || !logicalType(row.dataType) || !row.logicalName.trim() || row.logicalName.trim().length > 40 ||
          (!row.candidateId && (row.logicalName.trim().length < 2 || codePhysicalName(row.logicalName,name) !== name)) ||
          (row.candidateId && (!candidate?.standard || candidate.standard.physicalName !== name || candidate.standard.sqlType !== row.dataType)))
        return `컬럼 ${row.physicalName || row.sourceName}의 이름, 중복, 자료형 또는 표준 근거를 확인해 주세요.`;
      if (requireReview && !row.reviewed) return '모든 타겟 컬럼을 검토해 주세요.';
      names.add(name);
    }
    return '';
  }

  function go(next: TargetStep) {
    if (busy || saved) return;
    const failure = next === 'design' ? '' : issue(next === 'confirm');
    if (failure) { setError(failure); return; }
    setError(''); setStep(next);
  }

  async function save() {
    if (!admin || !batchId || !companyId || !bronzeApi || !targetApi || busy || saved) return;
    const failure = issue(true); if (failure) { setError(failure); return; }
    if (!(await confirm({ title: '통합 타겟 설계를 확정할까요?', message: '타겟과 원본 연결을 저장해요. AI 매핑 화면에서 JOIN 관계를 검토할 수 있어요.', confirmLabel: '설계 확정' }))) return;
    const current = scope.current; if (current.batchId !== batchId || current.session !== session) return;
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setError(''); setNotice('');
    try {
      const status = await targetApi.get(batchId, controller.signal);
      if (!status.supportsMultiSourceDesign || !status.supportsDesignSelection || !status.supportsDesignMetadata || !status.supportsKeyPolicy)
        throw new Error('서버의 타겟 설계 저장 계약이 준비되지 않았어요.');
      const targetTableId = physicalSqlIdentifier(physicalName)!;
      const targetColumns = new Map<string, TargetConfirmBody['tables'][number]['columns'][number]>();
      for (const source of loaded) {
        const rows = columns.filter(c => c.fileId === source.ref.fileId);
        if (!rows.length) continue;
        const selections: DirectTargetSelection[] = rows.map(row => {
          const name = physicalSqlIdentifier(row.physicalName)!; const type = logicalType(row.dataType)!;
          const candidate = publicCandidates(row).find(c => c.id === row.candidateId);
          return candidate ? { sourceId: row.sourceId, candidateId: candidate.id, version: candidate.version, name, type }
            : { sourceId: row.sourceId, candidateId: null, version: null, aiTerm: row.logicalName.trim(), reviewAcknowledged: true, name, type };
        });
        const preview = await bronzeApi.analyze(source.ref,controller.signal,{sourceRevision:source.preview.revision,selections},true);
        if (controller.signal.aborted) return;
        if (!isMetaDesignReady(preview,batchId) || preview.revision !== source.preview.revision || preview.source?.fileId !== source.ref.fileId ||
            preview.targetDraft?.columns.length !== rows.length) throw new Error('원본별 서버 타겟 검증 결과가 일치하지 않아요.');
        const fields: ReviewDraft['workspace']['fields'] = {};
        const physicalColumns: NonNullable<ReviewDraft['workspace']['physicalColumns']> = {};
        for (const row of rows) {
          const name = physicalSqlIdentifier(row.physicalName)!;
          const bound = preview.targetDraft!.columns.filter(c => c.name === name && c.sourceId === row.sourceId && c.type === logicalType(row.dataType));
          if (bound.length !== 1) throw new Error('서버 타겟 컬럼의 원본 근거가 달라요.');
          if (row.candidateId) fields[row.sourceId] = { candidateId: row.candidateId, name, type: logicalType(row.dataType)! };
          physicalColumns[bound[0].id] = { dataType: row.dataType.trim().toUpperCase(), logicalLabel: row.logicalName.trim() };
        }
        const draft: ReviewDraft = { preview, workspace: { bronze: source.ref, context:'', logicalName:tableName.trim(), physicalName:targetTableId, fields, physicalColumns }, reviewedAll:true };
        const verified = buildTargetConfirmBody([draft],'',true,true).tables[0].columns;
        for (const row of rows) {
          const col = verified.find(c => c.name === physicalSqlIdentifier(row.physicalName));
          if (!col || col.isNew || (!col.candidateId && !col.reviewedNewTerm)) throw new Error('원본 연결 또는 검토된 용어 근거를 확인하지 못했어요.');
          targetColumns.set(row.id,{ ...col, columnId:row.id });
        }
      }
      const body: TargetConfirmBody = {
        requestId:'', customerProvided:false, additionalDesign:status.state === 'confirmed',
        sourceReferences:loaded.map(s => ({ fileId:s.ref.fileId, schemaRevision:s.preview.revision })),
        tableSources:loaded.map(s => ({ targetTableId,fileId:s.ref.fileId })),
        designColumnSources:columns.map(c => ({ targetTableId,targetColumnId:c.id,fileId:c.fileId,sourceColumnName:c.sourceName,sourceColumnPosition:c.position })),
        tables:[{ tableId:targetTableId,name:tableName.trim(),primaryKeyColumnId:pk,keyPolicy:sourceQuarantineKeyPolicy,
          columns:columns.map(c => targetColumns.get(c.id)!) }],
      };
      if (body.tables[0].columns.some(c => !c)) throw new Error('검증된 타겟 컬럼이 부족해요.');
      if (controller.signal.aborted || scope.current.batchId !== batchId || scope.current.session !== session) return;
      const key = JSON.stringify([batchId,{...body,additionalDesign:undefined}]);
      if (receipt.current?.key !== key) receipt.current = { key,id:crypto.randomUUID() };
      const result = await targetApi.confirm(batchId,{...body,requestId:receipt.current.id});
      window.dispatchEvent(new Event(TARGET_CONFIRMED_EVENT));
      if (controller.signal.aborted || scope.current.batchId !== batchId || scope.current.session !== session) return;
      const inventory = await targetApi.listCustomerTables(companyId,controller.signal);
      const stored = inventory.tables.filter(t => t.batchId === batchId && t.revision === result.revision && t.tableId === targetTableId);
      if (inventory.companyId !== companyId || stored.length !== 1 || stored[0].sourceScope !== 'table' ||
          stored[0].columnCount !== columns.length || stored[0].sourceFiles.length !== loaded.length ||
          !loaded.every(s => stored[0].sourceFiles.some(f => f.fileId === s.ref.fileId)))
        throw new Error('서버 저장 후 타겟·원본 연결을 확인하지 못했어요. 다시 확인해 주세요.');
      receipt.current = undefined; setSaved(true); setNotice('통합 타겟 설계를 저장했어요. AI 매핑 화면에서 이 타겟을 선택하면 JOIN을 설정할 수 있어요.');
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '설계 확정에 실패했어요.'); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }

  async function leave() {
    if (busy) return;
    if (!saved && (loaded.length || columns.length) && !(await confirm({ title:'기존 설계로 돌아갈까요?', message:'저장하지 않은 통합 설계는 사라져요.',confirmLabel:'돌아가기' }))) return;
    onBack();
  }

  return <TargetFrame title="타겟 모델 설계" active={step} meta={<>원본 {loaded.length}개 · 컬럼 {columns.length}개</>}
    done={saved ? ['design','review','confirm'] : step === 'confirm' ? ['design','review'] : step === 'review' ? ['design'] : []}
    locked={busy || saved ? ['design','review','confirm'] : []} onGo={go}
    footer={<StepFooter left={<button type="button" className="mt-btn" disabled={busy} onClick={() => void leave()}>기존 설계로</button>}
      hint={busy ? '처리 중이에요…' : undefined}
      right={saved ? undefined : <button type="button" className="mt-btn primary" disabled={!admin || busy || !loaded.length}
        onClick={() => step === 'confirm' ? void save() : go(step === 'design' ? 'review' : 'confirm')}>{step === 'design' ? '타겟 검토' : step === 'review' ? '타겟 확정' : '설계 저장'}</button>} />}>
    <section className="target-source-card" aria-label="Fabric META Source" aria-busy={busy}>
      <strong className="target-source-label">함께 사용할 원본을 선택해 주세요.</strong>
      <ul className="maps-meta-source-list">{list.map(source => <li className="maps-meta-source-item target-source-file" key={source.fileId}>
        <label><input type="checkbox" checked={selected.includes(source.fileId)} disabled={!admin || busy || saved || !!loaded.length || !sourceReady(source)}
          onChange={e=>changeSelection(source.fileId,e.target.checked)} /> <strong>{source.displayName}</strong> · 컬럼 {source.columnCount ?? '미확인'}개 · {sourceReady(source) ? '준비 완료' : '준비 미완료'}</label>
      </li>)}</ul>
      <p role="status">선택한 원본 {selected.length}개 · 컬럼 {total}개</p>
      <button type="button" className="target-source-primary-button" disabled={!admin || busy || saved || !!loaded.length || selected.length<2} onClick={()=>void loadSources()}>선택한 스키마 불러오기</button>{' '}
      <button type="button" className="target-source-soft-button" disabled={busy || saved} onClick={async()=>{
        if (columns.length && !(await confirm({title:'Source 선택을 다시 시작할까요?',message:'저장하지 않은 통합 설계는 초기화돼요.',confirmLabel:'다시 선택'}))) return;
        setRefresh(v=>v+1);
      }}>다시 선택</button>
    </section>
    {error && <p className="mt-banner error" role="alert">{error}</p>}{notice && <p className="mt-banner" role="status">{notice}</p>}
    {loaded.length > 0 && <section className="mt-section" aria-label="통합 타겟 설계">
      <div className="mt-row"><div className="mt-field"><label htmlFor="multi-target-name">타겟 테이블</label><input id="multi-target-name" className="mt-input" value={tableName} disabled={busy || saved || step!=='design'} onChange={e=>setTableName(e.target.value)} /></div>
      <div className="mt-field"><label htmlFor="multi-target-physical">테이블 물리명</label><input id="multi-target-physical" className="mt-input mono" value={physicalName} maxLength={60} disabled={busy || saved || step!=='design'} onChange={e=>setPhysicalName(e.target.value.toUpperCase())} /></div></div>
      {step==='design' && loaded.map(source=><details key={source.ref.fileId} open><summary><strong>{source.ref.displayName}</strong> · {source.preview.standardization.length}개 컬럼</summary>
        <ul className="maps-meta-source-list">{source.preview.standardization.map((col,index)=><li className="maps-meta-source-item" key={col.id}>
          <span>{col.sourceName} · {source.preview.inferredColumns.find(c=>c.id===col.id)?.type ?? '미확인'}</span>{' '}
          <button type="button" className="mt-btn small" disabled={busy || saved || columns.length>=64 || columns.some(c=>c.fileId===source.ref.fileId&&c.sourceId===col.id)} onClick={()=>addColumn(source,col.id,index+1)}>타겟에 추가</button>
        </li>)}</ul></details>)}
      <div className="mt-tablewrap"><table className="mt-table"><thead><tr><th>PK</th><th>논리명</th><th>타겟 컬럼</th><th>자료형</th><th>원본</th><th>표준 근거</th><th>검토</th><th>삭제</th></tr></thead><tbody>
        {columns.map(row=><tr key={row.id}><td><input type="radio" name="multi-target-pk" aria-label={`${row.physicalName} PK`} checked={pk===row.id} disabled={busy||saved||step!=='design'} onChange={()=>setPk(row.id)}/></td>
          <td><input className="mt-cell-input" aria-label={`${row.sourceName} 논리명`} value={row.logicalName} disabled={busy||saved||step!=='design'||!!row.candidateId} onChange={e=>changeColumn(row.id,{logicalName:e.target.value})}/></td>
          <td><input className="mt-cell-input mono" aria-label={`${row.sourceName} 물리명`} value={row.physicalName} disabled={busy||saved||step!=='design'||!!row.candidateId} onChange={e=>changeColumn(row.id,{physicalName:e.target.value.toUpperCase()})}/></td>
          <td><input className="mt-cell-input mono" aria-label={`${row.sourceName} 자료형`} value={row.dataType} disabled={busy||saved||step!=='design'||!!row.candidateId} onChange={e=>changeColumn(row.id,{dataType:e.target.value.toUpperCase()})}/></td>
          <td>{sourceById(row.fileId)?.ref.displayName}<br/><code>{row.sourceName}</code></td>
          <td><div className="target-source-select-wrap"><select className="target-source-select" aria-label={`${row.sourceName} 표준 후보`} value={row.candidateId} disabled={busy||saved||step!=='design'} onChange={e=>chooseCandidate(row,e.target.value)}><option value="">직접 검토</option>{publicCandidates(row).map(c=><option key={c.id} value={c.id}>{c.logicalName}</option>)}</select></div></td>
          <td><input type="checkbox" aria-label={`${row.physicalName} 검토`} checked={row.reviewed} disabled={busy||saved||step==='confirm'} onChange={e=>changeColumn(row.id,{reviewed:e.target.checked})}/></td>
          <td><button type="button" className="mt-btn small" disabled={busy||saved||step!=='design'} onClick={()=>{setColumns(old=>old.filter(c=>c.id!==row.id)); if(pk===row.id)setPk('');}}>삭제</button></td></tr>)}
        {!columns.length && <tr><td colSpan={8}>원본 컬럼을 타겟에 추가해 주세요.</td></tr>}
      </tbody></table></div>
      <p className="mt-muted">단일 PK를 지정해 주세요. 타겟 컬럼이 없는 원본도 JOIN에 사용할 수 있어요.</p>
    </section>}
  </TargetFrame>;
}
