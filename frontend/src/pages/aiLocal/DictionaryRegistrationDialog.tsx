import { useEffect, useRef, useState } from 'react';
import type { createPublicTermSnapshotApi, DictionaryCandidate, DictionaryKind, DictionaryRegistration } from '../../data/publicTermSnapshot';
import type { CustomerTargetRow } from '../../data/targetConfirm';

const statuses: Record<DictionaryRegistration['status'], string> = {
  registered: '적재 완료', existing_public: '공공표준에 존재', existing_project: '이미 등록됨', conflict: '동일 고객사 표준과 충돌',
};

export function DictionaryRegistrationDialog({ api, row, onClose }: {
  api: ReturnType<typeof createPublicTermSnapshotApi>; row: CustomerTargetRow; onClose: () => void;
}) {
  const [candidates, setCandidates] = useState<DictionaryCandidate[]>([]);
  const [choices, setChoices] = useState<Record<string, DictionaryKind | ''>>({});
  const [results, setResults] = useState<DictionaryRegistration[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController>();
  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    setLoading(true); setError(''); setCandidates([]); setChoices({}); setResults([]);
    api.registrationCandidates(row.batchId, row.revision, row.tableId, controller.signal)
      .then(value => { if (!controller.signal.aborted) setCandidates(value); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '신규 표준 후보를 확인하지 못했어요.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { active.current?.abort(); };
  }, [api, row.batchId, row.revision, row.tableId]);

  const selections = candidates.flatMap(candidate => {
    const kind = choices[candidate.columnId];
    return kind ? [{ columnId: candidate.columnId, kind }] : [];
  });

  async function submit() {
    if (loading || saving || selections.length === 0) return;
    const controller = new AbortController();
    active.current = controller;
    setSaving(true); setError('');
    try {
      const value = await api.register(row.batchId, row.revision, row.tableId, selections, controller.signal);
      if (!controller.signal.aborted) {
        setResults(value);
        setChoices({});
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '맵스사전 적재에 실패했어요.');
    } finally { if (!controller.signal.aborted) setSaving(false); }
  }

  return <div className="mt-modal-overlay" role="presentation" onMouseDown={() => { if (!saving) onClose(); }}>
    <section className="mt-modal" role="dialog" aria-modal="true" aria-labelledby="maps-dictionary-registration-title"
      onMouseDown={event => event.stopPropagation()} onKeyDown={event => { if (event.key === 'Escape' && !saving) onClose(); }}>
      <h2 id="maps-dictionary-registration-title">맵스사전 신규 적재</h2>
      <p><strong>{row.name}</strong> · {row.tableId}</p>
      <p className="mt-muted">확정 타겟의 미등록 컬럼 중 재사용할 표준을 선택하세요. 단어는 독립적인 표준단어인 경우에만 등록하세요. 원본 행은 저장하지 않아요.</p>
      {loading && <p role="status">확정 타겟의 신규 표준 후보를 조회하고 있어요.</p>}
      {error && <p className="mt-banner error" role="alert">{error}</p>}
      {!loading && !error && candidates.length === 0 && <p role="status">적재할 신규 표준 후보가 없어요.</p>}
      {candidates.length > 0 && <div className="mt-tablewrap"><table className="mt-plain">
        <thead><tr><th>논리명 / 물리명</th><th>자료형</th><th>등록 구분</th></tr></thead>
        <tbody>{candidates.map(candidate => <tr key={candidate.columnId}>
          <td>{candidate.label}<br /><code>{candidate.physicalName}</code>
            {results.find(item => item.columnId === candidate.columnId) && <div className="mt-muted">
              {statuses[results.find(item => item.columnId === candidate.columnId)!.status]}</div>}</td>
          <td>{candidate.dataType}</td>
          <td><select aria-label={candidate.label + ' 등록 구분'} value={choices[candidate.columnId] || ''}
            disabled={saving} onChange={event => setChoices(current => ({ ...current, [candidate.columnId]: event.target.value as DictionaryKind | '' }))}>
            <option value="">등록 안 함</option><option value="standard_term">표준용어</option><option value="standard_word">표준단어</option>
          </select></td>
        </tr>)}</tbody>
      </table></div>}
      {results.length > 0 && <p role="status">적재 완료 {results.filter(item => item.status === 'registered').length}건 · 기존 표준 및 충돌 {results.filter(item => item.status !== 'registered').length}건</p>}
      <div className="mt-modal-actions">
        <button type="button" className="mt-btn" autoFocus disabled={saving} onClick={onClose}>닫기</button>
        <button type="button" className="mt-btn primary" disabled={loading || saving || selections.length === 0}
          onClick={() => void submit()}>{saving ? '적재 중…' : '선택한 ' + selections.length + '개 신규 적재'}</button>
      </div>
    </section>
  </div>;
}
