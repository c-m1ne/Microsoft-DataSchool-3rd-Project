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

/** 타겟 확정 저장이 끝나면 화면을 떠났더라도 게이트가 다시 읽도록 보내는 알림 */
export const TARGET_CONFIRMED_EVENT = 'maps:target-confirmed';
const TARGET_RETRY_MS = [1500, 4000, 10000];

export const MAPPING_LOCK_HINT = '실버 테이블 적재와 타겟 모델 설계가 끝나면 열려요';

/** 관리자 · 조회자가 선택한 건의 AI 매핑 열림 여부 */
export function useMappingGate(stopAfterSilverDone = false): MappingGate {
  const provider = useDataProvider();
  const { session } = useSession();
  const batchId = useSelectedBatch()?.id ?? '';
  const { pathname } = useLocation();
  const applies = provider.kind === 'api' && !!batchId && !!session && session.role !== 'requester';
  // 2026-11-29(일) [다른 화면으로 옮긴 뒤 AI 매핑이 계속 잠겨 있던 문제]로 화면 이동 시와 주기적으로 진행 현황을 다시 읽도록 수정
  const live = useLiveStages(applies, stopAfterSilverDone, { refreshKey: pathname, idleMs: stopAfterSilverDone ? undefined : 10_000 });
  const [target, setTarget] = useState<{ id: string; done: boolean; failed: boolean } | null>(null);

  // 2026-11-27(금) [타겟모델 저장 중 다른 화면에 갔다 오면 AI 매핑 메뉴가 막히던 제보]로 타겟 확정 읽기를 방어하도록 수정
  // 타겟 확정은 다른 화면에서 하므로 화면을 옮기거나 창으로 돌아오거나 저장이 끝났다는 알림을 받을 때마다 다시 읽는다.
  // 읽기에 실패하면 이미 확정으로 알던 값을 지우지 않고 몇 번 더 읽는다.
  useEffect(() => {
    if (!applies || !provider.readTargetConfirmed) return;
    const read = provider.readTargetConfirmed;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const load = (attempt: number) => {
      controller?.abort();
      const own = controller = new AbortController();
      read(batchId, own.signal).then(
        (done) => !own.signal.aborted && setTarget({ id: batchId, done, failed: false }),
        () => {
          if (own.signal.aborted) return;
          setTarget((prev) => ({ id: batchId, done: prev?.id === batchId && prev.done, failed: true }));
          if (!stopped && attempt < TARGET_RETRY_MS.length) timer = setTimeout(() => load(attempt + 1), TARGET_RETRY_MS[attempt]);
        },
      );
    };
    const again = () => { clearTimeout(timer); load(0); };
    load(0);
    window.addEventListener(TARGET_CONFIRMED_EVENT, again);
    window.addEventListener('focus', again);
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
      window.removeEventListener(TARGET_CONFIRMED_EVENT, again);
      window.removeEventListener('focus', again);
    };
  }, [provider, applies, batchId, pathname]);

  const silverDone = live?.stages[4]?.state === 'done';
  const targetDone = target?.id === batchId && target.done;
  const checking = applies && (live === null || (!!provider.readTargetConfirmed && target?.id !== batchId));
  // 타겟 확정을 읽지 못했을 때는 막지 않는다(서버가 매핑 단계에서 다시 확인한다). 읽기가 끝나 "확정 안 됨"으로 알려졌을 때만 막는다
  const targetUnknown = target?.id === batchId && target.failed && !target.done;
  return { applies, checking, silverDone, targetDone, locked: applies && !(silverDone && (targetDone || targetUnknown)) };
}
