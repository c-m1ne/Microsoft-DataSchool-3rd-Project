// 2026-11-30(월) [오른쪽 컬럼 상세 박스가 왼쪽 목록보다 짧게 끝나서]로 두 박스의 높이를 같게 늘려 아래까지 채우도록 수정
// 2026-11-30(월) [개발계 확인용 표시를 지우고 요약 카드 글씨를 선명하게, 아이콘 자리에 이모티콘을 넣어 달라는 요청]으로 범례 제거와 요약 카드 수정
// 2026-11-28(토) [승인된 프로파일링 리뷰 목업 반영]으로 요약 카드 · 컬럼 표 · 상세 패널 화면 추가 (확인 전 영역은 개발계에서 빨강 · 주황 박스로 표시)
// 2026-11-28(토) [결과가 없을 때도 개발계에서 박스를 확인하려고] 파일이 없어도 화면 틀을 비어 있는 채로 보이도록 수정
import { useEffect, useMemo, useState } from 'react';
import type { ProfilingColumn, ProfilingFile } from '../../data/types';
import { badCount, distributionNote, filterRows, hasDistribution, missRate, segments, summarize, valueType } from './profileReview.mjs';
import type { ReviewFilter } from './profileReview.mjs';
import { MarkDot } from './ReviewMark';

const n = (v: number) => v.toLocaleString('ko-KR');
const dash = <span style={{ color: 'var(--f6E6E73)' }}>—</span>;
const card = { background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 4 } as const;
const SEG_COLOR = { standard: 'var(--b1D1D1F)', normalizable: 'var(--b6E6E73)', invalid: 'var(--danger-solid)', null: 'var(--bAEAEB2)', blank: 'var(--bC7C7CC)' } as const;
const GRID = 'minmax(0, 1.6fr) 96px minmax(0, 1fr) 150px 80px 100px';

