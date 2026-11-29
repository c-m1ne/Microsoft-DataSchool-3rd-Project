// 2026-11-30(월) [랜딩 페이지에도 블루홀 모드를 만들어 달라는 요청]으로 로그인 전 화면(랜딩 · 로그인)도 기본 · 블루홀 · 블루홀(서큘러)는 고른 모드로 보이게 수정(라이트 · 다크는 로그인 후에만)
// 2026-11-30(월) [블루홀은 그대로 두고 단계가 깊어질수록 진해지는 모드를 하나 더 달라는 요청]으로 화면 모드에 블루홀(서큘러) 추가(블루홀 위에 data-depth-theme를 켜는 방식)
// 2026-11-30(월) [블루홀 테마를 사이트에 반영해 달라는 요청]으로 화면 모드에 블루홀 추가하고, 저장된 선택이 없으면 블루홀을 기본으로 사용
// 2026-11-28(토) [브랜드 모드가 다른 작업과 계속 충돌해서 빼 달라는 요청]으로 화면 모드에서 brand 제거
// 2026-11-04(수) [화면설계서 CMN-005 구현]로 기본 · 라이트 · 다크 모드 제공자 추가
import './blueholeTheme.css';
import './blueholeCircularTheme.css';
import './blueholeLandingTheme.css';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type ThemeMode = 'base' | 'light' | 'dark' | 'bluehole' | 'bluehole-circular';

/** 로그인 전 화면(랜딩)에서 고를 수 있는 모드 */
export const LANDING_THEME_OPTIONS: ReadonlyArray<readonly [ThemeMode, string]> = [
  ['base', '기본'],
  ['bluehole', '블루홀'],
  ['bluehole-circular', '블루홀(서큘러)'],
];

export const THEME_OPTIONS: ReadonlyArray<readonly [ThemeMode, string]> = [
  ['bluehole', '블루홀'],
  ['bluehole-circular', '블루홀(서큘러)'],
  ['base', '기본'],
  ['light', '라이트'],
  ['dark', '다크'],
];

const STORAGE_KEY = 'maps-theme';

function loadTheme(): ThemeMode {
  try {
    const t = localStorage.getItem(STORAGE_KEY);
    if (t === 'base' || t === 'light' || t === 'dark' || t === 'bluehole' || t === 'bluehole-circular') return t;
  } catch {
    /* 저장소를 못 쓰는 환경 */
  }
  return 'bluehole';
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
    const beforeLogin = theme === 'bluehole' || theme === 'bluehole-circular' ? theme : 'base';
    const applied = loggedIn ? theme : beforeLogin;
    const el = document.documentElement;
    if (applied === 'base') el.removeAttribute('data-theme');
    else el.setAttribute('data-theme', applied === 'bluehole-circular' ? 'bluehole' : applied);
    if (applied === 'bluehole-circular') el.setAttribute('data-depth-theme', '');
    else el.removeAttribute('data-depth-theme');
  }, [theme, loggedIn]);

  const value = useMemo<ThemeValue>(() => ({ theme, setTheme, applyTo: setLoggedIn }), [theme, setTheme]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('ThemeProvider 안에서만 사용할 수 있어요');
  return v;
}
