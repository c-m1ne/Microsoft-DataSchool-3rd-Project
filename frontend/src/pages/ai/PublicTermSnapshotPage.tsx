import { useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { AgentSplitLayout } from '../../components/AgentSplitLayout';
import { useDataProvider } from '../../data/DataProviderContext';
import type { SnapshotAnswer, SnapshotPage, SnapshotTerm } from '../../data/publicTermSnapshot';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';
import './publicStandards.css';
import './aiReview.css';

const categories = ['표준용어', '표준단어', '표준도메인', '표준코드', '프로젝트표준'];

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

  return <main className="ai-review maps-public-standards">
    <div className="ai-heading"><div><p>AI 추천과 검토</p><h1>표준사전</h1></div>
      <button type="button" disabled={!api || pending || category !== categories[0]} onClick={() => void search(query.trim(), 1)}>새로 조회</button>
    </div>
    <nav className="ai-tabs" aria-label="AI 화면">
      <Link to={ROUTES.aiTargetPreview}>타겟 설계</Link><Link to={ROUTES.publicTermSnapshot} aria-current="page">표준사전</Link>
      <Link to={ROUTES.aiMapping}>Source–Target 매핑</Link>
    </nav>
    <p>서버 공공표준 스냅샷 · 조회용. Azure 실시간 사전과 프로젝트표준은 이 화면에서 미연결 상태입니다.</p>
    <AgentSplitLayout storageKey="dictionary" defaultAgentWidth={360} agent={<aside className="maps-public-card" aria-label="AI Agent">
      <h2>AI Agent · 사전 근거 도우미</h2>
      <p className="maps-public-meta">서버에 있는 선택 용어를 설명합니다. LLM 미사용.</p>
      {selected && <p><strong>{selected.label}</strong> · {page?.version}</p>}
      <div className="maps-public-actions">
        <button type="button" disabled={!selected || pending} onClick={() => void ask('overview')}>선택 용어 설명</button>
        <button type="button" disabled={!answers.length || pending} onClick={() => void ask('scope')}>범위 후속 질문</button>
      </div>
      {!!answers.length && <ol className="maps-public-turns" aria-label="사전 대화">{answers.map(({ kind, reply }, i) =>
        <li key={i}><strong>{kind === 'overview' ? '용어 설명' : '범위 후속 질문'}</strong><p>{reply.text}</p><small>{reply.version}</small></li>)}</ol>}
    </aside>}>
      <section className="ai-panel" aria-label="공개 표준 검색">
        <h2>사전 조회</h2>
        <div className="ai-actions">
          <select aria-label="사전 종류" value={category} onChange={event => { clear(); setCategory(event.target.value); }}>
            {categories.map(label => <option key={label}>{label}</option>)}
          </select>
        </div>
        {category !== categories[0] ? <p role="status">{category} 서버 사전이 아직 연결되지 않았어요.</p> : <>
          <form className="maps-public-form" onSubmit={event => { event.preventDefault(); void search(query.trim(), 1); }}>
            <label htmlFor="snapshot-term-query">용어 검색</label>
            <input id="snapshot-term-query" value={query} maxLength={120} onChange={event => setQuery(event.target.value)} placeholder="용어 또는 별칭" />
            <div className="maps-public-actions">
              <button className="maps-public-primary" disabled={!api || pending}>검색</button>
              <button type="button" onClick={() => { clear(); setQuery(''); }}>초기화</button>
            </div>
          </form>
          {!api && <p role="status">표준사전 API 연결을 확인해 주세요.</p>}
          {pending && <p role="status">서버 근거를 확인하고 있어요.</p>}
          {error && <p role="alert">{error}</p>}
          {page && <><p role="status">{page.total.toLocaleString()}건 · {page.catalog} · {page.version}</p>
            {!page.terms.length && <p>일치하는 공개 표준용어가 없어요.</p>}
            <div className="ai-scroll"><table>
              <thead><tr><th>표준용어</th><th>별칭</th><th>출처</th></tr></thead>
              <tbody>{page.terms.map(term => <tr key={term.id}><td><button type="button" aria-pressed={selected?.id === term.id}
                onClick={() => { setSelected(term); setAnswers([]); }}>{term.label}</button></td>
                <td>{term.aliases.join(', ') || '—'}</td><td>서버 공공표준</td></tr>)}</tbody>
            </table></div>
            <div className="maps-public-actions" aria-label="검색 페이지">
              <button type="button" disabled={page.page <= 1 || pending} onClick={() => void search(submitted, page.page - 1)}>이전</button>
              <button type="button" disabled={page.page * page.pageSize >= page.total || pending} onClick={() => void search(submitted, page.page + 1)}>다음</button>
            </div>
          </>}
        </>}
      </section>
    </AgentSplitLayout>
  </main>;
}
