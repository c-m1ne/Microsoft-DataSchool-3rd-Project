// 2026-11-26(목) [회원사 화면 상단에 업로드 중인 회원사를 보여 주려고] 회원사가 업로드하는 회원사 이름 저장소 추가
import { useSyncExternalStore } from 'react';

const KEY = 'maps.uploadCompany';
const listeners = new Set<() => void>();

let current: string | null = (() => {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
})();

export function setUploadCompany(name: string | null): void {
  if (current === name) return;
  current = name;
  try {
    if (name) sessionStorage.setItem(KEY, name);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* 저장소를 못 써도 화면 안에서는 값이 유지된다 */
  }
  listeners.forEach((l) => l());
}

export function useUploadCompany(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => current,
    () => null,
  );
}
