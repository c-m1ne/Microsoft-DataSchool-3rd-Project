// 2026-11-26(목) [관리자마다 자기가 진행 중인 회원사만 왼쪽 막대에 보이게] 계정별 진행 중 회원사 목록 저장소 추가
import { useSyncExternalStore } from 'react';
import type { SelectedBatch } from './selectedBatch';

const KEY = 'maps.myBatches';
const listeners = new Set<() => void>();

function load(): Record<string, SelectedBatch[]> {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Record<string, SelectedBatch[]>) : {};
  } catch {
    return {};
  }
}

let store = load();
let owner: string | null = null;
let snapshot: SelectedBatch[] = [];

function commit(list: SelectedBatch[]) {
  snapshot = list;
  if (owner) {
    store = { ...store, [owner]: list };
    try {
      localStorage.setItem(KEY, JSON.stringify(store));
    } catch {
      /* 저장소를 못 써도 화면 안에서는 목록이 유지된다 */
    }
  }
  listeners.forEach((l) => l());
}

/** 로그인한 계정을 정한다. 계정마다 목록이 따로 저장되고, 로그아웃하면 null */
export function setMyBatchesOwner(next: string | null): void {
  if (owner === next) return;
  owner = next;
  snapshot = next ? (store[next] ?? []) : [];
  listeners.forEach((l) => l());
}

export function addMyBatch(b: SelectedBatch): void {
  if (!owner) return;
  const i = snapshot.findIndex((x) => x.id === b.id);
  if (i >= 0 && snapshot[i].company === b.company && snapshot[i].runId === b.runId) return;
  commit(i >= 0 ? snapshot.map((x, k) => (k === i ? b : x)) : [...snapshot, b]);
}

export function removeMyBatches(ids: string[]): void {
  if (!owner || !snapshot.some((x) => x.id && ids.includes(x.id))) return;
  commit(snapshot.filter((x) => !ids.includes(x.id)));
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useMyBatches(): SelectedBatch[] {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}
