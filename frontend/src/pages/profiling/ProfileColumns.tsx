// 2026-11-23(월) [프로파일링 결과를 프로파일링 리뷰 화면에서 보여주려고] 프로파일링 화면에 있던 개인정보 컬럼과 컬럼 표를 따로 분리해 추가
import { useMemo, useState } from 'react';
import type { ProfilingColumn, ProfilingFile, ProfilingResult } from '../../data/types';

const FORMAT_THRESHOLD = 99;
const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const needsCheck = (c: ProfilingColumn) => c.matchRate !== null && c.matchRate < FORMAT_THRESHOLD;

/** 프로파일링 결과 (개인정보 컬럼 · 선택한 파일의 컬럼 표) */
export function ProfileColumns({ result, label }: { result: ProfilingResult; label?: string }) {
  const [q, setQ] = useState('');
  const [badOnly, setBadOnly] = useState(false);
  const [sort, setSort] = useState<'orig' | 'rate'>('orig');
  const file: ProfilingFile | undefined = result.files.find((f) => f.label === label) ?? result.files[0];
  const rows = useMemo(() => {
    if (!file) return [];
    let r = file.columns.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()) || c.inferredFormat.includes(q.trim()));
    if (badOnly) r = r.filter(needsCheck);
    if (sort === 'rate') r = [...r].sort((a, b) => (a.matchRate ?? 101) - (b.matchRate ?? 101));
    return r;
  }, [file, q, badOnly, sort]);
  const piiTotal = result.piiByFile.reduce((n, f) => n + f.columns.length, 0);

  if (!file) {
    return <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '28px 24px', fontSize: 14, color: 'var(--f6E6E73)' }}>데이터 없음 · 프로파일링 결과를 아직 받지 못했어요</section>;
  }
  return (
    <>
    <details style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '0 24px', marginBottom: 16 }}>
      <summary style={{ cursor: 'pointer', minHeight: 52, display: 'flex', alignItems: 'center', gap: 10, fontSize: 15, fontWeight: 600 }}>
        개인정보 컬럼 {piiTotal}개
        <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--f6E6E73)' }}>화면에서만 가려요</span>
      </summary>
      <section aria-label="개인정보 컬럼" style={{ padding: '0 0 6px' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 17, fontWeight: 600 }}>개인정보 컬럼</span>
          <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>데이터 등록에서 담당자가 지정 · {piiTotal}개</span>
          <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--f6E6E73)' }}>화면에서만 가림 · Bronze · Silver · Gold · 대상 DB는 원본 그대로</span>
        </div>
        {result.piiByFile.map((r) => (
          <div key={r.fileName} className="e-it" style={{ display: 'grid', gridTemplateColumns: '260px minmax(0, 1fr)', gap: 16, alignItems: 'center', minHeight: 46, borderTop: '1px solid var(--fF0F0F2)', marginTop: 8 }}>
            <span style={{ fontSize: 14, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.fileName}</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {r.columns.map((c) => (
                <span key={c.name} style={{ fontSize: 12, padding: '4px 9px', borderRadius: 6, background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)' }}>
                  <b style={{ fontFamily: mono, fontWeight: 500 }}>{c.name}</b> · {c.kind}
                </span>
              ))}
            </div>
          </div>
        ))}
      </section>
    </details>


    {file && (
      <section aria-label="컬럼 프로파일" style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 16, padding: '18px 20px 8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
          <div style={{ minWidth: 0 }}>
            <span style={{ fontSize: 17, fontWeight: 600 }}>{file.label}</span>{' '}
            <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>{file.columns.length}개 컬럼 · 형식 확인 필요 {file.columns.filter(needsCheck).length}개</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginLeft: 'auto', flexWrap: 'wrap' }}>
            <input type="search" aria-label="컬럼 찾기" placeholder="컬럼 찾기" value={q} onChange={(e) => setQ(e.target.value)} className="e-field" style={{ font: 'inherit', fontSize: 14, width: 190, minHeight: 36, border: 0, borderRadius: 10, padding: '0 12px', background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)' }} />
            <button type="button" aria-pressed={badOnly} onClick={() => setBadOnly((v) => !v)} style={{ font: 'inherit', fontSize: 13, fontWeight: 500, minHeight: 36, padding: '0 13px', borderRadius: 10, border: 0, background: badOnly ? 'var(--b1D1D1F)' : 'var(--bE8E8ED)', color: badOnly ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', cursor: 'pointer' }}>
              형식 확인 필요만
            </button>
            <div role="group" aria-label="정렬" style={{ display: 'inline-flex', background: 'var(--bE8E8ED)', borderRadius: 10, padding: 3 }}>
              {([['orig', '원본 순서'], ['rate', '일치율 낮은 순']] as const).map(([k, t]) => (
                <button key={k} type="button" aria-pressed={sort === k} onClick={() => setSort(k)} style={{ font: 'inherit', border: 0, borderRadius: 8, minHeight: 30, padding: '0 12px', fontSize: 13, cursor: 'pointer', background: sort === k ? 'var(--bFFFFFF)' : 'transparent', boxShadow: sort === k ? '0 1px 2px rgba(0,0,0,.12)' : 'none', fontWeight: sort === k ? 600 : 400, color: 'var(--f1D1D1F)' }}>
                  {t}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div style={{ maxHeight: 620, overflow: 'auto' }}>
          <div style={{ position: 'sticky', top: 0, zIndex: 1, background: 'var(--bFFFFFF)', display: 'grid', gridTemplateColumns: 'minmax(190px, 1.3fr) 104px 170px minmax(220px, 1.7fr) 74px minmax(120px, 1fr)', gap: 14, alignItems: 'center', minHeight: 38, fontSize: 12, color: 'var(--f6E6E73)', borderBottom: '1px solid var(--fE5E5EA)' }}>
            <span>컬럼</span><span>추정 형식</span><span>형식 일치</span><span>대표값</span><span style={{ textAlign: 'right' }}>고유값</span><span>범위</span>
          </div>
          {rows.map((k) => (
            <div key={k.name} style={{ display: 'grid', gridTemplateColumns: 'minmax(190px, 1.3fr) 104px 170px minmax(220px, 1.7fr) 74px minmax(120px, 1fr)', gap: 14, alignItems: 'center', minHeight: 50, borderBottom: '1px solid var(--fF0F0F2)' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                <span style={{ fontFamily: mono, fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k.name}</span>
                {k.pii && (
                  <span title="개인정보 · 화면에서 가림" aria-label="개인정보" style={{ display: 'inline-flex', color: 'var(--f6E6E73)' }}>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M7 11V7a5 5 0 0 1 10 0v4 M5 11h14v10H5z" />
                    </svg>
                  </span>
                )}
              </span>
              <span><span style={{ fontSize: 12, fontWeight: 500, padding: '3px 8px', borderRadius: 6, background: 'var(--bF2F2F4)', whiteSpace: 'nowrap' }}>{k.inferredFormat}</span></span>
              {k.matchRate === null ? (
                <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>해당 없음</span>
              ) : (
                <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ flex: 1, minHeight: 6, borderRadius: 3, background: 'var(--bE8E8ED)', overflow: 'hidden' }}>
                    <span className="e-wbar" style={{ display: 'block', minHeight: 6, width: `${k.matchRate}%`, background: 'var(--b1D1D1F)' }} />
                  </span>
                  <span style={{ width: 48, textAlign: 'right', fontSize: 14, fontWeight: needsCheck(k) ? 600 : 400 }}>{k.matchRate}%</span>
                </span>
              )}
              <span style={{ display: 'flex', gap: 4, minWidth: 0, overflow: 'hidden' }}>
                {k.samples.map((v) => (
                  <span key={v} style={{ fontSize: 12, padding: '3px 8px', borderRadius: 6, background: 'var(--bF2F2F4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 150, fontFamily: k.inferredFormat === '자유 텍스트' ? 'inherit' : mono }}>{v}</span>
                ))}
              </span>
              <span style={{ textAlign: 'right', fontSize: 14 }}>{k.unique.toLocaleString('ko-KR')}</span>
              <span style={{ fontSize: 13.5, color: 'var(--f6E6E73)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{k.range}</span>
            </div>
          ))}
          {rows.length === 0 && <div style={{ padding: '36px 0', textAlign: 'center', fontSize: 14, color: 'var(--f6E6E73)' }}>맞는 컬럼이 없어요</div>}
        </div>
        <p style={{ margin: '12px 4px 8px', fontSize: 12.5, color: 'var(--f6E6E73)' }}>
          형식 일치는 추정 형식에 맞는 값의 비율이에요 (빈 값은 빼고 계산). 빈 값은 DQ 검사의 필수값 규칙에서 확인해요.
        </p>
      </section>
    )}
    </>
  );
}
