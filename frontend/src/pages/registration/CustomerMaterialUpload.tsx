import { useEffect, useRef, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import { materialFormat, type MaterialBatch, type MaterialKind, type MaterialPhase } from '../../data/customerMaterials';
import './customerMaterialUpload.css';

interface Item { id: string; file: File; phase: MaterialPhase | 'ready' | 'failed'; message: string }
export function CustomerMaterialUpload({ companyId, kind: fixedKind }: { companyId: string | null; kind?: MaterialKind }) {
  const api = useDataProvider().aiMaterials;
  const [kind, setKind] = useState<MaterialKind>(fixedKind ?? 'customer_metadata');
  const [batches, setBatches] = useState<MaterialBatch[]>([]);
  const [batchId, setBatchId] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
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

  function select(files: File[]) {
    try {
      files.forEach(materialFormat);
      setItems(files.map(file => ({ id: crypto.randomUUID(), file, phase: 'ready', message: '' })));
      setMessage('');
    } catch (error) {
      setItems([]); setMessage(error instanceof Error ? error.message : '파일을 확인해 주세요.');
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
  return <section className="customer-material-upload" aria-label="고객 참조 자료 업로드">
    <h3>고객 자료 저장</h3>
    <p>CSV·JSON·Excel(.xlsx)을 원래 내용 그대로 올려 주세요. 정해진 열 이름이나 양식은 필요하지 않아요. 파일당 최대 5 MiB입니다.</p>
    {!fixedKind && <label>자료 종류<select disabled={busy} value={kind} onChange={e => { setKind(e.target.value as MaterialKind); setItems([]); }}>
      <option value="customer_metadata">고객 메타데이터</option><option value="business_concept">업무개념데이터</option>
    </select></label>}
    {!companyId && <p>회원사를 먼저 선택해 주세요.</p>}
    {!api && <p role="status">현재 연결에서는 고객 자료를 서버에 저장할 수 없어요.</p>}
    {companyId && api && <>
      <label>자료를 연결할 작업<select aria-label="자료를 연결할 작업" value={batchId} disabled={busy || loading} onChange={e => { setBatchId(e.target.value); setItems([]); setMessage(''); }}>
        <option value="">{loading ? '작업 목록을 불러오는 중' : '작업을 선택해 주세요'}</option>
        {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.runId}</option>)}
      </select></label>
      {!loading && !batches.length && !message && <p>등록할 수 있는 작업이 없어요. 먼저 원본 데이터 등록으로 작업을 만들어 주세요.</p>}
      <label>파일 선택<input type="file" multiple accept=".csv,.json,.xlsx" aria-label="고객 참조 자료 파일 선택"
        disabled={busy || !batchId} onChange={e => { select(Array.from(e.target.files ?? [])); e.target.value = ''; }} /></label>
      <ul aria-label="고객 자료 저장 상태">{items.map(item => <li key={item.id}>
        <span>{item.file.name}</span><strong>{item.message || phaseText[item.phase]}</strong>
      </li>)}</ul>
      <button type="button" disabled={busy || !batchId || !items.length || items.every(item => item.phase === 'stored')} onClick={() => void upload()}>
        {busy ? '저장 확인 중…' : items.some(item => item.phase === 'failed') ? '실패한 파일 다시 시도' : '선택한 작업에 자료 저장'}
      </button>
    </>}
    <p role="status" aria-live="polite">{message || (busy ? '파일 전송 후 서버에서 저장 상태를 확인하고 있어요.' : '저장 완료와 AI 해석·추천 완료는 별도 상태예요.')}</p>
  </section>;
}
