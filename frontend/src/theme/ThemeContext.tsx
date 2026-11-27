// 2026-11-27(금) [브랜드 컬러(오렌지 · 회색 · 흰색) 모드를 추가해 달라는 요청]으로 화면 모드에 brand 추가
// 2026-11-04(수) [화면설계서 CMN-005 구현]로 기본 · 라이트 · 다크 모드 제공자 추가
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type ThemeMode = 'base' | 'light' | 'dark' | 'brand';

export const THEME_OPTIONS: ReadonlyArray<readonly [ThemeMode, string]> = [
  ['base', '기본'],
  ['light', '라이트'],
  ['dark', '다크'],
  ['brand', '브랜드'],
];

const STORAGE_KEY = 'maps-theme';

function loadTheme(): ThemeMode {
  try {
    const t = localStorage.getItem(STORAGE_KEY);
    if (t === 'base' || t === 'light' || t === 'dark' || t === 'brand') return t;
  } catch {
    /* 저장소를 못 쓰는 환경 */
  }
  return 'base';
}

interface ThemeValue {
  theme: ThemeMode;
  setTheme: (t: ThemeMode) => void;
  /** 랜딩 · 로그인은 항상 기본 모드, 로그인 후에만 고른 모드를 적용한다 (화면설계서 CMN-005) */
  applyTo: (loggedIn: boolean) => void;
}

const Ctx = createContext<ThemeValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(loadTheme);
  const [loggedIn, setLoggedIn] = useState(false);

  const setTheme = useCallback((t: ThemeMode) => {
    try {
      localStorage.setItem(STORAGE_KEY, t);
    } catch {
      /* 무시 */
    }
    setThemeState(t);
  }, []);

  useEffect(() => {
    const applied = loggedIn ? theme : 'base';
    const el = document.documentElement;
    if (applied === 'base') el.removeAttribute('data-theme');
    else el.setAttribute('data-theme', applied);
  }, [theme, loggedIn]);

  const value = useMemo<ThemeValue>(() => ({ theme, setTheme, applyTo: setLoggedIn }), [theme, setTheme]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('ThemeProvider 안에서만 사용할 수 있어요');
  return v;
}
