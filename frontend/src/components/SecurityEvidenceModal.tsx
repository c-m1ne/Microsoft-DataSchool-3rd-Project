// 2026-11-30(월) [보안 상태 행의 설명을 확인 왼쪽 근거 버튼의 팝업으로 옮겨 달라는 요청]으로 근거 팝업 추가
import type { SecurityStatusRow } from '../data/types';
import { Modal } from './Modal';

export function SecurityEvidenceModal({ row, onClose }: { row: SecurityStatusRow; onClose: () => void }) {
  return (
    <Modal label={`${row.title} 근거`} width={520} onClose={onClose}>
      <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: -0.3 }}>{row.title}</div>
      <div style={{ fontSize: 14, color: 'var(--f3A3A3C)', marginTop: 6 }}>{row.summary}</div>
      <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginTop: 4 }}>확인 방법 · {row.method}</div>
      <ul style={{ margin: '16px 0 0', paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>
        {row.evidence.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 24 }}>
        <button type="button" onClick={onClose} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 22px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
          닫기
        </button>
      </div>
    </Modal>
  );
}
