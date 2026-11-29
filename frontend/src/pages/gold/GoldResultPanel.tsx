// 2026-11-29(일) [골드 적재 결과를 테이블별로 확인하려고] 골드 적재 결과 패널(요약 · 타깃 테이블 · 상세 탭) 추가
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useToast } from '../../components/Toast';
import { useDataProvider } from '../../data/DataProviderContext';
// 2026-11-29(일) [Gold 결과를 못 읽어도 적재 상태는 보여 주려고] 결과 안내 문구 규칙 연결 추가
import { CSV_LABEL, GOLD_PAGE_SIZE, LOAD_LABEL, formatCount, goldResultNotice, summarizeGoldResult, type Tone } from '../../data/goldResult';
import type { GoldLoadResult, GoldQuarantineRows, GoldTableResult, GoldTableRows } from '../../data/types';
import { useSession } from '../../session/SessionContext';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const card = { background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16 } as const;
const muted = { color: 'var(--f6E6E73)' } as const;
const th: CSSProperties = { height: 40, padding: '0 12px', textAlign: 'left', fontSize: 12, fontWeight: 700, color: 'var(--f6E6E73)', background: 'var(--bF5F5F7)', whiteSpace: 'nowrap' };
const td: CSSProperties = { padding: '10px 12px', borderBottom: '1px solid var(--fF0F0F2)', verticalAlign: 'middle' };
const tableStyle: CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: 13, fontVariantNumeric: 'tabular-nums' };

const TONE: Record<Exclude<Tone, 'na'>, CSSProperties> = {
  ok: { background: 'var(--accent-soft)', color: 'var(--accent)' },
  run: { background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)' },
  wait: { background: 'var(--bF2F2F4)', color: 'var(--f6E6E73)' },
  err: { background: 'var(--danger-bg)', color: 'var(--danger)' },
};

function Badge({ tone, children, small }: { tone: Tone; children: ReactNode; small?: boolean }) {
  if (tone === 'na') return <span style={{ fontSize: 12, ...muted }}>{children}</span>;
  return <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 12, fontWeight: 600, padding: small ? '1px 6px' : '3px 10px', borderRadius: 6, whiteSpace: 'nowrap', ...TONE[tone] }}>{children}</span>;
}

const outlineBtn = (enabled: boolean): CSSProperties => ({ font: 'inherit', fontSize: 14, fontWeight: 600, minHeight: 36, padding: '0 14px', borderRadius: 10, border: '1px solid var(--f1D1D1F)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: enabled ? 'pointer' : 'not-allowed', opacity: enabled ? 1 : 0.5, display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' });

const TABS = [['data', '적재 데이터'], ['quar', '검증 격리'], ['schema', '스키마'], ['run', '실행 상세']] as const;
type TabKey = (typeof TABS)[number][0];

const ICONS = {
  table: <path d="M3 5h18v14H3z M3 10h18 M9 5v14" />,
  db: <path d="M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6 M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />,
  warn: <path d="M12 3 2 20h20z M12 10v4 M12 17h.01" />,
  down: <path d="M12 4v11 M7 11l5 5 5-5 M5 20h14" />,
};

function Icon({ name, size = 22 }: { name: keyof typeof ICONS; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'down' ? 2 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[name]}</svg>;
}

