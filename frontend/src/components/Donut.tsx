// 2026-11-04(수) [SCR-007 정상 비율 원형 차트 구현]으로 정상 · 격리 도넛 컴포넌트 추가
interface Props {
  size: number;
  stroke: number;
  /** 정상 비율 0~100 */
  okPercent: number;
  children?: React.ReactNode;
}

export function Donut({ size, stroke, okPercent, children }: Props) {
  const c = size / 2;
  const r = c - stroke / 2 - 1;
  const ok = Math.max(0, Math.min(100, okPercent));
  return (
    <div style={{ position: 'relative', width: size, height: size, flex: 'none' }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" style={{ display: 'block', transform: 'rotate(-90deg)' }}>
        <circle style={{ stroke: 'var(--fF0F0F2)' }} cx={c} cy={c} r={r} fill="none" strokeWidth={stroke} />
        <circle className="e-ring" cx={c} cy={c} r={r} fill="none" strokeWidth={stroke} pathLength={100} style={{ stroke: 'var(--f1D1D1F)', strokeDasharray: `${ok} ${100 - ok}` }} />
        <circle className="e-ring" cx={c} cy={c} r={r} fill="none" strokeWidth={stroke} pathLength={100} style={{ stroke: 'var(--fAEAEB2)', animationDelay: '1s', strokeDasharray: `${100 - ok} ${ok}`, strokeDashoffset: -ok }} />
      </svg>
      {children}
    </div>
  );
}
