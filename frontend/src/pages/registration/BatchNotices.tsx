// 2026-11-18(수) [회원사당 처리 중인 제출은 1건, 관리자가 취소한 제출 안내]를 위해 처리 중 안내 화면과 취소 안내 띠 추가
import type { BusyBatch } from '../../data/batchErrors';
import type { MemberAccessCode } from '../../data/memberErrors';
import { CloseIcon } from '../../layout/icons';

const card = { background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 20, padding: '28px 28px 24px', marginBottom: 14 } as const;
const ghost = { font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: '1px solid var(--fC7C7CC)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', cursor: 'pointer' } as const;
const solid = { font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 20px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' } as const;

/** 이미 제출을 시작한 건이 있는 회원사가 새로 업로드하려 할 때 */
export function BusyNotice({ company, batch, onView, onBack }: { company: string; batch: BusyBatch; onView: () => void; onBack: () => void }) {
  return (
    <section aria-label="처리 중인 제출" style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
        <span style={{ width: 52, height: 52, borderRadius: 16, background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--f1D1D1F)" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>
            {batch.runId}
          </div>
          <div style={{ fontSize: 25, fontWeight: 700, letterSpacing: -0.4, marginTop: 2 }}>이미 처리 중인 제출이 있어요</div>
        </div>
      </div>
      <p style={{ margin: '18px 0 0', fontSize: 15, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>
        {company}의 이전 제출을 관리자가 처리하고 있어요. 처리가 끝나면 새로 업로드할 수 있어요.
      </p>
      <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
        <button type="button" onClick={onView} style={solid}>
          제출 내용 보기
        </button>
        <button type="button" onClick={onBack} style={ghost}>
          돌아가기
        </button>
      </div>
    </section>
  );
}

/** 관리자가 가장 최근 제출을 취소했을 때 업로드 화면 위에 보여주는 안내 */
export function CancelledBanner({ runId, noticeSent, onClose }: { runId: string; noticeSent: boolean; onClose: () => void }) {
  return (
    <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 14, background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 14, padding: '14px 16px 14px 20px', marginBottom: 16 }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--f1D1D1F)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
        <path d="M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M12 8v4 M12 16h.01" />
      </svg>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 600 }}>관리자가 이전 제출({runId})을 취소했어요</div>
        <div style={{ fontSize: 14, color: 'var(--f6E6E73)' }}>{noticeSent ? '취소 사유는 Teams로 안내드렸어요' : '취소 사유는 관리자에게 문의해 주세요'}</div>
      </div>
      <button type="button" onClick={onClose} aria-label="안내 닫기" style={{ flex: 'none', width: 36, height: 36, border: 0, borderRadius: 18, background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, cursor: 'pointer' }}>
        <CloseIcon size={16} />
      </button>
    </div>
  );
}

// 2026-11-18(수) [회원사 계정에 연결된 회원사가 없거나 사용할 수 없는 경우]를 알리려고 업로드 화면 대신 보여주는 안내 추가
export function NoCompanyNotice({ code }: { code: MemberAccessCode }) {
  const inactive = code === 'COMPANY_INACTIVE';
  return (
    <section aria-label="회원사 연결 안내" style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
        <span style={{ width: 52, height: 52, borderRadius: 16, background: 'var(--bF2F2F4)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--f1D1D1F)" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="8" r="4" />
            <path d="M4 21a8 8 0 0 1 16 0" />
          </svg>
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 25, fontWeight: 700, letterSpacing: -0.4 }}>{inactive ? '지금은 사용할 수 없는 회원사예요' : '연결된 회원사가 없어요'}</div>
        </div>
      </div>
      <p style={{ margin: '18px 0 0', fontSize: 15, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>
        {inactive ? '이 계정에 연결된 회원사가 사용 중이 아니에요. 관리자에게 문의해 주세요.' : '이 계정에는 회원사가 연결되어 있지 않아요. 관리자에게 연결을 요청해 주세요.'}
      </p>
    </section>
  );
}
