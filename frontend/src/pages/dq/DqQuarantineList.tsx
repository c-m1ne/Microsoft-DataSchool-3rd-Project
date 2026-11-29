// 2026-11-29(일) [DQ 결과 화면 3단계: 격리 상세를 Silver 격리 행 + Bronze 원본 값으로 보여주려고] 격리 행 목록 추가. 사용자 결정: 관리자만, 원본 그대로, 열람 기록 없음, 한 번에 30행
import { useEffect, useState } from 'react';
import { LoadErrorNote } from '../../components/LoadErrorNote';
import { useDataProvider } from '../../data/DataProviderContext';
import type { QuarantinePage } from '../../data/types';
import { failureReason, pageOffsets, pageRange } from './dqQuarantine.mjs';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const card = { background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 4 } as const;
const muted = { fontSize: 13, color: 'var(--f6E6E73)' } as const;
const pageButton = (on: boolean) => ({ font: 'inherit', fontSize: 14, fontWeight: 600, minHeight: 36, padding: '0 16px', borderRadius: 4, border: '1px solid var(--fD1D1D6)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: on ? 'pointer' : 'not-allowed', opacity: on ? 1 : 0.4 }) as const;
const time = (v: string | null) => (v ? new Date(v).toLocaleString('ko-KR') : '');

export function DqQuarantineList({ fileId }: { fileId: string }) {
  const provider = useDataProvider();
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<QuarantinePage | null | undefined>(undefined);
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!provider.getQuarantinePage) return;
    let alive = true;
    setPage(undefined);
    provider.getQuarantinePage(fileId, offset).then(
      (r) => {
        if (!alive) return;
        setPage(r);
        setError(false);
      },
      () => alive && setError(true),
    );
    return () => {
      alive = false;
    };
  }, [provider, fileId, offset, tick]);

  if (!provider.getQuarantinePage) return <section aria-label="격리 상세" style={{ ...card, padding: '32px 20px', ...muted }}>격리 상세는 관리자만 볼 수 있어요.</section>;
  if (error) return <LoadErrorNote onRetry={() => setTick((x) => x + 1)} />;
  if (page === undefined) return <section aria-label="격리 상세" style={{ ...card, padding: '32px 20px', ...muted }}>불러오는 중이에요.</section>;
  if (page === null) return <section aria-label="격리 상세" style={{ ...card, padding: '32px 20px', ...muted }}>격리 데이터를 아직 읽을 수 없어요.</section>;
  if (page.total === 0) return <section aria-label="격리 상세" style={{ ...card, padding: '32px 20px', ...muted }}>격리된 행이 없어요.</section>;

  const range = pageRange(page.total, page.offset, page.rows.length);
  const move = pageOffsets(page.total, page.offset, page.pageSize);
  return (
    <section aria-label="격리 상세" style={{ ...card, padding: 20 }}>
      <p style={{ margin: '0 0 12px', ...muted }}>원본 값을 그대로 보여요. 관리자만 볼 수 있어요.</p>
      {page.rows.map((r) => (
        <article key={`${r.fileId}/${r.recordId}`} style={{ padding: '14px 0', borderTop: '1px solid var(--fF0F0F2)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, ...muted }}>
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.fileName} · <span style={{ fontFamily: mono }}>{r.recordId}</span></span>
            <span style={{ flex: 'none' }}>{time(r.quarantinedAt)}</span>
          </div>
          {r.failures.length === 0 && <div style={{ marginTop: 6, fontSize: 14 }}>사유 조회 불가</div>}
          {r.failures.map((f, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginTop: 6, fontSize: 14 }}>
              <span style={{ fontFamily: mono, fontSize: 12, color: 'var(--f6E6E73)' }}>{f.column ?? '컬럼 조회 불가'}</span>
              <span>{failureReason(f)}</span>
              {f.value !== null && <span style={{ fontWeight: 600, padding: '2px 8px', borderRadius: 4, background: 'var(--bF2F2F4)', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.value === '' ? '(빈 값)' : f.value}</span>}
            </div>
          ))}
          {r.fields === null ? (
            <div style={{ marginTop: 6, ...muted }}>원본 값을 읽지 못했어요.</div>
          ) : (
            <details style={{ marginTop: 8 }}>
              <summary style={{ cursor: 'pointer', ...muted }}>전체 컬럼 보기</summary>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 220px) minmax(0, 1fr)', gap: '4px 16px', marginTop: 8, fontSize: 13 }}>
                {r.fields.map((x) => (
                  <div key={x.name} style={{ display: 'contents' }}>
                    <span style={{ fontFamily: mono, fontSize: 12, color: 'var(--f6E6E73)', overflowWrap: 'anywhere' }}>{x.name}</span>
                    <span style={{ overflowWrap: 'anywhere' }}>{x.value === null ? 'NULL' : x.value === '' ? '(빈 값)' : x.value}</span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </article>
      ))}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 8, paddingTop: 14, borderTop: '1px solid var(--fF0F0F2)' }}>
        <span style={muted}>{range ? `${range.from.toLocaleString('ko-KR')}~${range.to.toLocaleString('ko-KR')}행 / 전체 ${range.total.toLocaleString('ko-KR')}행` : '이 범위에는 격리된 행이 없어요.'}</span>
        <span style={{ display: 'flex', gap: 8 }}>
          <button type="button" disabled={move.prev === null} onClick={() => move.prev !== null && setOffset(move.prev)} style={pageButton(move.prev !== null)}>이전</button>
          <button type="button" disabled={move.next === null} onClick={() => move.next !== null && setOffset(move.next)} style={pageButton(move.next !== null)}>다음</button>
        </span>
      </div>
    </section>
  );
}
