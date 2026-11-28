// 2026-11-27(금) [표준사전 화면을 우리 UI 규칙(결정 이력과 같은 틀 · 애플 스타일 · 3가지 모드)에 맞춰 달라는 요청]으로 화면 구조와 스타일을 수정 (조회 · 설명 동작은 그대로)
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { AgentSplitLayout } from '../../components/AgentSplitLayout';
import { useDataProvider } from '../../data/DataProviderContext';
import type { SnapshotAnswer, SnapshotPage, SnapshotTerm } from '../../data/publicTermSnapshot';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';
import { PaneFrame, SidePane, type PaneItem } from '../../layout/SidePane';
import './publicStandards.css';

const categories = ['표준용어', '표준단어', '표준도메인', '표준코드', '프로젝트표준'];
const CATEGORY_ICON: Record<string, [string, string]> = {
  표준용어: ['M5 4h14v16H5z', 'M9 9h6 M9 13h6'],
  표준단어: ['M4 7V5h16v2', 'M12 5v14 M9 19h6'],
  표준도메인: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5'],
  표준코드: ['M9 8l-4 4 4 4 M15 8l4 4-4 4', 'M13 6l-2 12'],
  프로젝트표준: ['M4 6h16v12H4z', 'M4 10h16'],
};

export function PublicTermSnapshotPage() {
  const { session } = useSession();
  const api = useDataProvider().publicTermSnapshot;
  const [category, setCategory] = useState(categories[0]);
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [page, setPage] = useState<SnapshotPage>();
  const [selected, setSelected] = useState<SnapshotTerm>();
  const [answers, setAnswers] = useState<Array<{ kind: string; reply: SnapshotAnswer }>>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);
  if (session?.role !== 'admin' && session?.role !== 'viewer') return <Navigate to={ROUTES.dataRegistration} replace />;

  function clear() {
    request.current?.abort();
    setPending(false);
    setError('');
    setSelected(undefined);
    setAnswers([]);
    setPage(undefined);
  }

  async function execute(operation: (signal: AbortSignal) => Promise<void>) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError('');
    try { await operation(controller.signal); }
    catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '서버에 연결하지 못했어요.'); }
    finally { if (request.current === controller) setPending(false); }
  }

  async function search(text: string, number: number) {
    if (!api) return;
    setSelected(undefined);
    setAnswers([]);
    setPage(undefined);
    setSubmitted(text);
    await execute(async signal => {
      const data = await api.search(text, number, signal);
      if (!signal.aborted && data.source === 'server_snapshot') setPage(data);
    });
  }

  async function ask(kind: 'overview' | 'scope') {
    if (!api || !selected || !page) return;
    await execute(async signal => {
      const reply = await api.explain(selected.id, kind, signal);
      if (!signal.aborted && reply.modelUsed === false && reply.term.id === selected.id && reply.version === page.version)
        setAnswers(current => [...current.slice(-9), { kind, reply }]);
    });
  }

  const paneItems: PaneItem[] = categories.map(label => ({
    key: label, label, icon: CATEGORY_ICON[label], active: category === label,
    onClick: () => { clear(); setCategory(label); },
  }));

  return <PaneFrame pane={<SidePane title="사전 종류" items={paneItems} />} title="맵스사전"
    sub="서버에 있는 공공표준을 조회해요. Azure 실시간 사전과 프로젝트표준은 아직 연결되지 않았어요."
    actions={<button type="button" className="dict-btn" disabled={!api || pending || category !== categories[0]} onClick={() => void search(query.trim(), 1)}>새로 조회</button>}>
    {/* 2026-11-27(금) [이동 버튼 이름 · 라운딩 · 위치 변경 요청]으로 표준사전 버튼을 없애고 타겟 설계 · AI 매핑 이동 버튼을 오른쪽에 묶어서 표시 */}
    <nav className="dict-nav" aria-label="AI 화면">
      <div className="dict-links">
        <Link to={ROUTES.aiTargetPreview}>타겟 설계로 이동하기</Link>
        <Link to={ROUTES.aiMapping}>AI 매핑으로 이동하기</Link>
      </div>
    </nav>
    <AgentSplitLayout storageKey="dictionary" defaultAgentWidth={360} agent={<aside className="dict-agent" aria-label="AI Agent">
      <h2>AI Agent · 사전 근거 도우미</h2>
      <p className="dict-sub">서버에 있는 선택 용어를 설명해요. LLM은 쓰지 않아요.</p>
      {selected && <p className="dict-picked"><strong>{selected.label}</strong><span>{page?.version}</span></p>}
      <div className="dict-actions">
        <button type="button" className="dict-btn small" disabled={!selected || pending} onClick={() => void ask('overview')}>선택 용어 설명</button>
        <button type="button" className="dict-btn small" disabled={!answers.length || pending} onClick={() => void ask('scope')}>범위 후속 질문</button>
      </div>
      {!!answers.length && <ol className="dict-turns" aria-label="사전 대화">{answers.map(({ kind, reply }, i) =>
        <li key={i}><strong>{kind === 'overview' ? '용어 설명' : '범위 후속 질문'}</strong><p>{reply.text}</p><small>{reply.version}</small></li>)}</ol>}
    </aside>}>
      <section className="dict-panel" aria-label="공개 표준 검색">
        <h2>{category} 조회</h2>
        {category !== categories[0] ? <p className="dict-note" role="status">{category} 서버 사전이 아직 연결되지 않았어요.</p> : <>
          <form className="dict-form" onSubmit={event => { event.preventDefault(); void search(query.trim(), 1); }}>
            <label className="dict-sr" htmlFor="snapshot-term-query">용어 검색</label>
            <div className="dict-field">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
              <input id="snapshot-term-query" className="dict-input" value={query} maxLength={120} onChange={event => setQuery(event.target.value)} placeholder="용어 또는 별칭" />
            </div>
            <button className="dict-btn primary" disabled={!api || pending}>검색</button>
            <button type="button" className="dict-btn" onClick={() => { clear(); setQuery(''); }}>초기화</button>
          </form>
          {!api && <p className="dict-note" role="status">맵스사전 API 연결을 확인해 주세요.</p>}
          {pending && <p className="dict-note" role="status">서버 근거를 확인하고 있어요.</p>}
          {error && <p className="dict-note err" role="alert">{error}</p>}
          {page && <><p className="dict-meta" role="status">{page.total.toLocaleString()}건 · {page.catalog} · {page.version}</p>
            {!page.terms.length ? <p className="dict-empty">일치하는 공개 표준용어가 없어요.</p> : <div className="dict-table-wrap"><table className="dict-table">
              <thead><tr><th>표준용어</th><th>별칭</th><th>출처</th></tr></thead>
              <tbody>{page.terms.map(term => <tr key={term.id} className={selected?.id === term.id ? 'on' : undefined}><td><button type="button" className="dict-term" aria-pressed={selected?.id === term.id}
                onClick={() => { setSelected(term); setAnswers([]); }}>{term.label}</button></td>
                <td>{term.aliases.join(', ') || '—'}</td><td>서버 공공표준</td></tr>)}</tbody>
            </table></div>}
            <div className="dict-pager" aria-label="검색 페이지">
              <button type="button" className="dict-btn small" disabled={page.page <= 1 || pending} onClick={() => void search(submitted, page.page - 1)}>이전</button>
              <button type="button" className="dict-btn small" disabled={page.page * page.pageSize >= page.total || pending} onClick={() => void search(submitted, page.page + 1)}>다음</button>
            </div>
          </>}
        </>}
      </section>
    </AgentSplitLayout>
  </PaneFrame>;
}
