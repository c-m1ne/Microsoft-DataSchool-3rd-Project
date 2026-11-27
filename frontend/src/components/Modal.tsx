// 2026-11-04(수) [화면설계서 팝업(POP-001~007) 공통 틀 필요]로 팝업 컴포넌트 추가
// 2026-11-28(토) [실버 반영 팝업을 살짝 위에 보여 달라는 요청]으로 창 위치를 올리는 raised 옵션 추가
import { useEffect, type ReactNode } from 'react';

interface Props {
  label: string;
  width: number;
  radius?: number;
  padding?: string;
  /** 창을 화면 가운데보다 살짝 위에 둔다 */
  raised?: boolean;
  onClose: () => void;
  children: ReactNode;
}

/** 어두운 배경 위 흰 창 팝업. 배경이나 Esc로 닫는다. */
export function Modal({ label, width, radius = 22, padding = '26px 28px 24px', raised = false, onClose, children }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      <button type="button" onClick={onClose} aria-label={`${label} 닫기`} style={{ position: 'fixed', inset: 0, zIndex: 70, border: 0, background: 'rgba(0,0,0,.32)', cursor: 'default' }} />
      <div style={{ position: 'fixed', inset: 0, zIndex: 71, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: raised ? '24px 24px 120px' : 24, pointerEvents: 'none' }}>
        <aside role="dialog" aria-modal="true" aria-label={label} className="e-pop" style={{ pointerEvents: 'auto', width, maxWidth: '100%', maxHeight: 'calc(100vh - 48px)', overflow: 'auto', boxSizing: 'border-box', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', borderRadius: radius, boxShadow: '0 24px 64px rgba(0,0,0,.28)', padding }}>
          {children}
        </aside>
      </div>
    </>
  );
}
