// 2026-11-27(금) [브라우저 기본 확인 창(window.confirm)이 우리 화면과 어울리지 않아서] 사이트 안 확인 팝업 제공자 추가
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Modal } from './Modal';

export interface ConfirmOptions {
  message: string;
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

type Ask = (options: string | ConfirmOptions) => Promise<boolean>;

const Ctx = createContext<Ask | null>(null);

interface Pending extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const current = useRef<Pending | null>(null);

  const finish = useCallback((ok: boolean) => {
    current.current?.resolve(ok);
    current.current = null;
    setPending(null);
  }, []);

  const ask = useCallback<Ask>((options) => new Promise<boolean>((resolve) => {
    // 이미 열린 확인이 있으면 취소로 닫고 새 확인을 연다
    current.current?.resolve(false);
    const next: Pending = { ...(typeof options === 'string' ? { message: options } : options), resolve };
    current.current = next;
    setPending(next);
  }), []);

  useEffect(() => () => current.current?.resolve(false), []);
  const api = useMemo(() => ask, [ask]);

  return (
    <Ctx.Provider value={api}>
      {children}
      {pending && (
        // 2026-11-27(금) [팝업 모서리가 너무 둥글다는 요청]으로 팝업과 버튼의 라운딩을 줄임
        <Modal label={pending.title ?? '확인'} width={440} radius={8} onClose={() => finish(false)}>
          {pending.title && <div style={{ fontSize: 17, fontWeight: 600, marginBottom: 8 }}>{pending.title}</div>}
          <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: 'var(--f3A3A3C)', overflowWrap: 'anywhere' }}>{pending.message}</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 22 }}>
            <button type="button" onClick={() => finish(false)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 40, padding: '0 18px', borderRadius: 6, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>
              {pending.cancelLabel ?? '취소'}
            </button>
            <button type="button" autoFocus onClick={() => finish(true)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 40, padding: '0 18px', borderRadius: 6, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: 'pointer' }}>
              {pending.confirmLabel ?? '확인'}
            </button>
          </div>
        </Modal>
      )}
    </Ctx.Provider>
  );
}

/** 브라우저 confirm 대신 쓴다. `if (!(await confirm('...'))) return;` */
export function useConfirm(): Ask {
  const v = useContext(Ctx);
  if (!v) throw new Error('ConfirmProvider 안에서만 사용할 수 있어요');
  return v;
}
