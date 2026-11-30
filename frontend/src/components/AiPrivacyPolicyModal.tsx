// 2026-11-30(월) [보안 상태의 AI 개인정보 처리 정책 옆에서 처리 방침을 팝업으로 보여 달라는 요청]으로 정책 보기 팝업 추가
import { AI_POLICY, AI_POLICY_DATE, AI_POLICY_VERSION } from '../policy/aiPrivacyPolicy';
import { Modal } from './Modal';

export function AiPrivacyPolicyModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal label="AI 개인정보 처리 방침" width={560} onClose={onClose}>
      <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: -0.3 }}>AI 개인정보 처리 방침</div>
      <div style={{ fontSize: 13, color: 'var(--f6E6E73)', marginTop: 4 }}>
        개발계 초안 {AI_POLICY_VERSION} · {AI_POLICY_DATE}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20, marginTop: 20 }}>
        {AI_POLICY.map((s) => (
          <section key={s.title} aria-label={s.title}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{s.title}</h3>
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>
              {s.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 24 }}>
        <button type="button" onClick={onClose} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 22px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
          닫기
        </button>
      </div>
    </Modal>
  );
}
