// 2026-11-26(목) [AI 매핑 다음 단계에서 골드 테이블로 적재하려고] 골드 테이블 적재 패널 추가
import { useEffect, useRef, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import { executionError, goldLoadDisplay, isCandidateReady, type MappingExecutionRelease } from '../../data/mappingExecution';
import { useSelectedBatch } from '../../session/selectedBatch';
import { useConfirm } from '../../components/Confirm';

const card = { background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '18px 24px', marginBottom: 16 } as const;

export function GoldLoadPanel() {
  const confirm = useConfirm();
  const { mappingExecution: api, operationalMappingReview } = useDataProvider();
  const batchId = useSelectedBatch()?.id;
  const [release, setRelease] = useState<MappingExecutionRelease | null | undefined>(undefined);
  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);

  useEffect(() => {
    if (!api || !operationalMappingReview || !batchId) return;
    const controller = new AbortController();
    setRelease(undefined);
    void operationalMappingReview.read(batchId)
      .then((review) => api.current(batchId, review.binding.targetVersion, controller.signal))
      .then((value) => { if (!controller.signal.aborted) setRelease(value ?? null); })
      .catch((err) => { if (!controller.signal.aborted) { setRelease(null); setError(executionError(err)); } });
    return () => controller.abort();
  }, [api, operationalMappingReview, batchId]);

  const display = goldLoadDisplay(status);
  const releaseId = release?.releaseId;
  useEffect(() => {
    if (!api || !batchId || !releaseId || !jobId || !display.polling) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api.goldLoad.read(batchId, releaseId, jobId, controller.signal)
        .then((value) => { if (!controller.signal.aborted) setStatus(value.fabricStatus); })
        .catch(() => { if (!controller.signal.aborted) setStatus('Unavailable'); });
    }, 5000);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [api, batchId, releaseId, jobId, status, display.polling]);

  if (!api || !batchId) return null;
  const ready = isCandidateReady(release ?? undefined);

  async function start() {
    if (!api || !batchId || !release || locked.current || !ready) return;
    // 2026-11-27(금) [브라우저 기본 확인 창이 우리 화면과 어울리지 않아서] 확인 창을 사이트 안 팝업으로 수정
    if (!(await confirm({ title: '골드 테이블에 적재할까요?', message: '매핑 결과를 골드 테이블에 적재해요. Fabric 파이프라인이 실행돼요.', confirmLabel: '적재' }))) return;
    locked.current = true;
    setWorking(true);
    setError('');
    try {
      const started = await api.goldLoad.start(batchId, release.releaseId);
      setJobId(started.fabricJobId);
      setStatus('NotStarted');
    } catch (err) {
      setError(executionError(err));
    } finally {
      locked.current = false;
      setWorking(false);
    }
  }

  const note = release === undefined ? '매핑 실행 상태를 확인하는 중이에요.'
    : release === null ? '아직 매핑엔진 실행 기록이 없어요. AI 매핑에서 실행을 마쳐 주세요.'
      : !ready ? '매핑엔진 실행이 끝나고 Gold 후보가 준비되면 적재할 수 있어요.'
        : display.text;

  return (
    <section style={card} aria-label="골드 테이블 적재" aria-busy={working}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>골드 테이블에 적재</h2>
          <p role="status" style={{ margin: '4px 0 0', fontSize: 14, color: display.failed ? 'var(--f1D1D1F)' : 'var(--f6E6E73)' }}>{working ? '적재 요청을 보내는 중이에요.' : note}</p>
        </div>
        <button type="button" onClick={() => void start()} disabled={!ready || working || jobId !== null}
          style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: ready && jobId === null ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)', color: 'var(--fFFFFFF)', cursor: ready && jobId === null && !working ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap' }}>
          {jobId ? '적재 요청함' : '골드 테이블에 적재'}
        </button>
      </div>
      {error && <p role="alert" style={{ margin: '12px 0 0', fontSize: 13, color: 'var(--f1D1D1F)' }}>{error}</p>}
    </section>
  );
}
