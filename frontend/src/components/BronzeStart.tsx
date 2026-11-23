// 2026-11-23(월) [브론즈 적재 시작을 진행 현황과 브론즈 테이블 적재 화면에서 똑같이 쓰려고] 시작 가능 여부 · 확인 창 · 시작 호출을 한 곳에 모은 훅 추가
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { BatchCancelledError, BatchInProgressError, NoUploadedFilesError } from '../data/batchErrors';
import { useDataProvider } from '../data/DataProviderContext';
import type { BatchSummary } from '../data/types';
import { useSelectedBatch } from '../session/selectedBatch';
import { useSession } from '../session/SessionContext';
import { Modal } from './Modal';
import { useToast } from './Toast';

interface Options {
  /** 적재를 시작한 직후 화면이 결과를 다시 읽도록 부르는 함수 */
  onStarted?: () => void;
}

interface BronzeStartApi {
  /** 선택한 회원사 건이 아직 적재를 시작하지 않았고 관리자가 시작할 수 있을 때만 true */
  canStart: boolean;
  open: () => void;
  modal: ReactNode;
}

export function useBronzeStart({ onStarted }: Options = {}): BronzeStartApi {
  const provider = useDataProvider();
  const toast = useToast();
  const { session } = useSession();
  const selected = useSelectedBatch();
  const [summary, setSummary] = useState<BatchSummary | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  const isAdmin = session?.role === 'admin';
  const selectedId = selected?.id;

  useEffect(() => {
    setSummary(null);
    if (!isAdmin || !selectedId || !provider.getBatchSummary) return;
    let alive = true;
    provider
      .getBatchSummary(selectedId)
      .then((s) => alive && setSummary(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [provider, isAdmin, selectedId]);

  const canStart = isAdmin && !!selected && !!provider.startIngest && !!summary && !!summary.submittedAt && !summary.startedAt && !summary.finishedAt && !summary.rejectedAt;

  const open = useCallback(() => {
    setError('');
    setConfirming(true);
  }, []);

  const start = async () => {
    if (!selected || !provider.startIngest) return;
    setStarting(true);
    setError('');
    try {
      await provider.startIngest(selected.id);
      setConfirming(false);
      toast.show(`${selected.company} 건의 브론즈 적재를 시작했어요`);
      const next = await provider.getBatchSummary?.(selected.id).catch(() => null);
      if (next) setSummary(next);
      onStarted?.();
    } catch (err) {
      if (err instanceof BatchInProgressError || err instanceof BatchCancelledError || err instanceof NoUploadedFilesError) {
        setError(err.message);
      } else {
        let message = '브론즈 적재를 시작하지 못했어요. 잠시 뒤 다시 시도해 주세요.';
        try {
          message = (JSON.parse((err as Error).message) as { message?: string }).message ?? message;
        } catch {
          /* 서버가 JSON이 아닌 본문을 준 경우 기본 문구를 쓴다 */
        }
        setError(message);
      }
    } finally {
      setStarting(false);
    }
  };

  const modal =
    confirming && selected ? (
      <Modal label="브론즈 적재 시작 확인" width={440} onClose={() => !starting && setConfirming(false)}>
        <div style={{ fontSize: 17, fontWeight: 600 }}>{selected.company} 건의 브론즈 적재를 시작할까요?</div>
        <p style={{ margin: '8px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--f3A3A3C)' }}>업로드된 파일을 브론즈 테이블에 적재해요. 시작하면 멈출 수 없어요.</p>
        {error && (
          <div role="alert" style={{ marginTop: 10, fontSize: 13, color: 'var(--danger)' }}>
            {error}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
          <button type="button" disabled={starting} onClick={() => setConfirming(false)} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--bE8E8ED)', color: 'var(--f1D1D1F)', cursor: 'pointer' }}>
            돌아가기
          </button>
          <button type="button" disabled={starting} onClick={() => void start()} style={{ font: 'inherit', fontSize: 15, fontWeight: 500, minHeight: 44, padding: '0 18px', borderRadius: 12, border: 0, background: 'var(--b1D1D1F)', color: 'var(--fFFFFFF)', cursor: starting ? 'wait' : 'pointer' }}>
            {starting ? '시작하는 중이에요' : '적재 시작'}
          </button>
        </div>
      </Modal>
    ) : null;

  return { canStart, open, modal };
}
