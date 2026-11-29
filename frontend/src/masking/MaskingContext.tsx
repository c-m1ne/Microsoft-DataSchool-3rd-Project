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

// 2026-11-29(일) [격리 상세에도 같은 가림 함수를 쓰려고] 이름 · 전화번호 가림 함수를 maskText.mjs로 옮기고 여기서는 다시 내보냄
export { maskName, maskPhone } from './maskText.mjs';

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
