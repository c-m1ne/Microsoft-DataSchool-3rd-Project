import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StageFrame } from '../../layout/StageFrame';
import { useDataProvider } from '../../data/DataProviderContext';
import { materialFormat, type MaterialBatch, type MaterialKind, type MaterialPhase } from '../../data/customerMaterials';
import './customerMaterialUpload.css';

interface Item { id: string; file: File; phase: MaterialPhase | 'ready' | 'failed'; message: string }
interface Props {
  companyId: string | null;
  kind?: MaterialKind;
  children?: ReactNode;
  onBack?: () => void;
  onFileCountChange?: (count: number) => void;
}
export function CustomerMaterialUpload({ companyId, kind: fixedKind, children, onBack, onFileCountChange }: Props) {
  const api = useDataProvider().aiMaterials;
  const [kind, setKind] = useState<MaterialKind>(fixedKind ?? 'customer_metadata');
  const [batches, setBatches] = useState<MaterialBatch[]>([]);
  const [batchId, setBatchId] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  const active = useRef<AbortController | null>(null);
  const epoch = useRef(0);
  useEffect(() => {
    const version = ++epoch.current;
    active.current?.abort();
    setBatches([]); setBatchId(''); setItems([]); setBusy(false); setLoading(false); setMessage('');
    if (!companyId || !api) return;
    const controller = new AbortController();
    setLoading(true);
    api.listBatches(companyId, controller.signal)
      .then(data => { if (epoch.current === version) setBatches(data); })
      .catch(error => { if (!controller.signal.aborted && epoch.current === version) setMessage(error instanceof Error ? error.message : '등록할 작업을 불러오지 못했어요.'); })
      .finally(() => { if (epoch.current === version) setLoading(false); });
    return () => { controller.abort(); active.current?.abort(); epoch.current++; };
  }, [companyId, api]);

  useEffect(() => { onFileCountChange?.(items.length); }, [items.length, onFileCountChange]);

  function select(files: File[]) {
    if (!companyId || busy || !files.length) return;
    try {
      files.forEach(materialFormat);
      setItems(old => [...old, ...files.map(file => ({ id: crypto.randomUUID(), file, phase: 'ready' as const, message: '' }))]);
      setMessage('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '파일을 확인해 주세요.');
    }
  }
  async function upload() {
    if (!api || !batchId || busy || !items.length) return;
    const version = epoch.current;
    const controller = new AbortController(); active.current = controller;
    setBusy(true); setMessage('');
    function update(id: string, phase: Item['phase'], text = '') {
      if (epoch.current === version) setItems(old => old.map(item => item.id === id ? { ...item, phase, message: text } : item));
    }
    try {
      for (const item of items) {
        if (item.phase === 'stored') continue;
        if (controller.signal.aborted) break;
        try {
          const result = await api.upload(batchId, item.id, fixedKind ?? kind, item.file,
            phase => update(item.id, phase), controller.signal);
          update(item.id, 'stored', result.processingStarted ? '저장 완료 · AI 처리 시작' : '저장 완료 · AI 처리 미시작');
        } catch (error) {
          if (controller.signal.aborted) break;
          update(item.id, 'failed', error instanceof Error ? error.message : '저장을 확인하지 못했어요.');
        }
      }
    } finally { if (epoch.current === version) setBusy(false); }
  }
  const phaseText: Record<Item['phase'], string> = { ready: '전송 전', uploading: '파일 전송 중', verifying: '서버 저장 확인 중', stored: '저장 완료', failed: '저장 확인 실패' };
  const canUpload = !!api && !!batchId && !busy && items.length > 0 && items.some(item => item.phase !== 'stored');
  const materialTitle = (fixedKind ?? kind) === 'customer_metadata' ? '메타데이터' : '업무개념데이터';
  const guidance = !companyId ? '회원사를 먼저 선택해 주세요'
    : busy ? '파일을 저장하고 있어요'
    : items.length === 0 ? '파일을 선택하거나 끌어다 놓아 주세요'
    : !api ? '파일 저장 연결을 준비 중이에요. 지금은 파일 선택까지만 할 수 있어요.'
    : !batchId ? '자료를 연결할 작업을 선택해 주세요'
    : '준비됐어요. 오른쪽 위의 데이터 업로드하기를 누르세요';
  return <StageFrame steps={[{ title: '데이터 등록', state: 'now' }]} current={0} narrow hideSteps
    kicker="1단계 · 파일 올리기" chip="지금 할 일" title="데이터 등록"
    actions={<>
      {onBack && <button type="button" className="material-back" disabled={busy} onClick={onBack}>← 종류 다시 선택</button>}
      <button type="button" className="material-submit" disabled={!canUpload} onClick={() => void upload()}>
        {busy ? '올리는 중…' : items.some(item => item.phase === 'failed') ? '실패한 파일 다시 시도' : '데이터 업로드하기'}
      </button>
    </>}>
    <div className="customer-material-upload">
      <p className="material-context">{materialTitle} 등록</p>
      {children}
      {!fixedKind && <label className="material-field">자료 종류<select disabled={busy} value={kind} onChange={e => { setKind(e.target.value as MaterialKind); setItems([]); }}>
        <option value="customer_metadata">고객 메타데이터</option><option value="business_concept">업무개념데이터</option>
      </select></label>}
      {companyId && api && <div className="material-batch">
        <label className="material-field">자료를 연결할 작업<select aria-label="자료를 연결할 작업" value={batchId} disabled={busy || loading}
          onChange={e => { setBatchId(e.target.value); setItems([]); setMessage(''); }}>
          <option value="">{loading ? '작업 목록을 불러오는 중' : '작업을 선택해 주세요'}</option>
          {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.runId}</option>)}
        </select></label>
        {!loading && !batches.length && !message && <p>연결할 수 있는 작업이 없어요. 원본 등록 화면에서 업로드 작업을 만들어 주세요.</p>}
      </div>}
      <section className={'material-dropzone' + (drag ? ' is-dragging' : '')} aria-label="파일 올리기" aria-disabled={!companyId || busy}
        onDragOver={e => { e.preventDefault(); if (companyId && !busy) setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={e => { e.preventDefault(); setDrag(false); select(Array.from(e.dataTransfer.files)); }}>
        <span className="material-upload-icon" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M17 8l-5-5-5 5 M12 3v12" /></svg></span>
        <h2><span className="material-step">2</span>{!companyId ? '회원사를 먼저 선택해 주세요' : '파일 올리기'}</h2>
        <p>테이블·컬럼 설명이나 업무 정의를 담은 파일을 한 번에 올릴 수 있어요. 끌어다 놓아도 돼요.</p>
        <p className="material-hint">파일 내용과 열 이름은 자유롭게 작성해 주세요. 정해진 양식은 필요하지 않아요.</p>
        <p className="material-hint">CSV는 UTF-8 형식으로 준비해 주세요. 파일당 최대 5 MiB입니다.</p>
        <div className="material-formats" aria-label="지원 파일 형식"><span>표 · CSV, XLSX</span><span>JSON</span></div>
        <input ref={input} type="file" multiple accept=".csv,.json,.xlsx" aria-label="고객 참조 자료 파일 선택"
          disabled={!companyId || busy} onChange={e => { select(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        <button type="button" className="material-select" disabled={!companyId || busy} onClick={() => input.current?.click()}>파일 선택</button>
      </section>
      <section className="material-files" aria-label="등록한 파일">
        <h2>등록한 파일{items.length > 0 && <span> · {items.length}개</span>}</h2>
        {items.length === 0 ? <div className="material-empty"><strong>아직 올린 파일이 없어요</strong><p>파일을 선택하거나 끌어다 놓아 주세요.</p></div>
          : <ul>{items.map(item => <li key={item.id}>
            <div><strong>{item.file.name}</strong><small>{(item.file.size / 1024).toFixed(1)} KB · {item.message || phaseText[item.phase]}</small></div>
            <button type="button" className="material-remove" aria-label={item.file.name + ' 목록에서 빼기'} disabled={busy || item.phase === 'stored'}
              onClick={() => setItems(old => old.filter(value => value.id !== item.id))}>빼기</button>
          </li>)}</ul>}
      </section>
      <p className="material-guidance" role="status" aria-live="polite">{message || guidance}</p>
      {items.some(item => item.phase === 'stored') && <p className="material-hint">파일을 저장했어요. AI 해석·추천 결과는 처리 후 확인할 수 있어요.</p>}
    </div>
  </StageFrame>;
}
