// 2026-11-25(수) [반려와 종료 후 데이터 삭제를 누르기 전에 지워지는 것을 분명히 알리려고] 경고 박스 추가
import type { ReactNode } from 'react';
import { AlertIcon } from '../layout/icons';

interface Props {
  title: string;
  items: ReactNode[];
}

export function DangerNotice({ title, items }: Props) {
  return (
    <div role="note" style={{ display: 'flex', gap: 12, marginTop: 16, padding: '14px 16px', borderRadius: 14, background: 'var(--danger-bg)' }}>
      <AlertIcon size={20} style={{ flex: 'none', marginTop: 1, color: 'var(--danger)' }} />
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--danger)' }}>{title}</div>
        <ul style={{ margin: '6px 0 0', padding: '0 0 0 18px', fontSize: 14, lineHeight: 1.7, color: 'var(--f1D1D1F)' }}>
          {items.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
