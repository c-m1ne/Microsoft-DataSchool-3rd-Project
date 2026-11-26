// 2026-11-18(수) [관리자가 처리할 회원사를 직접 고르게] 선택한 제출을 새로고침해도 이어가는 저장소 추가
import { useSyncExternalStore } from 'react';
import { addMyBatch } from './myBatches';

export interface SelectedBatch {
  id: string;
  runId: string;
  companyId: string;
  company: string;
}

const KEY = 'maps.selectedBatch';
const listeners = new Set<() => void>();

function load(): SelectedBatch | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as SelectedBatch) : null;
  } catch {
    return null;
  }
}

let current: SelectedBatch | null = load();

function emit() {
  listeners.forEach((l) => l());
}

export function getSelectedBatch(): SelectedBatch | null {
  return current;
}

export function setSelectedBatch(next: SelectedBatch | null): void {
  if (current?.id === next?.id) return;
  current = next;
  // 2026-11-26(목) [고른 회원사를 그 관리자의 진행 중 목록에도 남기려고] 선택할 때 계정별 목록에 추가
  if (next) addMyBatch(next);
  try {
    if (next) sessionStorage.setItem(KEY, JSON.stringify(next));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* 저장소를 못 써도 화면 안에서는 선택이 유지된다 */
  }
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useSelectedBatch(): SelectedBatch | null {
  return useSyncExternalStore(subscribe, getSelectedBatch, getSelectedBatch);
}
