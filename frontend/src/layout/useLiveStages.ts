// 2026-11-28(토) [다른 화면에 있어도 하단바가 지금 실행 중인 작업을 보여주려고] 화면 이동 시 다시 읽기와 실행이 없을 때의 느린 주기 읽기 옵션 추가
// 2026-11-20(금) [단계 표시줄이 지금 무엇을 하고 있는지 보여주려고] 선택한 회원사 건의 실제 단계 상태를 읽어 오는 훅 추가
import { useEffect, useState } from 'react';
import { useDataProvider } from '../data/DataProviderContext';
import type { DataProvider } from '../data/DataProvider';
import type { ProgressSnapshot } from '../data/types';
import { useSelectedBatch } from '../session/selectedBatch';

// 단계 화면을 옮길 때마다 서버를 다시 부르지 않도록 5초 안에는 같은 응답을 쓴다
type ProgressRead = { id: string; at: number; pending: boolean; p: Promise<ProgressSnapshot | null> };
const progressReads = new WeakMap<DataProvider, ProgressRead>();

function readProgress(provider: DataProvider, id: string) {
  const last = progressReads.get(provider);
  if (last && last.id === id && (last.pending || Date.now() - last.at < 5000)) return last.p;
  const entry: ProgressRead = { id, at: 0, pending: true, p: Promise.resolve(null) };
  entry.p = Promise.resolve().then(() => provider.getProgress()).then(value => {
    entry.at = Date.now();
    entry.pending = false;
    return value;
  }, error => {
    if (progressReads.get(provider) === entry) progressReads.delete(provider);
    throw error;
  });
  progressReads.set(provider, entry);
  return entry.p;
}

/** 관리자 · 조회자가 선택한 회원사 건의 7단계 실제 상태. 읽을 수 없으면 null */
export function useLiveStages(enabled: boolean, stopAfterSilverDone = false, watch?: { refreshKey?: string; idleMs?: number }): ProgressSnapshot | null {
  const provider = useDataProvider();
  const batchId = useSelectedBatch()?.id ?? '';
  const [got, setGot] = useState<{ provider: DataProvider; id: string; snap: ProgressSnapshot | null } | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled || !batchId) return;
    let alive = true;
    readProgress(provider, batchId).then(
      (snap) => alive && setGot({ provider, id: batchId, snap }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [provider, batchId, enabled, tick, watch?.refreshKey]);

  const snap = got && got.provider === provider && got.id === batchId ? got.snap : null;
  const running = enabled && !!snap?.stages.some((s) => s.state === 'run') &&
    !(stopAfterSilverDone && snap?.stages[4]?.state === 'done');
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setTick((x) => x + 1), 10000);
    return () => clearInterval(t);
  }, [running]);

  // 2026-11-28(토) [실행이 없는 동안 다른 곳에서 시작된 작업도 하단바에 보이게] 실행이 없을 때도 정해진 주기로 다시 읽음
  const idleMs = watch?.idleMs;
  useEffect(() => {
    if (!enabled || !batchId || running || !idleMs) return;
    const t = setInterval(() => setTick((x) => x + 1), idleMs);
    return () => clearInterval(t);
  }, [enabled, batchId, running, idleMs]);

  return enabled ? snap : null;
}
