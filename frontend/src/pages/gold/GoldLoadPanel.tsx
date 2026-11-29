// 2026-11-26(목) [AI 매핑 다음 단계에서 골드 테이블로 적재하려고] 골드 테이블 적재 패널 추가
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useDataProvider } from '../../data/DataProviderContext';
import { describeExecutionCode, executionError, goldLoadDisplay, isCandidateReady,
  type GoldLoadStatus, type MappingExecutionRelease } from '../../data/mappingExecution';
import { useSelectedBatch } from '../../session/selectedBatch';
import { useConfirm } from '../../components/Confirm';

const card = { background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '18px 24px', marginBottom: 16 } as const;

export function GoldLoadPanel() {
  const confirm = useConfirm();
  const { mappingExecution: api, targetConfirm, operationalMappingReview } = useDataProvider();
  const batch = useSelectedBatch();
  const batchId = batch?.id;
  const companyId = batch?.companyId;
  const [params] = useSearchParams();
  const requestedFile = params.get('file') ?? undefined;
  const [scope, setScope] = useState<{ revision?: string; files: Array<{ fileId: string; name: string }> }>();
  const [selectedFile, setSelectedFile] = useState<string>();
  const [release, setRelease] = useState<MappingExecutionRelease | null | undefined>(undefined);
  const [load, setLoad] = useState<GoldLoadStatus>();
  const [loadVerified, setLoadVerified] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);

  // 2026-11-29(일) [원본 파일별로 따로 매핑한 건은 골드 화면이 실행 기록을 못 찾던 문제]로 원본 파일 목록을 읽고 고른 파일 기준으로 실행 기록을 찾도록 수정
  useEffect(() => {
    if (!api || (!targetConfirm && !operationalMappingReview) || !batchId) return;
    const controller = new AbortController();
    setScope(undefined);
    setRelease(undefined);
    const target = targetConfirm
      ? targetConfirm.get(batchId, controller.signal).then(result => result.state === 'confirmed' ? result.revision : undefined)
      : operationalMappingReview!.read(batchId).then(review => review.binding.targetVersion);
    void target
      .then(async revision => {
        if (!revision || !targetConfirm?.listCustomerTables || !companyId) return { revision, files: [] };
        const inventory = await targetConfirm.listCustomerTables(companyId, controller.signal).catch(() => undefined);
        const row = inventory?.tables.find(item => item.batchId === batchId && item.revision === revision &&
          item.mappingMode === 'independent' && item.sourceScope === 'table' && item.sourceFiles.length === 2);
        return { revision, files: row?.sourceFiles ?? [] };
      })
      .then((value) => { if (!controller.signal.aborted) setScope(value); })
      .catch((err) => { if (!controller.signal.aborted) { setRelease(null); setError(executionError(err)); } });
    return () => controller.abort();
  }, [api, targetConfirm, operationalMappingReview, batchId, companyId]);

  const files = scope?.files ?? [];
  const fileId = files.length === 2
    ? (files.find(file => file.fileId === selectedFile)?.fileId ?? files.find(file => file.fileId === requestedFile)?.fileId ?? files[0].fileId)
    : undefined;
  const revision = scope?.revision;
  useEffect(() => {
    if (!api || !batchId || !scope) return;
    const controller = new AbortController();
    setRelease(undefined);
    setError('');
    void (revision ? api.current(batchId, revision, controller.signal, fileId) : Promise.resolve(undefined))
      .then((value) => { if (!controller.signal.aborted) setRelease(value ?? null); })
      .catch((err) => { if (!controller.signal.aborted) { setRelease(null); setError(executionError(err)); } });
    return () => controller.abort();
  }, [api, batchId, scope, revision, fileId]);

  const display = goldLoadDisplay(load?.status ?? null, load?.fabricStatus);
  const releaseId = release?.releaseId;
  useEffect(() => {
    setLoad(undefined);
    setLoadVerified(false);
    if (!api || !batchId || !releaseId) return;
    const controller = new AbortController();
    void api.goldLoad.current(batchId, releaseId, controller.signal).then(value => {
      if (!controller.signal.aborted) { setLoad(value); setLoadVerified(true); }
    }).catch(reason => {
      if (!controller.signal.aborted) setError(executionError(reason));
    });
    return () => controller.abort();
  }, [api, batchId, releaseId]);

  useEffect(() => {
    if (!api || !batchId || !releaseId || !display.polling || working) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api.goldLoad.current(batchId, releaseId, controller.signal)
        .then(value => { if (!controller.signal.aborted) setLoad(value); })
        .catch(() => {
          if (!controller.signal.aborted) setLoad(current => current && { ...current, fabricStatus: 'Unavailable' });
        });
    }, 5000);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [api, batchId, releaseId, load, display.polling, working]);

  if (!api || !batchId) return null;
  const ready = isCandidateReady(release ?? undefined);
  const canStart = ready && loadVerified && (!load || load.retryAllowed === true);

  async function start() {
    if (!api || !batchId || !release || locked.current || !canStart) return;
    // 2026-11-27(금) [브라우저 기본 확인 창이 우리 화면과 어울리지 않아서] 확인 창을 사이트 안 팝업으로 수정
    if (!(await confirm({ title: '골드 테이블에 적재할까요?', message: '매핑 결과를 골드 테이블에 적재해요. Fabric 파이프라인이 실행돼요.', confirmLabel: '적재' }))) return;
    locked.current = true;
    setWorking(true);
    setError('');
    try {
      setLoad(await api.goldLoad.start(batchId, release.releaseId));
    } catch (err) {
      setError(executionError(err));
      setLoadVerified(false);
      try {
        setLoad(await api.goldLoad.current(batchId, release.releaseId));
        setLoadVerified(true);
      } catch { /* Keep the action blocked while the dispatch outcome is unknown. */ }
    } finally {
      locked.current = false;
      setWorking(false);
    }
  }

  const note = release === undefined ? '매핑 실행 상태를 확인하는 중이에요.'
    : release === null ? '아직 매핑엔진 실행 기록이 없어요. AI 매핑에서 실행을 마쳐 주세요.'
      : !ready ? '매핑엔진 실행이 끝나고 Gold 후보가 준비되면 적재할 수 있어요.'
        : !loadVerified ? '골드 적재 요청 상태를 확인하고 있어요.' : display.text;

  return (
    <section style={card} aria-label="골드 테이블 적재" aria-busy={working}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>골드 테이블에 적재</h2>
          <p role="status" style={{ margin: '4px 0 0', fontSize: 14, color: display.failed ? 'var(--f1D1D1F)' : 'var(--f6E6E73)' }}>{working ? '적재 요청을 보내는 중이에요.' : note}</p>
        </div>
        {files.length === 2 && <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: 'var(--f6E6E73)' }}>적재할 원본 파일
          <select value={fileId} disabled={working} onChange={event => setSelectedFile(event.target.value)}
            style={{ font: 'inherit', fontSize: 14, minHeight: 36, borderRadius: 10, border: '1px solid var(--fE5E5EA)', padding: '0 10px', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)' }}>
            {files.map(file => <option key={file.fileId} value={file.fileId}>{file.name}</option>)}
          </select>
        </label>}
        <button type="button" onClick={() => void start()} disabled={!canStart || working}
          style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: canStart ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)', color: 'var(--fFFFFFF)', cursor: canStart && !working ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap' }}>
          {load?.retryAllowed ? '적재 재시도' : '골드 테이블에 적재'}
        </button>
      </div>
      {error && <p role="alert" style={{ margin: '12px 0 0', fontSize: 13, color: 'var(--f1D1D1F)' }}>{error}</p>}
      {load?.code && <p role="alert">{describeExecutionCode(load.code)}</p>}
    </section>
  );
}
