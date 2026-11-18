// 2026-11-18(수) [관리자가 처리할 회원사를 직접 고르게] 회원사 선택 팝업과 어느 화면에서든 여는 통로 추가
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useDataProvider } from '../data/DataProviderContext';
import type { BatchQueue, PreSubmitQueueItem, SubmittedQueueItem } from '../data/types';
import { CheckIcon, ClockIcon, CloseIcon, SearchIcon } from '../layout/icons';
import { getSelectedBatch, setSelectedBatch, useSelectedBatch } from '../session/selectedBatch';
import { useSession } from '../session/SessionContext';
import { Modal } from './Modal';
import { RejectDialog, type RejectTarget } from './RejectDialog';
import { useToast } from './Toast';

interface PickerApi {
  open: () => void;
}

const Ctx = createContext<PickerApi | null>(null);

export function BatchPickerProvider({ children }: { children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  const api = useMemo<PickerApi>(() => ({ open: () => setOpened(true) }), []);
  return (
    <Ctx.Provider value={api}>
      {children}
      {opened && <BatchPickerModal onClose={() => setOpened(false)} />}
    </Ctx.Provider>
  );
}

export function useBatchPicker(): PickerApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('BatchPickerProvider 안에서만 사용할 수 있어요');
  return v;
}

const SUBMITTED_CHIP: Record<SubmittedQueueItem['stage'], string> = { review: '확인 대기', working: '진행 중' };
const PRE_CHIP: Record<PreSubmitQueueItem['stage'], string> = { uploaded: '제출 대기', loading: '적재 중', failed: '적재 실패', unknown: '확인 필요' };

