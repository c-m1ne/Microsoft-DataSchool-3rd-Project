// 2026-11-12(목) [어디가 문제인지 알기 어렵다는 피드백]으로 CSV 오류를 줄 번호 · 원문 · 해결 방법 카드로 보여 주는 컴포넌트 추가
import type { UploadFile } from './classify';

const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

function Line({ no, text, tone }: { no: number; text: string; tone: 'bad' | 'ref' }) {
  return (
    <div style={{ display: 'flex', gap: 12, padding: '6px 10px', borderRadius: 8, background: tone === 'bad' ? 'var(--b1D1D1F)' : 'var(--bF2F2F4)', color: tone === 'bad' ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)', fontFamily: MONO, fontSize: 13, lineHeight: 1.5 }}>
      <span style={{ flex: 'none', minWidth: 36, textAlign: 'right', opacity: 0.6 }}>{no}</span>
      <span style={{ minWidth: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{text === '' ? '(빈 줄)' : text}</span>
    </div>
  );
}

/** CSV 검사에서 찾은 문제를 카드로 보여 준다 */
export function CsvIssueList({ file }: { file: UploadFile }) {
  const issues = file.issues ?? [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {issues.map((i, n) => (
        <div key={n} style={{ padding: '12px 14px', borderRadius: 12, background: 'var(--bF5F5F7)' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            {i.line > 0 && (
              <span style={{ fontSize: 12, fontWeight: 600, padding: '2px 8px', borderRadius: 6, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', whiteSpace: 'nowrap' }}>{i.line.toLocaleString('ko-KR')}번째 줄</span>
            )}
            <span style={{ fontSize: 14, fontWeight: 600 }}>{i.message}</span>
          </div>
          {i.kind === 'cols' && file.headerText !== undefined && file.headerLine !== i.line && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 12, color: 'var(--f6E6E73)', marginBottom: 4 }}>헤더 (기준)</div>
              <Line no={file.headerLine ?? 1} text={file.headerText} tone="ref" />
            </div>
          )}
          {i.text !== undefined && (
            <div style={{ marginTop: 10 }}>
              {i.kind === 'cols' && <div style={{ fontSize: 12, color: 'var(--f6E6E73)', marginBottom: 4 }}>문제 줄</div>}
              <Line no={i.line} text={i.text} tone="bad" />
            </div>
          )}
          {i.hint && <div style={{ marginTop: 10, fontSize: 13, color: 'var(--f3A3A3C)', lineHeight: 1.5 }}>{i.hint}</div>}
        </div>
      ))}
      {/* 2026-11-18(수) [올리기 용어를 업로드로 통일]하려고 안내 문구 수정 */}
      {file.issuesMore && <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>문제가 더 있어요. 위 문제를 고친 뒤 다시 업로드하면 나머지를 알려 드려요.</div>}
    </div>
  );
}
