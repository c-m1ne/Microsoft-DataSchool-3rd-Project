// 2026-11-27(금) [타겟 설계의 컬럼 순서를 마우스로 바꾸게 해 달라는 요청]으로 컬럼 순서 바꾸기 함수 추가
/** id 행을 targetId 행의 앞(after=false) 또는 뒤(after=true)로 옮긴 새 배열. 바뀌는 게 없으면 같은 배열을 돌려준다 */
export function moveRow<T extends { id: string }>(rows: readonly T[], id: string, targetId: string, after: boolean): readonly T[] {
  if (id === targetId) return rows;
  const from = rows.findIndex((row) => row.id === id);
  if (from < 0 || !rows.some((row) => row.id === targetId)) return rows;
  const rest = rows.filter((row) => row.id !== id);
  const at = rest.findIndex((row) => row.id === targetId) + (after ? 1 : 0);
  const next = [...rest.slice(0, at), rows[from], ...rest.slice(at)];
  return next.every((row, i) => row === rows[i]) ? rows : next;
}

/** 키보드용: 한 칸 위(-1) 또는 아래(1)로 옮긴다. 끝이면 그대로 */
export function moveRowBy<T extends { id: string }>(rows: readonly T[], id: string, step: -1 | 1): readonly T[] {
  const from = rows.findIndex((row) => row.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= rows.length) return rows;
  return moveRow(rows, id, rows[to].id, step === 1);
}
