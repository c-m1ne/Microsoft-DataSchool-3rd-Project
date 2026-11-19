import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { AgentSplitLayout } from '../../components/AgentSplitLayout';
import { useDataProvider } from '../../data/DataProviderContext';
import type { PublicAnswer, PublicReference } from '../../data/publicStandards';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';
import './publicStandards.css';

export function PublicStandardsPage() {
  const api = useDataProvider().publicStandards;
  const { session } = useSession();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PublicReference[] | null>(null);
  const [answer, setAnswer] = useState<PublicAnswer | null>(null);
  const [pending, setPending] = useState<'search' | 'explain' | null>(null);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  if (session?.role !== 'admin' && session?.role !== 'viewer') return <Navigate to={ROUTES.dataRegistration} replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!api || pending) return;
    const button = (event.nativeEvent as SubmitEvent).submitter;
    const action = button?.getAttribute('value') === 'explain' ? 'explain' : 'search';
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setPending(action);
    setError('');
    setAnswer(null);
    setResults(null);
    const text = query.trim();
    try {
      if (action === 'explain') {
        const result = await api.explain(text, controller.signal);
        if (!controller.signal.aborted) {
          setResults(result.sources);
          setAnswer(result);
        }
      } else {
        const entries = await api.search(text, controller.signal);
        if (!controller.signal.aborted) setResults(entries);
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error && err.name !== 'TypeError' ? err.message : '서버에 연결하지 못했어요.');
    } finally {
      if (!controller.signal.aborted) setPending(null);
    }
  }

  function clear() {
    request.current?.abort();
    setQuery('');
    setResults(null);
    setAnswer(null);
    setError('');
    setPending(null);
  }

  return <main className="maps-public-standards">
    <nav aria-label="AI 화면"><Link to={ROUTES.aiMapping}>Source–Target 매핑</Link></nav>
    <h1>표준사전</h1>
    {!api && <p role="status">표준사전 API 연결을 준비 중이에요.</p>}
    <AgentSplitLayout storageKey="dictionary" defaultAgentWidth={360} agent={
      <aside className="maps-public-card" aria-label="AI Agent">
        <h2>AI Agent</h2>
        {pending === 'explain' && <p role="status">공개 표준 용어를 확인하고 있어요.</p>}
        {answer?.text && <>
          <p className="maps-public-answer">{answer.text}</p>
          <h3>참고 용어</h3>
          <ul>{answer.sources.map(source => <li key={source.id}><a href={'#dict-' + source.id}>{source.label}</a></li>)}</ul>
        </>}
        {answer && !answer.text && <p>설명할 공개 표준 용어를 찾지 못했어요.</p>}
        {!answer && pending !== 'explain' && <p>공개 표준 용어를 검색하거나 AI 설명을 요청할 수 있어요.</p>}
      </aside>
    }>
      <section className="maps-public-card" aria-label="공개 표준 검색">
        <form className="maps-public-form" onSubmit={event => void submit(event)}>
          <label htmlFor="public-dictionary-query">용어 검색</label>
          <input id="public-dictionary-query" value={query} onChange={event => setQuery(event.target.value)}
            maxLength={120} placeholder="명칭, 약어, 정의" disabled={!!pending || !api} />
          <div className="maps-public-actions">
            <button className="maps-public-primary" disabled={!!pending || !api}>검색</button>
            <button value="explain" disabled={!!pending || !query.trim() || !api}>AI 설명</button>
            {(pending || results || error) && <button type="button" onClick={clear}>{pending ? '취소' : '초기화'}</button>}
          </div>
        </form>
        {error && <p role="alert">{error}</p>}
        {pending === 'search' && <p role="status">표준사전을 검색하고 있어요.</p>}
        {results?.length === 0 && <p role="status">일치하는 공개 표준 용어가 없어요.</p>}
        {!!results?.length && <dl className="maps-public-results">{results.map(entry => <div key={entry.id} id={'dict-' + entry.id}>
          <dt>{entry.label}</dt>
          <dd>{entry.definition}</dd>
          {!!entry.aliases.length && <dd className="maps-public-meta">{entry.aliases.join(' · ')}</dd>}
          <dd className="maps-public-meta">{entry.version}</dd>
        </div>)}</dl>}
      </section>
    </AgentSplitLayout>
  </main>;
}
