// 2026-11-16(월) [적재 결과가 늦게 보여도 오류로 느끼지 않도록] 돌아가는 아이콘과 안내 문구를 보여주는 대기 카드 추가
export function Spinner({ size = 24 }: { size?: number }) {
  return (
    <svg className="e-spin" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-6.2-8.55" />
    </svg>
  );
}

/** 결과를 불러오는 동안 보여주는 카드 */
export function WaitingCard({ title, description }: { title: string; description?: string }) {
  return (
    <section aria-label={title} style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '24px 28px' }}>
      <div role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
        <span style={{ width: 52, height: 52, borderRadius: 16, background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', color: 'var(--f1D1D1F)' }}>
          <Spinner />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 25, fontWeight: 700, letterSpacing: -0.4 }}>{title}</div>
          {description && <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 4 }}>{description}</div>}
        </div>
      </div>
    </section>
  );
}
