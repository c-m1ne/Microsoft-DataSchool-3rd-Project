// 2026-11-27(금) [표준사전 화면을 우리 UI 규칙(결정 이력과 같은 틀 · 애플 스타일 · 3가지 모드)에 맞춰 달라는 요청]으로 화면 구조와 스타일을 수정 (조회 · 설명 동작은 그대로)
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { AgentSplitLayout } from '../../components/AgentSplitLayout';
import { useDataProvider } from '../../data/DataProviderContext';
import type { DictionaryCategory, DictionaryCompany, DictionaryPage, DictionaryRow, SnapshotAnswer } from '../../data/publicTermSnapshot';
import { ROUTES } from '../../routes';
import { useSession } from '../../session/SessionContext';
import { PaneFrame, SidePane, type PaneItem } from '../../layout/SidePane';
import './publicStandards.css';

const categories = ['표준용어', '표준단어', '표준도메인', '표준코드', '프로젝트표준'];
const CATEGORY_KEY: Record<string, DictionaryCategory | undefined> = {
  표준용어: 'standard_term', 표준단어: 'standard_word', 표준도메인: 'standard_domain', 표준코드: 'standard_code', 프로젝트표준: 'project',
};
const PUBLIC_STATUS: Record<string, string> = {
  disabled: 'Azure AI Search 설정이 필요해요.',
  permission_denied: 'Azure AI Search 조회 권한을 확인해 주세요.',
  version_mismatch: 'Azure AI Search 사전 판본을 확인해 주세요.',
  unavailable: 'Azure AI Search 응답을 확인하지 못했어요.',
};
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
  const referenceCategory = category === '표준도메인' || category === '표준코드';
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [page, setPage] = useState<DictionaryPage>();
  const [companyId, setCompanyId] = useState('');
  const [companies, setCompanies] = useState<DictionaryCompany[]>([]);
  const [selected, setSelected] = useState<DictionaryRow>();
  const [answers, setAnswers] = useState<Array<{ kind: string; reply: SnapshotAnswer }>>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);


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
    const kind = CATEGORY_KEY[category];
    if (!api || !kind) return;
    setSelected(undefined);
    setAnswers([]);
    setPage(undefined);
    setSubmitted(text);
    await execute(async signal => {
      const data = await api.browse(kind, text, number, referenceCategory ? '' : companyId, signal);
      if (!signal.aborted && data.source === 'maps_dictionary') {
        setPage(data);
        if (!referenceCategory) setCompanies(data.companies);
      }
    });
  }

  function ask(kind: 'overview' | 'scope') {
    if (!selected || !page) return;
    const project = selected.source === 'project_standard';
    const text = kind === 'scope'
      ? project
        ? '등록 고객사: ' + (selected.companyName ?? '미확인') + ' · 확정 타겟 판본: ' + (selected.revision ?? '미확인') + ' · 다른 프로젝트에 적용하기 전 업무 의미와 자료형을 검토하세요.'
        : (selected.source === 'reference_standard' ? '확정 기준표준 판본: ' : '공공표준 판본: ') + (selected.revision ?? page.version) + ' · 실제 업무 적합성은 별도 검토가 필요해요.'
      : [selected.label, selected.physicalName, selected.dataType, selected.definition,
          selected.aliases.length ? '별칭: ' + selected.aliases.join(', ') : null].filter(Boolean).join(' · ');
    const reply: SnapshotAnswer = { text, term: selected, version: page.version, modelUsed: false };
    setAnswers(current => [...current.slice(-9), { kind, reply }]);
  }

  useEffect(() => {
    clear();
    setQuery('');
    if (session?.role === 'admin' || session?.role === 'viewer') void search('', 1);
    return () => request.current?.abort();
  }, [api, category, companyId, session?.role]);
  if (session?.role !== 'admin' && session?.role !== 'viewer') return <Navigate to={ROUTES.dataRegistration} replace />;

  const paneItems: PaneItem[] = categories.map(label => ({
    key: label, label, icon: CATEGORY_ICON[label], active: category === label,
    onClick: () => { clear(); setCategory(label); },
  }));

  return <PaneFrame pane={<SidePane title="사전 종류" items={paneItems} />} title="맵스사전"
    sub="공공표준과 전체 고객사의 등록 표준을 조회해요."
    actions={<button type="button" className="dict-btn" disabled={!api || pending || !CATEGORY_KEY[category]} onClick={() => void search(query.trim(), 1)}>새로 조회</button>}>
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
        {!CATEGORY_KEY[category] ? <p className="dict-note" role="status">{category} 조회는 준비 중이에요.</p> : <>
          {!referenceCategory && <div className="dict-actions">
            <label htmlFor="dictionary-company">고객사</label>
            <select id="dictionary-company" className="dict-input" value={companyId} onChange={event => setCompanyId(event.target.value)}>
              <option value="">전체 고객사</option>
              {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
            </select>
          </div>}
          <form className="dict-form" onSubmit={event => { event.preventDefault(); void search(query.trim(), 1); }}>
            <label className="dict-sr" htmlFor="snapshot-term-query">용어 검색</label>
            <div className="dict-field">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
              <input id="snapshot-term-query" className="dict-input" value={query} maxLength={120} onChange={event => setQuery(event.target.value)} placeholder="표준명 또는 영문명" />
            </div>
            <button className="dict-btn primary" disabled={!api || pending}>검색</button>
            <button type="button" className="dict-btn" onClick={() => { setQuery(''); void search('', 1); }}>초기화</button>
          </form>
          {!api && <p className="dict-note" role="status">맵스사전 API 연결을 확인해 주세요.</p>}
          {pending && <p className="dict-note" role="status">서버 근거를 확인하고 있어요.</p>}
          {error && <p className="dict-note err" role="alert">{error}</p>}
          {page && <><p className="dict-meta" role="status">{referenceCategory ? '확정 기준표준' : '프로젝트표준'} {page.projectTotal.toLocaleString()}건
              {page.publicStatus === 'ok' ? ' · 공공표준 ' + page.publicTotal.toLocaleString() + '건' : ''}</p>
            {PUBLIC_STATUS[page.publicStatus] && <p className="dict-note err" role="alert">{PUBLIC_STATUS[page.publicStatus]} 등록 프로젝트표준은 별도로 조회됩니다.</p>}
            {!page.terms.length ? <p className="dict-empty">조회 가능한 일치 항목이 없어요.</p> : <div className="dict-table-wrap"><table className="dict-table">
              <thead><tr><th>표준명</th><th>{category === '표준코드' ? '코드값' : '영문명 / 별칭'}</th><th>자료형</th><th>고객사 / 출처</th><th>정의</th></tr></thead>
              <tbody>{page.terms.map(term => <tr key={term.id} className={selected?.id === term.id ? 'on' : undefined}><td><button type="button" className="dict-term" aria-pressed={selected?.id === term.id}
                onClick={() => { setSelected(term); setAnswers([]); }}>{term.label}</button></td>
                <td>{term.physicalName || term.aliases.join(', ') || '—'}</td><td>{term.dataType || '—'}</td>
                <td>{term.source === 'reference_standard' ? '확정 기준표준' : term.source === 'public_standard' ? (referenceCategory ? '공공표준 · 기준 사전' : '공공표준 · Azure AI Search') : term.companyName + ' · ' + (term.kind === 'standard_word' ? '표준단어' : '표준용어')}</td>
                <td>{term.definition || '—'}</td></tr>)}</tbody>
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
