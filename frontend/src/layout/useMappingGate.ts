// 2026-11-26(목) [실버 테이블 적재와 타겟 모델 설계가 끝나기 전에는 AI 매핑을 잠그려고] AI 매핑이 열렸는지 알려 주는 훅 추가
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useDataProvider } from '../data/DataProviderContext';
import { useSelectedBatch } from '../session/selectedBatch';
import { useSession } from '../session/SessionContext';
import { useLiveStages } from './useLiveStages';

export interface MappingGate {
  /** 서버에 연결됐고 회원사 건을 골랐을 때만 잠금을 적용한다. 아니면 잠그지 않는다 */
  applies: boolean;
  /** 실버 테이블 적재나 타겟 확정 상태를 아직 읽는 중 */
  checking: boolean;
  silverDone: boolean;
  targetDone: boolean;
  locked: boolean;
}

export const MAPPING_LOCK_HINT = '실버 테이블 적재와 타겟 모델 설계가 끝나면 열려요';

/** 관리자 · 조회자가 선택한 건의 AI 매핑 열림 여부 */
export function useMappingGate(stopAfterSilverDone = false): MappingGate {
  const provider = useDataProvider();
  const { session } = useSession();
  const batchId = useSelectedBatch()?.id ?? '';
  const { pathname } = useLocation();
  const applies = provider.kind === 'api' && !!batchId && !!session && session.role !== 'requester';
  const live = useLiveStages(applies, stopAfterSilverDone);
  const [target, setTarget] = useState<{ id: string; done: boolean } | null>(null);

  // 타겟 확정은 다른 화면에서 하므로 화면을 옮길 때마다 다시 읽는다
  useEffect(() => {
    if (!applies || !provider.readTargetConfirmed) return;
    const controller = new AbortController();
    provider.readTargetConfirmed(batchId, controller.signal).then(
      (done) => !controller.signal.aborted && setTarget({ id: batchId, done }),
      () => !controller.signal.aborted && setTarget({ id: batchId, done: false }),
    );
    return () => controller.abort();
  }, [provider, applies, batchId, pathname]);

  const silverDone = live?.stages[4]?.state === 'done';
  const targetDone = target?.id === batchId && target.done;
  const checking = applies && (live === null || (!!provider.readTargetConfirmed && target?.id !== batchId));
  return { applies, checking, silverDone, targetDone, locked: applies && !(silverDone && targetDone) };
}