function SummaryCard({ label, value, tint, icon, on, onClick }: { label: string; value: number | null; tint: string; icon: string; on?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <span aria-hidden="true" style={{ width: 44, height: 44, flex: 'none', borderRadius: 4, background: tint, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22 }}>{icon}</span>
      <span>
        <span style={{ display: 'block', fontSize: 14, fontWeight: 600, color: 'var(--f3A3A3C)' }}>{label}</span>
        <span style={{ display: 'block', fontSize: 28, fontWeight: 800, lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>{value === null ? '—' : n(value)}</span>
      </span>
    </>
  );
  const style = { ...card, display: 'flex', alignItems: 'center', gap: 16, padding: 20, width: '100%', boxSizing: 'border-box', textAlign: 'left', color: 'inherit', font: 'inherit', borderColor: on ? 'var(--f1D1D1F)' : 'var(--fE5E5EA)' } as const;
  return onClick ? <button type="button" aria-pressed={on} onClick={onClick} style={{ ...style, cursor: 'pointer' }}>{body}</button> : <div style={style}>{body}</div>;
}

function Distribution({ d }: { d: NonNullable<ProfilingColumn['valueDistribution']> }) {
  const denom = d.validCount ?? null;
  const pct = (count: number, ratio?: number | null) => `${ratio != null ? Math.round(ratio * 1000) / 10 : denom ? Math.round((count / denom) * 1000) / 10 : '—'}%`;
  const max = Math.max(1, ...d.topValues.map((t) => t.count));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
      <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>
        {denom != null ? `값이 있는 ${n(denom)}건 기준` : '값이 있는 건수 기준'}{d.distinctCount != null ? ` · 서로 다른 값 ${n(d.distinctCount)}개` : ''}
      </div>
      {d.topValues.map((t, i) => (
        <div key={`${t.value}-${i}`} style={{ display: 'grid', gridTemplateColumns: 'minmax(48px, 88px) minmax(0, 1fr) auto', gap: 10, alignItems: 'center', fontSize: 13 }}>
          <span title={t.value} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>{t.value === '' ? '(빈 문자열)' : t.value}</span>
          <span aria-hidden="true" style={{ height: 8, borderRadius: 2, background: 'var(--bEDEDF0)', overflow: 'hidden' }}>
            <span style={{ display: 'block', height: '100%', width: `${(t.count / max) * 100}%`, background: 'var(--b1D1D1F)' }} />
          </span>
          <span style={{ color: 'var(--f3A3A3C)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{n(t.count)}건 · {pct(t.count, t.ratio)}</span>
        </div>
      ))}
      {d.otherCount != null && d.otherCount > 0 && (
        <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>
          나머지 {n(d.otherCount)}건{d.otherDistinctCount != null ? ` (값 ${n(d.otherDistinctCount)}개)` : ''}{d.otherRatio != null ? ` · ${Math.round(d.otherRatio * 1000) / 10}%` : ''}
        </div>
      )}
    </div>
  );
}

function Detail({ col, total }: { col?: ProfilingColumn; total: number | null }) {
  const seg = col ? segments(col) : null;
  const miss = col ? missRate(col) : null;
  const facts: Array<[string, string]> = [
    ['전체 행', total === null ? '—' : n(total)],
    ['NULL', col?.nullCount == null ? '—' : `${n(col.nullCount)}건`],
    ['빈값', col?.emptyCount == null ? '—' : `${n(col.emptyCount)}건`],
    ['고유값', col ? n(col.unique) : '—'],
    ['범위', col ? col.range : '—'],
  ];
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingBottom: 14, borderBottom: '1px solid var(--fE5E5EA)' }}>
        <span aria-hidden="true" style={{ width: 4, height: 24, borderRadius: 2, background: 'var(--b1D1D1F)' }} />
        <span style={{ fontSize: 20, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis' }}>{col ? col.name : '컬럼 상세'}</span>
      </div>
      {col?.pii && <div role="note" style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>개인정보 컬럼이라 건수와 비율만 보여요.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: '96px minmax(0, 1fr)', gap: '8px 12px', fontSize: 13 }}>
        {facts.map(([k, v]) => (
          <span key={k} style={{ display: 'contents' }}>
            <span style={{ color: 'var(--f6E6E73)' }}>{k}</span>
            <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{v}</span>
          </span>
        ))}
        <span style={{ color: 'var(--f6E6E73)' }}>누락률</span>
        <span style={{ fontWeight: 600 }}>{miss === null ? '—' : `${miss}%`}</span>
      </div>

      <div>
        <div style={{ fontSize: 16, fontWeight: 700 }}>형식 검사 결과</div>
        {seg ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 10 }}>
            <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>전체 {n(seg.sum)}건 기준</div>
            <div role="img" aria-label="형식 검사 결과 비율" style={{ display: 'flex', height: 16, borderRadius: 2, overflow: 'hidden', background: 'var(--bEDEDF0)' }}>
              {seg.items.map((s) => <div key={s.key} style={{ width: `${seg.sum > 0 ? (s.count / seg.sum) * 100 : 0}%`, background: SEG_COLOR[s.key] }} />)}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {seg.items.map((s) => (
                <div key={s.key} style={{ display: 'grid', gridTemplateColumns: '14px minmax(0, 1fr) auto', gap: 10, alignItems: 'center', fontSize: 13 }}>
                  <span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: 2, background: SEG_COLOR[s.key] }} />
                  <span>{s.label}</span>
                  <span style={{ color: 'var(--f3A3A3C)', fontVariantNumeric: 'tabular-nums' }}>{n(s.count)}건</span>
                </div>
              ))}
            </div>
            {!seg.matchesTotal && <div style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>다섯 값의 합이 전체 행과 달라요.</div>}
          </div>
        ) : (
          <div style={{ marginTop: 8, fontSize: 13, color: 'var(--f6E6E73)' }}>데이터 없음 · 형식 검사 결과를 아직 받지 못했어요.</div>
        )}
      </div>

      {/* 2026-11-29(일) [값 분포 컬럼이 column_profile에 생겨서] 빨간 자리표시자를 실제 값 분포로 바꿈 */}
      {/* 2026-11-29(일) [사용자 요청: 관측값 분포는 코드 · 범주만 보이기로 정해서] 관측값 분포의 주황 박스 제거 (필드 뜻 확인은 인계 문서에 확인 안 됨으로 남김) */}
      <div style={{ fontSize: 16, fontWeight: 700 }}>관측값 분포</div>
      {col && hasDistribution(col) && col.valueDistribution ? (
        <Distribution d={col.valueDistribution} />
      ) : (
        <div style={{ marginTop: 6, fontSize: 13, color: 'var(--f6E6E73)' }}>{col && distributionNote(col) ? `${distributionNote(col)}.` : '데이터 없음 · 값별 건수를 아직 받지 못했어요.'}</div>
      )}
    </>
  );
}

