// 2026-11-30(월) [빨간색으로 막아둔 사용 불가 DB 칸을 없애 달라는 요청]으로 사용 불가 DB 안내 제거
// 2026-11-30(월) [대상 DB로 넘길 테이블 구조(CREATE TABLE)를 입력하는 요청]으로 스키마 입력칸 추가
// 2026-11-29(일) [Gold 테이블을 Azure SQL · MySQL · PostgreSQL로 내보내려고] 대상 DB 내보내기 패널 추가
import { useCallback, useEffect, useState } from 'react';
import { useConfirm } from '../../components/Confirm';
import { useDataProvider } from '../../data/DataProviderContext';
import { checkExportSchema, engineStates, exportErrorMessage, isValidExportTable, SCHEMA_DDL_MAX, type BatchExportInfo, type ExportTargetInfo } from '../../data/goldExport';
import { useSelectedBatch } from '../../session/selectedBatch';
import { useSession } from '../../session/SessionContext';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const card = { background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '18px 24px', marginBottom: 16 } as const;
const SAMPLE_DDL = `CREATE TABLE CONSULTATION_EVENT (
    CONSULTATION_EVENT_NO VARCHAR(64) NOT NULL PRIMARY KEY,
    CONSULTATION_CONTENT VARCHAR(4000),
    CONSULTATION_EVENT_DTM DATETIME
);`;
const STATUS = {
  running: { label: '내보내는 중', color: 'var(--f1D1D1F)', bg: 'var(--bF2F2F4)' },
  succeeded: { label: '내보냈어요', color: 'var(--accent)', bg: 'var(--accent-soft)' },
  failed: { label: '실패했어요', color: 'var(--danger)', bg: 'var(--danger-bg)' },
} as const;

