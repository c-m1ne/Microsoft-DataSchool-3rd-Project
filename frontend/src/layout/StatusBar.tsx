// 2026-11-25(수) [왼쪽 작업 영역에 회원사 선택이 생겨서] 작업 영역 밖에서만 회원사 표시를 두고 막대를 전체 폭으로 수정
// 2026-11-24(화) [시스템 연동 회원사도 위쪽 처리할 회원사 표시에 보이게] 제출 없이 고른 연동 회원사 이름도 표시하도록 수정
// 2026-11-04(수) [화면설계서 CMN-006 구현]로 보안 · 에이전트 · 연결 상태 줄 추가
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { useLocation } from 'react-router-dom';
// 2026-11-04(수) [개인정보 가림 해제 버튼을 모든 화면에 둘 필요]로 가림 설정 연결 추가
import { useMasking } from '../masking/MaskingContext';
import { useBatchPicker } from '../components/BatchPicker';
import { useDataProvider } from '../data/DataProviderContext';
import { useSelectedBatch } from '../session/selectedBatch';
import { useSelectedLinked } from '../session/selectedLinked';
import { useSession } from '../session/SessionContext';
import { HEADER_H } from './AppHeader';
import { inWorkArea } from './workArea';
import { BotIcon, ChevronDownIcon, LockIcon, WifiOffIcon } from './icons';

export const STATUS_H = 40;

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
  const { pathname } = useLocation();
  const { maskPii, setMaskPii } = useMasking();
  const picker = useBatchPicker();
  const selectedBatch = useSelectedBatch();
  const selectedLinked = useSelectedLinked();
  const selected = selectedBatch ?? selectedLinked;
  const [secOpen, setSecOpen] = useState(false);
  const provider = useDataProvider();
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
  const sec = info.security;
  const agent = info.agent;
  const net: Net = !browserOnline ? 'off' : !check ? 'ok' : server === null ? 'checking' : server.ok ? 'ok' : 'off';
  const netTitle = !browserOnline ? '인터넷 연결 안 됨' : !check ? '인터넷 연결됨' : net === 'checking' ? '서버 확인 중' : net === 'ok' ? '서버 연결됨' : '서버 연결 안 됨';
  const netDetail = net === 'ok' && server?.ok ? `응답 ${server.ms}ms` : '';

  return (
    <>
      <div
        style={{
          position: 'sticky',
          top: HEADER_H + 1,
          zIndex: 4,
          background: 'var(--bFFFFFF)',
          borderBottom: '1px solid var(--fE5E5EA)',
        }}
      >
        <div
          style={{
            position: 'relative',
            padding: '0 24px',
            height: STATUS_H,
            display: 'flex',
            alignItems: 'center',
            gap: 16,
            fontSize: 13,
          }}
        >
          {/* 2026-11-18(수) [처리 중인 회원사를 왼쪽에 두고 보안 · 에이전트 · 연결 상태는 오른쪽으로] 상태 막대 좌우 배치를 바꾸고 회원사 표시에 선택함(초록) · 선택 안 함(빨강) 점 추가 (회원사 계정에는 없다) */}
          {!isRequester && !inWorkArea(pathname) && (
            <button
              type="button"
              onClick={picker.open}
              aria-label={selected ? `처리 중인 회원사 ${selected.company}, 눌러서 변경` : '처리할 회원사 선택'}
              style={{ ...btn, minHeight: 28, padding: '0 12px', borderRadius: 14, gap: 8, flex: 'none', background: 'var(--bFFFFFF)', border: selected ? '1px solid var(--fE5E5EA)' : '1px dashed var(--fC7C7CC)' }}
            >
              <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', flex: 'none', background: selected ? 'var(--success)' : 'var(--danger)' }} />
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

          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 16, minWidth: 0 }}>
            {/* 2026-11-04(수) [가림을 켠 동안 모든 화면에서 해제할 수 있어야 해서] 개인정보 가림 해제 버튼 추가 */}
            {maskPii && (
              <button type="button" onClick={() => setMaskPii(false)} aria-label="개인정보 가림 해제" style={{ ...btn, padding: '0 10px', borderRadius: 8, background: 'var(--bF2F2F4)' }}>
                <LockIcon size={14} />
                <b style={{ fontWeight: 600 }}>개인정보 가림 중</b>
                <span style={{ color: 'var(--f6E6E73)' }}>해제</span>
              </button>
            )}
            <button type="button" aria-expanded={secOpen} aria-label="보안 상태 자세히" onClick={() => setSecOpen((v) => !v)} style={btn}>
              <LockIcon size={15} />
              <b style={{ fontWeight: 600 }}>{sec ? `보안 등급 · ${sec.grade}` : '보안 상태'}</b>
              {sec && <span style={{ color: 'var(--f6E6E73)' }}>{sec.summary}</span>}
              <ChevronDownIcon size={12} style={{ stroke: 'var(--f6E6E73)' }} />
            </button>

            {!isRequester && (
              <>
                <span aria-hidden="true" style={{ width: 1, height: 16, background: 'var(--bE5E5EA)' }} />
                <button type="button" aria-label="분야별 에이전트" style={{ ...btn, minWidth: 0 }}>
                  <BotIcon size={15} />
                  {agent?.running && <span className="e-agdot" aria-hidden="true" />}
                  <b style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{agent?.label ?? '분야별 에이전트'}</b>
                  <span style={{ color: 'var(--f6E6E73)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{agent?.activity ?? '프로파일링 후 데이터 분야를 판별해요'}</span>
                </button>
              </>
            )}

            <span aria-hidden="true" style={{ width: 1, height: 16, background: 'var(--bE5E5EA)' }} />
            <span role="status" aria-label="연결 상태" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <span
                aria-hidden="true"
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  boxSizing: 'border-box',
                  background: NET_COLOR[net],
                }}
              />
              <b style={{ fontWeight: 600, color: net === 'checking' ? 'var(--f6E6E73)' : NET_COLOR[net] }}>{netTitle}</b>
              {netDetail && <span style={{ color: 'var(--f6E6E73)' }}>{netDetail}</span>}
            </span>
          </div>

          {secOpen && (
            <section
              className="e-pop"
              aria-label="보안 상태"
              style={{
                position: 'absolute',
                top: 42,
                right: 24,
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
