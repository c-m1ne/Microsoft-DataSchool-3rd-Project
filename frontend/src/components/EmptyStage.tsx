// 2026-11-04(수) [여러 화면에서 반복되는 단계 빈 화면]로 공통 빈 화면 컴포넌트 추가
import type { ReactNode } from 'react';

interface Props {
  icon: string;
  title: string;
  description: string;
  actions?: ReactNode;
}

/** 단계 결과가 아직 없을 때 보여 주는 빈 화면 (화면설계서 SCR-005~007 상태 화면) */
export function EmptyStage({ icon, title, description, actions }: Props) {
  return (
    <section style={{ background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '64px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
      <span style={{ width: 64, height: 64, borderRadius: 18, background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <svg style={{ stroke: 'var(--f1D1D1F)' }} width="30" height="30" viewBox="0 0 24 24" fill="none" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={icon} />
        </svg>
      </span>
      <h2 style={{ margin: '20px 0 6px', fontSize: 22, fontWeight: 600 }}>{title}</h2>
      <p style={{ margin: 0, maxWidth: 460, fontSize: 15, color: 'var(--f6E6E73)', lineHeight: 1.55 }}>{description}</p>
      {actions && <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>{actions}</div>}
    </section>
  );
}

export const INBOX_ICON = 'M22 12h-6l-2 3h-4l-2-3H2 M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z';
