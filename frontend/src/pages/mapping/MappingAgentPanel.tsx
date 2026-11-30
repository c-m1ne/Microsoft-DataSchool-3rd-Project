// 2026-11-30(월) [에이전트 이미지를 빙하 스케치 이미지로 바꿔 달라는 요청]으로 에이전트 로고 · 아바타를 이미지 마크로 수정
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { MappingTable, MappingTarget } from '../../data/types';
import { useDevAiFlow } from '../aiLocal/DevAiFlow';
import { useDataProvider } from '../../data/DataProviderContext';
import type { MappingAiSuggestion, MappingAiSuggestions } from '../../data/directSourceCsv';
import { AgentIcon, AgentMark } from '../aiLocal/AgentIcons';
import { prepareAgentQuestion, maskAgentText } from '../aiLocal/agentPrivacy.mjs';
import { parseMappingAnswer, type MappingAnswerSpan } from './mappingAnswerFormatting';
import '../aiLocal/aiAgent.css';

type Phase = 'idle' | 'running' | 'result' | 'stopped';
type Command = 'mapping' | 'evidence' | 'distribution' | 'code' | 'review';
let mappingTurnSeq = 0;
const mappingTurnId = () => `mturn-${Date.now().toString(36)}-${++mappingTurnSeq}`;

const COMMANDS: Array<{ token: string; title: string; detail: string; value: Command }> = [
  { token: '/매핑', title: 'Source–Target 후보 확인', detail: '선택 컬럼의 연결 관계', value: 'mapping' },
  { token: '/근거', title: '매핑 근거 살펴보기', detail: '현재 제공된 근거와 미검증 사항', value: 'evidence' },
  { token: '/값분포', title: '값 분포 확인', detail: '실제 프로파일 미연결 안내', value: 'distribution' },
  { token: '/코드', title: '상태 코드 후보', detail: '서버가 반환한 변환 근거', value: 'code' },
  { token: '/검토목록', title: '보류 컬럼 목록', detail: '담당자 확인이 필요한 후보', value: 'review' },
];
function renderMappingSpans(spans: MappingAnswerSpan[]): ReactNode[] {
  return spans.map((span, index) => span.kind === 'strong'
    ? <strong key={index}>{span.text}</strong>
    : span.kind === 'code' ? <code key={index}>{span.text}</code>
      : <Fragment key={index}>{span.text}</Fragment>);
}

/** Render a restricted Markdown subset as escaped React text, never raw HTML. */
function MappingAssistantAnswer({ text }: { text: string }) {
  return <div className="maps-mapping-markdown">
    {parseMappingAnswer(text).map((block, index) => block.kind === 'list'
      ? <ul key={index}>{block.lines.map((line, lineIndex) =>
          <li key={lineIndex}>{renderMappingSpans(line)}</li>)}</ul>
      : <p key={index} className={block.kind === 'heading' ? 'maps-mapping-answer-heading' : undefined}>
          {block.lines.map((line, lineIndex) => <Fragment key={lineIndex}>
            {lineIndex > 0 && <br />}{renderMappingSpans(line)}
          </Fragment>)}
        </p>)}
  </div>;
}

