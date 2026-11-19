import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDirectCsvSession, type ReviewDraft } from '../ai/DirectCsvSession';
import { downloadPreviewText, targetOutputNames } from '../aiLocal/targetOutputNames';
import { AgentIcon } from '../aiLocal/AgentIcons';
import { ROUTES } from '../../routes';
import { AiWorkflowProgress } from '../../layout/AiWorkflowProgress';
import './mappingErd.css';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
type Edge = { key: string; sourceId: string; targetId: string; d: string; x1: number; y1: number; x2: number; y2: number };

/** Consolidated, preview-only ERD: N Source tables to multiple draft Targets. */
export function MappingErd({ customerName, tasks }: { customerName: string; tasks: ReviewDraft[] }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLElement>());
  const [edges, setEdges] = useState<Edge[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hoverSource, setHoverSource] = useState<string | null>(null);
  const [tab, setTab] = useState<'table' | 'json' | 'ddl'>('table');
  const [outputTarget, setOutputTarget] = useState('all');
  const [copied, setCopied] = useState(false);

  const details = useMemo(() => tasks.map(({ preview, workspace }) => {
    const columns = (preview.targetDraft?.columns ?? []).map(column => ({
      id: column.id, physicalName: column.name, type: column.type, sourceId: column.sourceId,
    }));
    const task = { id: preview.previewId, targetPhysical: workspace.physicalName || '물리명 미지정',
      targetLogical: workspace.logicalName || '미확정 Target', columns };
    const table = { id: preview.revision, table: 'Source CSV', label: '서버 분석',
      columns: preview.standardization.map((row, index) => ({
        name: row.sourceName, sourceType: preview.inferredColumns[index].type, id: row.id,
      })) };
    const links = (preview.mapping?.targets ?? []).flatMap(target =>
      target.status !== 'candidate' ? [] : target.candidates.flatMap(candidate => {
        const source = table.columns.find(column => column.id === candidate.sourceId);
        if (!source || !columns.some(column => column.id === target.id)) return [];
        return [{ table, link: { source: source.name, targetId: target.id, transform: candidate.transform } }];
      }));
    return { task, tables: [table], links };
  }), [tasks]);
  const sources = details.map(item => item.task);
  const sourceTables = useMemo(() => Array.from(new Map(details.flatMap(item => item.tables).map(table => [table.id, table])).values()), [details]);
  const previewLinks = details.flatMap(item => item.links.map(({ table, link }) => ({ task: item.task, table, link })));
  const selected = sources.find(task => task.id === outputTarget);
  const exports = details.filter(row => !selected || row.task.id === selected.id);
  const json = JSON.stringify({ preview: true, confirmed: false, targets: exports.map(row => ({
    ...row.task, sources: row.tables, candidateLinks: row.links.map(item => item.link)
  })) }, null, 2);
  const sqlTypes: Record<string, string> = { string: 'NVARCHAR(MAX)', integer: 'BIGINT', decimal: 'DECIMAL(38, 10)',
    boolean: 'BIT', date: 'DATE', datetime: 'DATETIME2' };
  const ddl = exports.map(({ task }) => {
    const name = targetOutputNames(task.targetPhysical);
    if (!name || !task.columns.length || task.columns.some(column => !/^[A-Za-z][A-Za-z0-9_]{0,127}$/.test(column.physicalName)
      || !Object.prototype.hasOwnProperty.call(sqlTypes, column.type))) return '-- 유효한 Target 물리명 또는 자료형이 없어 DDL을 생성하지 않았습니다.';
    return `-- 미확정 미리보기\nCREATE TABLE [${name.tableName}] (\n${task.columns.map(column =>
      `  [${column.physicalName}] ${sqlTypes[column.type]}`).join(',\n')}\n);`;
  }).join('\n\n');
  const previewName = selected && targetOutputNames(selected.targetPhysical);
  const outputName = tab === 'json' ? previewName?.jsonFileName ?? 'MAPS_Mapping_Preview.json' : previewName?.ddlFileName ?? 'MAPS_Target_Preview.sql';
  const data = tab === 'json' ? json : ddl;
  const usedTargetColumns = new Set(previewLinks.map(({ task, link }) => `${task.id}:${link.targetId}`));

  const setRef = (key: string) => (element: HTMLElement | null) => {
    if (element) rowRefs.current.set(key, element);
    else rowRefs.current.delete(key);
  };
  const edgeSignature = JSON.stringify(previewLinks.map(({ task, table, link }) => [task.id, table.id, link.source, link.targetId]));
  const measure = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const box = wrap.getBoundingClientRect();
    const next: Edge[] = [];
    for (const { task, table, link } of previewLinks) {
      const from = rowRefs.current.get(`src:${table.id}:${link.source}`);
      const to = rowRefs.current.get(`tgt:${task.id}:${link.targetId}`);
      if (!from || !to) continue;
      const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
      const x1 = a.right - box.left, y1 = a.top + a.height / 2 - box.top;
      const x2 = b.left - box.left, y2 = b.top + b.height / 2 - box.top;
      const mid = (x1 + x2) / 2;
      next.push({ key: `${task.id}:${table.id}:${link.source}:${link.targetId}`, sourceId: table.id, targetId: task.id,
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
      <div><div className="am-erd-banner-kicker">매핑 후보 · {customerName} · 미확정</div>
        <h2>원본 {sourceTables.length}개 → Target {tasks.length}개 누적 매핑</h2>
        <p>이 세션에서 검토 목록에 추가한 서버 분석을 표시합니다. 실제 Gold 적재·DB 실행은 하지 않습니다.</p>
      </div>
    </div>

    <div className="am-erd-kpis">
      {[{ label: '원본 테이블', value: `${sourceTables.length}개` }, { label: '검토 Target', value: `${tasks.length}개` },
        { label: '연결 후보', value: `${previewLinks.length}개` },
        { label: '원본 없는 Target 컬럼', value: `${sources.reduce((sum, task) => sum + task.columns.filter(column => !usedTargetColumns.has(`${task.id}:${column.id}`)).length, 0)}개` }]
        .map(item => <div key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>)}
    </div>
    <div className="am-erd-card">
      <div className="am-erd-card-head"><div><strong>ERD · 원본 → 다중 Target</strong><span>왼쪽 원본에 마우스를 올리면 그 원본의 연결만 진해집니다. 검토 Target만 표시됩니다.</span></div>
        <span className="am-erd-legend"><i className="candidate" />연결 후보</span>
      </div>
      <div className="am-erd-scroll"><div className="am-erd-canvas" ref={wrapRef}>
        <svg className="am-erd-lines" width={size.w} height={size.h} aria-hidden="true">
          {edges.map(edge => <g key={edge.key} opacity={hoverSource && hoverSource !== edge.sourceId ? 0.12 : 1}>
            <path d={edge.d} fill="none" strokeWidth={hoverSource === edge.sourceId ? 2.5 : 1.4} strokeDasharray="6 5"
              style={{ stroke: hoverSource === edge.sourceId ? 'var(--f1D1D1F)' : 'var(--f8E8E93)' }} />
            <circle cx={edge.x1} cy={edge.y1} r={3} style={{ fill: 'var(--bFFFFFF)', stroke: 'var(--f1D1D1F)' }} strokeWidth={1.4} />
            <circle cx={edge.x2} cy={edge.y2} r={3} style={{ fill: 'var(--b1D1D1F)' }} />
          </g>)}
        </svg>
        <div className="am-erd-sources">{sourceTables.map(table => {
          const used = table.columns.filter(column => previewLinks.some(item => item.table.id === table.id && item.link.source === column.name));
          return <div key={table.id} className="am-erd-entity" onMouseEnter={() => setHoverSource(table.id)} onMouseLeave={() => setHoverSource(null)}>
            <div className="am-erd-entity-head"><strong>{table.table}</strong><span>{table.label} · 원본</span></div>
            {used.map(column => <div key={column.name} ref={setRef(`src:${table.id}:${column.name}`)} className="am-erd-row">
              <span style={{ fontFamily: mono }}>{column.name}</span><em>{column.sourceType}</em>
            </div>)}
            {used.length === 0 && <div className="am-erd-row muted">연결 후보 없음</div>}
            <div className="am-erd-row foot">전체 {table.columns.length}개 중 {used.length}개 사용</div>
          </div>;
        })}</div>
        <div className="am-erd-target">{sources.map((task, index) => <div key={task.id} className={`am-erd-entity target am-erd-target-${index % 2 === 0 ? 'blue' : 'green'}`}>
          <div className="am-erd-entity-head"><strong>{task.targetPhysical}</strong><span>{task.targetLogical} · Target · 매핑 후보</span></div>
          {task.columns.map(column => <div key={column.id} ref={setRef(`tgt:${task.id}:${column.id}`)}
            className={`am-erd-row${usedTargetColumns.has(`${task.id}:${column.id}`) ? '' : ' muted'}`}>
            <span style={{ fontFamily: mono }}>{column.physicalName}</span>
            <em>{column.type.toLowerCase()}</em>
          </div>)}
        </div>)}</div>
      </div></div>
    </div>
    <div className="am-erd-card">
      <div className="am-erd-card-head"><div><strong>검토용 Target 모델 출력</strong>
        <span>Gold 기본 이름은 Target 물리명 기준으로 예상하며 실제 적재는 미연동입니다.</span></div>
      </div>
      <div className="am-erd-tabs" role="tablist" aria-label="매핑 결과 출력">
        <select value={outputTarget} aria-label="출력할 Target 선택" onChange={event => setOutputTarget(event.target.value)}>
          <option value="all">전체 Target {tasks.length}개</option>
          {sources.map(task => <option key={task.id} value={task.id}>{task.targetPhysical}</option>)}
        </select>
        {(['table', 'json', 'ddl'] as const).map(key => <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{key === 'table' ? '테이블' : key === 'json' ? 'JSON' : 'DDL'}</button>)}
        <button type="button" className="copy" disabled={tab === 'table'} onClick={copy}>{copied ? '복사했어요' : `${tab === 'json' ? 'JSON' : 'DDL'} 복사`}</button>
        <button type="button" className="copy" disabled={tab === 'table'} onClick={() => downloadPreviewText(outputName, data, tab === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8')}>
          {tab === 'json' ? 'JSON 다운로드' : 'DDL 다운로드'}
        </button>
      </div>
      {tab === 'table' ? <div className="maps-target-table-wrap"><table className="maps-target-table"><thead>
        <tr><th>Target</th><th>컬럼</th><th>연결 후보</th><th>예상 Gold 이름</th></tr></thead>
        <tbody>{exports.map(({ task, links }) => <tr key={task.id}><td>{task.targetLogical}</td><td>{task.columns.length}</td>
          <td>{links.length}</td><td>{targetOutputNames(task.targetPhysical)?.goldBaseName ?? '미지정'} · 미연동</td></tr>)}</tbody>
      </table></div> : <pre className="am-erd-code" aria-label={tab === 'json' ? '매핑 JSON' : 'Target DDL'}>{data}</pre>}
    </div>
  </section>;
}

/** A read-only overview of the Target drafts added to this session. */

export function MappingResultsPage() {
  const { drafts } = useDirectCsvSession();
  return <main className="maps-local-page maps-dev-target">
    <AiWorkflowProgress />
    <header className="maps-local-heading">
      <h1>누적 Source–Target ERD</h1>
      <Link to={ROUTES.aiTargetFinal} className="maps-local-button">최종 Target 검토로</Link>
    </header>
    {drafts.length > 0 ? <MappingErd customerName="세션 검토 목록" tasks={drafts} /> :
      <p role="status">검토 목록에 추가한 Target 초안이 없습니다.</p>}
  </main>;
}
