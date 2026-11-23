// 2026-11-24(화) [시스템 연동 회원사는 제출이 생기기 전에 고르게 돼서] 선택한 연동 회원사를 새로고침해도 이어가는 저장소 추가
import { useSyncExternalStore } from 'react';

export interface SelectedLinked {
  companyId: string;
  company: string;
  pipelineName: string;
}

const KEY = 'maps.selectedLinked';
const listeners = new Set<() => void>();

function load(): SelectedLinked | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as SelectedLinked) : null;
  } catch {
    return null;
  }
}

let current: SelectedLinked | null = load();

export function getSelectedLinked(): SelectedLinked | null {
  return current;
}

export function setSelectedLinked(next: SelectedLinked | null): void {
  if (current?.companyId === next?.companyId) return;
  current = next;
  try {
    if (next) sessionStorage.setItem(KEY, JSON.stringify(next));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* 저장소를 못 써도 화면 안에서는 선택이 유지된다 */
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useSelectedLinked(): SelectedLinked | null {
  return useSyncExternalStore(subscribe, getSelectedLinked, getSelectedLinked);
}
