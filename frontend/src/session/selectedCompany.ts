// 2026-11-23(월) [한 계정이 여러 회원사에 속할 때 고른 회원사를 새로고침해도 이어가려고] 요청사가 고른 회원사 id 저장소 추가
const KEY = 'maps.selectedCompany';

let current: string | null = (() => {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
})();

export function getSelectedCompanyId(): string | null {
  return current;
}

export function setSelectedCompanyId(id: string | null): void {
  current = id;
  try {
    if (id) sessionStorage.setItem(KEY, id);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* 저장소를 못 써도 화면 안에서는 선택이 유지된다 */
  }
}