/** 프로파일링 리뷰: 요약 카드 · 컬럼 표 · 컬럼 상세 (파일 하나 기준) */
export function ProfileReviewBoard({ files, fileLabel, onFile }: { files: ProfilingFile[]; fileLabel?: string; onFile?: (label: string) => void }) {
  const file = files.find((f) => f.label === fileLabel) ?? files[0];
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => setSel(null), [file?.id]);
  const columns = file?.columns ?? [];
  const sum = useMemo(() => summarize(columns), [columns]);
  const rows = useMemo(() => filterRows(columns, { q, filter }), [columns, q, filter]);
  const current = columns.find((c) => c.name === sel) ?? rows[0] ?? columns[0];
  const chip = (k: ReviewFilter, label: string) => (
    <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} style={{ font: 'inherit', fontSize: 13, fontWeight: 600, minHeight: 32, padding: '0 14px', borderRadius: 4, cursor: 'pointer', border: `1px solid ${filter === k ? 'var(--b1D1D1F)' : 'var(--fD1D1D6)'}`, background: filter === k ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)', color: filter === k ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)' }}>{label}</button>
  );
  return (
    <>
      {!file && <div role="note" style={{ ...card, padding: '14px 20px', marginBottom: 16, fontSize: 14, color: 'var(--f6E6E73)' }}>데이터 없음 · 프로파일링 결과를 아직 받지 못했어요</div>}
      {files.length > 1 && file && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16, fontSize: 13, color: 'var(--f6E6E73)' }}>
          파일
          <select value={file?.label} onChange={(e) => onFile?.(e.target.value)} style={{ font: 'inherit', fontSize: 14, minHeight: 38, minWidth: 260, padding: '0 12px', border: '1px solid var(--fD1D1D6)', borderRadius: 4, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)' }}>
            {files.map((f) => <option key={f.id} value={f.label}>{f.label}</option>)}
          </select>
        </label>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 16, marginBottom: 16 }}>
        <SummaryCard label="전체 행" value={sum.rows} tint="var(--bF2F2F4)" icon="📄" />
        <SummaryCard label="전체 컬럼" value={sum.columns} tint="var(--bF2F2F4)" icon="🗂️" />
        <SummaryCard label="누락이 있는 컬럼" value={sum.missing} tint="#FFF1DB" icon="⚠️" on={filter === 'miss'} onClick={() => setFilter(filter === 'miss' ? 'all' : 'miss')} />
        <SummaryCard label="형식 불일치 컬럼" value={sum.bad} tint="#FDECEA" icon="❌" on={filter === 'bad'} onClick={() => setFilter(filter === 'bad' ? 'all' : 'bad')} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.65fr) minmax(0, 1fr)', gap: 16, alignItems: 'stretch' }}>
        <section aria-label="컬럼 목록" style={{ ...card, padding: 20, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
            <input type="search" aria-label="컬럼 찾기" placeholder="컬럼 찾기" value={q} onChange={(e) => setQ(e.target.value)} className="e-field" style={{ font: 'inherit', fontSize: 13, width: 220, minHeight: 36, boxSizing: 'border-box', padding: '0 10px', border: '1px solid var(--fD1D1D6)', borderRadius: 4, background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)' }} />
            <span aria-hidden="true" style={{ width: 1, height: 20, background: 'var(--fE5E5EA)' }} />
            {chip('all', '전체')}
            {chip('miss', '누락 있음')}
            {chip('bad', '형식 불일치')}
            {/* 2026-11-29(일) [사용자 요청: 관측값 분포는 코드 · 범주만 보이기로 정해서] 값 분포 있음 필터의 주황 박스 제거 */}
            {chip('dist', '값 분포 있음')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: GRID, gap: 12, alignItems: 'center', minHeight: 40, padding: '0 12px', background: 'var(--bF5F5F7)', borderRadius: 4, fontSize: 12, fontWeight: 700, color: 'var(--f6E6E73)' }}>
            <span>컬럼</span><span>추론 타입</span><span>값 유형<MarkDot kind="orange" note="semantic_status에 어떤 값이 오는지, 그 값을 화면에 어떻게 보일지 데이터 팀 확인 전" /></span>
            <span style={{ textAlign: 'right' }}>누락률</span><span style={{ textAlign: 'right' }}>고유값</span><span style={{ textAlign: 'right' }}>형식 불일치</span>
          </div>
          {rows.map((c) => {
            const on = c.name === current?.name;
            const miss = missRate(c);
            const bad = badCount(c);
            const vt = valueType(c);
            return (
              <button key={c.name} type="button" aria-pressed={on} onClick={() => setSel(c.name)} style={{ display: 'grid', gridTemplateColumns: GRID, gap: 12, alignItems: 'center', width: '100%', minHeight: 52, padding: '0 12px', border: 0, borderBottom: '1px solid var(--fF0F0F2)', boxShadow: `inset 3px 0 0 ${on ? 'var(--b1D1D1F)' : 'transparent'}`, background: on ? 'var(--bF2F2F4)' : 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', font: 'inherit', fontSize: 13, textAlign: 'left', cursor: 'pointer' }}>
                <span style={{ fontWeight: on ? 800 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}{c.pii && <span title="개인정보 컬럼" aria-label="개인정보" style={{ marginLeft: 6, color: 'var(--f6E6E73)' }}>🔒</span>}</span>
                <span><span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 4, background: 'var(--bEDEDF0)', color: 'var(--f3A3A3C)' }}>{c.inferredFormat}</span></span>
                <span style={{ color: 'var(--f3A3A3C)' }}>{vt ? <>{vt.label}{vt.status && <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--f6E6E73)' }}>{vt.status}</span>}</> : dash}</span>
                <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, fontVariantNumeric: 'tabular-nums' }}>
                  <span aria-hidden="true" style={{ width: 48, height: 6, borderRadius: 2, background: 'var(--bEDEDF0)', overflow: 'hidden', display: 'block' }}>
                    <span style={{ display: 'block', height: '100%', width: `${Math.min(100, miss ?? 0)}%`, background: (miss ?? 0) > 0 ? '#8A4B00' : 'var(--bC7C7CC)' }} />
                  </span>
                  <span style={{ minWidth: 36, textAlign: 'right' }}>{miss === null ? '—' : `${miss}%`}</span>
                </span>
                <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{n(c.unique)}</span>
                <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: (bad ?? 0) > 0 ? 700 : 400, color: (bad ?? 0) > 0 ? 'var(--danger)' : 'var(--f1D1D1F)' }}>{bad === null ? '—' : `${n(bad)}건`}</span>
              </button>
            );
          })}
          {rows.length === 0 && <div style={{ padding: '32px 12px', fontSize: 13, color: 'var(--f6E6E73)' }}>{file ? '조건에 맞는 컬럼이 없어요.' : '데이터 없음'}</div>}
        </section>
        <aside aria-label="컬럼 상세" style={{ ...card, padding: 20, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Detail col={current} total={sum.rows} />
        </aside>
      </div>
    </>
  );
}
