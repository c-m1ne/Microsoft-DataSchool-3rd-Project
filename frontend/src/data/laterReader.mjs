// 2026-11-29(일) [뒤 단계 상태를 읽는 동안 하단바와 AI 매핑 잠금이 계속 확인 중으로 남던 문제]로 느린 읽기를 기다리는 시간을 제한하는 읽기 도우미 추가
/**
 * 건마다 읽기를 한 번만 하고 ttlMs 안에는 같은 읽기를 쓴다. 읽기가 waitMs 안에 끝나지 않으면 기다리지 않고 지난번에 읽은 값(없으면 undefined)을 돌려준다.
 * 느린 읽기는 뒤에서 계속되고, 끝나면 다음 호출부터 새 값이 쓰인다.
 */
export function createLaterReader({ ttlMs = 8000, waitMs = 2500 } = {}) {
  const entries = new Map();
  return function read(key, load) {
    let entry = entries.get(key);
    if (!entry || Date.now() - entry.at >= ttlMs) {
      const next = { at: Date.now(), value: entry?.value, p: undefined };
      next.p = Promise.resolve().then(load).then((value) => { next.value = value; return value; }, () => undefined);
      entries.set(key, next);
      entry = next;
    }
    const current = entry;
    return Promise.race([current.p, new Promise((resolve) => setTimeout(() => resolve(current.value), waitMs))]);
  };
}
