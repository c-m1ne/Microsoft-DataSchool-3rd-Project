// 2026-11-04(수) [개인정보 화면 가림을 워크플로 끝까지 하나의 설정으로 유지할 필요]로 가림 설정 제공자 추가
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

const KEY = 'maps-mask-pii';

function load(): boolean {
  try {
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** 이름은 첫 · 끝 글자만, 전화번호는 가운데를 가린다 (화면설계서 POP-006) */
export function maskName(v: string): string {
  if (v.length <= 1) return v;
  if (v.length === 2) return `${v[0]}*`;
  return `${v[0]}${'*'.repeat(v.length - 2)}${v[v.length - 1]}`;
}

export function maskPhone(v: string): string {
  const parts = v.split('-');
  if (parts.length === 3) return `${parts[0]}-****-${parts[2]}`;
  return v.length > 4 ? `${v.slice(0, 3)}****${v.slice(-1)}` : v;
}

interface Value {
  maskPii: boolean;
  setMaskPii: (v: boolean) => void;
}

const Ctx = createContext<Value | null>(null);

export function MaskingProvider({ children }: { children: ReactNode }) {
  const [maskPii, setState] = useState(load);
  const setMaskPii = useCallback((v: boolean) => {
    try {
      sessionStorage.setItem(KEY, v ? '1' : '0');
    } catch {
      /* 저장소를 못 쓰는 환경 */
    }
    setState(v);
  }, []);
  const value = useMemo(() => ({ maskPii, setMaskPii }), [maskPii, setMaskPii]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMasking(): Value {
  const v = useContext(Ctx);
  if (!v) throw new Error('MaskingProvider 안에서만 사용할 수 있어요');
  return v;
}
