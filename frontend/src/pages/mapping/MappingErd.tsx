import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDevAiFlow } from '../aiLocal/DevAiFlow';
import './mapping.css';
import { useSession } from '../../session/SessionContext';
import type { CompletedTarget } from '../aiLocal/completedTargetModel';
import { completedTargetsJson } from '../aiLocal/completedTargetModel';
import { buildLinks, mappingDdl, mappingSpec } from '../aiLocal/targetAgentModel';
import { downloadPreviewText, targetOutputNames } from '../aiLocal/targetOutputNames';
import { downloadTargetModelWorkbook } from '../aiLocal/targetModelWorkbook';
import { AgentIcon } from '../aiLocal/AgentIcons';
import { ROUTES } from '../../routes';
import { AiWorkflowProgress } from '../../layout/AiWorkflowProgress';
import { useSelectedBatch } from '../../session/selectedBatch';
import { OperationalWorkbookButton } from './OperationalWorkbookButton';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
type Edge = { key: string; sourceId: string; sourceColumn: string; targetId: string; targetColumnId: string; d: string; x1: number; y1: number; x2: number; y2: number };

/** Consolidated, preview-only ERD: N Source tables to multiple candidate Targets. */
export function MappingErd({ customerName, tasks }: { customerName: string; tasks: CompletedTarget[] }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLElement>());
  const [edges, setEdges] = useState<Edge[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hoverSource, setHoverSource] = useState<string | null>(null);
  const [hoverRow, setHoverRow] = useState<{ source?: string; target?: string } | null>(null);
  const [tab, setTab] = useState<'json' | 'ddl'>('json');
  const [outputTarget, setOutputTarget] = useState('all');
  const [copied, setCopied] = useState(false);

  const details = useMemo(() => tasks.map(task => ({
    task,
    tables: task.sources,
    links: task.sources.flatMap(table => buildLinks(table, task.columns, task.overrides)
      .filter(link => link.source !== null).map(link => ({ table, link }))),
  })), [tasks]);
  const sourceTables = useMemo(() => Array.from(new Map(details.flatMap(item => item.tables).map(table => [table.id, table])).values()), [details]);
  const candidateLinks = details.flatMap(item => item.links.map(({ table, link }) => ({ task: item.task, table, link })));
  const selected = tasks.find(task => task.id === outputTarget);
  const json = selected
    ? JSON.stringify(mappingSpec({ customerName, targetLogical: selected.targetLogical, targetPhysical: selected.targetPhysical, columns: selected.columns, tables: selected.sources, overrides: selected.overrides }), null, 2)
    : JSON.stringify({ ...completedTargetsJson(customerName, tasks), mappingDetails: details.map(({ task, tables }) => mappingSpec({ customerName, targetLogical: task.targetLogical, targetPhysical: task.targetPhysical, columns: task.columns, tables, overrides: task.overrides })) }, null, 2);
  const ddl = selected
    ? mappingDdl({ customerName, targetLogical: selected.targetLogical, targetPhysical: selected.targetPhysical, columns: selected.columns, tables: selected.sources, overrides: selected.overrides })
    : details.map(({ task, tables }) => mappingDdl({ customerName, targetLogical: task.targetLogical, targetPhysical: task.targetPhysical, columns: task.columns, tables, overrides: task.overrides })).join('\n\n');
  const previewName = selected && targetOutputNames(selected.targetPhysical);
  const outputName = tab === 'json' ? previewName?.jsonFileName ?? 'MAPS_Mapping_Preview.json' : previewName?.ddlFileName ?? 'MAPS_Target_Preview.sql';
  const data = tab === 'json' ? json : ddl;
  const usedTargetColumns = new Set(candidateLinks.map(({ task, link }) => `${task.id}:${link.targetId}`));

  const setRef = (key: string) => (element: HTMLElement | null) => {
    if (element) rowRefs.current.set(key, element);
    else rowRefs.current.delete(key);
  };
  const edgeSignature = JSON.stringify(candidateLinks.map(({ task, table, link }) => [task.id, table.id, link.source, link.targetId]));
  const measure = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const box = wrap.getBoundingClientRect();
    const next: Edge[] = [];
    for (const { task, table, link } of candidateLinks) {
      const from = rowRefs.current.get(`src:${table.id}:${link.source}`);
      const to = rowRefs.current.get(`tgt:${task.id}:${link.targetId}`);
      if (!from || !to) continue;
      const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
      const x1 = a.right - box.left, y1 = a.top + a.height / 2 - box.top;
      const x2 = b.left - box.left, y2 = b.top + b.height / 2 - box.top;
      const mid = (x1 + x2) / 2;
      next.push({ key: `${task.id}:${table.id}:${link.source}:${link.targetId}`, sourceId: table.id, sourceColumn: link.source!, targetId: task.id, targetColumnId: link.targetId,
        d: `M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`, x1, y1, x2, y2 });
    }
    setSize({ w: box.width, h: box.height });
    setEdges(next);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edgeSignature]);

  useLayoutEffect(() => {
    measure();
    const wrap = wrapRef.current;
    if (!wrap) return;
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(wrap);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [measure]);

  const copy = () => navigator.clipboard?.writeText(data).then(() => {
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }).catch(() => setCopied(false));

  return <section aria-label="다중 Target 매핑 결과 대시보드" className="am-erd-dashboard">
    <div className="am-erd-banner">
      <span className="am-erd-banner-icon"><AgentIcon name="check" size={22} strokeWidth={2.2} /></span>
      <div><div className="am-erd-banner-kicker">매핑 후보 · {customerName} · DEV 서버 근거</div>
        <h2>원본 {sourceTables.length}개 → Target {tasks.length}개 누적 매핑</h2>
        <p>세션에 모인 Target별 서버 연결 후보를 표시합니다. 실제 Gold 적재·DB 실행은 하지 않습니다.</p>
      </div>
    </div>

    <div className="am-erd-kpis">
      {[{ label: '원본 테이블', value: `${sourceTables.length}개` }, { label: '검토용 Target', value: `${tasks.length}개` },
        { label: '연결 후보', value: `${candidateLinks.length}개` },
        { label: '원본 없는 Target 컬럼', value: `${tasks.reduce((sum, task) => sum + task.columns.filter(column => !usedTargetColumns.has(`${task.id}:${column.id}`)).length, 0)}개` }]
        .map(item => <div key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>)}
    </div>
    <div className="am-erd-card">
      <div className="am-erd-card-head"><div><strong>ERD · 원본 → 다중 Target</strong><span>왼쪽 원본에 마우스를 올리면 그 원본의 연결만 진해집니다. 검토용 Target만 표시됩니다.</span></div>
        <span className="am-erd-legend"><span><i className="dashed" />연결 후보</span><span><b className="am-erd-pk-badge">PK</b>사용자 지정</span></span>
      </div>
      <div className="am-erd-scroll"><div className="am-erd-canvas" ref={wrapRef}>
        <svg className="am-erd-lines" width={size.w} height={size.h} aria-hidden="true">
          {edges.map(edge => { const active = hoverRow ? hoverRow.source === `${edge.sourceId}:${edge.sourceColumn}` || hoverRow.target === `${edge.targetId}:${edge.targetColumnId}` : hoverSource === edge.sourceId; return <g key={edge.key} opacity={(hoverSource || hoverRow) && !active ? 0.12 : 1}>
            <path d={edge.d} fill="none" strokeWidth={active ? 3 : 1.4} strokeDasharray="6 5"
              style={{ stroke: active ? '#E3B341' : 'var(--f8E8E93)', transition: 'stroke 120ms ease' }} />
            <circle cx={edge.x1} cy={edge.y1} r={3} style={{ fill: 'var(--bFFFFFF)', stroke: 'var(--f1D1D1F)' }} strokeWidth={1.4} />
            <circle cx={edge.x2} cy={edge.y2} r={3} style={{ fill: 'var(--b1D1D1F)' }} />
          </g>; })}
        </svg>
        <div className="am-erd-sources">{sourceTables.map(table => {
          const used = table.columns.filter(column => candidateLinks.some(item => item.table.id === table.id && item.link.source === column.name));
          return <div key={table.id} className="am-erd-entity" onMouseEnter={() => setHoverSource(table.id)} onMouseLeave={() => setHoverSource(null)}>
            <div className="am-erd-entity-head"><strong>{table.table}</strong><span>{table.label} · 원본</span></div>
            {used.map(column => <div key={column.name} ref={setRef(`src:${table.id}:${column.name}`)} className="am-erd-row" onMouseEnter={() => setHoverRow({ source: `${table.id}:${column.name}` })} onMouseLeave={() => setHoverRow(null)}>
              <span style={{ fontFamily: mono }}>{column.name}</span><em>{column.sourceType}</em>
            </div>)}
            {used.length === 0 && <div className="am-erd-row muted">연결 후보 없음</div>}
            <div className="am-erd-row foot">전체 {table.columns.length}개 중 {used.length}개 사용</div>
          </div>;
        })}</div>
        <div className="am-erd-target">{tasks.map((task, index) => <div key={task.id} className={`am-erd-entity target am-erd-target-${index % 2 === 0 ? 'blue' : 'green'}`}>
          <div className="am-erd-entity-head"><strong>{task.targetPhysical}</strong><span>{task.targetLogical} · Target · 매핑 후보 · {task.columns.some(column => column.primaryKey === true) ? 'PK 지정' : 'PK 미지정'}</span></div>
          {task.columns.map(column => <div key={column.id} ref={setRef(`tgt:${task.id}:${column.id}`)}
            className={`am-erd-row${usedTargetColumns.has(`${task.id}:${column.id}`) ? '' : ' muted'}`} onMouseEnter={() => setHoverRow({ target: `${task.id}:${column.id}` })} onMouseLeave={() => setHoverRow(null)}>
            <span className="am-erd-target-column" style={{ fontFamily: mono }}>{column.primaryKey === true && <b className="am-erd-pk-badge" title="사용자 지정 기본키 · GENERATE_ID (세션 설계, 엔진 미연동)" aria-label="사용자 지정 PK">PK</b>}{column.physicalName}</span>
            <em>{column.type.toLowerCase()}</em>
          </div>)}
        </div>)}</div>
      </div></div>
    </div>
    <div className="am-erd-card">
      <div className="am-erd-card-head"><div><strong>검토용 Target 모델 출력</strong>
        <span>브라우저 미리보기이며 운영 확정 결과가 아닙니다. 확정 Excel은 서버 승인 장부에서 다운로드하세요.</span></div>
        <button type="button" className="maps-local-button dark" onClick={() => downloadTargetModelWorkbook(tasks)}>미리보기 Excel 다운로드</button>
      </div>
      <div className="am-erd-tabs" role="tablist" aria-label="매핑 결과 출력">
        <select value={outputTarget} aria-label="출력할 Target 선택" onChange={event => setOutputTarget(event.target.value)}>
          <option value="all">전체 Target {tasks.length}개</option>
          {tasks.map(task => <option key={task.id} value={task.id}>{task.targetPhysical}</option>)}
        </select>
        {(['json', 'ddl'] as const).map(key => <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{key === 'json' ? 'JSON' : 'DDL'}</button>)}
        <button type="button" className="copy" onClick={copy}>{copied ? '복사했어요' : `${tab === 'json' ? 'JSON' : 'DDL'} 복사`}</button>
        <button type="button" className="copy" onClick={() => downloadPreviewText(outputName, data, tab === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8')}>
          {tab === 'json' ? 'JSON 다운로드' : 'DDL 다운로드'}
        </button>
      </div>
      <pre className="am-erd-code" aria-label={tab === 'json' ? '매핑 JSON' : 'Target DDL'}>{data}</pre>
    </div>
  </section>;
}

/** A separate results route shown only after explicit mapping confirmation. */
export function MappingResultsPage() {
  const flow = useDevAiFlow();
  const { session } = useSession();
  const batchId = useSelectedBatch()?.id;
  if (!session || session.role === 'requester') return <main className="maps-local-page"><section className="maps-local-card">관리자 또는 조회자 계정에서만 매핑 결과를 볼 수 있습니다.</section></main>;
  return <><AiWorkflowProgress /><main className="maps-local-page maps-demo-erd">
    <div className="maps-local-heading">
      <div><div className="maps-local-kicker">매핑 후보 · 누적 결과 · DEV</div><h1>ERD · Target 모델 결과</h1><p>서버 매핑 후보을 모아 확인합니다. 새 Target은 별도 작업으로 설계할 수 있습니다.</p></div>
      <div className="maps-local-heading-actions">
        <Link to={ROUTES.aiMapping} className="maps-local-button link">매핑 검토로</Link>
        {session.role === 'admin' && batchId && <OperationalWorkbookButton key={batchId} batchId={batchId} />}
        <Link to={ROUTES.gold} aria-disabled="true" className="maps-local-button dark" onClick={event => event.preventDefault()}>다음 작업 · Gold로</Link>
      </div>
    </div>
    {flow.mappingTasks.length > 0 ? <MappingErd customerName={flow.customerName} tasks={flow.mappingTasks} /> :
      <section className="am-locked"><strong>서버 매핑 후보가 준비되면 ERD를 확인할 수 있습니다</strong><p>Target 설계에서 검토용 초안을 만든 뒤 다시 열어 주세요.</p><Link to={ROUTES.aiMapping} className="maps-local-button">매핑 검토로</Link></section>}
  </main></>;
}
