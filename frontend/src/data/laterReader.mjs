/** Reuse pending reads even when their normal freshness interval has elapsed. */
export function createLaterReader({ ttlMs = 8000, waitMs = 2500 } = {}) {
  const entries = new Map();
  return function read(key, load) {
    let entry = entries.get(key);
    if (!entry || (!entry.pending && Date.now() - entry.at >= ttlMs)) {
      const next = { at: 0, pending: true, value: entry?.value, p: undefined };
      next.p = Promise.resolve().then(load).then(value => {
        next.value = value;
        return value;
      }, () => undefined).finally(() => {
        next.pending = false;
        next.at = Date.now();
      });
      entries.set(key, next);
      entry = next;
    }
    const current = entry;
    let timer;
    const fallback = new Promise(resolve => { timer = setTimeout(() => resolve(current.value), waitMs); });
    return Promise.race([current.p, fallback]).finally(() => clearTimeout(timer));
  };
}
