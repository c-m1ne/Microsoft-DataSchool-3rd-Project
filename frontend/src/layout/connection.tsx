// 2026-11-28(토) [서버 연결 상태를 상단바로 옮기는 개편]으로 StatusBar에 있던 연결 확인과 연결 끊김 안내를 분리
import { useCallback, useEffect, useState } from 'react';
import { useDataProvider } from '../data/DataProviderContext';
import { WifiOffIcon } from './icons';

// 2026-11-18(수) [연결됨이 회원사 선택과 상관없는 인터넷 상태인데 구분이 안 되고 색도 없어서] 연결 상태를 서버 확인까지 보고 초록(연결됨) · 빨강(연결 안 됨) · 회색(확인 중)으로 표시하도록 수정
export type Net = 'ok' | 'off' | 'checking';

export const NET_COLOR: Record<Net, string> = { ok: 'var(--success)', off: 'var(--danger)', checking: 'var(--fAEAEB2)' };
const CHECK_EVERY_MS = 30_000;

export interface Connection {
  net: Net;
  title: string;
  detail: string;
  browserOnline: boolean;
}

export function useConnection(): Connection {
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

  const net: Net = !browserOnline ? 'off' : !check ? 'ok' : server === null ? 'checking' : server.ok ? 'ok' : 'off';
  const title = !browserOnline ? '인터넷 연결 안 됨' : !check ? '인터넷 연결됨' : net === 'checking' ? '서버 확인 중' : net === 'ok' ? '서버 연결됨' : '서버 연결 안 됨';
  const detail = net === 'ok' && server?.ok ? `응답 ${server.ms}ms` : '';
  return { net, title, detail, browserOnline };
}

export function ConnectionStatus({ conn }: { conn: Connection }) {
  return (
    <span role="status" aria-label="연결 상태" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flex: 'none', whiteSpace: 'nowrap', fontSize: 13 }}>
      <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, background: NET_COLOR[conn.net] }} />
      <b style={{ fontWeight: 600, color: conn.net === 'checking' ? 'var(--f6E6E73)' : NET_COLOR[conn.net] }}>{conn.title}</b>
      {conn.detail && <span className="maps-conn-detail" style={{ color: 'var(--f6E6E73)' }}>{conn.detail}</span>}
    </span>
  );
}

export function OfflineBanner({ conn }: { conn: Connection }) {
  if (conn.net !== 'off') return null;
  return (
    <div role="alert" className="e-pop" style={{ background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>
      <div style={{ padding: '10px 24px', display: 'flex', alignItems: 'center', gap: 10, fontSize: 14 }}>
        <WifiOffIcon size={16} />
        {conn.browserOnline
          ? '서버에 연결하지 못했어요. 잠시 뒤 다시 확인할게요. 서버에서 진행 중인 작업은 계속돼요.'
          : '인터넷 연결이 끊겼어요. 마이그레이션은 서버에서 계속 진행되고, 연결되면 최신 상태로 바뀌어요.'}
      </div>
    </div>
  );
}
