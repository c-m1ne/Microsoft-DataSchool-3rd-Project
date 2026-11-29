import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import { describeExecutionCode, executionDisplay, executionError, executionTone, isCandidateReady, isPrepared, type MappingExecutionRelease, type StatusTone } from '../../data/mappingExecution';
import { canPublishMapping, reviewDeliveryKey } from '../../data/operationalMappingReview';
import { useConfirm } from '../../components/Confirm';

export function MappingExecutionPanel({ batchId, targetVersion, fileId, reviewKey, deliveryRefresh, disabled, verifyReview, onWorkingChange, onPreparingChange, render }: {
  batchId: string;
  targetVersion: string;
  fileId?: string;
  reviewKey: string;
  deliveryRefresh: number;
  disabled: boolean;
  verifyReview?: () => Promise<boolean>;
  onWorkingChange?: (working: boolean) => void;
  // 2026-11-27(금) [매핑엔진 실행 준비 중에는 타겟모델 엑셀과 타겟모델저장이 눌리면 안 된다는 요청]으로 실행 상태를 확인하거나 준비하는 동안을 알려 주는 콜백 추가
  onPreparingChange?: (preparing: boolean) => void;
  // 2026-11-27(금) [저장 및 실행 상태를 진행 현황처럼 한 줄 단계로 보여 달라는 요청]으로 실행 상태 문구와 단계 색을 세 번째 값으로 넘기도록 수정
  render?: (buttons: ReactNode, log: ReactNode, status?: { text: string; tone: StatusTone; candidateReady: boolean; deliveryVerified: boolean; phase: 'prepare' | 'execute' }) => ReactNode;
}) {
  const { mappingExecution: api, operationalMappingReview } = useDataProvider();
  const confirm = useConfirm();
  const [release, setRelease] = useState<MappingExecutionRelease>();
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [activePhase, setActivePhase] = useState<'prepare' | 'execute'>('prepare');
  const [progress, setProgress] = useState('');
  useEffect(() => {
    onWorkingChange?.(working);
    return () => onWorkingChange?.(false);
  }, [working, onWorkingChange]);
  const preparing = working || loading || Boolean(release?.preparationPending);
  useEffect(() => {
    onPreparingChange?.(preparing);
    return () => onPreparingChange?.(false);
  }, [preparing, onPreparingChange]);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const [reload, setReload] = useState(0);
  const requestKey = JSON.stringify([batchId, targetVersion, reviewKey, deliveryRefresh, reload, fileId]);
  const [verifiedKey, setVerifiedKey] = useState<string>();
  const currentVerified = loaded && verifiedKey === requestKey;
  const locked = useRef(false);
  const display = executionDisplay(release);
  const polling = display.polling === true;
  const releaseId = release?.releaseId;

  // Keep a read alive when only the surrounding controls become busy.
  // Refresh after delivery, scope changes or an explicit reload instead.
  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    setLoaded(false);
    setLoading(true);
    setVerifiedKey(undefined);
    setRelease(undefined);
    void api.current(batchId, targetVersion, controller.signal, fileId).then(value => {
      if (controller.signal.aborted) return;
      setRelease(value);
      setVerifiedKey(requestKey);
      setReadError('');
      setLoaded(true);
    }).catch(error => {
      if (controller.signal.aborted) return;
      setLoaded(false);
      setReadError(executionError(error));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [api, batchId, targetVersion, requestKey, fileId]);

  useEffect(() => {
    if (!api || !releaseId || !polling || disabled || working || !currentVerified) return;
    const readRelease = api.read;
    const id = releaseId;
    const controller = new AbortController();
    let next: number;
    async function read() {
      try {
        const latest = await readRelease(batchId, id, controller.signal, fileId);
        if (controller.signal.aborted) return;
        setRelease(latest);
        setReadError('');
        if (executionDisplay(latest).polling) next = window.setTimeout(read, 5000);
      } catch (error) {
        if (controller.signal.aborted) return;
        setLoaded(false);
        setReadError(executionError(error));
      }
    }
    next = window.setTimeout(read, 5000);
    return () => { controller.abort(); window.clearTimeout(next); };
  }, [api, batchId, releaseId, polling, disabled, working, currentVerified, requestKey, fileId]);

  if (!api) return render ? <>{render(
    <div className="am-finish-buttons"><button type="button" className="maps-local-button dark" disabled>매핑엔진 실행 준비</button>
      <button type="button" className="maps-local-button dark" disabled>매핑엔진 실행</button>
      <RetryIconButton disabled onClick={() => undefined} /></div>,
    <p role="status">매핑엔진 연결 확인 필요</p>,
    { text: '매핑엔진 연결 확인 필요', tone: 'next', candidateReady: false, deliveryVerified: false, phase: 'prepare' },
  )}</> : null;
  const prepared = isPrepared(release);
  const executionRetryable = prepared && release?.executionRetryAllowed === true && Boolean(release.fabricJobId);
  const retryable = executionRetryable || (!prepared && release?.preparationRetryAllowed === true);
  const blocked = Boolean(release?.revokedAt || (release?.dispatchedAt && !executionRetryable) || release?.completedAt ||
    release?.preparationPending || (!prepared && release?.preparationCode && !retryable));
  const deliveryVerified = currentVerified && Boolean(release?.releaseId);
  const controlsBlocked = disabled || working || loading || !loaded || blocked || !currentVerified || !deliveryVerified;
  // A stored release is not evidence for a new delivery or an unverified request scope.
  const showCurrentRelease = !disabled && !working && !loading && currentVerified;
  const codes = [release?.preparationPending || prepared || retryable ? null : release?.preparationCode, release?.executionCode]
    .flatMap(code => code?.split(',') ?? []);

  async function run(mode: 'prepare' | 'execute' | 'retry') {
    if (!api || (!verifyReview && !operationalMappingReview) || locked.current || controlsBlocked || (mode === 'retry') !== retryable ||
        (mode === 'prepare' && prepared) || (mode === 'execute' && !prepared)) return;
    locked.current = true;
    setActivePhase(prepared ? 'execute' : 'prepare');
    setWorking(true);
    setProgress('확정된 타겟과 매핑 판본을 확인하는 중…');
    setError('');
    try {
      const isCurrent = verifyReview ? await verifyReview() : operationalMappingReview
        ? await operationalMappingReview.read(batchId, undefined, fileId)
          .then(review => canPublishMapping(review) && reviewDeliveryKey(review) === reviewKey)
        : false;
      if (!isCurrent) {
        setError('서버에서 확정된 타겟 또는 매핑 결정이 변경됐어요. 매핑 화면을 새로고침해 주세요.');
        return;
      }
      setProgress('현재 실행 릴리스를 확인하는 중…');
      const latest = await api.current(batchId, targetVersion, undefined, fileId);
      setRelease(latest);
      if (!latest || latest.releaseId !== release?.releaseId) {
        setError('현재 판본의 저장 이력이 변경됐어요. 타겟모델저장과 실행 상태를 다시 확인해 주세요.');
        return;
      }
      if (executionRetryable) {
        const previousJobId = release?.fabricJobId;
        if (!previousJobId || latest.fabricJobId !== previousJobId || latest.executionRetryAllowed !== true || !isPrepared(latest)) {
          setError('재시도 대상이 변경됐어요. 현재 실행 상태를 다시 확인해 주세요.');
          return;
        }
        if (!(await confirm({ title: '매핑엔진을 다시 실행할까요?', message: '실행 권한을 획득하기 전에 실패한 작업만 현재 승인 판본으로 다시 요청해요.', confirmLabel: '재시도' }))) return;
        setProgress('이전 실행 종료 및 입력 판본 검증 후 재시도 요청 중…');
        await api.retryExecution(batchId, latest.releaseId, previousJobId);
        setRelease(await api.read(batchId, latest.releaseId, undefined, fileId));
        return;
      }
      if (latest?.revokedAt || latest?.dispatchedAt || latest?.completedAt || latest?.preparationPending) {
        setError('실행 상태가 변경됐어요. 현재 상태를 확인해 주세요.');
        return;
      }
      // Never prepare, approve, or dispatch a different release from the one shown to the reviewer.
      if (isPrepared(latest) !== prepared) {
        setError('실행 릴리스가 변경됐어요. 현재 상태를 확인하고 버튼을 다시 눌러 주세요.');
        return;
      }
      if (!prepared) {
        if ((latest?.preparationRetryAllowed === true) !== retryable) {
          setError('재시도 가능 상태가 변경됐어요. 현재 상태를 다시 확인해 주세요.');
          return;
        }
        if (retryable && (!latest?.preparationRetryAllowed || latest.releaseId !== release?.releaseId ||
            latest.fabricJobId !== release?.fabricJobId)) {
          setError('재시도 대상이 변경됐어요. 현재 실행 상태를 다시 확인해 주세요.');
          return;
        }
        if (latest?.preparationCode && !latest.preparationRetryAllowed) {
          setError('기존 준비 요청의 상태를 먼저 확인해 주세요. 중복 요청은 보내지 않았어요.');
          return;
        }
        const prompt = latest?.preparationRetryAllowed
          ? '이전 Fabric 준비 작업의 종료가 확인됐어요. 현재 확정된 판본으로 실행 준비를 다시 요청할까요?'
          : '현재 저장된 타겟과 매핑으로 Fabric 실행 패키지를 준비할까요?';
        // 2026-11-27(금) [브라우저 기본 확인 창이 우리 화면과 어울리지 않아서] 확인 창을 사이트 안 팝업으로 수정
        if (!(await confirm({ title: '실행 준비를 요청할까요?', message: prompt, confirmLabel: '요청' }))) return;
        setProgress('서버 입력 검증 및 Fabric 준비 작업 접수 요청 중…');
        const requested = await api.prepare(batchId, targetVersion, latest.releaseId, fileId);
        setProgress('접수된 실행 릴리스 상태를 확인하는 중…');
        setRelease(await api.read(batchId, requested.releaseId, undefined, fileId));
        return;
      }
      // 2026-11-27(금) [브라우저 기본 확인 창이 우리 화면과 어울리지 않아서] 확인 창을 사이트 안 팝업으로 수정
      const blocker = latest.activatedAt ? undefined : await api.blocker(batchId, latest.releaseId);
      if (blocker && !blocker.retirementAllowed) {
        setError(blocker.sameSource
          ? '이전 실행을 안전하게 종료할 수 없어요. Fabric 실행 및 Gold 처리 상태를 확인해 주세요.'
          : '다른 원본의 실행이 배치를 사용 중이에요. 해당 원본에서 매핑엔진 재시도 또는 Gold 적재를 먼저 완료해 주세요.');
        return;
      }
      const accepted = blocker
        ? await confirm({
            title: '이전 미실행 릴리스를 종료하고 실행할까요?',
            message: `이전 릴리스 ${blocker.releaseId}의 미실행 여부를 서버에서 재검증하고, 기존 이력은 보존해요. ${blocker.sameSource ? '현재 원본의 새 승인 판본으로 실행해요.' : '이전 타겟 판본의 다른 원본은 적재하지 않고 종료하며 현재 판본으로 실행해요.'}`,
            confirmLabel: '종료 후 실행',
          })
        : await confirm({ title: '매핑엔진을 실행할까요?', message: '현재 확정된 타겟과 매핑의 실행을 승인하고 Fabric 매핑엔진을 실행해요.', confirmLabel: '실행' });
      if (!accepted) return;
      setProgress('실행 승인 및 Fabric 매핑엔진 요청 중…');
      if (!latest.approvedAt) await api.transition(batchId, latest.releaseId, 'approve');
      if (blocker) {
        setProgress('이전 실행 종료 상태와 현재 승인 판본을 검증하는 중…');
        await api.retireBlocker(batchId, latest.releaseId, blocker);
      }
      if (!latest.activatedAt) await api.transition(batchId, latest.releaseId, 'activate');
      await api.transition(batchId, latest.releaseId, 'start');
      setRelease(await api.read(batchId, latest.releaseId, undefined, fileId));
    } catch (error) {
      setError(executionError(error));
    } finally {
      locked.current = false;
      setWorking(false);
      setProgress('');
      // Reconcile the authoritative state before another transition is allowed.
      setLoaded(false);
      setLoading(true);
      setReload(value => value + 1);
    }
  }

  const buttons = <div className="am-finish-buttons" aria-label="매핑엔진 실행">
    <button type="button" className="maps-local-button dark" disabled={controlsBlocked || retryable || prepared}
      onClick={() => void run('prepare')}>매핑엔진 실행 준비</button>
    <button type="button" className="maps-local-button dark" disabled={controlsBlocked || retryable || !prepared}
      onClick={() => void run('execute')}>매핑엔진 실행</button>
    {/* 2026-11-27(금) [재시도 버튼이 너무 커서 매핑엔진실행 옆에 작게 두라는 요청]으로 글자 버튼을 둥근 화살표 버튼으로 수정 */}
    <RetryIconButton disabled={controlsBlocked || !retryable} onClick={() => void run('retry')} />
  </div>;
  const phase = working ? activePhase : (release?.dispatchedAt || release?.approvedAt || release?.activatedAt || release?.completedAt) ? 'execute' : 'prepare';
  const statusText = working ? progress || '매핑 실행 요청을 처리하는 중…'
    : disabled ? '타겟·매핑 처리 완료 후 실행 상태를 확인해요.'
    : loading || (loaded && !currentVerified) ? '현재 실행 릴리스와 입력 판본을 확인하는 중…'
    : currentVerified ? display.text : readError || '실행 상태 조회가 필요해요.';
  const statusTone: StatusTone = working || loading ? 'run' : disabled ? 'next' : !currentVerified ? readError ? 'err' : 'next' : executionTone(release);
  const log = <div aria-label="매핑엔진 실행 상태" aria-live="polite" aria-busy={disabled || working || loading || (loaded && !currentVerified)}>
    {!render && <p className="am-finish-log-primary" role="status">{statusText}</p>}
    {showCurrentRelease && <>
      {codes.length > 0 && <p role="alert">{codes.map(describeExecutionCode).join(' · ')}</p>}
      {release?.releaseId && <p>실행 릴리스 ID: {release.releaseId}</p>}
      {release?.mappingRunId && <p>매핑 실행 ID: {release.mappingRunId}</p>}
      {release?.fabricJobId && <p>{executionRetryable ? '이전 Fabric 실행 작업 ID' : retryable ? '이전 Fabric 준비 작업 ID' : 'Fabric 작업 ID'}: {release.fabricJobId}</p>}
      {release?.fabricStatus && <p>Fabric 상태: {release.fabricStatus}</p>}
      {release?.joinBaseRows != null && release.joinOutputRows != null &&
        <p>기준 원본 {release.joinBaseRows.toLocaleString()}행 · JOIN 결과 {release.joinOutputRows.toLocaleString()}행 ·
          제외 {(release.joinBaseRows - release.joinOutputRows).toLocaleString()}행</p>}
    </>}
    {!disabled && error && <p role="alert">{error}</p>}
    <button type="button" className="am-finish-text-action" disabled={disabled || working || loading}
      onClick={() => { setError(''); setReadError(''); setLoaded(false); setLoading(true); setReload(value => value + 1); }}>실행 상태 새로고침</button>
  </div>;
  return render ? <>{render(buttons, log, { text: statusText, tone: statusTone, candidateReady: currentVerified && !working && isCandidateReady(release), deliveryVerified, phase })}</> : <>{buttons}{log}</>;
}

export function RetryIconButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return <button type="button" className="am-retry-icon" disabled={disabled} onClick={onClick} aria-label="매핑엔진실행 재시도" title="매핑엔진실행 재시도">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" /></svg>
  </button>;
}
