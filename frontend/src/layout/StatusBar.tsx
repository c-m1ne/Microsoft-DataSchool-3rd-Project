// 2026-11-27(금) [분야별 에이전트 표시를 없애고 처리 중인 회원사 선택을 상태 줄로 옮기라는 요청]으로 에이전트 버튼 제거, 회원사 버튼 추가
// 2026-11-25(수) [목업의 상태 줄과 같게] 회원사 선택은 상단 막대로, 보안 상태는 상단 보안 아이콘으로 옮기고 에이전트 · 연결 상태만 남김
// 2026-11-24(화) [시스템 연동 회원사도 위쪽 처리할 회원사 표시에 보이게] 제출 없이 고른 연동 회원사 이름도 표시하도록 수정
// 2026-11-04(수) [화면설계서 CMN-006 구현]로 보안 · 에이전트 · 연결 상태 줄 추가
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
// 2026-11-04(수) [개인정보 가림 해제 버튼을 모든 화면에 둘 필요]로 가림 설정 연결 추가
import { useMasking } from '../masking/MaskingContext';
import { useDataProvider } from '../data/DataProviderContext';
import { useBatchPicker } from '../components/BatchPicker';
import { useSelectedBatch } from '../session/selectedBatch';
import { useSelectedLinked } from '../session/selectedLinked';
import { useSession } from '../session/SessionContext';
import { HEADER_H, STATUS_H } from './chrome';
import { LockIcon, WifiOffIcon } from './icons';

export interface SecurityRow {
  key: string;
  value: string;
  confirmed: boolean;
}

/** 보안 · 에이전트 · 연결 상태. 값은 연동 후 DataProvider가 채운다 (연동 전에는 비어 있음). */
export interface StatusInfo {
  security?: { grade: string; summary: string; rows: SecurityRow[] };
  agent?: { label: string; activity: string; running: boolean };
  /** 응답 지연(ms). SignalR 연결 후 채운다. */
  latencyMs?: number;
}

// 2026-11-18(수) [연결됨이 회원사 선택과 상관없는 인터넷 상태인데 구분이 안 되고 색도 없어서] 연결 상태를 서버 확인까지 보고 초록(연결됨) · 빨강(연결 안 됨) · 회색(확인 중)으로 표시하도록 수정
type Net = 'ok' | 'off' | 'checking';

const NET_COLOR: Record<Net, string> = { ok: 'var(--success)', off: 'var(--danger)', checking: 'var(--fAEAEB2)' };
const CHECK_EVERY_MS = 30_000;

const HEADER_TOP = HEADER_H + 1;

const btn: CSSProperties = {
  font: 'inherit',
  fontSize: 13,
  border: 0,
  background: 'none',
  cursor: 'pointer',
  color: 'var(--f1D1D1F)',
  display: 'flex',
  alignItems: 'center',
  gap: 7,
  minHeight: 36,
  padding: 0,
};

