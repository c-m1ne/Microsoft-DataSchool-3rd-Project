// 2026-11-22(일) [용어를 한글 "타겟"으로 통일하려고] 화면 문구의 "Target 테이블"을 "타겟 테이블"로 수정
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useDevAiFlow, type ChatTurn } from './DevAiFlow';
import { syntheticFullTargetDdl } from './flowModel';
import { targetExampleQuestion, targetPriorityPrompt, toggleTargetProposalSelection, type ColumnProposal } from './targetAgentModel';
import { sourceRefLabel } from './schemaMetadata';
import { AgentIcon } from './AgentIcons';
import { useSession } from '../../session/SessionContext';
import './aiAgent.css';

type Command = 'recommend' | 'schema' | 'ddl' | 'help';
const COMMANDS: { token: string; title: string; description: string; command: Command }[] = [
  { token: '/추천', title: '전체 컬럼 추천', description: '현재 Source CSV 전체 컬럼에 대한 MAPS·GPT 추천', command: 'recommend' },
  { token: '/스키마', title: '원본 스키마 보기', description: 'CSV 원본과 컬럼 수', command: 'schema' },
  { token: '/DDL', title: 'DDL 미리보기', description: '지금 표로 만든 CREATE TABLE', command: 'ddl' },
  { token: '/도움말', title: '사용 방법', description: '무엇을 물어볼 수 있는지', command: 'help' },
];
let turnSeq = 0;
const turnId = () => `turn-${Date.now().toString(36)}-${++turnSeq}`;

