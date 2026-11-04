// 2026-11-04(수) [화면설계서 CMN-004 구현]으로 조회 권한 안내 띠 추가
import { useDataProvider } from '../data/DataProviderContext';

/** 조회자에게만 보이는 결정 불가 안내 (결정 버튼은 각 화면에서 비활성) */
export function ViewerBanner() {
  const provider = useDataProvider();
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, background: 'var(--bFFFFFF)', border: '1px solid var(--fE5E5EA)', borderRadius: 14, padding: '14px 20px', marginBottom: 16 }}>
      <svg style={{ stroke: 'var(--f1D1D1F)' }} width="20" height="20" viewBox="0 0 24 24" fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0 M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" />
      </svg>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 15, fontWeight: 600 }}>조회 권한으로 보고 있어요</div>
        <div style={{ fontSize: 14, color: 'var(--f6E6E73)' }}>적재 확인과 승인·반려는 관리자 권한이 있어야 할 수 있어요.</div>
      </div>
      <button type="button" disabled={!provider.requestApproverRole} onClick={() => void provider.requestApproverRole?.()} title={provider.requestApproverRole ? undefined : '권한 요청 방식이 정해진 뒤 사용할 수 있어요'} style={{ font: 'inherit', fontSize: 14, fontWeight: 500, minHeight: 40, padding: '0 16px', borderRadius: 10, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: provider.requestApproverRole ? 'pointer' : 'not-allowed', opacity: provider.requestApproverRole ? 1 : 0.5 }}>
        권한 요청
      </button>
    </div>
  );
}