export function StatusBar() {
  const { session } = useSession();
  const { maskPii, setMaskPii } = useMasking();
  const provider = useDataProvider();
  const picker = useBatchPicker();
  const selectedBatch = useSelectedBatch();
  const selectedLinked = useSelectedLinked();
  const selected = selectedBatch ?? selectedLinked;
  const check = provider.checkConnection;
  const [browserOnline, setBrowserOnline] = useState(() => navigator.onLine);
  const [server, setServer] = useState<{ ok: boolean; ms: number } | null>(null);

  useEffect(() => {
    const on = () => setBrowserOnline(true);
    const off = () => setBrowserOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  const probe = useCallback(async () => {
    if (!check) return;
    const started = performance.now();
    const ok = await check();
    setServer({ ok, ms: Math.round(performance.now() - started) });
  }, [check]);

  useEffect(() => {
    if (!check) return;
    void probe();
    const timer = setInterval(() => void probe(), CHECK_EVERY_MS);
    const again = () => document.visibilityState !== 'hidden' && void probe();
    window.addEventListener('online', again);
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', again);
      window.removeEventListener('focus', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [check, probe]);

  if (!session) return null;
  const isRequester = session.role === 'requester';
  const net: Net = !browserOnline ? 'off' : !check ? 'ok' : server === null ? 'checking' : server.ok ? 'ok' : 'off';
  const netTitle = !browserOnline ? '인터넷 연결 안 됨' : !check ? '인터넷 연결됨' : net === 'checking' ? '서버 확인 중' : net === 'ok' ? '서버 연결됨' : '서버 연결 안 됨';
  const netDetail = net === 'ok' && server?.ok ? `응답 ${server.ms}ms` : '';

  return (
    <>
      <div role="region" aria-label="시스템 상태" style={{ position: 'sticky', top: HEADER_TOP, zIndex: 4, minHeight: STATUS_H, boxSizing: 'border-box', background: 'var(--bFFFFFF)', borderBottom: '1px solid var(--fE5E5EA)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px', padding: '4px 20px', fontSize: 13 }}>
        {/* 2026-11-27(금) [분야별 에이전트를 없애고 그 자리에 처리 중인 회원사를 두라는 요청]으로 상단 막대의 회원사 선택 버튼을 이쪽으로 이동 */}
        {!isRequester && (
          <button type="button" aria-label={selected ? `처리 중인 회원사 ${selected.company}, 눌러서 변경` : '처리할 회원사 선택'} onClick={picker.open} className="wa-btn" style={{ height: 28, padding: '0 12px', borderRadius: 4, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', gap: 8, fontSize: 13, whiteSpace: 'nowrap', minWidth: 0 }}>
            <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, background: selected ? 'var(--success)' : 'var(--danger)' }} />
            {selected ? (
              <>
                <span style={{ color: 'var(--f6E6E73)' }}>처리 중인 회원사</span>
                <b style={{ fontWeight: 600 }}>{selected.company}</b>
              </>
            ) : (
              <span style={{ color: 'var(--f6E6E73)' }}>처리할 회원사를 선택해 주세요</span>
            )}
            <svg viewBox="0 0 24 24" width={12} height={12} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
          </button>
        )}
        <div style={{ flex: '1 1 0' }} />
        {/* 2026-11-04(수) [가림을 켠 동안 모든 화면에서 해제할 수 있어야 해서] 개인정보 가림 해제 버튼 추가 */}
        {maskPii && (
          <button type="button" onClick={() => setMaskPii(false)} aria-label="개인정보 가림 해제" style={{ ...btn, padding: '0 10px', borderRadius: 2, background: 'var(--bF2F2F4)' }}>
            <LockIcon size={14} />
            <b style={{ fontWeight: 600 }}>개인정보 가림 중</b>
            <span style={{ color: 'var(--f6E6E73)' }}>해제</span>
          </button>
        )}
        <span role="status" aria-label="연결 상태" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, background: NET_COLOR[net] }} />
          <b style={{ fontWeight: 600, color: net === 'checking' ? 'var(--f6E6E73)' : NET_COLOR[net] }}>{netTitle}</b>
          {netDetail && <span style={{ color: 'var(--f6E6E73)' }}>{netDetail}</span>}
        </span>
      </div>

      {net === 'off' && (
        <div role="alert" className="e-pop" style={{ background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>
          <div
            style={{
              padding: '10px 24px',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: 14,
            }}
          >
            <WifiOffIcon size={16} />
            {browserOnline
              ? '서버에 연결하지 못했어요. 잠시 뒤 다시 확인할게요. 서버에서 진행 중인 작업은 계속돼요.'
              : '인터넷 연결이 끊겼어요. 마이그레이션은 서버에서 계속 진행되고, 연결되면 최신 상태로 바뀌어요.'}
          </div>
        </div>
      )}
    </>
  );
}
