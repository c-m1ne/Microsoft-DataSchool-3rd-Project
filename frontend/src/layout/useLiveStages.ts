// 2026-11-20(금) [단계 표시줄이 지금 무엇을 하고 있는지 보여주려고] 선택한 회원사 건의 실제 단계 상태를 읽어 오는 훅 추가
import { useEffect, useState } from 'react';
import { useDataProvider } from '../data/DataProviderContext';
import type { DataProvider } from '../data/DataProvider';
import type { ProgressSnapshot } from '../data/types';
import { useSelectedBatch } from '../session/selectedBatch';

// 단계 화면을 옮길 때마다 서버를 다시 부르지 않도록 5초 안에는 같은 응답을 쓴다
let last: { id: string; at: number; p: Promise<ProgressSnapshot | null> } | null = null;

function readProgress(provider: DataProvider, id: string) {
  if (last && last.id === id && Date.now() - last.at < 5000) return last.p;
  const p = provider.getProgress();
  last = { id, at: Date.now(), p };
  return p;
}

/** 관리자 · 조회자가 선택한 회원사 건의 7단계 실제 상태. 읽을 수 없으면 null */
export function useLiveStages(enabled: boolean, stopAfterSilverDone = false): ProgressSnapshot | null {
  const provider = useDataProvider();
  const batchId = useSelectedBatch()?.id ?? '';
  const [got, setGot] = useState<{ id: string; snap: ProgressSnapshot | null } | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled || !batchId) return;
    let alive = true;
    readProgress(provider, batchId).then(
      (snap) => alive && setGot({ id: batchId, snap }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [provider, batchId, enabled, tick]);

  const snap = got && got.id === batchId ? got.snap : null;
  const running = enabled && !!snap?.stages.some((s) => s.state === 'run') &&
    !(stopAfterSilverDone && snap?.stages[4]?.state === 'done');
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setTick((x) => x + 1), 10000);
    return () => clearInterval(t);
  }, [running]);

  return enabled ? snap : null;
}
