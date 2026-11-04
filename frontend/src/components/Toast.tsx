// 2026-11-04(수) [화면설계서 공통 컴포넌트(토스트 · 되돌리기) 구현]로 토스트 제공자 추가
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

interface ToastState {
  message: string;
  undo?: () => void;
}

interface ToastApi {
  /** 2.8초 동안 표시, 되돌리기가 있으면 6초 (화면설계서 공통 컴포넌트 · 토스트) */
  show: (message: string, undo?: () => void) => void;
}

const Ctx = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<number>();

  const show = useCallback((message: string, undo?: () => void) => {
    window.clearTimeout(timer.current);
    setToast({ message, undo });
    timer.current = window.setTimeout(() => setToast(null), undo ? 6000 : 2800);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  const api = useMemo(() => ({ show }), [show]);

  return (
    <Ctx.Provider value={api}>
      {children}
      {toast && (
        <div
          role="status"
          className="e-toast"
          style={{
            position: 'fixed',
            left: '50%',
            bottom: 28,
            zIndex: 9,
            background: 'var(--b1D1D1F)',
            color: 'var(--fFFFFFF)',
            borderRadius: 12,
            padding: '6px 6px 6px 18px',
            minHeight: 44,
            boxSizing: 'border-box',
            fontSize: 14,
            fontWeight: 500,
            boxShadow: '0 10px 28px rgba(0,0,0,.2)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            whiteSpace: 'nowrap',
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M9 12l2 2 4-4" />
          </svg>
          <span style={{ paddingRight: 12 }}>{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
              style={{ font: 'inherit', fontSize: 14, fontWeight: 600, minHeight: 34, padding: '0 14px', borderRadius: 8, border: 0, background: 'rgba(var(--paper-rgb),.16)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}
            >
              되돌리기
            </button>
          )}
        </div>
      )}
    </Ctx.Provider>
  );
}

export function useToast(): ToastApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('ToastProvider 안에서만 사용할 수 있어요');
  return v;
}
