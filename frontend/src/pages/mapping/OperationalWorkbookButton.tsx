import { useEffect, useRef, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import { canPublishMapping, reviewDeliveryKey, type OperationalReview } from '../../data/operationalMappingReview';
import { downloadOperationalModelWorkbook } from '../aiLocal/targetModelWorkbook';

/** Download a fresh, complete server review, not the session preview workbook. */
export function OperationalWorkbookButton({ batchId, expected, disabled = false }: {
  batchId: string; expected?: OperationalReview; disabled?: boolean;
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
  }, [batchId, api, bronze]);
  if (!api || !bronze) return null;

  async function download() {
    if (!api || !bronze || disabled || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const before = await api.read(batchId, controller.signal);
      if (!canPublishMapping(before) || (expected && reviewDeliveryKey(before) !== reviewDeliveryKey(expected)))
        throw new Error('미결정 원본이 있거나 검토 판본이 변경됐어요. 매핑 검토에서 현재 결정을 확인해 주세요.');
      // The current server scope identifies the registered file, not a guessed file name.
      const list = await bronze.list(batchId, controller.signal);
      const matches = list.sources.filter(source => source.batchId === batchId && source.fileId === before.scope.tableId);
      if (list.batchId !== batchId || matches.length !== 1 || !matches[0].displayName.trim())
        throw new Error('현재 배치의 원본 파일명을 확인하지 못했어요.');
      const after = await api.read(batchId, controller.signal);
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

  return <div className="am-finish-action" aria-live="polite">
    <div><strong>타겟모델 Excel</strong>
      <p>{busy ? '서버 확정 결과와 판본을 확인하는 중입니다.' : disabled ? '매핑결과 DB저장이 완료되면 다운로드할 수 있어요.' : message || '타겟 구조와 확정 매핑을 Excel로 다운로드합니다.'}</p>
      {error && <p role="alert">{error}</p>}
    </div>
    <button type="button" className="maps-local-button dark" disabled={disabled || busy}
      onClick={() => void download()}>타겟모델 Excel 다운로드</button>
  </div>;
}
