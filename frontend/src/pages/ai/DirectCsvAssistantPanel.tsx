import { useEffect, useId, useRef, useState } from 'react';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DirectSourceCsvResult, DirectCsvAnswer } from '../../data/directSourceCsv';

type Turn = { question: string; answer: DirectCsvAnswer };

export function DirectCsvAssistantPanel({ result, focus }: { result: DirectSourceCsvResult; focus?: { sourceId: string; candidateId?: string } }) {
  const ask = useDataProvider().directCsvAssistant;
  const id = useId();
  const [sourceId, setSourceId] = useState(result.standardization[0]?.id ?? '');
  const [candidateId, setCandidateId] = useState('');
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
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

  return <aside className="air-notice maps-target-agent" aria-label="AI Agent 검증 도우미">
    <h2>AI Agent · 근거 도우미</h2>
    <p>규칙·사전 기반 · LLM 미사용. 선택한 결과의 근거, 매핑, 변환 및 판본을 설명합니다.</p>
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
    <ol aria-label="질문과 답변" aria-live="polite">
      {turns.map((turn, index) => <li key={index}>
        <p><strong>질문</strong> {turn.question}</p>
        <p><strong>답변</strong> {turn.answer.answer}</p>
        {turn.answer.evidence.length > 0 && <ul aria-label="답변 근거">
          {turn.answer.evidence.map((item, itemIndex) =>
            <li key={itemIndex}>{item.detail}{item.version && ` · ${item.version}`}</li>)}
        </ul>}
        <small>공공표준 판본 · {turn.answer.referenceVersion}</small>
      </li>)}
    </ol>
    {pending && <p role="status">검증 결과의 근거를 확인하고 있어요.</p>}
    {error && <p role="alert">{error}</p>}
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <label htmlFor={id + '-question'}>질문 입력</label>
      <input id={id + '-question'} value={question} maxLength={240} disabled={pending || !ask}
        onChange={event => setQuestion(event.target.value)} placeholder="예: 이 표준 후보를 추천한 근거는?" />
      <button type="submit" disabled={pending || !ask || !question.trim()}>질문 보내기</button>
      {turns.length > 0 && <button type="button" disabled={pending} onClick={() => { setTurns([]); setError(''); }}>대화 지우기</button>}
    </form>
  </aside>;
}
