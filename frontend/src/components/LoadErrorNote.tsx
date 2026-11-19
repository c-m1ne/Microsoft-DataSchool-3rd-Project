// 2026-11-19(목) [결과를 읽지 못했을 때 빈 화면으로 남지 않도록] 읽기 실패 안내와 다시 시도 버튼 추가
export function LoadErrorNote({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--bF5F5F7)', borderRadius: 12, padding: '12px 16px', marginBottom: 16, fontSize: 14, color: 'var(--f3A3A3C)' }}>
      <span style={{ flex: 1 }}>결과를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.</span>
      <button type="button" onClick={onRetry} style={{ font: 'inherit', fontSize: 13, fontWeight: 500, minHeight: 34, padding: '0 14px', borderRadius: 9, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
        다시 시도
      </button>
    </div>
  );
}