/** Claude-style conversational mapping preview, without approval or persistence API calls. */
export function MappingAgentPanel({ table, focusId, canReview, onApplySuggestion, onClose }: {
  table: MappingTable;
  focusId: string | null;
  canReview: boolean;
  onApplySuggestion: (suggestion: MappingAiSuggestion) => void;
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState(table.targets[0]?.id ?? '');
  const [input, setInput] = useState('');
  // 2026-11-17 대화는 현재 CSV 세션의 기록에 쌓인다: 새 채팅을 눌러도 이전 대화는 기록에 남는다.
  const flow = useDevAiFlow();
  const provider = useDataProvider();
  const [aiResults, setAiResults] = useState<MappingAiSuggestions | null>(null);
  const [aiError, setAiError] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const aiRequest = useRef<AbortController>();
  const chat = flow.activeChat('mapping');
  const messages = chat?.turns ?? [];
  const history = flow.chats.filter(item => item.scope === 'mapping');

  const [phase, setPhase] = useState<Phase>('idle');
  const request = useRef<AbortController>();
  const [steps, setSteps] = useState<string[]>([]);
  const [stepsOpen, setStepsOpen] = useState(true);
  const [commandOpen, setCommandOpen] = useState(false);
  const [columnOpen, setColumnOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [response, setResponse] = useState('');
  const [busyRemote, setBusyRemote] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const target = table.targets.find(item => item.id === selectedId) ?? table.targets[0] ?? null;
  const needsReview = table.targets.filter(item => item.needsReview && item.decision === 'pending');
  const latestAnswer = [...messages].reverse().find(item => item.role === 'assistant');
  const modelStatus = latestAnswer?.modelUsed === true ? 'Azure OpenAI 응답 · 승인 아님'
    : latestAnswer?.modelUsed === false ? '서버 근거 · 모델 미사용' : '모델 사용 여부 · 응답 후 확인';
  const isRunning = phase === 'running';
  const filtered = COMMANDS.filter(item => item.token.includes(input.trimStart().slice(1)) || item.title.includes(input.trimStart().slice(1)));

  useEffect(() => {
    setSelectedId(focusId && table.targets.some(item => item.id === focusId) ? focusId : table.targets[0]?.id ?? '');
  }, [focusId, table.id]);
  useEffect(() => () => { request.current?.abort(); request.current = undefined; }, [flow.result?.previewId]);
  useEffect(() => {
    aiRequest.current?.abort();
    aiRequest.current = undefined;
    setAiResults(null); setAiError(''); setAiBusy(false);
    return () => { aiRequest.current?.abort(); aiRequest.current = undefined; };
  }, [flow.result?.previewId]);
  const askAdditionalMapping = async () => {
    if (!flow.result?.mapping || !provider.getAiMappingSuggestions || aiRequest.current) return;
    const controller = new AbortController();
    aiRequest.current = controller; setAiBusy(true); setAiError(''); setAiResults(null);
    try {
      const result = await provider.getAiMappingSuggestions(flow.result, controller.signal);
      if (!controller.signal.aborted) setAiResults(result);
    } catch (error) {
      if (!controller.signal.aborted)
        setAiError(error instanceof Error ? error.message : 'AI 추가 추천을 조회하지 못했습니다.');
    } finally {
      if (aiRequest.current === controller) { aiRequest.current = undefined; setAiBusy(false); }
    }
  };
  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' }); }, [messages.length, phase]);

  const selectColumn = (id: string) => { setSelectedId(id); setColumnOpen(false); };
  const start = async (value: string, _command: Command | null = null, chosen: MappingTarget | null = target) => {
    if (!value.trim() || request.current) return;
    const privacy = prepareAgentQuestion(value.trim(), 'mapping');
    const text = privacy.prompt.slice(0, 240);
    const chatId = chat?.id ?? mappingTurnId();
    if (chosen) selectColumn(chosen.id);
    flow.appendTurn('mapping', { id: mappingTurnId(), role: 'user', text: privacy.display.slice(0, 240) }, chatId);
    setInput('');  setCommandOpen(false); setColumnOpen(false); setSteps([]);
    if (privacy.notice) {
      flow.appendTurn('mapping', { id: mappingTurnId(), role: 'assistant', text: privacy.notice + '\n\n타겟 설계 또는 확정 매핑 검토 화면에서 해당 컬럼을 질문해 주세요.' }, chatId);
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusyRemote(true); setPhase('running');
    try {
      const reply = await flow.ask('mapping', text, controller.signal, chosen?.sourceColumn ?? undefined);
      if (!reply || controller.signal.aborted) return;
      setResponse(maskAgentText(reply.text)); setSteps(reply.steps.map(maskAgentText));
      flow.appendTurn('mapping', { id: mappingTurnId(), role: 'assistant', text: maskAgentText(reply.text), steps: reply.steps.map(maskAgentText), modelUsed: reply.modelUsed }, chatId);
      setPhase('result'); setStepsOpen(false);
    } catch (error) {
      if (controller.signal.aborted) return;
      setResponse(error instanceof Error ? maskAgentText(error.message) : 'DEV 서버 응답을 확인할 수 없습니다.');
      setPhase('result'); setStepsOpen(false);
    } finally {
      if (request.current === controller) { request.current = undefined; setBusyRemote(false); }
    }
  };
  const chooseCommand = (command: Command) => {
    const item = COMMANDS.find(option => option.value === command);
    void start(item?.title ?? '매핑 후보 확인', command);
  };
  const send = () => {
    const value = input.trim();
    if (!value || isRunning || busyRemote) return;
    if (value.startsWith('/')) {
      const item = filtered[activeIndex] ?? filtered[0];
      if (item) return chooseCommand(item.value);
    }
    const explicit = table.targets.find(item => value.includes(`@${item.code}`) || value.includes(`@${item.koName}`));
    const mentioned = table.targets.find(item => value.includes(item.code) || value.includes(item.koName));
    const contextual = /왜|근거|보류|변환|매핑|설명|검토|코드|상태|값\s*분포/.test(value);
    void start(value, null, explicit ?? mentioned ?? (contextual ? target : null));
  };
  const changeInput = (value: string) => {
    setInput(value); setCommandOpen(value.trimStart().startsWith('/')); setColumnOpen(value.trimStart().startsWith('@')); setActiveIndex(0);
  };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') { setCommandOpen(false); setColumnOpen(false); return; }
    const options = commandOpen ? filtered : columnOpen ? table.targets : [];
    if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault(); setActiveIndex(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length); return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (commandOpen && filtered.length) { chooseCommand(filtered[activeIndex]?.value ?? filtered[0].value); return; }
      if (columnOpen && table.targets.length) {
        const item = table.targets[activeIndex]; if (item) { selectColumn(item.id); setInput(`@${item.code} `); }
        return;
      }
      send();
    }
  };
  const resetChat = () => {
    flow.newChat('mapping'); setInput('');  setPhase('idle'); setResponse(''); setSteps([]);
    setHistoryOpen(false); setCommandOpen(false); setColumnOpen(false);
  };
  const panel = <aside className="maps-agent-panel maps-agent-mapping" aria-label="MAPSgent 매핑 검토">
    <header className="maps-agent-header">
      <span className="maps-agent-logo" aria-hidden="true"><AgentMark size={27} /></span>
      <div className="maps-agent-header-title"><strong>MAPSgent</strong><span>매핑 · 서버 근거 기반 응답</span></div>
      {isRunning ? <button type="button" className="maps-agent-tool" onClick={() => { request.current?.abort(); request.current = undefined; setBusyRemote(false); setPhase('stopped'); setStepsOpen(false); }}><AgentIcon name="stop" size={16} />중지</button> : <>
        <button type="button" className="maps-agent-tool" aria-expanded={historyOpen} aria-label={`대화 기록 ${history.length}개`} title="대화 기록" onClick={() => setHistoryOpen(value => !value)}><AgentIcon name="history" />{history.length > 0 && <span className="maps-agent-tool-count">{history.length}</span>}<span className="maps-agent-tool-label">기록</span></button>
        <button type="button" className="maps-agent-tool" aria-label="새 채팅" title="새 채팅" disabled={busyRemote} onClick={resetChat}><AgentIcon name="newChat" /><span className="maps-agent-tool-label">새 채팅</span></button>
        <button type="button" className="maps-agent-tool icon-only" aria-label={expanded ? '작게 보기' : '크게 보기'} title={expanded ? '작게 보기' : '크게 보기'} onClick={() => setExpanded(value => !value)}><AgentIcon name={expanded ? 'collapse' : 'expand'} /></button>
        <button type="button" className="maps-agent-tool icon-only" aria-label="MAPSgent 닫기" title="닫기" onClick={onClose}><AgentIcon name="close" /></button>
      </>}
    </header>
    <div className="maps-agent-context"><span>보고 있는 대상</span><span className="maps-agent-badge">{table.name}</span>
      {target && <button type="button" className="maps-agent-context-chip" onClick={() => setColumnOpen(open => !open)}>{target.code} ▾</button>}
      {columnOpen && !input.startsWith('@') && <div className="maps-agent-context-menu"><div className="maps-agent-column-list maps-agent-column-list-inline">
        {table.targets.map(item => <button type="button" key={item.id} onClick={() => selectColumn(item.id)}>{item.koName} · {item.code}</button>)}
      </div></div>}
    </div>
    {historyOpen && <div className="maps-agent-history-panel" role="dialog" aria-label="대화 기록">
      <div className="maps-agent-history-head"><strong>대화 기록</strong><button type="button" disabled={busyRemote} onClick={() => { resetChat(); }}><AgentIcon name="plus" size={14} />새 채팅</button></div>
      {history.length === 0 ? <p>아직 대화가 없어요. 첫 메시지를 보내면 여기에 쌓입니다.</p> :
        history.map(item => <button type="button" key={item.id} className={item.id === chat?.id ? 'active' : ''} onClick={() => { flow.openChat('mapping', item.id); setHistoryOpen(false); setPhase(item.turns.length ? 'result' : 'idle'); setResponse(''); }}>
          <strong>{item.title}</strong><small>{item.createdAt} · 메시지 {item.turns.length}개{item.id === chat?.id ? ' · 지금 대화' : ''}</small></button>)}
    </div>}
    <div className="maps-agent-body" ref={scrollRef}>
      <section className="maps-agent-apply" aria-label="AI 추가 매핑 후보 비교">
        <div className="maps-agent-apply-head">
          <strong>규칙 미연결 컬럼 · AI 추가 후보</strong>
          <span className="maps-agent-badge warning">읽기 전용 · 승인·저장 안 함</span>
        </div>
        <p>기존 규칙 매핑은 유지합니다. 별도 요청 시 미연결 Target과 미사용 Source의 컬럼명·추정 자료형만 Azure AI에 전달합니다.</p>
        <button type="button" className="maps-local-button"
          disabled={!provider.getAiMappingSuggestions || !flow.result?.mapping || aiBusy}
          onClick={() => void askAdditionalMapping()}>
          {aiBusy ? 'AI 추가 후보 확인 중…' : 'Azure AI로 미연결 후보 찾아보기'}
        </button>
        {aiError && <p role="alert" className="maps-local-alert">{aiError}</p>}
        {aiResults && <div role="status">
          <p>규칙 연결 후보 {aiResults.existingRuleTargets}개 · 규칙 미연결 Target {aiResults.unmatchedTargetCount}개 · AI 추가 제안 {aiResults.suggestedCount}개 (미검증)</p>
          <p>{aiResults.modelUsed ? 'Azure OpenAI 응답 · 승인 아님' : '미연결 후보가 없어 모델 호출 없음'}</p>
          {aiResults.suggestions.map(item => <div key={item.targetId} className="maps-agent-diff">
            <span>{item.status === 'suggested' ? (item.sourceColumn ?? '원본 없음') : '판단 보류'}</span>
            <span>→</span><code>{item.targetColumn}</code>
            <small>{item.reason}{item.typeReviewRequired ? ' · 자료형 변환 검토 필요' : ''}
              {item.status === 'suggested' ? ' · AI 후보 · 미승인' : ' · 매핑 미확정'}</small>
            {item.status === 'suggested' && item.sourceId &&
              <button type="button" className="maps-local-button" disabled={!canReview}
                onClick={() => onApplySuggestion(item)}>이 후보로 원본 연결 · 검토 전</button>}
          </div>)}
        </div>}
      </section>
      {phase === 'idle' && messages.length === 0 ? <>
        <div className="maps-agent-greeting"><h2>어떤 매핑을 살펴볼까요?</h2><p>확인이 필요한 연결 후보 <strong>{needsReview.length}개</strong>가 있습니다. 단어를 직접 입력하거나 컬럼을 골라 질문해 보세요.</p></div>
        <div className="maps-agent-tasks">
          {target && <button type="button" onClick={() => void start(`${target.koName} 매핑 후보와 근거 확인`, 'mapping', target)}><span className="maps-agent-icon" aria-hidden="true">✧</span><span><strong>{target.koName} 연결 살펴보기</strong><small>{target.sourceColumn ?? '원본 없음'} → {target.code} · 서버 후보</small></span></button>}
          <button type="button" onClick={() => chooseCommand('review')}><span className="maps-agent-icon" aria-hidden="true">≡</span><span><strong>보류된 연결 {needsReview.length}개 확인</strong><small>사람의 재검토가 필요한 컬럼 목록</small></span></button>
          <button type="button" onClick={() => chooseCommand('code')}><span className="maps-agent-icon" aria-hidden="true">◇</span><span><strong>상태 코드 후보 비교</strong><small>코드표 연결 여부 확인</small></span></button>
        </div>
        <div className="maps-agent-recents"><strong>질문 예시</strong><button type="button" onClick={() => chooseCommand('evidence')}>이 연결은 왜 추천됐나요?</button><button type="button" onClick={() => chooseCommand('distribution')}>원본 데이터 값 분포는 어때요?</button></div>
      </> : <>
        {messages.map(item => <div key={item.id} className={`maps-agent-turn ${item.role}`}>
          {item.role === 'assistant'
            ? <div className="maps-mapping-message">
                <MappingAssistantAnswer text={item.text} />
                {item.modelUsed === true && <small>Azure OpenAI 생성 설명 · 승인 아님</small>}
              </div>
            : <p>{item.text}</p>}
        </div>)}
        {(isRunning || !!response) && <section className="maps-agent-progress" aria-live="polite">
          <button type="button" className="maps-agent-progress-header" onClick={() => setStepsOpen(open => !open)}><span className={`maps-agent-status-dot${isRunning ? ' pulse' : ''}`} /><strong>매핑 후보 확인 · {'서버 근거'}</strong><span>{isRunning ? '조회 중' : phase === 'stopped' ? '중지됨' : '확인 완료'}</span><span aria-hidden="true">{stepsOpen ? '⌃' : '⌄'}</span></button>
          {stepsOpen && <div className="maps-agent-steps">{steps.map((item, index) => <div key={index}><span>✓</span>{item}</div>)}</div>}
        </section>}
        {isRunning ? <p className="maps-agent-thinking">DEV 서버 응답을 기다리는 중입니다…</p> : phase === 'stopped' ? <p className="maps-agent-answer">질문을 중지했습니다.</p> : <>
          {response && target && <div className="maps-agent-apply">
            <div className="maps-agent-apply-head"><strong>선택된 연결 후보</strong><span className="maps-agent-badge warning">검토 필요 · 미검증</span></div>
            <div className="maps-agent-diff"><code>{target.sourceColumn ?? '연결 원본 없음'}</code><span>→</span><code>{target.code}</code></div>
            <p>{target.koName} · 신뢰도 미측정 · {target.reviewReason ?? target.subtitle}</p>
          </div>}
          <div className="maps-agent-evidence"><span className="maps-agent-badge">Source–Target 검토</span><span className="maps-agent-badge warning">사람 검토 필요</span></div>
          <div className="maps-agent-followups"><button type="button" onClick={() => chooseCommand('evidence')}>매핑 근거 더 보기</button><button type="button" onClick={() => chooseCommand('review')}>다른 보류 컬럼</button><button type="button" className="next" disabled={busyRemote} onClick={resetChat}>새 질문하기</button></div>
        </>}
      </>}
    </div>
    <div className="maps-agent-composer">
      {columnOpen && input.startsWith('@') && <div className="maps-agent-palette" role="listbox" aria-label="컬럼 선택">{table.targets.map((item, index) => <button type="button" role="option" aria-selected={activeIndex === index} className={activeIndex === index ? 'active' : ''} key={item.id} onClick={() => { selectColumn(item.id); setInput(`@${item.code} `); composerRef.current?.focus(); }}><strong>@{item.code}</strong><small>{item.koName} · 매핑 후보</small></button>)}<small>↑↓ 이동 · Enter 선택 · Esc 닫기</small></div>}
      {commandOpen && <div className="maps-agent-palette" role="listbox" aria-label="명령 선택">{filtered.map((item, index) => <button type="button" role="option" aria-selected={activeIndex === index} className={activeIndex === index ? 'active' : ''} key={item.token} onClick={() => chooseCommand(item.value)}><strong>{item.token} · {item.title}</strong><small>{item.detail}</small></button>)}{filtered.length === 0 && <small>일치하는 명령이 없습니다.</small>}<small>↑↓ 이동 · Enter 선택 · Esc 닫기</small></div>}
      <label className="maps-agent-screenreader" htmlFor="maps-mapping-agent-message">MAPSgent에게 보낼 메시지</label>
      <textarea id="maps-mapping-agent-message" ref={composerRef} rows={2} value={input} onChange={event => changeInput(event.target.value)} onKeyDown={keyDown} placeholder="매핑에 관해 질문하거나 / 명령을 입력하세요" />
      <div className="maps-agent-composer-footer"><div><button type="button" aria-label="명령 메뉴 열기" onClick={() => { changeInput('/'); composerRef.current?.focus(); }}>/</button><button type="button" aria-label="컬럼 선택" onClick={() => { changeInput('@'); composerRef.current?.focus(); }}>@</button><span>{modelStatus}</span></div><button type="button" className="maps-agent-send" disabled={!input.trim() || isRunning || busyRemote} onClick={send} aria-label="메시지 보내기">↑</button></div>
      <Link className="maps-mapping-agent-target-link" to="/ai-target-design">표준화·미등록 단어는 Target 설계에서 확인</Link>
    </div>
  </aside>;

  return expanded ? <div className="maps-agent-overlay" role="dialog" aria-modal="true" aria-label="MAPSgent 확대 모드"><div className="maps-agent-expanded">
    <div className="maps-agent-expanded-table"><div className="maps-agent-expanded-heading"><strong>Source–Target 연결 검토</strong><code>{table.standardName}</code><span>실제 승인 없음</span></div><div className="maps-agent-expanded-grid head"><span>원본 컬럼</span><span>Target 컬럼</span><span>신뢰도</span><span>상태</span></div>{table.targets.map(item => <button type="button" key={item.id} className={`maps-agent-expanded-grid${target?.id === item.id ? ' focused' : ''}`} onClick={() => selectColumn(item.id)}><code>{item.sourceColumn ?? '없음'}</code><span>{item.koName} · <code>{item.code}</code></span><span>미측정</span><span>{item.decision === 'pending' ? '검토 중' : item.decision === 'approved' ? '로컬 검토 완료' : '반려'}</span></button>)}</div>{panel}
  </div></div> : panel;
}