export function GoldResultPanel() {
  const provider = useDataProvider();
  const { session } = useSession();
  const toast = useToast();
  const viewer = session?.role === 'viewer';
  const [result, setResult] = useState<GoldLoadResult | null | undefined>(undefined);
  const [selName, setSelName] = useState('');
  const [tab, setTab] = useState<TabKey>('data');

  const read = provider.getGoldLoadResult;
  const reload = useCallback(() => read?.call(provider).then(setResult).catch(() => setResult((cur) => (cur === undefined ? null : cur))), [provider, read]);
  useEffect(() => { void reload(); }, [reload]);

  const summary = useMemo(() => (result ? summarizeGoldResult(result.tables) : null), [result]);
  // 2026-11-29(일) [테이블별 결과가 없어도 적재 중이면 계속 확인하려고] 테이블이 없는 적재 중 상태도 다시 조회하도록 수정
  const active = (summary?.active ?? false) || (result?.tables.length === 0 && result.loadState === 'running');
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => void reload(), 5000);
    return () => window.clearTimeout(timer);
  }, [active, result, reload]);

  if (!read || !result || !summary) return null;
  const selected = result.tables.find((t) => t.name === selName) ?? result.tables[0];
  // 2026-11-29(일) [Gold 적재가 끝났는데 결과 화면이 안 뜬다는 제보] 테이블별 결과가 없으면 화면을 숨기지 않고 적재 상태와 이유를 안내하도록 수정
  if (!selected) {
    const notice = goldResultNotice(result);
    return (
      <section style={{ ...card, padding: 24, marginBottom: 16 }} aria-label="골드 적재 결과" aria-busy={active}>
        <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>골드 적재 결과</h2>
        <div style={{ fontSize: 13, ...muted, marginTop: 2 }}>{result.batchLabel}</div>
        <div style={{ marginTop: 16, fontSize: 15, fontWeight: 600 }}>{notice.title}</div>
        <p style={{ margin: '6px 0 0', fontSize: 14, ...muted }}>{notice.reason}{notice.detail ? ` (${notice.detail})` : ''}</p>
      </section>
    );
  }

  const act = async (run: (() => Promise<void>) | undefined, done: string) => {
    if (!run) return;
    try {
      await run();
      toast.show(done);
      await reload();
    } catch {
      toast.show('요청을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요');
    }
  };
  const download = (t: GoldTableResult) => act(provider.downloadGoldTableCsv && (() => provider.downloadGoldTableCsv!(t.name)), `${t.name} CSV 내려받기를 시작했어요`);
  const retry = (t: GoldTableResult) => act(provider.retryGoldTableCsv && (() => provider.retryGoldTableCsv!(t.name)), `${t.name} CSV를 다시 만들고 있어요`);
  const dlOn = !viewer && !!provider.downloadGoldTableCsv;
  const retryOn = !viewer && !!provider.retryGoldTableCsv;
  const offTitle = viewer ? '조회 권한으로는 할 수 없어요' : '백엔드 연동 후 사용할 수 있어요';
  const finished = summary.gold.kind !== 'running' ? result.finishedAt ?? '—' : '—';

  const stat = (icon: keyof typeof ICONS, label: string, value: string, partial?: boolean) => (
    <div style={{ ...card, flex: '1 1 220px', display: 'flex', alignItems: 'center', gap: 14, padding: '16px 18px' }}>
      <span style={{ width: 44, height: 44, flex: 'none', borderRadius: 12, background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} /></span>
      <div>
        <div style={{ fontSize: 13, ...muted }}>{label}{partial && <span style={{ marginLeft: 6 }}><Badge tone="wait" small>부분 집계</Badge></span>}</div>
        <div style={{ fontSize: 28, fontWeight: 800, lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      </div>
    </div>
  );

  return (
    <section style={{ ...card, padding: 24, marginBottom: 16 }} aria-label="골드 적재 결과" aria-busy={active}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 32px', paddingBottom: 20, borderBottom: '1px solid var(--fF0F0F2)' }}>
        <div style={{ flex: '1 1 240px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>골드 적재 결과</h2>
          <div style={{ fontSize: 13, ...muted, marginTop: 2 }}>{summary.gold.caption} · {result.batchLabel}</div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 28px' }}>
          <div><div style={{ fontSize: 12, ...muted, marginBottom: 4 }}>골드 적재</div><Badge tone={summary.gold.tone}>{summary.gold.text}</Badge></div>
          <div><div style={{ fontSize: 12, ...muted, marginBottom: 4 }}>CSV 생성</div><Badge tone={summary.csv.tone}>{summary.csv.text}</Badge></div>
          <div><div style={{ fontSize: 12, ...muted, marginBottom: 4 }}>완료 시각</div><div style={{ fontSize: 14, fontWeight: 600 }}>{finished}</div></div>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 20 }}>
        {stat('table', '적재 완료 테이블', `${summary.done} / ${summary.total}`)}
        {stat('db', '골드 반영 행', formatCount(summary.rows), summary.partial)}
        {stat('warn', '검증 격리 행', formatCount(summary.quarantined), summary.partial)}
      </div>

      <h3 style={{ margin: '28px 0 10px', fontSize: 16, fontWeight: 600 }}>타깃 테이블</h3>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ ...tableStyle, minWidth: 760 }}>
          <thead><tr><th style={th}>테이블</th><th style={{ ...th, textAlign: 'right' }}>골드 반영 행</th><th style={{ ...th, textAlign: 'right' }}>격리 행</th><th style={th}>적재 상태</th><th style={th}>CSV</th></tr></thead>
          <tbody>
            {result.tables.map((t) => {
              const on = t.name === selected.name;
              const [loadText, loadTone] = LOAD_LABEL[t.load];
              const [csvText, csvTone] = CSV_LABEL[t.csv];
              return (
                <tr key={t.name} style={{ background: on ? 'var(--bF2F2F4)' : 'transparent' }}>
                  <td style={td}><button type="button" aria-pressed={on} onClick={() => { setSelName(t.name); setTab('data'); }} style={{ font: 'inherit', fontSize: 14, color: 'var(--f1D1D1F)', background: 'none', border: 0, padding: '8px 0', cursor: 'pointer', textAlign: 'left', fontWeight: on ? 700 : 500 }}>{t.name}</button></td>
                  <td style={{ ...td, textAlign: 'right' }}>{formatCount(t.goldRows)}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{formatCount(t.quarantinedRows)}</td>
                  <td style={td}><Badge tone={loadTone}>{loadText}</Badge></td>
                  <td style={td}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      {t.csv === 'ready' && <button type="button" disabled={!dlOn} title={dlOn ? undefined : offTitle} onClick={() => void download(t)} style={outlineBtn(dlOn)}><Icon name="down" size={16} />CSV 다운로드</button>}
                      {t.csv === 'failed' && <button type="button" disabled={!retryOn} title={retryOn ? undefined : offTitle} onClick={() => void retry(t)} style={outlineBtn(retryOn)}>다시 생성</button>}
                      {t.csv !== 'ready' && <Badge tone={csvTone}>{csvText}</Badge>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p style={{ margin: '10px 0 0', fontSize: 13, ...muted }}>0은 확인된 0건이고, —는 아직 집계하지 못한 값이에요. 한 행이 여러 규칙을 어겨도 격리 행은 한 번만 세요.</p>

      <TableDetail key={selected.name} result={result} table={selected} tab={tab} onTab={setTab} />

      <p style={{ margin: '18px 0 0', fontSize: 13, ...muted }}>CSV를 만들지 못해도 골드 적재 완료 상태는 그대로예요. 다시 생성은 골드를 다시 적재하지 않고 내보내기만 다시 해요.</p>
    </section>
  );
}

function TableDetail({ result, table, tab, onTab }: { result: GoldLoadResult; table: GoldTableResult; tab: TabKey; onTab: (tab: TabKey) => void }) {
  const [loadText, loadTone] = LOAD_LABEL[table.load];
  const csvText = table.csv === 'none' ? 'CSV 생성 대상 아님' : `CSV ${CSV_LABEL[table.csv][0]}`;
  const loaded = table.load === 'done';
  const emptyMsg = table.load === 'failed' ? '적재에 실패해 보여 줄 데이터가 없어요.' : '적재가 끝나면 볼 수 있어요.';
  const run: Array<[string, string]> = [
    ['골드 실행 ID', result.goldRunId],
    ['매핑 실행 ID', result.mappingRunId],
    ['타깃 모델 버전', result.targetVersion],
    ['시작 시각', result.startedAt],
    ['완료 시각', table.load === 'done' || table.load === 'failed' ? result.finishedAt ?? '—' : '—'],
    ...(table.load === 'failed' ? [['실패 단계', table.failureStage ?? '—'], ['실패 사유', table.failureReason ?? '—']] as Array<[string, string]> : []),
  ];

  return (
    <section style={{ ...card, marginTop: 24, padding: '20px 22px' }} aria-label="선택한 테이블">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px 14px' }}>
        <h3 style={{ margin: 0, fontSize: 20, fontWeight: 700, letterSpacing: -0.2 }}>{table.name}</h3>
        <Badge tone={loadTone}>{loadText}</Badge>
        <span style={{ fontSize: 12, ...muted }}>{csvText}</span>
      </div>
      <div role="tablist" aria-label="테이블 상세" style={{ display: 'flex', gap: 22, flexWrap: 'wrap', margin: '14px 0 16px', borderBottom: '1px solid var(--fE5E5EA)' }}>
        {TABS.map(([key, label]) => {
          const on = tab === key;
          const text = key === 'quar' ? `${label} (${formatCount(table.quarantinedRows)})` : label;
          return <button key={key} type="button" role="tab" aria-selected={on} onClick={() => onTab(key)} style={{ font: 'inherit', fontSize: 15, padding: '10px 2px', background: 'none', border: 0, borderBottom: `2px solid ${on ? 'var(--f1D1D1F)' : 'transparent'}`, marginBottom: -1, cursor: 'pointer', color: 'var(--f1D1D1F)', fontWeight: on ? 700 : 500 }}>{text}</button>;
        })}
      </div>

      {tab === 'data' && (loaded ? <RowsView table={table} kind="data" /> : <Empty>{emptyMsg}</Empty>)}
      {tab === 'quar' && (loaded ? <RowsView table={table} kind="quar" /> : <Empty>{emptyMsg.replace('데이터', '격리 행')}</Empty>)}
      {/* 2026-11-29(일) [스키마를 아직 읽지 못한 경우 빈 표가 오류처럼 보여서] 컬럼이 없으면 안내 문구를 보여 주도록 수정 */}
      {tab === 'schema' && table.schema.length === 0 && <Empty>스키마를 아직 받지 못했어요.</Empty>}
      {tab === 'schema' && table.schema.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ ...tableStyle, minWidth: 520 }}>
            <thead><tr><th style={th}>컬럼명</th><th style={th}>타입</th><th style={th}>PK</th><th style={th}>NULL 허용</th></tr></thead>
            <tbody>{table.schema.map((c) => (
              <tr key={c.name}><td style={{ ...td, fontFamily: mono, fontSize: 12 }}>{c.name}</td><td style={{ ...td, fontFamily: mono, fontSize: 12 }}>{c.type}</td><td style={td}>{c.primaryKey ? 'PK' : ''}</td><td style={td}>{c.nullable ? '예' : '아니요'}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {tab === 'run' && (
        <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'minmax(120px, 200px) minmax(0, 1fr)', fontSize: 14 }}>
          {run.map(([k, v]) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt style={{ padding: '12px 0', borderBottom: '1px solid var(--fF0F0F2)', ...muted }}>{k}</dt>
              <dd style={{ margin: 0, padding: '12px 0', borderBottom: '1px solid var(--fF0F0F2)', fontWeight: 500, wordBreak: 'break-all' }}>{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div style={{ padding: '36px 0', textAlign: 'center', fontSize: 14, ...muted }}>{children}</div>;
}

function RowsView({ table, kind }: { table: GoldTableResult; kind: 'data' | 'quar' }) {
  const provider = useDataProvider();
  const [page, setPage] = useState(0);
  const [data, setData] = useState<GoldTableRows | GoldQuarantineRows | null | undefined>(undefined);
  const supported = kind === 'data' ? !!provider.getGoldTableRows : !!provider.getGoldQuarantineRows;

  useEffect(() => {
    if (!supported) { setData(null); return; }
    let alive = true;
    setData(undefined);
    const request = kind === 'data' ? provider.getGoldTableRows!(table.name, page) : provider.getGoldQuarantineRows!(table.name, page);
    request.then((v) => alive && setData(v)).catch(() => alive && setData(null));
    return () => { alive = false; };
  }, [provider, supported, kind, table.name, page, table.goldRows, table.quarantinedRows]);

  if (data === undefined) return <Empty>불러오는 중이에요.</Empty>;
  if (data === null) return <Empty>{supported ? '불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.' : '백엔드 연동 후 볼 수 있어요.'}</Empty>;
  if (data.total === 0) return <Empty>{kind === 'data' ? '골드 테이블에 반영된 행이 없어요.' : '검증에서 걸러진 행이 없어요.'}</Empty>;

  const from = page * GOLD_PAGE_SIZE + 1;
  const to = from + (data.rows.length || 1) - 1;
  const pager = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 12, fontSize: 13, ...muted }}>
      <span>{kind === 'data' ? `${formatCount(from)}–${formatCount(to)} / ${formatCount(data.total)}행` : `격리 ${formatCount(data.total)}행 중 ${formatCount(from)}–${formatCount(to)}행을 보여 줘요.`}</span>
      <span style={{ display: 'flex', gap: 8 }}>
        <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} style={outlineBtn(page > 0)}>이전</button>
        <button type="button" disabled={to >= data.total} onClick={() => setPage((p) => p + 1)} style={outlineBtn(to < data.total)}>다음</button>
      </span>
    </div>
  );

  if ('columns' in data) {
    return (
      <div>
        <p style={{ margin: '0 0 10px', fontSize: 13, ...muted }}>현재 골드 테이블 기준으로 보여 줘요. 위쪽 건수는 이번 실행 기록이에요.</p>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ ...tableStyle, minWidth: 520 }}>
            <thead><tr>{data.columns.map((c) => <th key={c} style={th}>{c}</th>)}</tr></thead>
            <tbody>{data.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} style={td}>{v}</td>)}</tr>)}</tbody>
          </table>
        </div>
        {pager}
      </div>
    );
  }
  return (
    <div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ ...tableStyle, minWidth: 560 }}>
          <thead><tr><th style={th}>행 식별자</th><th style={th}>실패 컬럼</th><th style={th}>규칙</th><th style={th}>사유</th></tr></thead>
          <tbody>{data.rows.map((r, i) => <tr key={`${r.rowId}-${i}`}><td style={td}>{r.rowId}</td><td style={td}>{r.column}</td><td style={{ ...td, fontFamily: mono, fontSize: 12 }}>{r.rule}</td><td style={td}>{r.reason}</td></tr>)}</tbody>
        </table>
      </div>
      {pager}
    </div>
  );
}