/** The original Agent presentation uses DEV's scoped evidence endpoint. */
export function AiAgentPanel({ viewOnly, onNotice, externalPrompt }: {
  viewOnly: boolean;
  onNotice: (message: string) => void;
  /** 표의 빈 화면에서 고른 용어처럼, 바깥에서 보내는 메시지 */
  externalPrompt?: { text: string; nonce: number } | null;
}) {
  const flow = useDevAiFlow();
  const { session } = useSession();
  const isViewer = viewOnly || session?.role === 'viewer';
  const chat = flow.activeChat('target');
  const turns = chat?.turns ?? [];
  const history = flow.chats.filter(item => item.scope === 'target');
  const running = turns.find(turn => turn.pending) ?? null;
  const latestCompleted = [...turns].reverse().find(turn => turn.role === 'assistant' && !turn.pending);
  const modelStatus = latestCompleted?.modelUsed === true ? 'Azure OpenAI 응답 · 승인 아님'
    : latestCompleted?.modelUsed === false ? '서버 근거 · 모델 미사용'
    : latestCompleted ? '로컬 도구 · 모델 호출 없음' : '모델 사용 여부 · 응답 후 확인';
  const [input, setInput] = useState('');
  const request = useRef<AbortController>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [openSteps, setOpenSteps] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const lastNonce = useRef<number | null>(null);

  const trimmed = input.trimStart();
  const commandOpen = trimmed.startsWith('/');
  const mentionOpen = /(^|\s)@[^\s]*$/.test(input);
  const mentionQuery = mentionOpen ? input.slice(input.lastIndexOf('@') + 1).trim() : '';
  const filteredCommands = COMMANDS.filter(item => item.token.includes(trimmed.slice(1)) || item.title.includes(trimmed.slice(1)));
  // 표가 비어 있어도 @ 목록에 원본 스키마 기준 추천 용어가 뜬다.
  const suggestions = useMemo(() => flow.recommended
    .filter(entry => !mentionQuery || [entry.term, ...entry.aliases, entry.physicalName].some(v => v.toLowerCase().includes(mentionQuery.toLowerCase())))
    .slice(0, 8), [flow.recommended, mentionQuery]);
  const tableMentions = flow.columns.filter(row => !mentionQuery || row.logicalName.includes(mentionQuery) || row.physicalName.toLowerCase().includes(mentionQuery.toLowerCase())).slice(0, 6);
  const mentionItems = [
    ...suggestions.map(entry => ({ key: `s-${entry.physicalName}`, label: entry.term, detail: `추천 용어 · ${entry.physicalName} · 원본 ${new Set(entry.sources.map(s => s.tableId)).size}종`, insert: entry.term })),
    ...tableMentions.map(row => ({ key: `c-${row.id}`, label: row.logicalName, detail: `표의 컬럼 · ${row.physicalName}`, insert: row.logicalName })),
  ];
  const paletteCount = commandOpen ? filteredCommands.length : mentionOpen ? mentionItems.length : 0;

  useEffect(() => () => { request.current?.abort(); request.current = undefined; }, [flow.result?.previewId]);
  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' }); }, [turns.length, running?.id]);
  useEffect(() => {
    if (!externalPrompt || externalPrompt.nonce === lastNonce.current) return;
    lastNonce.current = externalPrompt.nonce;
    send(externalPrompt.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalPrompt?.nonce]);

  const send = async (raw: string, command: Command | null = null) => {
    const value = raw.trim().slice(0, 240);
    if (!value || request.current || isViewer) return;
    const chatId = chat?.id ?? turnId();
    const assistantId = turnId();
    const controller = new AbortController();
    request.current = controller;
    flow.appendTurn('target', { id: turnId(), role: 'user', text: value }, chatId);
    flow.appendTurn('target', { id: assistantId, role: 'assistant', pending: true, text: '' }, chatId);
    setInput(''); setHistoryOpen(false); setPaletteIndex(0);
    try {
      const local = command === 'ddl'
        ? { text: '현재 표의 SQL 미리보기입니다.', code: syntheticFullTargetDdl(flow.physicalName, flow.columns) }
        : command === 'help' ? { text: `예: "추천해줘"는 후보 1개, "${sourcePrompt}"는 특정 Source의 후보 1개, "전체 컬럼 추천해줘"는 모든 Source의 후보 목록을 보여줍니다. "왜 추천했어?" 같은 후속 질문도 가능합니다. @는 컬럼 선택, /는 기능 메뉴입니다.` } : null;
      const reply = local ?? await flow.ask('target', value, controller.signal);
      if (!reply || controller.signal.aborted) return;
      flow.updateTurn('target', assistantId, { ...reply, pending: false });
      if ('proposals' in reply) setPicked(prev => ({ ...prev,
        [assistantId]: (reply.proposals?.some(proposal => proposal.basis === 'unregistered')
          ? [] : (reply.proposals ?? []).slice(0, 1).map(proposal => proposal.key)) }));
    } catch (reason) {
      if (!controller.signal.aborted) flow.updateTurn('target', assistantId, { pending: false,
        text: reason instanceof Error ? reason.message : 'DEV 서버 답변을 받지 못했습니다.' });
    } finally { if (request.current === controller) request.current = undefined; }
  };
  const stop = () => {
    request.current?.abort(); request.current = undefined;
    if (running) flow.updateTurn('target', running.id, { pending: false, text: '응답을 중지했어요.' });
  };
  const runCommand = (command: Command) => {
    const item = COMMANDS.find(entry => entry.command === command);
    send(item?.title ?? '도움말', command);
  };
  const choosePalette = (index: number) => {
    if (commandOpen) { const item = filteredCommands[index]; if (item) runCommand(item.command); return; }
    const item = mentionItems[index];
    if (!item) return;
    setInput(`${input.slice(0, input.lastIndexOf('@'))}@${item.insert} `);
    textareaRef.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') { if (paletteCount) setInput(input.replace(/[/@][^\s]*$/, '')); return; }
    if (paletteCount && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      setPaletteIndex(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + paletteCount) % paletteCount);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (paletteCount) { choosePalette(paletteIndex); return; }
      send(input);
    }
  };
  const applyProposals = (turn: ChatTurn, explicitKeys?: string[]) => {
    if (isViewer || !turn.proposals) return;
    const keys = explicitKeys ?? picked[turn.id] ?? [];
    const usedSources = new Set<string>();
    const chosen = turn.proposals.filter(p => {
      if (!keys.includes(p.key)) return false;
      const identity = p.sourceId ?? (p.sourceUnbound ? p.key : null);
      if (!identity || usedSources.has(identity)) return false;
      usedSources.add(identity);
      return true;
    });
    const appliedKeys = flow.addProposals(chosen);
    if (appliedKeys.length) flow.updateTurn('target', turn.id, {
      appliedKeys: [...(turn.appliedKeys ?? []), ...appliedKeys],
    });
    onNotice(appliedKeys.length
      ? `MAPSgent 제안 ${appliedKeys.length}개를 Target 표에 추가했어요. 표에서 이름·자료형을 검토하세요.`
      : '선택한 후보를 추가하지 못했습니다. 이미 추가됐거나 최신 추천 결과와 다를 수 있습니다.');
  };
  const togglePick = (turn: ChatTurn, key: string) =>
    setPicked(prev => ({ ...prev, [turn.id]: toggleTargetProposalSelection(
      turn.proposals ?? [], prev[turn.id] ?? [], key) }));
  const editProposal = (turn: ChatTurn, key: string, changes: Partial<ColumnProposal>) =>
    flow.updateTurn('target', turn.id, { proposals: turn.proposals?.map(p => p.key === key ? { ...p, ...changes } : p) });

  const starters = flow.recommended.slice(0, 6);
  const sourcePrompt = targetExampleQuestion(
    flow.result?.standardization.map(item => item.sourceName) ?? []);

  const panel = <aside className="maps-agent-panel" aria-label="MAPSgent 대화 패널">
    <header className="maps-agent-header">
      <span className="maps-agent-logo"><AgentIcon name="sparkle" size={17} /></span>
      <div className="maps-agent-header-title"><strong>MAPSgent</strong><span>Target 설계 · 서버 근거</span></div>
      {running ? <button type="button" className="maps-agent-tool" onClick={stop}><AgentIcon name="stop" size={16} />중지</button> : <>
        <button type="button" className="maps-agent-tool" aria-expanded={historyOpen} aria-label={`대화 기록 ${history.length}개`} title="대화 기록" onClick={() => setHistoryOpen(open => !open)}>
          <AgentIcon name="history" />{history.length > 0 && <span className="maps-agent-tool-count">{history.length}</span>}<span className="maps-agent-tool-label">기록</span>
        </button>
        <button type="button" className="maps-agent-tool" aria-label="새 채팅" title="새 채팅" disabled={!!running} onClick={() => { flow.newChat('target'); setHistoryOpen(false); setInput(''); }}>
          <AgentIcon name="newChat" /><span className="maps-agent-tool-label">새 채팅</span>
        </button>
        <button type="button" className="maps-agent-tool icon-only" aria-label={expanded ? '작게 보기' : '크게 보기'} title={expanded ? '작게 보기' : '크게 보기'} onClick={() => setExpanded(v => !v)}>
          <AgentIcon name={expanded ? 'collapse' : 'expand'} />
        </button>
      </>}
    </header>
    <div className="maps-agent-context">
      <span>참조</span>
      <span className="maps-agent-badge"><AgentIcon name="database" size={13} />스키마 메타데이터 · 원본 {(flow.result ? 1 : 0)}종 · 컬럼 {flow.availableColumns}개</span>
      <span className="maps-agent-badge"><AgentIcon name="table" size={13} />{flow.tableName} · {flow.columns.length}개</span>
    </div>
    {historyOpen && <div className="maps-agent-history-panel" role="dialog" aria-label="대화 기록">
      <div className="maps-agent-history-head"><strong>대화 기록</strong>
        <button type="button" disabled={!!running} onClick={() => { flow.newChat('target'); setHistoryOpen(false); }}><AgentIcon name="plus" size={14} />새 채팅</button></div>
      {history.length === 0 ? <p>아직 대화가 없어요. 첫 메시지를 보내면 여기에 쌓입니다.</p> :
        history.map(item => <button type="button" key={item.id} className={item.id === chat?.id ? 'active' : ''} onClick={() => { flow.openChat('target', item.id); setHistoryOpen(false); }}>
          <strong>{item.title}</strong><small>{item.createdAt} · 메시지 {item.turns.length}개{item.id === chat?.id ? ' · 지금 대화' : ''}</small>
        </button>)}
    </div>}
    <div className="maps-agent-body" ref={scrollRef}>
      {turns.length === 0 ? <>
        <div className="maps-agent-greeting"><h2>어떤 컬럼을 추천받고 싶으세요?</h2>
          <p>원본 스키마를 참고해 AI가 질문에 답합니다. 일반 추천은 한 번에 1개, 전체 추천은 Source 컬럼별로 보여드려요. 모든 추천은 검토 전 후보입니다.</p></div>
        <div className="maps-agent-tasks">
          <button type="button" onClick={() => send('전체 컬럼 추천해줘')}><span className="maps-agent-task-icon"><AgentIcon name="sparkle" /></span><span><strong>전체 컬럼 추천받기</strong><small>예: 전체 컬럼 추천해줘 · 원본 전체의 Target 후보</small></span></button>
          <button type="button" onClick={() => send(targetPriorityPrompt)}><span className="maps-agent-task-icon"><AgentIcon name="plus" /></span><span><strong>Target 컬럼 1개 추천</strong><small>예: {targetPriorityPrompt} · Source 기반 후보 최대 1개</small></span></button>
          <button type="button" onClick={() => runCommand('schema')}><span className="maps-agent-task-icon"><AgentIcon name="database" /></span><span><strong>원본 스키마 살펴보기</strong><small>업로드한 CSV의 컬럼명과 추론 자료형 확인</small></span></button>
        </div>
        <div className="maps-agent-term-chips"><strong>이렇게 질문해 보세요</strong>
          <div>
            <button type="button" onClick={() => send('공통 컬럼 추천해줘')}>공통 컬럼 추천해줘</button>
            <button type="button" onClick={() => send('다른 공통 컬럼 추천해줘')}>다른 공통 컬럼 추천해줘</button>
            <button type="button" onClick={() => send('남은 Target 설계 후보 확인해줘')}>남은 Target 설계 후보 확인</button>
            <button type="button" onClick={() => send(sourcePrompt)}>{sourcePrompt}</button>
            <button type="button" onClick={() => send('추천해줘')}>추천해줘</button>
          </div>
        </div>
        {starters.length > 0 && <div className="maps-agent-term-chips"><strong>표준사전에서 찾은 용어</strong>
          <div>{starters.map(entry => <button type="button" key={entry.key} onClick={() => send(`${entry.term} 추천해줘`)}>{entry.term}</button>)}</div></div>}
      </> : turns.map(turn => turn.role === 'user'
        ? <div key={turn.id} className="maps-agent-turn user"><p>{turn.text}</p></div>
        : <div key={turn.id} className="maps-agent-turn assistant">
          <span className="maps-agent-avatar" aria-hidden="true"><AgentIcon name="sparkle" size={14} /></span>
          <div className="maps-agent-turn-body">
            {(turn.steps?.length ?? 0) > 0 && <section className="maps-agent-progress" aria-live="polite">
              <button type="button" className="maps-agent-progress-header" aria-expanded={turn.pending || !!openSteps[turn.id]} onClick={() => setOpenSteps(prev => ({ ...prev, [turn.id]: !prev[turn.id] }))}>
                <span className={`maps-agent-status-dot${turn.pending ? ' pulse' : ''}`} /><strong>{turn.pending ? '스키마 메타데이터 확인 중' : `작업 ${turn.steps?.length}단계 완료`}</strong>
                <span>{turn.pending ? '조회 중' : '서버 근거'}</span>
              </button>
              {(turn.pending || openSteps[turn.id]) && <div className="maps-agent-steps">{(turn.steps ?? []).map((item, index) => <div key={index}><span><AgentIcon name="check" size={13} strokeWidth={2.4} /></span>{item}</div>)}</div>}
            </section>}
            {turn.pending ? <p className="maps-agent-thinking">답변을 준비하고 있어요…</p> : <>
              <div className="maps-agent-answer">{turn.text}</div>
              {turn.recommendationSource === 'existing_standard' && <small>MAPS 기존 표준 후보 · 자동 승인 아님</small>}
              {turn.recommendationSource === 'held' && <small>표준 추천 보류 · 자동 승인 아님</small>}
              {turn.modelUsed === true && <small>{turn.recommendationSource === 'ai_new'
                ? 'Azure OpenAI 신규생성 후보 · 미검증 · 승인 아님'
                : turn.recommendationSource === 'existing_standard' ? 'Azure OpenAI 독립 추천도 실행 · 미검증 · 승인 아님'
                : 'Azure OpenAI 생성 설명 · 승인 아님'}</small>}
              {turn.code && <pre className="maps-agent-ddl">{turn.code}</pre>}
              {!!turn.proposals?.length && <ProposalCard turn={turn} picked={picked[turn.id] ?? []} viewOnly={isViewer}
                existing={flow.columns.flatMap(c => c.sourceId ? [c.sourceId] : [])}
                onToggle={key => togglePick(turn, key)} onEdit={(key, changes) => editProposal(turn, key, changes)} onApply={keys => applyProposals(turn, keys)}
                onRetry={() => send(turn.recommendationMode === 'all' ? '전체 컬럼 추천해줘'
                   : turn.proposals?.[0] ? `${turn.proposals[0].logicalName} 추천해줘` : '추천해줘')} />}
            </>}
          </div>
        </div>)}
    </div>
    {turns.length > 0 && <div className="maps-agent-term-chips" aria-label="다음 Target 추천">
      <div>
        <button type="button" disabled={isViewer || !!running} onClick={() => send('공통 컬럼 추천해줘')}>공통 컬럼 1개 추천</button>
        <button type="button" disabled={isViewer || !!running} onClick={() => send('다른 공통 컬럼 추천해줘')}>다른 후보 1개</button>
        <button type="button" disabled={isViewer || !!running} onClick={() => send('남은 Target 설계 후보 확인해줘')}>남은 후보 확인</button>
      </div>
    </div>}
    <div className="maps-agent-composer">
      {commandOpen && <div className="maps-agent-palette" role="listbox" aria-label="명령 선택">
        {filteredCommands.length ? filteredCommands.map((item, index) => <button key={item.token} type="button" role="option" aria-selected={index === paletteIndex} className={index === paletteIndex ? 'active' : ''} onClick={() => runCommand(item.command)}><strong>{item.token} · {item.title}</strong><small>{item.description}</small></button>) : <small>일치하는 명령이 없어요.</small>}
        <small>↑↓ 이동 · Enter 선택 · Esc 닫기</small></div>}
      {mentionOpen && !commandOpen && <div className="maps-agent-palette" role="listbox" aria-label="용어 선택">
        {suggestions.length > 0 && <span className="maps-agent-palette-group">추천 용어 · 원본 스키마 기준{flow.columns.length === 0 ? ' · 표가 비어 있어요' : ''}</span>}
        {mentionItems.map((item, index) => <span key={item.key} style={{ display: 'contents' }}>
          {index === suggestions.length && tableMentions.length > 0 && <span className="maps-agent-palette-group">표에 있는 컬럼</span>}
          <button type="button" role="option" aria-selected={index === paletteIndex} className={index === paletteIndex ? 'active' : ''} onClick={() => choosePalette(index)}><strong>@{item.label}</strong><small>{item.detail}</small></button>
        </span>)}
        {mentionItems.length === 0 && <small>일치하는 용어가 없어요. 그대로 입력하면 초안을 만들어 드려요.</small>}
        <small>↑↓ 이동 · Enter 선택 · Esc 닫기</small></div>}
      <label htmlFor="maps-agent-message" className="maps-agent-screenreader">MAPSgent에게 보낼 메시지</label>
      <textarea ref={textareaRef} id="maps-agent-message" rows={2} value={input} onChange={event => { setInput(event.target.value); setPaletteIndex(0); }} onKeyDown={onKeyDown}
        placeholder={flow.columns.length ? '예: 추천해줘 · 왜 추천했어? · @ 컬럼 선택' : '예: 추천해줘 · 특정 컬럼 추천 · 전체 컬럼 추천'} />
      <div className="maps-agent-composer-footer"><div>
        <button type="button" aria-label="명령 메뉴 열기" title="명령" onClick={() => { setInput('/'); textareaRef.current?.focus(); }}>/</button>
        <button type="button" aria-label="추천 용어 열기" title="추천 용어" onClick={() => { setInput(prev => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}@`); textareaRef.current?.focus(); }}>@</button>
        <span>{modelStatus}</span></div>
        <button type="button" className="maps-agent-send" onClick={() => send(input)} disabled={!input.trim() || !!running} aria-label="메시지 보내기"><AgentIcon name="send" size={17} strokeWidth={2.2} /></button></div>
    </div>
  </aside>;

  return expanded ? <div className="maps-agent-overlay" role="dialog" aria-modal="true" aria-label="MAPSgent 확대 모드">
    <div className="maps-agent-expanded">
      <div className="maps-agent-expanded-table"><div className="maps-agent-expanded-heading"><strong>{flow.tableName}</strong><code>{flow.physicalName}</code><span>서버 근거 · 저장되지 않음</span></div>
        <div className="maps-agent-expanded-grid head"><span>요청 용어</span><span>물리명 · 자료형</span><span>원본 근거</span><span>상태</span></div>
        {flow.columns.map(item => <div key={item.id} className="maps-agent-expanded-grid"><span>{item.logicalName}</span><code>{item.physicalName} · {item.type}</code>
          <span>{item.sources?.length ? `${item.sources.length}개 원본` : '원본 없음'}</span><span>{item.decision === 'approved-preview' ? '확정' : '확인 전'}</span></div>)}
        {flow.columns.length === 0 && <p className="maps-agent-expanded-empty">아직 컬럼이 없어요. 오른쪽에서 용어를 입력해 보세요.</p>}
      </div>{panel}</div>
  </div> : panel;
}

function ProposalCard({ turn, picked, viewOnly, existing, onToggle, onEdit, onApply, onRetry }: {
  turn: ChatTurn; picked: string[]; viewOnly: boolean; existing: string[];
  onToggle: (key: string) => void; onEdit: (key: string, changes: Partial<ColumnProposal>) => void; onApply: (keys?: string[]) => void; onRetry: () => void;
}) {
  const proposals = turn.proposals ?? [];
  const applied = turn.appliedKeys ?? [];
  const selectable = proposals.filter(p => !p.standardUnavailable && !applied.includes(p.key) && !(p.sourceId && existing.includes(p.sourceId)));
  const count = selectable.filter(p => picked.includes(p.key)).length;
  const separate = turn.recommendationMode === 'single' && proposals.some(p => p.basis === 'public' || p.basis === 'unregistered');
  return <div className="maps-agent-apply maps-agent-proposals">
    <div className="maps-agent-apply-head"><strong>표에 추가할 컬럼</strong><span className="maps-agent-badge">{proposals.length}개 제안 · 검토 전 후보</span></div>
    {separate && proposals.some(p => p.sourceId) && !proposals.some(p => p.basis === 'public') &&
      <div className="maps-agent-proposal"><strong>공공표준 추천</strong><p>선택 가능한 정확 일치 표준 후보 없음 · 상세 근거 확인 필요</p><div className="maps-agent-apply-actions"><button type="button" disabled>공공표준 추천 표에 추가</button></div></div>}
    {proposals.map(p => {
      const done = applied.includes(p.key);
      const sourceUsed = !!(p.sourceId && existing.includes(p.sourceId));
      const blocked = done || sourceUsed;
      return <div key={p.key} className={`maps-agent-proposal${done ? ' done' : ''}`}>
        <label className="maps-agent-proposal-check">
          <input type="checkbox" hidden={separate} checked={done || (!sourceUsed && picked.includes(p.key))} disabled={blocked || viewOnly || !!p.standardUnavailable || separate} onChange={() => onToggle(p.key)} aria-label={`${p.basis === 'public' ? '공공표준 추천' : p.basis === 'project' ? '프로젝트표준 추천' : 'AI 자율 추천'} ${p.logicalName} 선택`} />
          <span><strong>{p.logicalName}</strong>
            {p.basis === 'public' && <em>공공표준 추천 · 내장 사전</em>}
            {p.basis === 'project' && <em>프로젝트표준 추천</em>}
            {p.basis === 'unregistered' && <em>AI 자율 추천 · 표준 등록 미확인</em>}
            {done ? <em>표에 추가됨</em> : sourceUsed ? <em>해당 Source 사용됨</em> : null}</span>
        </label>
        <div className="maps-agent-proposal-fields">
          {p.matched || done ? <code>{p.physicalName || '미확인'}</code> : <input aria-label={`${p.logicalName} 물리명`} value={p.physicalName} disabled={viewOnly}
            onChange={event => onEdit(p.key, { physicalName: event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '') })} />}
          <span>{p.type || '미확인'}</span>
        </div>
        <div className="maps-agent-proposal-sources">{p.sources.length
          ? p.sources.slice(0, 4).map(ref => <span key={`${ref.tableId}-${ref.column}`} className="maps-agent-badge">{sourceRefLabel(ref)}</span>)
          : <span className="maps-agent-badge warning">원본 없음 · 명명 초안</span>}
          {p.sources.length > 4 && <span className="maps-agent-badge">+{p.sources.length - 4}</span>}</div>
        {p.basis === 'public' && (p.standard ? <div className="maps-agent-proposal-sources">
          <span>표준도메인: {p.standard.domainName}</span>
          <span>자료형: {p.standard.dataType}{p.standard.dataLength ? ` · 길이 ${p.standard.dataLength}` : ''}{p.standard.decimalLength ? ` · 소수점 ${p.standard.decimalLength}` : ''}</span>
          {p.standard.definition && <span>정의: {p.standard.definition}</span>}
          {p.standard.domainGroup && <span>도메인 그룹: {p.standard.domainGroup}</span>}
          {p.standard.domainCategory && <span>도메인 분류: {p.standard.domainCategory}</span>}
          {p.standard.domainDefinition && <span>도메인 정의: {p.standard.domainDefinition}</span>}
          {(p.standard.storageFormat ?? p.standard.domainStorageFormat) && <span>저장 형식: {p.standard.storageFormat ?? p.standard.domainStorageFormat}</span>}
          {(p.standard.displayFormat ?? p.standard.domainDisplayFormat) && <span>표현 형식: {p.standard.displayFormat ?? p.standard.domainDisplayFormat}</span>}
          {(p.standard.allowedValues ?? p.standard.domainAllowedValues) && <span>허용값: {p.standard.allowedValues ?? p.standard.domainAllowedValues}</span>}
          {p.standard.unit && <span>단위: {p.standard.unit}</span>}
          {p.standard.administrativeCodeName && <span>행정표준코드: {p.standard.administrativeCodeName}</span>}
          {p.standard.owningAgency && <span>소관기관: {p.standard.owningAgency}</span>}
        </div> : <p>표준 물리명·도메인 자료형을 확인하지 못했습니다. Source를 다시 분석해 주세요.</p>)}
        {separate && <div className="maps-agent-apply-actions"><button type="button"
          disabled={viewOnly || blocked || !!p.standardUnavailable}
          onClick={() => onApply([p.key])}>{done ? '표에 추가됨' : sourceUsed ? '해당 Source 사용됨' : `${p.basis === 'public' ? '공공표준 추천' : p.basis === 'project' ? '프로젝트표준 추천' : 'AI 자율 추천'} 표에 추가`}</button></div>}
      </div>;
    })}
    {separate && proposals.some(p => p.sourceId) && !proposals.some(p => p.basis === 'unregistered') &&
      <div className="maps-agent-proposal"><strong>AI 자율 추천</strong><p>생성 후보 없음 또는 추천 보류</p><div className="maps-agent-apply-actions"><button type="button" disabled>AI 자율 추천 표에 추가</button></div></div>}
    <div className="maps-agent-apply-actions">
      {!separate && <button type="button" disabled={viewOnly || count === 0} onClick={() => onApply()}>{selectable.length === 0 ? '추가 가능한 후보 없음' : `선택한 ${count}개 표에 추가`}</button>}
      <button type="button" onClick={onRetry}>다시 찾기</button>
    </div>
    <p>표에 추가해도 확정은 아닙니다. GPT 후보는 확정하기 버튼으로 명시적으로 확인해야 세션 초안을 만들 수 있습니다. 표준사전 등록이나 DB 저장은 하지 않습니다.</p>
  </div>;
}
