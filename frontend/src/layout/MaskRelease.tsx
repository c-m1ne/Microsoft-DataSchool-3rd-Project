// 2026-11-28(토) [개인정보 가림 해제 버튼을 하단바와 상단바 어디서든 쓰려고] 해제 버튼을 분리
import { useMasking } from '../masking/MaskingContext';
import { LockIcon } from './icons';

/** 가림을 켠 동안 모든 화면에서 해제할 수 있는 버튼. 하단바(어두운 바탕)와 상단바에서 함께 쓴다 */
export function MaskRelease({ onDark }: { onDark?: boolean }) {
  const { maskPii, setMaskPii } = useMasking();
  if (!maskPii) return null;
  return (
    <button
      type="button"
      onClick={() => setMaskPii(false)}
      aria-label="개인정보 가림 해제"
      style={{ font: 'inherit', fontSize: 13, border: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 7, height: 28, padding: '0 10px', borderRadius: 14, whiteSpace: 'nowrap', flex: 'none', background: onDark ? 'rgba(255,255,255,.16)' : 'var(--bF2F2F4)', color: onDark ? '#FFFFFF' : 'var(--f1D1D1F)' }}
    >
      <LockIcon size={14} />
      <b style={{ fontWeight: 600 }}>개인정보 가림 중</b>
      <span style={{ opacity: 0.72 }}>해제</span>
    </button>
  );
}
