import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { AgentSplitLayout } from '../../components/AgentSplitLayout';
import { useDataProvider } from '../../data/DataProviderContext';
import type { PublicAnswer, PublicFollowUp, PublicReference } from '../../data/publicStandards';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';
import './publicStandards.css';

type AgentTurn = { question: string; answer: PublicAnswer };
const followUps: Record<PublicFollowUp, string> = {
  summarize: '앞에서 다룬 용어의 핵심을 요약해 줘',
  compare: '앞에서 다룬 용어의 차이와 범위를 설명해 줘',
};

export function PublicStandardsPage() {
  const api = useDataProvider().publicStandards;
  const { session } = useSession();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PublicReference[] | null>(null);
  const [turns, setTurns] = useState<AgentTurn[]>([]);
  const [pending, setPending] = useState<'search' | 'explain' | 'follow-up' | null>(null);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  const latestAnswer = turns[turns.length - 1]?.answer;
  const canFollowUp = Boolean(latestAnswer?.text && latestAnswer.sources.length);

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
    setTurns([]);
    setResults(null);
    const text = query.trim();
    try {
      if (action === 'explain') {
        const result = await api.explain(text, controller.signal);
        if (!controller.signal.aborted) {
          setResults(result.sources);
          setTurns([{ question: text, answer: result }]);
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

  async function askFollowUp(kind: PublicFollowUp) {
    if (!api || pending || !latestAnswer?.text || !latestAnswer.sources.length) return;
    const controller = new AbortController();
    request.current = controller;
    setPending('follow-up');
    setError('');
    try {
      const result = await api.followUp(kind, latestAnswer.sources, controller.signal);
      if (!controller.signal.aborted)
        setTurns(previous => [...previous, { question: followUps[kind], answer: result }]);
    } catch (err) {
      if (!controller.signal.aborted)
        setError(err instanceof Error && err.name !== 'TypeError' ? err.message : '서버에 연결하지 못했어요.');
    } finally {
      if (!controller.signal.aborted) setPending(null);
    }
  }

  function clear() {
    request.current?.abort();
    setQuery('');
    setResults(null);
    setTurns([]);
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
        <p className="maps-public-meta">AI 설명으로 대화를 시작하고, 같은 공개 용어에 대한 후속 질문을 선택할 수 있어요.</p>
        {turns.length > 0 && <ol className="maps-public-turns" aria-label="대화">
          {turns.map(({ question, answer }, index) => <li key={index}>
            <p className="maps-public-question"><strong>{index === 0 ? '설명 요청' : '후속 질문'}</strong> {question}</p>
            {answer.text ? <>
              <p className="maps-public-answer">{answer.text}</p>
              <p className="maps-public-meta">참고 용어 · {answer.sources.map(source => source.label).join(', ')}</p>
            </> : <p>{index === 0 ? '설명할 공개 표준 용어를 찾지 못했어요.'
              : '앞 질문의 공개 용어 판본을 확인할 수 없어요. AI 설명을 다시 요청해 주세요.'}</p>}
          </li>)}
        </ol>}
        {(pending === 'explain' || pending === 'follow-up') && <p role="status">공개 표준 용어를 바탕으로 답변을 준비하고 있어요.</p>}
        {canFollowUp && <div className="maps-public-actions maps-public-follow-up" aria-label="공개 용어 후속 질문">
          <button type="button" disabled={!!pending || !api} onClick={() => void askFollowUp('summarize')}>핵심 요약</button>
          <button type="button" disabled={!!pending || !api} onClick={() => void askFollowUp('compare')}>차이와 범위</button>
        </div>}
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