export function GoldExportPanel() {
  const provider = useDataProvider();
  const api = provider.goldExport;
  const { session } = useSession();
  const confirm = useConfirm();
  const batchId = useSelectedBatch()?.id;
  const viewer = session?.role === 'viewer';
  const [targets, setTargets] = useState<ExportTargetInfo[]>();
  const [rows, setRows] = useState<BatchExportInfo[]>([]);
  const [picked, setPicked] = useState<string>();
  const [table, setTable] = useState('');
  const [ddl, setDdl] = useState('');
  // 2026-11-30(월) [예시 DDL 확인하기 버튼 요청]으로 예시 표시 여부 추가
  const [showSample, setShowSample] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  // 2026-11-29(일) [Gold 적재가 끝난 뒤에만 내보내려고] 적재 완료 여부를 읽어 잠금에 쓰도록 추가
  const [goldLoaded, setGoldLoaded] = useState(false);
  const readGold = provider.getGoldLoadResult;

  const reload = useCallback(async () => {
    if (!api || !batchId) return;
    try {
      const [t, r] = await Promise.all([api.listTargets(), api.list(batchId)]);
      setTargets(t);
      setRows(r);
    } catch (err) {
      setError(exportErrorMessage(err));
    }
  }, [api, batchId]);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (!readGold || !batchId || goldLoaded) return;
    let off = false;
    const check = () => { readGold().then((r) => { if (!off && r?.exportReady) setGoldLoaded(true); }).catch(() => undefined); };
    check();
    const id = window.setInterval(check, 10000);
    return () => { off = true; window.clearInterval(id); };
  }, [readGold, batchId, goldLoaded]);
  const running = rows.some((r) => r.status === 'running');
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => void reload(), 5000);
    return () => window.clearInterval(id);
  }, [running, reload]);

  if (!api || !batchId) return null;
  const engines = engineStates(targets ?? [], goldLoaded);
  const open = engines.flatMap((e) => e.targets);
  const target = open.find((t) => t.id === picked) ?? open[0];
  const tableOk = isValidExportTable(table);
  const ddlError = checkExportSchema(ddl, table);
  const canStart = goldLoaded && !viewer && !working && !!target && tableOk && !ddlError;

  // 2026-11-30(월) [Gold 테이블을 CSV로 내려받으려고] CSV 내려받기 추가. 개인정보가 가려지지 않은 원본이라 한 번 확인한다
  const canCsv = goldLoaded && !viewer && !working && tableOk && !!api.downloadCsv;
  const downloadCsv = async () => {
    if (!api.downloadCsv || !canCsv) return;
    if (!(await confirm({ title: 'CSV로 내려받을까요?', message: `Gold 테이블 ${table}의 모든 행을 개인정보를 가리지 않은 원본 그대로 내려받아요.` }))) return;
    setWorking(true);
    setError('');
    try {
      const { blob, filename } = await api.downloadCsv(batchId, table);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename ?? `${table}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(exportErrorMessage(err));
    } finally {
      setWorking(false);
      void reload();
    }
  };

  const start = async () => {
    if (!target || !canStart) return;
    if (!(await confirm({ title: `${target.name}로 내보낼까요?`, message: `Gold 테이블 ${table}을(를) ${target.service}의 ${target.databaseName}에 내보내요. 대상에 같은 이름의 테이블이 있으면 내용을 모두 덮어쓰고, 스키마는 새로 만들 때만 적용돼요. 한 번 내보내면 다시 내보낼 수 없어요.`, confirmLabel: '내보내기' }))) return;
    setWorking(true);
    setError('');
    try {
      await api.start(batchId, target.id, table, ddl);
    } catch (err) {
      setError(exportErrorMessage(err));
    } finally {
      setWorking(false);
      void reload();
    }
  };

  // 2026-11-30(월) [내보내는 중 · 내보내기 성공을 하단 상태 바가 아닌 내보내기 위 상태 바에서 보여 달라는 요청]으로 내보내기 상태 바 추가
  const latest = rows.length ? rows.reduce((a, b) => (b.startedAt > a.startedAt ? b : a)) : undefined;
  const bar = working && !running
    ? { key: 'running' as const, title: '내보내는 중이에요', sub: '요청을 보내고 있어요.' }
    : latest
    ? {
      key: latest.status,
      title: latest.status === 'running' ? '내보내는 중이에요' : latest.status === 'succeeded' ? '내보내기에 성공했어요' : '내보내기에 실패했어요',
      sub: `${latest.tableName} → ${latest.targetName}`,
    }
    : undefined;

  return (
    <>
    {bar && (
      <div role="status" aria-live="polite" aria-label="내보내기 상태" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', marginBottom: 12, borderRadius: 14, color: STATUS[bar.key].color, background: STATUS[bar.key].bg }}>
        <svg className={bar.key === 'running' ? 'maps-bar-spin' : undefined} viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={bar.key === 'running' ? 'M12 3a9 9 0 1 0 9 9' : bar.key === 'succeeded' ? 'M5 12.5l4.5 4.5L19 7.5' : 'M12 7v6 M12 17h.01'} />
        </svg>
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <b style={{ fontSize: 14, fontWeight: 600 }}>{bar.title}</b>
          <span style={{ fontSize: 12.5, opacity: 0.85 }}>{bar.sub}</span>
        </span>
      </div>
    )}
    <section style={card} aria-label="대상 DB로 내보내기">
      <h2 style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 600 }}>대상 DB로 내보내기</h2>
      <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginBottom: 12 }}>Gold 테이블을 대상 데이터베이스로 옮겨요. {goldLoaded ? '내보낼 DB를 골라 주세요.' : 'Gold 적재가 끝나면 내보낼 수 있어요.'}</div>
      {/* 2026-11-30(월) [내보낼 DB는 왼쪽, DDL 입력은 오른쪽에 두라는 요청]으로 두 칸 배치로 수정 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, alignItems: 'start' }}>
      <div>
      {targets === undefined ? <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>대상 연결을 불러오고 있어요.</div> : engines.map((e) => e.locked
        ? (
          <div key={e.engine} aria-disabled="true" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', marginBottom: 8, borderRadius: 12, border: '1px solid var(--fE5E5EA)', background: 'var(--bF2F2F4)', color: 'var(--f6E6E73)', cursor: 'not-allowed' }}>
            <span style={{ flex: 1 }}>
              <b style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{e.label}</b>
              <span style={{ display: 'block', fontSize: 12 }}>Gold 적재가 끝나면 열려요.</span>
            </span>
            <span style={{ fontSize: 12, fontWeight: 600 }}>잠겨 있어요</span>
          </div>
        )
        : e.open
        ? e.targets.map((t) => {
          const on = t.id === target?.id;
          return (
            <label key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', marginBottom: 8, borderRadius: 12, border: on ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)', cursor: 'pointer' }}>
              <input type="radio" name="export-target" checked={on} onChange={() => setPicked(t.id)} />
              <span style={{ flex: 1 }}>
                <b style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{t.name}</b>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--f6E6E73)' }}>{t.service} · {t.databaseName}</span>
              </span>
              <span style={{ fontSize: 12, padding: '3px 8px', borderRadius: 6, background: 'var(--bF2F2F4)' }}>{e.label}</span>
            </label>
          );
        })
        : null)}
      {targets !== undefined && goldLoaded && !engines.some((e) => e.open) && <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>내보낼 수 있는 DB가 아직 없어요.</div>}
      </div>
      <div>
        {/* 2026-11-30(월) [예시 DDL 확인하기 버튼 요청]으로 버튼과 예시 추가 */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
          <label htmlFor="export-ddl" style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>대상 DB 테이블 구조 (선택)</label>
          <button type="button" aria-expanded={showSample} aria-controls="export-ddl-sample" onClick={() => setShowSample((v) => !v)}
            style={{ font: 'inherit', fontSize: 12.5, fontWeight: 500, minHeight: 30, padding: '0 12px', borderRadius: 10, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>{showSample ? '예시 DDL 닫기' : '예시 DDL 확인하기'}</button>
        </div>
        {showSample && (
          <pre id="export-ddl-sample" aria-label="예시 DDL" style={{ margin: '0 0 8px', padding: '10px 12px', borderRadius: 10, background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)', fontFamily: mono, fontSize: 13, lineHeight: 1.5, overflowX: 'auto' }}>{SAMPLE_DDL}</pre>
        )}
        <textarea id="export-ddl" disabled={!goldLoaded} value={ddl} onChange={(e) => setDdl(e.target.value)} rows={9} maxLength={SCHEMA_DDL_MAX} spellCheck={false} aria-invalid={!!ddlError}
          placeholder={'CREATE TABLE CONSULTATION_EVENT (\n  CONSULTATION_EVENT_NO VARCHAR(64) NOT NULL PRIMARY KEY,\n  CONSULTATION_CONTENT VARCHAR(4000),\n  CONSULTATION_EVENT_DTM DATETIME\n)'}
          style={{ width: '100%', boxSizing: 'border-box', font: 'inherit', fontFamily: mono, fontSize: 13, lineHeight: 1.5, padding: '10px 12px', borderRadius: 10, resize: 'vertical', border: `1px solid ${ddlError ? 'var(--danger)' : 'var(--fE5E5EA)'}`, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)' }} />
        {/* 2026-11-30(월) [비워 두면 자동 생성 안내를 줄 바꿈해 빨간색으로 쓰라는 요청]으로 안내 문구 수정 */}
        <p style={{ margin: '6px 0 0', fontSize: 12.5, lineHeight: 1.6, color: 'var(--danger)' }}>
          {ddlError ?? (<>
            주의(!) 비워 두면 대상 테이블에서 자동으로 만들어요<br />
            내보낸 시각(한국 시간) 컬럼 EXPORTED_AT이 마지막에 더해져요. 테이블 이름은 Gold 테이블 이름과 같아야 하고, 대상에 이미 있으면 적용하지 않아요.
          </>)}
        </p>
      </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
        <label htmlFor="export-table" style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>Gold 테이블 이름</label>
        <input id="export-table" disabled={!goldLoaded} value={table} onChange={(e) => setTable(e.target.value.trim())} placeholder="예: gold_sales" spellCheck={false} aria-invalid={table !== '' && !tableOk}
          style={{ font: 'inherit', fontFamily: mono, fontSize: 13, minHeight: 36, padding: '0 10px', borderRadius: 10, border: `1px solid ${table !== '' && !tableOk ? 'var(--danger)' : 'var(--fE5E5EA)'}`, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)' }} />
        <button type="button" disabled={!canCsv} onClick={() => void downloadCsv()} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, marginLeft: 'auto', border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: canCsv ? 'pointer' : 'not-allowed', opacity: canCsv ? 1 : 0.5 }}>CSV로 내려받기</button>
        <button type="button" disabled={!canStart} onClick={() => void start()} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, marginLeft: 0, background: canStart ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)', color: 'var(--fFFFFFF)', cursor: canStart ? 'pointer' : 'not-allowed', opacity: canStart ? 1 : 0.5 }}>내보내기</button>
      </div>
      {table !== '' && !tableOk && <p style={{ margin: '8px 0 0', fontSize: 12.5, color: 'var(--danger)' }}>영문, 숫자, 밑줄만 쓸 수 있고 64자까지예요.</p>}
      {error && <p role="alert" style={{ margin: '10px 0 0', fontSize: 13, color: 'var(--danger)' }}>{error}</p>}
      {rows.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '14px 0 0', padding: 0, fontSize: 13 }}>
          {rows.map((r) => (
            <li key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 34, borderTop: '1px solid var(--fF0F0F2)' }}>
              <code style={{ fontFamily: mono, fontSize: 12 }}>{r.tableName}</code>
              <span style={{ color: 'var(--f6E6E73)' }}>{r.targetName}</span>
              <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 600, padding: '2px 8px', borderRadius: 6, color: STATUS[r.status].color, background: STATUS[r.status].bg }}>{STATUS[r.status].label}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
    </>
  );
}