const chip: CSSProperties = { flex: 'none', padding: '3px 10px', borderRadius: 999, background: 'var(--bF2F2F4)', fontSize: 12, fontWeight: 500, whiteSpace: 'nowrap' };
const failChip: CSSProperties = { ...chip, background: 'var(--danger-bg)', color: 'var(--danger)', fontWeight: 600 };
const ghost: CSSProperties = { font: 'inherit', fontSize: 15, minHeight: 48, padding: '0 24px', borderRadius: 24, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', fontWeight: 500, cursor: 'pointer' };

function RejectButton({ onClick, disabled, hint }: { onClick: () => void; disabled?: boolean; hint?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={disabled ? hint : undefined}
      style={{ font: 'inherit', flex: 'none', minHeight: 36, padding: '0 14px', borderRadius: 18, border: '1px solid var(--fE5E5EA)', background: 'var(--bFFFFFF)', color: 'var(--f1D1D1F)', fontSize: 13, fontWeight: 500, opacity: disabled ? 0.4 : 1, cursor: disabled ? 'not-allowed' : 'pointer' }}
    >
      반려
    </button>
  );
}

function BatchPickerModal({ onClose }: { onClose: () => void }) {
  const provider = useDataProvider();
  const { session } = useSession();
  const toast = useToast();
  const current = useSelectedBatch();
  const isAdmin = session?.role === 'admin';

  const [queue, setQueue] = useState<BatchQueue | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'done' | 'pre'>('done');
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<string | null>(current?.id ?? null);
  const [rejecting, setRejecting] = useState<RejectTarget | null>(null);

  const load = useCallback(async () => {
    if (!provider.getBatchQueue) {
      setQueue({ submitted: [], notSubmitted: [] });
      return;
    }
    setError('');
    try {
      setQueue(await provider.getBatchQueue());
    } catch {
      setError('목록을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.');
    }
  }, [provider]);

  useEffect(() => {
    void load();
  }, [load]);

  const needle = q.trim().toLowerCase();
  const matches = (name: string, runId: string) => !needle || name.toLowerCase().includes(needle) || runId.toLowerCase().includes(needle);
  const submitted = (queue?.submitted ?? []).filter((x) => matches(x.company, x.runId));
  const pre = queue?.notSubmitted ?? [];
  const chosen = queue?.submitted.find((x) => x.id === pick);

  const select = () => {
    if (!chosen) return;
    setSelectedBatch({ id: chosen.id, runId: chosen.runId, companyId: chosen.companyId, company: chosen.company });
    toast.show(`${chosen.company} 건을 처리해요`);
    onClose();
  };

  const afterReject = async (rejected: boolean) => {
    setRejecting(null);
    if (!rejected) return;
    if (rejecting && getSelectedBatch()?.id === rejecting.id) setSelectedBatch(null);
    if (rejecting && pick === rejecting.id) setPick(null);
    await load();
  };

  const tabBtn = (key: 'done' | 'pre'): CSSProperties => ({
    font: 'inherit',
    height: 36,
    padding: '0 18px',
    border: 0,
    borderRadius: 9,
    fontSize: 14,
    cursor: 'pointer',
    background: tab === key ? 'var(--bFFFFFF)' : 'transparent',
    color: tab === key ? 'var(--f1D1D1F)' : 'var(--f6E6E73)',
    fontWeight: tab === key ? 600 : 500,
    boxShadow: tab === key ? '0 1px 3px rgba(0,0,0,.12)' : 'none',
  });

  return (
    <>
      <Modal label="회원사 선택" width={720} radius={24} padding="28px" onClose={() => !rejecting && onClose()}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: -0.3 }}>처리할 회원사 선택</div>
            <div style={{ fontSize: 14, color: 'var(--f6E6E73)', marginTop: 4 }}>
              {tab === 'done' ? '적재를 마치고 제출한 회원사만 골라서 진행해요' : (isAdmin ? '아직 제출하지 않은 건이에요. 진행할 수는 없고, 반려만 할 수 있어요' : '아직 제출하지 않은 건이에요. 진행할 수 없어요')}
            </div>
          </div>
          <button type="button" aria-label="닫기" onClick={onClose} style={{ flex: 'none', width: 36, height: 36, border: 0, borderRadius: 18, background: 'var(--bF2F2F4)', color: 'var(--f1D1D1F)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, cursor: 'pointer' }}>
            <CloseIcon size={16} />
          </button>
        </div>

        <div role="tablist" aria-label="제출 구분" style={{ display: 'inline-flex', gap: 4, padding: 4, borderRadius: 12, background: 'var(--bF2F2F4)', marginTop: 20 }}>
          <button type="button" role="tab" aria-selected={tab === 'done'} onClick={() => setTab('done')} style={tabBtn('done')}>
            제출 완료{queue ? ` ${queue.submitted.length}` : ''}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'pre'} onClick={() => setTab('pre')} style={tabBtn('pre')}>
            제출 전{queue ? ` ${queue.notSubmitted.length}` : ''}
          </button>
        </div>

        {tab === 'done' && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, height: 44, boxSizing: 'border-box', marginTop: 16, padding: '0 14px', borderRadius: 12, background: 'var(--bF2F2F4)', color: 'var(--f6E6E73)' }}>
            <SearchIcon size={16} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="회원사 이름이나 실행 번호로 찾기"
              aria-label="회원사 찾기"
              style={{ flex: 1, minWidth: 0, border: 0, outline: 0, background: 'transparent', font: 'inherit', fontSize: 14, color: 'var(--f1D1D1F)' }}
            />
          </label>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 16, maxHeight: 'calc(100vh - 460px)', minHeight: 120, overflowY: 'auto' }}>
          {error && (
            <div role="alert" style={{ fontSize: 14, color: 'var(--danger)', padding: '12px 2px' }}>
              {error}{' '}
              <button type="button" onClick={() => void load()} style={{ font: 'inherit', fontSize: 14, fontWeight: 600, border: 0, background: 'none', color: 'var(--f1D1D1F)', textDecoration: 'underline', cursor: 'pointer' }}>
                다시 불러오기
              </button>
            </div>
          )}
          {!error && !queue && <div style={{ fontSize: 14, color: 'var(--f6E6E73)', padding: '12px 2px' }}>목록을 불러오는 중이에요</div>}

          {queue && tab === 'done' && submitted.length === 0 && (
            <div style={{ fontSize: 14, color: 'var(--f6E6E73)', padding: '12px 2px' }}>{needle ? '찾는 회원사가 없어요' : '제출을 마친 회원사가 아직 없어요'}</div>
          )}
          {queue && tab === 'done' &&
            submitted.map((x) => {
              const on = pick === x.id;
              return (
                <div key={x.id} style={{ display: 'flex', alignItems: 'center', gap: 12, boxSizing: 'border-box', minHeight: 72, padding: '0 16px 0 20px', border: on ? '1.5px solid var(--f1D1D1F)' : '1px solid var(--fE5E5EA)', borderRadius: 16, background: on ? 'var(--bFAFAFA)' : 'var(--bFFFFFF)' }}>
                  <button type="button" role="radio" aria-checked={on} onClick={() => setPick(x.id)} style={{ font: 'inherit', flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 14, border: 0, background: 'transparent', padding: 0, minHeight: 70, color: 'var(--f1D1D1F)', textAlign: 'left', cursor: 'pointer' }}>
                    <span aria-hidden="true" style={{ flex: 'none', width: 22, height: 22, boxSizing: 'border-box', borderRadius: 11, display: 'flex', alignItems: 'center', justifyContent: 'center', background: on ? 'var(--b1D1D1F)' : 'transparent', border: on ? 0 : '1.5px solid var(--fC7C7CC)', color: 'var(--fFFFFFF)' }}>
                      {on && <CheckIcon size={14} strokeWidth={3} />}
                    </span>
                    <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span style={{ fontSize: 16, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.company}</span>
                      <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>
                        {x.runId} · 파일 {x.fileCount}개 · 제출 {x.submittedAt}
                      </span>
                    </span>
                    <span style={chip}>{SUBMITTED_CHIP[x.stage]}</span>
                  </button>
                  {isAdmin && <RejectButton onClick={() => setRejecting({ id: x.id, runId: x.runId, company: x.company, fileCount: x.fileCount, statusText: SUBMITTED_CHIP[x.stage] })} />}
                </div>
              );
            })}

          {queue && tab === 'pre' && pre.length === 0 && (
            <div style={{ fontSize: 14, color: 'var(--f6E6E73)', padding: '12px 2px' }}>제출 전인 건이 없어요</div>
          )}
          {queue && tab === 'pre' &&
            pre.map((x) => (
              <div key={x.id} style={{ display: 'flex', alignItems: 'center', gap: 14, boxSizing: 'border-box', minHeight: 72, padding: '0 16px 0 20px', border: '1px solid var(--fE5E5EA)', borderRadius: 16, background: 'var(--bFFFFFF)' }}>
                <span aria-hidden="true" style={{ flex: 'none', width: 22, display: 'flex', justifyContent: 'center', color: 'var(--f6E6E73)' }}>
                  <ClockIcon size={20} strokeWidth={1.75} />
                </span>
                <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: 16, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.company}</span>
                  <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>
                    {x.runId} · 파일 {x.fileCount}개 · 업로드 {x.uploadedAt}
                  </span>
                </span>
                <span style={x.stage === 'failed' ? failChip : chip}>{PRE_CHIP[x.stage]}</span>
                {isAdmin && <RejectButton disabled={!x.canReject} hint="적재가 끝난 뒤에 반려할 수 있어요" onClick={() => setRejecting({ id: x.id, runId: x.runId, company: x.company, fileCount: x.fileCount, statusText: PRE_CHIP[x.stage] })} />}
              </div>
            ))}
        </div>

        {tab === 'pre' ? (
          <>
            {isAdmin && <p style={{ margin: '14px 2px 0', fontSize: 13, color: 'var(--f6E6E73)', lineHeight: 1.6 }}>적재 중인 건은 적재가 끝난 뒤에 반려할 수 있어요.</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
              <button type="button" onClick={onClose} style={ghost}>
                닫기
              </button>
            </div>
          </>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 24 }}>
            <span style={{ fontSize: 13, color: 'var(--f6E6E73)' }}>선택하면 그 회원사의 데이터만 보여요</span>
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" onClick={onClose} style={ghost}>
                닫기
              </button>
              <button type="button" onClick={select} disabled={!chosen} style={{ font: 'inherit', fontSize: 15, minHeight: 48, padding: '0 28px', borderRadius: 24, border: 0, background: chosen ? 'var(--b1D1D1F)' : 'var(--bAEAEB2)', color: 'var(--fFFFFFF)', fontWeight: 600, cursor: chosen ? 'pointer' : 'not-allowed' }}>
                선택하기
              </button>
            </div>
          </div>
        )}
      </Modal>
      {rejecting && <RejectDialog target={rejecting} onClose={(rejected) => void afterReject(rejected)} />}
    </>
  );
}
