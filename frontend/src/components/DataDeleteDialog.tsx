// 2026-11-25(수) [진행 현황과 선택 팝업이 같은 종료 후 데이터 삭제 창을 쓰도록] 경고 · 진행 · 결과를 한 컴포넌트로 분리
import { useEffect, useState, type CSSProperties } from 'react';
import { useDataProvider } from '../data/DataProviderContext';
import type { DataDeleteState } from '../data/types';
import { DangerNotice } from './DangerNotice';
import { Modal } from './Modal';

export interface DataDeleteTarget {
  id: string;
  company: string;
}

interface Props {
  target: DataDeleteTarget;
  /** 이미 시작한 삭제의 진행을 이어서 본다 (경고 확인 없이 현재 상태부터 보여준다) */
  resume?: boolean;
  /** 조회자는 상태만 볼 수 있고 다시 시도할 수 없다 */
  readOnly?: boolean;
  /** 종료를 시작했는지 알려주며 닫는다 (시작했으면 목록을 다시 받아야 한다) */
  onClose: (started: boolean) => void;
}

const btn: CSSProperties = { font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, cursor: 'pointer' };
const secondary: CSSProperties = { ...btn, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)' };

export function DataDeleteDialog({ target, resume = false, readOnly = false, onClose }: Props) {
  const provider = useDataProvider();
  const [state, setState] = useState<DataDeleteState | null>(null);
  const [loading, setLoading] = useState(resume);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!resume || !provider.getDataDeleteState) return;
    let alive = true;
    provider.getDataDeleteState(target.id).then(
      (s) => {
        if (!alive) return;
        setState(s);
        setLoading(false);
      },
      (err: Error) => {
        if (!alive) return;
        setError(err.message || '삭제 상태를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.');
        setLoading(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [resume, provider, target.id]);

  useEffect(() => {
    if (state?.state !== 'running' || !provider.getDataDeleteState) return;
    const timer = window.setTimeout(() => {
      provider.getDataDeleteState?.(target.id).then(setState, () => undefined);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [state, target.id, provider]);

  const run = async () => {
    if (!provider.finishAndDeleteBatch) return;
    setBusy(true);
    setError('');
    try {
      setState(await provider.finishAndDeleteBatch(target.id));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const close = () => !busy && onClose(state !== null);
  const confirming = state === null && !resume;

  return (
    <Modal label="종료 후 데이터 삭제" width={480} radius={24} padding="28px" onClose={close}>
      <div style={{ fontSize: 20, fontWeight: 600, letterSpacing: -0.3 }}>{confirming ? `${target.company} 건을 종료하고 데이터를 지울까요?` : loading ? `${target.company} 건 삭제 상태` : state ? deleteTitle(state) : '삭제 상태를 불러오지 못했어요'}</div>

      {confirming && (
        <>
          <p style={{ margin: '8px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>프로파일링을 시작하기 전까지만 할 수 있어요.</p>
          <DangerNotice
            title="지우면 되돌릴 수 없어요"
            items={[
              '업로드한 파일을 저장소에서 지워요. 저장소의 일시 삭제 기간에는 복구할 수 있어요.',
              '적재한 Bronze 데이터를 지워요. 이 데이터는 되돌릴 수 없어요.',
              '이 건은 종료돼서 목록에서 빠지고, 해당 회원사는 새로 업로드할 수 있어요.',
            ]}
          />
        </>
      )}

      {loading && <p style={{ margin: '12px 0 0', fontSize: 14, color: 'var(--f6E6E73)' }}>상태를 불러오는 중이에요</p>}
      {state && <p style={{ margin: '8px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>{deleteBody(state)}</p>}
      {state?.mode === 'bronze' && state.bronze.total > 0 && (
        <div style={{ marginTop: 10, fontSize: 13, color: 'var(--f6E6E73)' }}>
          Bronze {state.bronze.succeeded} / {state.bronze.total}개 삭제
        </div>
      )}
      {state && state.state !== 'done' && (
        <div style={{ marginTop: 10, fontSize: 13, color: 'var(--f6E6E73)' }}>
          {state.mode === 'bronze' ? "창을 닫아도 진행 현황의 '처리할 회원사 선택'에서 '삭제 중' 탭으로 다시 볼 수 있어요." : '창을 닫으면 이 화면에서는 다시 시도할 수 없어요.'}
        </div>
      )}
      {error && (
        <div role="alert" style={{ marginTop: 10, fontSize: 13, color: 'var(--danger)' }}>
          {error}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 22 }}>
        {confirming || (state?.state === 'failed' && !readOnly) ? (
          <>
            <button type="button" disabled={busy} onClick={close} style={secondary}>
              {confirming ? '돌아가기' : '닫기'}
            </button>
            <button type="button" disabled={busy} onClick={() => void run()} style={{ ...btn, background: 'var(--danger-solid)', color: '#FFFFFF', cursor: busy ? 'wait' : 'pointer' }}>
              {busy ? '지우는 중이에요' : confirming ? '종료 후 데이터 삭제' : '다시 시도'}
            </button>
          </>
        ) : (
          <button type="button" onClick={close} style={{ ...btn, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)' }}>
            {state?.state === 'done' ? '확인' : '닫기'}
          </button>
        )}
      </div>
    </Modal>
  );
}

// 2026-11-25(수) [종료 후 데이터 삭제 결과를 사실대로 알리려고] 삭제 방식과 상태에 맞는 제목 · 안내 문구 추가
function deleteTitle(d: DataDeleteState) {
  if (d.landing === 'failed') return '업로드한 파일을 지우지 못했어요';
  if (d.state === 'running') return '데이터를 지우는 중이에요';
  if (d.state === 'failed') return '일부 데이터를 지우지 못했어요';
  return d.mode === 'bronze' ? '데이터를 모두 지웠어요' : '업로드한 파일만 지웠어요';
}

function deleteBody(d: DataDeleteState) {
  if (d.landing === 'failed') return '잠시 뒤 다시 시도해 주세요. 업로드한 파일을 지운 뒤에 Bronze 데이터를 지워요.';
  if (d.mode === 'landing_only_load_failed') return '적재가 실패한 건이라 Bronze 데이터는 지우지 않았어요. 남은 Bronze 데이터는 데이터 팀에 정리를 요청해 주세요.';
  if (d.mode === 'landing_only_not_configured') return 'Bronze 삭제 설정이 없어 Bronze 데이터는 지우지 않았어요. 데이터 팀에 설정을 확인해 주세요.';
  if (d.state === 'running') return 'Bronze 데이터를 지우고 있어요. 끝나면 이 창에 바로 보여요.';
  if (d.state === 'failed') return '실패한 파일만 다시 지울 수 있어요.';
  return '업로드한 파일과 Bronze 데이터를 모두 지웠어요.';
}
