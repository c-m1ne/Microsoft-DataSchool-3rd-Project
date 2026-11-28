// 2026-11-28(토) [서버 연결됨을 상단바로 옮기며 헤더와 하단바가 같은 확인 결과를 쓰게] 연결 상태 확인을 StatusBar에서 훅으로 분리
import { useCallback, useEffect, useState } from 'react';
import { useDataProvider } from '../data/DataProviderContext';

// 2026-11-18(수) [연결됨이 회원사 선택과 상관없는 인터넷 상태인데 구분이 안 되고 색도 없어서] 연결 상태를 서버 확인까지 보고 초록(연결됨) · 빨강(연결 안 됨) · 회색(확인 중)으로 표시하도록 수정
export type Net = 'ok' | 'off' | 'checking';

export interface Connection {
  net: Net;
  browserOnline: boolean;
  title: string;
  /** 예: "응답 120ms". 없으면 빈 문자열 */
  detail: string;
}

export const NET_COLOR: Record<Net, string> = { ok: 'var(--success)', off: 'var(--danger)', checking: 'var(--fAEAEB2)' };
const CHECK_EVERY_MS = 30_000;

export function useConnection(enabled: boolean): Connection {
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
    if (!enabled || !check) return;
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
  }, [enabled, check, probe]);

  const net: Net = !browserOnline ? 'off' : !check ? 'ok' : server === null ? 'checking' : server.ok ? 'ok' : 'off';
  const title = !browserOnline ? '인터넷 연결 안 됨' : !check ? '인터넷 연결됨' : net === 'checking' ? '서버 확인 중' : net === 'ok' ? '서버 연결됨' : '서버 연결 안 됨';
  const detail = net === 'ok' && server?.ok ? `응답 ${server.ms}ms` : '';
  return { net, browserOnline, title, detail };
}
