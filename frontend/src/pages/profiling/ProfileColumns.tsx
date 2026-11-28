// 2026-11-28(토) [프로파일링 리뷰를 승인된 목업 화면으로 바꿔서] 옛 컬럼 표를 지우고 개인정보 컬럼 목록만 남김
// 2026-11-23(월) [프로파일링 결과를 프로파일링 리뷰 화면에서 보여주려고] 프로파일링 화면에 있던 개인정보 컬럼과 컬럼 표를 따로 분리해 추가
import type { ProfilingResult } from '../../data/types';

const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

/** 개인정보 컬럼 목록 (화면에서만 가림) */
export function PiiColumns({ result }: { result: ProfilingResult }) {
  const piiTotal = result.piiByFile.reduce((n, f) => n + f.columns.length, 0);
  return (
    <details style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 4, padding: '0 24px' }}>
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
  );
}
