// 2026-11-30(월) [에이전트 이미지를 빙하 스케치 이미지로 바꿔 달라는 요청]으로 에이전트 로고 · 아바타를 이미지 마크로 수정
// 2026-11-22(일) [용어를 한글 "타겟"으로 통일하려고] 화면 문구의 "Target 테이블"을 "타겟 테이블"로 수정
import { AgentIcon, AgentMark } from '../aiLocal/AgentIcons';
import '../aiLocal/aiAgent.css';
import { useEffect, useId, useRef, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DirectSourceCsvResult, DirectCsvAnswer } from '../../data/directSourceCsv';

type Turn = { question: string; answer: DirectCsvAnswer };

export function DirectCsvAssistantPanel({ result, focus, onChoose }: { result: DirectSourceCsvResult; focus?: { sourceId: string; candidateId?: string }; onChoose?: (sourceId: string, candidateId: string) => void }) {
  const ask = useDataProvider().directCsvAssistant;
  const id = useId();
  const [sourceId, setSourceId] = useState(result.standardization[0]?.id ?? '');
  const [candidateId, setCandidateId] = useState('');
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const controllerRef = useRef<AbortController | null>(null);
  const column = result.standardization.find(row => row.id === sourceId);
  useEffect(() => () => controllerRef.current?.abort(), []);
  useEffect(() => {
    if (!focus || !result.standardization.some(row => row.id === focus.sourceId)) return;
    setSourceId(focus.sourceId);
    setCandidateId(focus.candidateId ?? '');
  }, [focus, result.standardization]);

  async function submit() {
    if (!ask || !column || controllerRef.current || !question.trim()) return;
    const text = question.trim();
    const controller = new AbortController();
    controllerRef.current = controller;
    setPending(true);
    setError('');
    try {
      const answer = await ask(result, column.id, candidateId || null, text, controller.signal);
      if (!controller.signal.aborted) {
        setTurns(previous => [...previous.slice(-9), { question: text, answer }]);
        setQuestion('');
      }
    } catch (error) {
      if (!controller.signal.aborted)
        setError(error instanceof Error ? error.message : '답변을 받지 못했어요.');
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setPending(false);
      }
    }
  }

  return <aside className={`maps-agent-panel${expanded ? ' maps-dev-agent-expanded' : ''}`} aria-label="AI Agent 검증 도우미">
    <header className="maps-agent-header">
      <span className="maps-agent-logo"><AgentMark size={27} /></span>
      <div className="maps-agent-header-title"><strong>AI Agent</strong><span>서버 근거 기반 응답</span></div>
      <button type="button" className="maps-agent-tool" aria-expanded={historyOpen} onClick={() => setHistoryOpen(v => !v)}>
        <AgentIcon name="history" /><span>기록</span></button>
      <button type="button" className="maps-agent-tool" disabled={pending} onClick={() => { setTurns([]); setError(''); }}>
        <AgentIcon name="newChat" /><span>새 채팅</span></button>
      <button type="button" className="maps-agent-tool icon-only" aria-label={expanded ? '작게 보기' : '크게 보기'}
        onClick={() => setExpanded(v => !v)}><AgentIcon name={expanded ? 'collapse' : 'expand'} /></button>
    </header>
    <div className="maps-agent-context"><span>참조</span><span className="maps-agent-badge">
      <AgentIcon name="database" size={13} />CSV Source · 컬럼 {result.standardization.length}개</span>
      <span className="maps-agent-badge">{result.references.public}</span></div>
    {historyOpen && <div className="maps-agent-history-panel" role="dialog" aria-label="대화 기록">
      <p>{turns.length ? turns.map(turn => turn.question).join(' · ') : '아직 대화가 없어요.'}</p></div>}
    <div className="maps-agent-body">
    {!ask && <p role="status">이 환경에서는 질문 API를 사용할 수 없어요.</p>}
    <label htmlFor={id + '-source'}>질문할 Source 컬럼</label>{' '}
    <select id={id + '-source'} value={sourceId} disabled={pending} onChange={event => {
      setSourceId(event.target.value);
      setCandidateId('');
      setError('');
    }}>
      {result.standardization.map(row => <option key={row.id} value={row.id}>{row.sourceName}</option>)}
    </select>
    <p>
      <label htmlFor={id + '-candidate'}>질문할 표준 후보</label>{' '}
      <select id={id + '-candidate'} value={candidateId} disabled={pending} onChange={event => setCandidateId(event.target.value)}>
        <option value="">{column?.candidates.length ? '후보 선택 안 함' : '표준 후보 없음'}</option>
        {column?.candidates.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.logicalName}</option>)}
      </select>
    </p>
    {!turns.length && <div className="maps-agent-greeting"><h2>어떤 타겟 테이블을 만들까요?</h2>
      <p>현재 CSV의 서버 표준화 후보를 선택해 근거를 물어보세요.</p></div>}
    {column?.candidates.length ? <div className="maps-agent-term-chips"><strong>추천 용어</strong><div>
      {column.candidates.slice(0, 6).map(candidate => <button key={candidate.id} type="button" disabled={pending}
        onClick={() => setCandidateId(candidate.id)}>{candidate.logicalName}</button>)}
      {candidateId && onChoose && <button type="button" onClick={() => onChoose(column.id, candidateId)}>Target 초안에 선택</button>}
    </div></div> : null}
    <ol aria-label="질문과 답변" aria-live="polite">
      {turns.map((turn, index) => <li key={index} className="maps-dev-agent-exchange">
        <div className="maps-agent-turn user"><p>{turn.question}</p></div>
        <div className="maps-agent-turn assistant">
          <span className="maps-agent-avatar" aria-hidden="true"><AgentMark size={26} /></span>
          <div className="maps-agent-turn-body">
            <div className="maps-agent-answer">{turn.answer.answer}</div>
            {turn.answer.modelUsed && <small>Azure OpenAI 생성 설명 · 승인 아님</small>}
            {turn.answer.evidence.length > 0 && <ul aria-label="답변 근거">
              {turn.answer.evidence.map((item, itemIndex) =>
                <li key={itemIndex}>{item.detail}{item.version && ` · ${item.version}`}</li>)}
            </ul>}
            <small>공공표준 판본 · {turn.answer.referenceVersion}</small>
          </div>
        </div>
      </li>)}
    </ol>
    {pending && <p role="status">검증 결과의 근거를 확인하고 있어요.</p>}
    {error && <p role="alert">{error}</p>}
    </div>
    <form className="maps-agent-composer" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <label htmlFor={id + '-question'} className="maps-agent-screenreader">질문 입력</label>
      <textarea id={id + '-question'} rows={2} value={question} maxLength={240} disabled={pending || !ask}
        onChange={event => setQuestion(event.target.value)} placeholder="예: 이 표준 후보를 추천한 근거는?" />
      <div className="maps-agent-composer-footer"><div><span>서버 근거 · LLM 미사용</span></div>
        <button type="submit" className="maps-agent-send" aria-label="질문 보내기" disabled={pending || !ask || !question.trim()}>
          <AgentIcon name="send" size={17} />
        </button>
      </div>
    </form>
  </aside>;
}
