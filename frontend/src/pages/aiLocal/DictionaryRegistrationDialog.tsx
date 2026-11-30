import { useEffect, useRef, useState } from 'react';
import type { createPublicTermSnapshotApi, DictionaryCandidate, DictionaryRegistration } from '../../data/publicTermSnapshot';

type Api = ReturnType<typeof createPublicTermSnapshotApi>;
export type DictionaryRegistrationScope = {
  batchId: string; revision: string; targets: readonly { tableId: string; name: string }[];
};
type Target = { batchId: string; revision: string; tableId: string; name: string };
type CandidateRow = { key: string; target: Target; candidate: DictionaryCandidate };
const keyFor = (target: Target, candidate: DictionaryCandidate) =>
  JSON.stringify([target.batchId, target.revision, target.tableId, candidate.columnId]);

const statuses: Record<DictionaryRegistration['status'], string> = {
  registered: '적재 완료', existing_public: '공공표준에 존재', existing_project: '이미 등록됨', conflict: '기존 맵스사전 표준과 충돌',
};

export function DictionaryRegistrationPanel({ api, scope, customerName, disabled }: {
  api?: Api; scope?: DictionaryRegistrationScope; customerName: string; disabled: boolean;
}) {
  const [rows, setRows] = useState<CandidateRow[]>([]);
  const [checkedRows, setCheckedRows] = useState<Record<string, boolean>>({});
  const [results, setResults] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [partial, setPartial] = useState<string[]>([]);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [needsSearchRetry, setNeedsSearchRetry] = useState(false);
  const active = useRef<AbortController>();
  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    setRows([]); setCheckedRows({}); setPartial([]); setSaving(false);
    if (!api || !scope) {
      setLoading(false);
      return () => controller.abort();
    }
    const targets = scope.targets.map(target => ({ ...target, batchId: scope.batchId, revision: scope.revision }));
    setLoading(true);
    async function load() {
      const found: CandidateRow[] = [];
      const unavailable: string[] = [];
      // Only query tables from the verified confirmation; bound each read independently.
      for (let index = 0; index < targets.length && !controller.signal.aborted; index += 3) {
        const group = targets.slice(index, index + 3);
        const replies = await Promise.allSettled(group.map(async target => {
          const request = new AbortController();
          const cancel = () => request.abort();
          controller.signal.addEventListener('abort', cancel, { once: true });
          const timer = window.setTimeout(cancel, 20000);
          try {
            return await api!.registrationCandidates(target.batchId, target.revision, target.tableId, request.signal);
          } catch (reason) {
            if (request.signal.aborted && !controller.signal.aborted) throw new Error('후보 조회 시간이 초과됐어요.');
            throw reason;
          } finally {
            window.clearTimeout(timer);
            controller.signal.removeEventListener('abort', cancel);
          }
        }));
        replies.forEach((reply, offset) => {
          const target = group[offset];
          if (reply.status === 'fulfilled') found.push(...reply.value.map(candidate => ({
            key: keyFor(target, candidate), target, candidate,
          })));
          else unavailable.push(target.name + ': ' + (reply.reason instanceof Error ? reply.reason.message : '후보 확인 실패'));
        });
      }
      if (!controller.signal.aborted) {
        setRows(found); setPartial(unavailable); setLoading(false);
      }
    }
    void load();
    return () => { controller.abort(); active.current?.abort(); };
  }, [api, scope, refreshVersion]);

  const selected = rows.filter(row => !!checkedRows[row.key]);
  async function submit() {
    if (!api || !scope || loading || saving || disabled || !selected.length) return;
    const controller = new AbortController();
    active.current = controller;
    setSaving(true); setError(''); setResults([]);
    const groups = new Map<string, CandidateRow[]>();
    selected.forEach(row => {
      const key = JSON.stringify([row.target.batchId, row.target.revision, row.target.tableId]);
      groups.set(key, [...(groups.get(key) ?? []), row]);
    });
    const completed: string[] = [];
    const failures: string[] = [];
    try {
      for (const group of groups.values()) {
        if (controller.signal.aborted) return;
        const target = group[0].target;
        try {
          const value = await api.register(target.batchId, target.revision, target.tableId,
            group.map(row => ({ columnId: row.candidate.columnId, kind: 'standard_term' })), controller.signal);
          if (controller.signal.aborted) return;
          if (value.some(item => item.searchStatus === 'pending' || item.searchStatus === 'disabled')) setNeedsSearchRetry(true);
          completed.push(...value.map(item => item.label + ' · ' + statuses[item.status] +
            (item.searchStatus === 'indexed' ? ' · AI Search 적재 완료' :
             item.searchStatus === 'pending' || item.searchStatus === 'disabled' ? ' · AI Search 동기화 필요' : '')));
        } catch (reason) {
          if (controller.signal.aborted) return;
          failures.push(target.name + ': ' + (reason instanceof Error ? reason.message : '적재 실패'));
        }
      }
      if (!controller.signal.aborted) {
        setResults([...completed, ...failures]);
        // Re-read the exact confirmation after every submission, including partial failures.
        setRefreshVersion(version => version + 1);
      }
    } finally { if (!controller.signal.aborted) setSaving(false); }
  }

  async function retrySearch() {
    if (!api || !needsSearchRetry || loading || saving || disabled) return;
    const controller = new AbortController();
    active.current = controller;
    setSaving(true); setError('');
    try {
      const result = await api.syncProjectSearch(controller.signal);
      if (!controller.signal.aborted) {
        setNeedsSearchRetry(result.status !== 'ok');
        setResults(previous => [...previous, result.status === 'disabled' ? 'AI Search 동기화 설정이 필요해요.' :
          `AI Search 적재 응답 확인 ${result.indexed}/${result.total}건${result.status === 'ok' ? '' : ' · 나머지는 재시도해 주세요.'}`]);
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'AI Search 동기화 실패');
    } finally { if (!controller.signal.aborted) setSaving(false); }
  }

  const busy = loading || saving || disabled;
  return <details className="mt-fold" aria-label="맵스사전 신규 적재" open>
    <summary>맵스사전 신규 적재 <small>{customerName} · {!scope ? '0개' : loading ? '조회 중' : partial.length ? '일부 미확인 · ' + rows.length + '개' : rows.length + '개'}</small></summary>
    <div className="mt-actions" style={{ marginBottom: 10 }}>
      <button type="button" className="mt-btn primary" disabled={busy || !selected.length} onClick={() => void submit()}>
        {saving ? '처리 중…' : selected.length ? '선택한 ' + selected.length + '개 신규 적재' : '맵스사전 신규 적재'}
      </button>
    </div>
    {!api && <p className="mt-muted">맵스사전 API 연결을 확인해 주세요.</p>}
    {!scope && <p className="mt-muted">현재 타겟 설계를 확정하면 신규 적재 후보가 표시돼요.</p>}
    {scope && loading && <p className="mt-muted" role="status">확정 타겟에서 미등록 표준을 확인하고 있어요.</p>}
    {error && <p className="mt-banner error" role="alert">{error}</p>}
    {partial.length > 0 && <div role="alert" className="mt-banner error">
      {partial.map((message, index) => <p key={index}>{message}</p>)}
      <button type="button" className="mt-btn small" disabled={busy || !api} onClick={() => setRefreshVersion(version => version + 1)}>후보 조회 재시도</button>
    </div>}
    {results.length > 0 && <div role="status" className="mt-muted">{results.map((message, index) => <p key={index}>{message}</p>)}</div>}
    {needsSearchRetry && <div className="mt-actions">
      <span className="mt-muted">사전 등록은 완료됐어요. 검색 동기화만 다시 시도할 수 있어요.</span>
      <button type="button" className="mt-btn small" disabled={busy || !api} onClick={() => void retrySearch()}>검색 동기화 재시도</button>
    </div>}
    {!!scope && !loading && !!api && !partial.length && rows.length === 0 &&
      <p className="mt-muted">직접 추가하거나 AI 자율 추천으로 추가한 미등록 표준이 없어요.</p>}
    {rows.length > 0 && <div className="mt-tablewrap"><table className="mt-plain">
      <thead><tr><th>타겟 테이블</th><th>논리명 / 물리명</th><th>자료형</th><th>추가 출처</th><th>등록 구분</th></tr></thead>
      <tbody>{rows.map(({ key, target, candidate }) => <tr key={key}>
        <td><strong>{target.name}</strong><br /><code>{target.tableId}</code></td>
        <td>{candidate.label}<br /><code>{candidate.physicalName}</code></td>
        <td>{candidate.dataType}</td>
        <td>{candidate.origin === 'manual' ? '직접 행 추가' : 'AI 자율 추천'}</td>
        <td><label>
          <input type="checkbox" aria-label={target.name + ' ' + candidate.label + ' 표준용어 등록'}
            checked={!!checkedRows[key]} disabled={busy}
            onChange={event => { const checked = event.target.checked; setCheckedRows(current => ({ ...current, [key]: checked })); }} />{' 표준용어'}
        </label></td>
      </tr>)}</tbody>
    </table></div>}
  </details>;
}
