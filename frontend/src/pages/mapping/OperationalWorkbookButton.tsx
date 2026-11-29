import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import { canPublishMapping, reviewDeliveryKey, type OperationalReview } from '../../data/operationalMappingReview';
import { downloadOperationalModelWorkbook } from '../aiLocal/targetModelWorkbook';

/** Download a fresh, complete server review, not the session preview workbook. */
export function OperationalWorkbookButton({ batchId, fileId, expected, disabled = false, render }: {
  batchId: string; fileId?: string; expected?: OperationalReview; disabled?: boolean;
  render?: (button: ReactNode, log: ReactNode) => ReactNode;
}) {
  const provider = useDataProvider();
  const api = provider.operationalMappingReview;
  const bronze = provider.bronzeSources;
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    setError('');
    setMessage('');
    setBusy(false);
    return () => { request.current?.abort(); request.current = null; };
  }, [batchId, fileId, api, bronze]);
  const downloadIcon = <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-4-4 4 4 4-4M5 15v5h14v-5" /></svg>;
  if (!api || !bronze) return render ? <>{render(
    <button type="button" className="maps-local-button am-excel-download" disabled>{downloadIcon}타겟모델 Excel 다운로드</button>,
    <p role="status">Excel 다운로드 연결 확인 필요</p>,
  )}</> : null;

  async function download() {
    if (!api || !bronze || disabled || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const before = await api.read(batchId, controller.signal, fileId);
      if (!canPublishMapping(before) || (expected && reviewDeliveryKey(before) !== reviewDeliveryKey(expected)))
        throw new Error('미결정 원본이 있거나 검토 판본이 변경됐어요. 매핑 검토에서 현재 결정을 확인해 주세요.');
      // The current server scope identifies the registered file, not a guessed file name.
      const list = await bronze.list(batchId, controller.signal);
      const matches = list.sources.filter(source => source.batchId === batchId && source.fileId === before.scope.tableId);
      if (list.batchId !== batchId || matches.length !== 1 || !matches[0].displayName.trim())
        throw new Error('현재 배치의 원본 파일명을 확인하지 못했어요.');
      const after = await api.read(batchId, controller.signal, fileId);
      if (controller.signal.aborted) return;
      if (!canPublishMapping(after) || reviewDeliveryKey(after) !== reviewDeliveryKey(before) ||
          after.scope.tableId !== before.scope.tableId)
        throw new Error('검토 판본이 변경됐어요. 새로고침 후 다시 시도해 주세요.');
      downloadOperationalModelWorkbook(after, matches[0].displayName);
      setMessage('타겟 구조와 확정 매핑 Excel 다운로드를 요청했어요.');
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '확정 Excel을 생성하지 못했어요.');
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }

  const button = <button type="button" className="maps-local-button am-excel-download" disabled={disabled || busy}
    onClick={() => void download()}>{downloadIcon}타겟모델 Excel 다운로드</button>;
  const log = <div aria-live="polite">
    {busy ? <p role="status">Excel 다운로드 · 서버 판본 확인 중</p> : message ? <p role="status">{message}</p> : null}
    {error && <p role="alert">{error}</p>}
  </div>;
  return render ? <>{render(button, log)}</> : <>{button}{log}</>;
}
