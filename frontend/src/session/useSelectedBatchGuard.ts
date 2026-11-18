// 2026-11-18(수) [다른 관리자가 이미 반려 · 종료한 회원사를 계속 보지 않도록] 선택한 제출이 아직 처리할 수 있는 건인지 확인하는 훅 추가
import { useEffect } from 'react';
import { useToast } from '../components/Toast';
import { useDataProvider } from '../data/DataProviderContext';
import { setSelectedBatch, useSelectedBatch } from './selectedBatch';
import { useSession } from './SessionContext';

export function useSelectedBatchGuard(): void {
  const provider = useDataProvider();
  const { session } = useSession();
  const toast = useToast();
  const id = useSelectedBatch()?.id;
  const role = session?.role;

  useEffect(() => {
    if (!id || !role || role === 'requester' || !provider.getBatchSummary) return;
    let alive = true;
    provider
      .getBatchSummary(id)
      .then((s) => {
        if (!alive) return;
        if (!s || s.finishedAt) {
          setSelectedBatch(null);
          toast.show('선택했던 건이 이미 끝났어요. 회원사를 다시 골라 주세요');
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id, role, provider, toast]);
}
