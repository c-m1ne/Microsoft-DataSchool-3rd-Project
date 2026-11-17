// 2026-11-04(수) [단계 화면마다 같은 단계 내비와 제목줄]로 단계 화면 공통 틀 추가
import type { ReactNode } from 'react';

export interface StageStep {
  title: string;
  /** 단계 상태: now=지금 할 일, done=완료, next=다음 단계 */
  state: 'done' | 'now' | 'run' | 'err' | 'next';
}

interface Props {
  steps: StageStep[];
  current: number;
  narrow?: boolean;
  hideSteps?: boolean;
  onStep?: (index: number) => void;
  kicker: string;
  chip: string;
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}

/** 단계 화면 공통 틀: 단계 내비 + 단계 제목줄 */
export function StageFrame({ steps, current, narrow, hideSteps = false, onStep, kicker, chip, title, actions, children }: Props) {
  return (
    <>
      {!hideSteps && <div style={{ background: 'var(--bFFFFFF)', borderBottom: '1px solid var(--fE5E5EA)' }}>
        <div style={{ maxWidth: 1360, margin: '0 auto', padding: '8px 40px', display: 'flex', alignItems: 'center', gap: 16 }}>
          <nav aria-label="단계" style={{ flex: 1, maxWidth: narrow ? 520 : 'none', margin: narrow ? '0 auto' : 0, display: 'flex', alignItems: 'center' }}>
            {steps.map((s, i) => {
              const on = i === current;
              const filled = s.state === 'done' || s.state === 'err';
              return (
                <span key={s.title} style={{ display: 'contents' }}>
                  <button
                    type="button"
                    className="e-it"
                    onClick={() => onStep?.(i)}
                    aria-current={on ? 'step' : 'false'}
                    style={{
                      font: 'inherit',
                      border: 0,
                      background: on ? 'var(--b1D1D1F)' : 'transparent',
                      color: on ? 'var(--fFFFFFF)' : s.state === 'next' ? 'var(--f6E6E73)' : 'var(--f1D1D1F)',
                      borderRadius: 8,
                      minHeight: 34,
                      padding: '0 10px',
                      cursor: 'pointer',
                      fontSize: 13,
                      fontWeight: on || s.state === 'now' ? 600 : 400,
                      whiteSpace: 'nowrap',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        boxSizing: 'border-box',
                        background: filled ? (on ? 'var(--bFFFFFF)' : 'var(--b1D1D1F)') : 'transparent',
                        border: filled ? '0' : s.state === 'now' || s.state === 'run' ? `2px solid ${on ? 'var(--fFFFFFF)' : 'var(--f1D1D1F)'}` : '1.5px dashed var(--fAEAEB2)',
                      }}
                    />
                    {s.title}
                  </button>
                  {i < steps.length - 1 && (
                    <span
                      className="e-ln"
                      aria-hidden="true"
                      style={{ animationDelay: `${(0.3 + i * 0.08).toFixed(2)}s`, flex: 1, minWidth: 8, height: 1, background: s.state === 'done' ? 'var(--f1D1D1F)' : 'var(--fC7C7CC)' }}
                    />
                  )}
                </span>
              );
            })}
          </nav>
        </div>
      </div>}
      <main className="e-in e-pg" style={{ maxWidth: 1360, margin: '0 auto', padding: '32px 40px 64px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 24, flexWrap: 'wrap', marginBottom: 24 }}>
          <div>
            <div style={{ fontSize: 13, color: 'var(--f6E6E73)', display: 'flex', alignItems: 'center', gap: 8 }}>
              {kicker}
              <span style={{ fontSize: 12, fontWeight: 500, padding: '2px 8px', borderRadius: 6, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>{chip}</span>
            </div>
            <h1 style={{ margin: '6px 0 0', fontSize: 28, fontWeight: 600, letterSpacing: -0.3 }}>{title}</h1>
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>{actions}</div>
        </div>
        {children}
      </main>
    </>
  );
}
