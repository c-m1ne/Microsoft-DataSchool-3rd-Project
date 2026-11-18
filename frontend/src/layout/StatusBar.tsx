// 2026-11-04(수) [화면설계서 CMN-006 구현]로 보안 · 에이전트 · 연결 상태 줄 추가
import { useEffect, useState, type CSSProperties } from 'react';
// 2026-11-04(수) [개인정보 가림 해제 버튼을 모든 화면에 둘 필요]로 가림 설정 연결 추가
import { useMasking } from '../masking/MaskingContext';
import { useBatchPicker } from '../components/BatchPicker';
import { useSelectedBatch } from '../session/selectedBatch';
import { useSession } from '../session/SessionContext';
import { BotIcon, ChevronDownIcon, LockIcon, WifiOffIcon } from './icons';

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

type Net = 'ok' | 'off';

const NET_TEXT: Record<Net, { title: string; dot: string; border: string }> = {
  ok: { title: '연결됨', dot: 'var(--f1D1D1F)', border: '0' },
  off: { title: '오프라인', dot: 'transparent', border: '1.5px dashed var(--f6E6E73)' },
};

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

export function StatusBar({ info }: { info: StatusInfo }) {
  const { session } = useSession();
  const { maskPii, setMaskPii } = useMasking();
  const picker = useBatchPicker();
  const selected = useSelectedBatch();
  const [secOpen, setSecOpen] = useState(false);
  const [net, setNet] = useState<Net>(() => (navigator.onLine ? 'ok' : 'off'));

  useEffect(() => {
    const on = () => setNet('ok');
    const off = () => setNet('off');
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  if (!session) return null;
  const isRequester = session.role === 'requester';
  const sec = info.security;
  const agent = info.agent;
  const n = NET_TEXT[net];
  const netDetail =
    net === 'off' ? '인터넷 연결 없음' : info.latencyMs !== undefined ? `${info.latencyMs}ms · 실시간 연결 유지` : '';

  return (
    <>
      <div
        style={{
          position: 'sticky',
          top: 61,
          zIndex: 4,
          background: 'var(--bFFFFFF)',
          borderBottom: '1px solid var(--fE5E5EA)',
        }}
      >
        <div
          style={{
            position: 'relative',
            maxWidth: 1360,
            margin: '0 auto',
            padding: '0 40px',
            height: 40,
            display: 'flex',
            alignItems: 'center',
            gap: 16,
            fontSize: 13,
          }}
        >
          <button type="button" aria-expanded={secOpen} aria-label="보안 상태 자세히" onClick={() => setSecOpen((v) => !v)} style={btn}>
            <LockIcon size={15} />
            <b style={{ fontWeight: 600 }}>{sec ? `보안 등급 · ${sec.grade}` : '보안 상태'}</b>
            {sec && <span style={{ color: 'var(--f6E6E73)' }}>{sec.summary}</span>}
            <ChevronDownIcon size={12} style={{ stroke: 'var(--f6E6E73)' }} />
          </button>

          {!isRequester && (
            <>
              <span aria-hidden="true" style={{ width: 1, height: 16, background: 'var(--bE5E5EA)' }} />
              <button type="button" aria-label="분야별 에이전트" style={btn}>
                <BotIcon size={15} />
                {agent?.running && <span className="e-agdot" aria-hidden="true" />}
                <b style={{ fontWeight: 600 }}>{agent?.label ?? '분야별 에이전트'}</b>
                <span style={{ color: 'var(--f6E6E73)' }}>{agent?.activity ?? '프로파일링 후 데이터 분야를 판별해요'}</span>
              </button>
            </>
          )}

          {/* 2026-11-18(수) [관리자가 지금 어느 회원사를 처리 중인지 항상 보이게] 처리 중인 회원사 표시 추가 (회원사 계정에는 없다) */}
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 16 }}>
            {!isRequester && (
              <button
                type="button"
                onClick={picker.open}
                aria-label={selected ? `처리 중인 회원사 ${selected.company}, 눌러서 변경` : '처리할 회원사 선택'}
                style={{ ...btn, minHeight: 28, padding: '0 12px', borderRadius: 14, gap: 8, background: 'var(--bFFFFFF)', border: selected ? '1px solid var(--fE5E5EA)' : '1px dashed var(--fC7C7CC)' }}
              >
                {selected ? (
                  <>
                    <span style={{ color: 'var(--f6E6E73)' }}>처리 중인 회원사</span>
                    <b style={{ fontWeight: 600 }}>{selected.company}</b>
                  </>
                ) : (
                  <span style={{ color: 'var(--f6E6E73)' }}>처리할 회원사를 선택해 주세요</span>
                )}
              </button>
            )}
            {/* 2026-11-04(수) [가림을 켠 동안 모든 화면에서 해제할 수 있어야 해서] 개인정보 가림 해제 버튼 추가 */}
            {maskPii && (
              <button type="button" onClick={() => setMaskPii(false)} aria-label="개인정보 가림 해제" style={{ ...btn, padding: '0 10px', borderRadius: 8, background: 'var(--bF2F2F4)' }}>
                <LockIcon size={14} />
                <b style={{ fontWeight: 600 }}>개인정보 가림 중</b>
                <span style={{ color: 'var(--f6E6E73)' }}>해제</span>
              </button>
            )}
            <span role="status" aria-label="인터넷 연결 상태" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  boxSizing: 'border-box',
                  background: n.dot,
                  border: n.border,
                }}
              />
              <b style={{ fontWeight: 600 }}>{n.title}</b>
              <span style={{ color: 'var(--f6E6E73)' }}>{netDetail}</span>
            </span>
          </div>

          {secOpen && (
            <section
              className="e-pop"
              aria-label="보안 상태"
              style={{
                position: 'absolute',
                top: 42,
                left: 40,
                width: 460,
                background: 'var(--bFFFFFF)',
                border: '1px solid var(--fE5E5EA)',
                borderRadius: 14,
                boxShadow: '0 12px 32px rgba(0,0,0,.12)',
                padding: '16px 18px',
                zIndex: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 15, fontWeight: 600 }}>보안 상태</span>
                <span style={{ fontSize: 12, color: 'var(--f6E6E73)' }}>실제 설정을 확인한 항목만 "확인됨"으로 표시해요</span>
              </div>
              <div style={{ marginTop: 10 }}>
                {(sec?.rows ?? []).map((x) => (
                  <div
                    key={x.key}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '96px minmax(0, 1fr) auto',
                      gap: 12,
                      alignItems: 'center',
                      minHeight: 38,
                      borderTop: '1px solid var(--fF0F0F2)',
                      fontSize: 13,
                    }}
                  >
                    <span style={{ color: 'var(--f6E6E73)' }}>{x.key}</span>
                    <span>{x.value}</span>
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 500,
                        padding: '2px 8px',
                        borderRadius: 6,
                        background: x.confirmed ? 'var(--b1D1D1F)' : 'var(--bFFFFFF)',
                        color: x.confirmed ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)',
                        border: x.confirmed ? '0' : '1px dashed var(--f6E6E73)',
                      }}
                    >
                      {x.confirmed ? '확인됨' : '확인 필요'}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {net === 'off' && (
        <div role="alert" className="e-pop" style={{ background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>
          <div
            style={{
              maxWidth: 1360,
              margin: '0 auto',
              padding: '10px 40px',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: 14,
            }}
          >
            <WifiOffIcon size={16} />
            인터넷 연결이 끊겼어요. 마이그레이션은 서버에서 계속 진행되고, 연결되면 최신 상태로 바뀌어요.
          </div>
        </div>
      )}
    </>
  );
}
