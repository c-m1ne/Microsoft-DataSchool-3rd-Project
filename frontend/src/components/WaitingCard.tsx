// 2026-11-16(월) [적재 결과가 늦게 보여도 오류로 느끼지 않도록] 돌아가는 아이콘과 안내 문구를 보여주는 대기 카드 추가
// 2026-11-16(월) [대기 중 게임 영역과 완료 표시를 넣으려고] 대기 카드에 완료 표시 · 버튼 · 하위 영역 추가
// 2026-11-16(월) [로딩이 화면 가운데에 크게 보이길 원해서] 스피너를 키우고 화면 가운데에 놓도록 수정
import type { ReactNode } from 'react';
export function Spinner({ size = 24, stroke = 2, ring = false }: { size?: number; stroke?: number; ring?: boolean }) {
  return (
    <svg className="e-spin" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" aria-hidden="true">
      {ring ? <>
        <circle cx="12" cy="12" r="9" stroke="var(--fE5E5EA)" />
        <path d="M12 3a9 9 0 0 1 0 18" />
      </> : <path d="M21 12a9 9 0 1 1-6.2-8.55" />}
    </svg>
  );
}

/** 화면 가운데에 보여주는 큰 로딩 표시 */
export function CenterLoading({
  title,
  description,
  fill = false,
  minHeight,
  done = false,
  ring = false,
  action,
}: {
  title: string;
  description?: string;
  fill?: boolean;
  /** 기본 높이를 바꾸고 싶을 때 */
  minHeight?: number;
  /** 로딩 대신 완료 표시(체크)를 보여준다 */
  done?: boolean;
  ring?: boolean;
  action?: ReactNode;
}) {
  return (
    <div role="status" aria-live="polite" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 6, minHeight: minHeight ?? (fill ? '70vh' : 360), padding: '32px 24px', color: 'var(--f1D1D1F)' }}>
      {done ? (
        <span style={{ width: 56, height: 56, borderRadius: '50%', background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <svg width={28} height={28} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </span>
      ) : (
        <Spinner size={56} stroke={1.8} ring={ring} />
      )}
      <div style={{ fontSize: 24, fontWeight: 700, letterSpacing: -0.4, marginTop: 18 }}>{title}</div>
      {description && <div style={{ fontSize: 14, color: 'var(--f6E6E73)' }}>{description}</div>}
      {action && <div style={{ marginTop: 14 }}>{action}</div>}
    </div>
  );
}

/** 결과를 불러오는 동안 보여주는 카드 */
export function WaitingCard({ title, description, fill = false, children, ...rest }: { title: string; description?: string; fill?: boolean; children?: ReactNode; minHeight?: number; done?: boolean; ring?: boolean; action?: ReactNode }) {
  return (
    <section aria-label={title} style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, paddingBottom: children ? 28 : 0 }}>
      <CenterLoading title={title} description={description} fill={fill} {...rest} />
      {children && <div style={{ padding: '0 28px' }}>{children}</div>}
    </section>
  );
}
